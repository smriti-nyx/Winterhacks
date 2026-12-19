import { CloudWatchClient, PutMetricDataCommand } from '@aws-sdk/client-cloudwatch';
import type { ISOTimestamp, JourneyLeg } from '../../../shared/src/contracts.ts';
import type { TrainProviderAdapter } from '../../providers/live/live-provider.ts';
import type { FogModeStore, RiskAssessmentRecord } from '../../storage/types.ts';
import type { NotificationService } from '../notifications/service.ts';
import { assessJourneyConnections } from '../risk-engine/assessment.ts';

export interface MetricsEmitter {
  recordMetric(
    metricName: string,
    value: number,
    unit?: 'Count' | 'Milliseconds',
  ): Promise<void>;
}

/**
 * In-memory metrics collector for tests and local runs.
 */
export class InMemoryMetricsEmitter implements MetricsEmitter {
  public readonly metrics: Array<{
    metricName: string;
    value: number;
    unit: 'Count' | 'Milliseconds';
  }> = [];

  public async recordMetric(
    metricName: string,
    value: number,
    unit: 'Count' | 'Milliseconds' = 'Count',
  ): Promise<void> {
    this.metrics.push({ metricName, value, unit });
  }
}

/**
 * Amazon CloudWatch metrics emitter for monitoring Lambdas.
 */
export class CloudWatchMetricsEmitter implements MetricsEmitter {
  private readonly client: CloudWatchClient;
  private readonly namespace: string;

  constructor(namespace = 'FogMode/Monitoring', client?: CloudWatchClient) {
    this.namespace = namespace;
    this.client =
      client ??
      new CloudWatchClient({ region: process.env.AWS_REGION ?? 'ap-south-1' });
  }

  public async recordMetric(
    metricName: string,
    value: number,
    unit: 'Count' | 'Milliseconds' = 'Count',
  ): Promise<void> {
    try {
      await this.client.send(
        new PutMetricDataCommand({
          Namespace: this.namespace,
          MetricData: [
            {
              MetricName: metricName,
              Value: value,
              Unit: unit,
              Timestamp: new Date(),
            },
          ],
        }),
      );
    } catch {
      // Never fail monitoring cycle solely due to telemetry emission.
    }
  }
}

export interface MonitoringCycleInput {
  store: FogModeStore;
  provider: TrainProviderAdapter;
  notificationService: NotificationService;
  metrics?: MetricsEmitter;
  evaluatedAt?: ISOTimestamp;
  staleThresholdMinutes?: number;
}

export interface MonitoringCycleSummary {
  evaluatedAt: ISOTimestamp;
  activeJourneysCount: number;
  assessmentsSaved: number;
  alertsEmitted: number;
  providerFailures: number;
  riskTransitions: number;
}

/**
 * Polls active journeys, refreshes train snapshots, recalculates connection risk,
 * persists records, emits CloudWatch metrics, and dispatches deduplicated alerts.
 */
export async function runMonitoringCycle(
  input: MonitoringCycleInput,
): Promise<MonitoringCycleSummary> {
  const startedMs = Date.now();
  const evaluatedAt = input.evaluatedAt ?? new Date().toISOString();
  const metrics = input.metrics ?? new InMemoryMetricsEmitter();

  const activeJourneys = await input.store.listActiveJourneys();
  let assessmentsSaved = 0;
  let alertsEmitted = 0;
  let providerFailures = 0;
  let riskTransitions = 0;

  for (const record of activeJourneys) {
    const refreshedLegs: JourneyLeg[] = [];

    for (const leg of record.journey.legs) {
      const updatedLeg = await input.provider.refreshLeg(leg, evaluatedAt);
      if (
        updatedLeg.provenance.status === 'STALE' ||
        updatedLeg.provenance.status === 'MISSING'
      ) {
        providerFailures += 1;
      }

      const serviceDate = updatedLeg.scheduledDeparture.slice(0, 10);
      const trainKey = `${serviceDate}#${updatedLeg.trainNumber}`;
      const expiresAt = Math.floor(Date.now() / 1000) + 24 * 60 * 60;

      await input.store.putTrainSnapshot({
        trainKey,
        observedAt: evaluatedAt,
        expiresAt,
        trainNumber: updatedLeg.trainNumber,
        serviceDate,
        leg: updatedLeg,
        provenance: updatedLeg.provenance,
      });

      refreshedLegs.push(updatedLeg);
    }

    const updatedJourney = {
      ...record.journey,
      legs: refreshedLegs,
      updatedAt: evaluatedAt,
    };

    const previousRecord = await input.store.getLatestRiskAssessment(
      record.journeyId,
    );

    const assessmentTime = input.provider.isSimulated
      ? (refreshedLegs[0]?.provenance.fetchedAt ?? evaluatedAt)
      : evaluatedAt;

    const evaluation = assessJourneyConnections({
      journey: updatedJourney,
      evaluatedAt: assessmentTime,
      staleThresholdMinutes: input.staleThresholdMinutes,
    });

    if (
      previousRecord &&
      previousRecord.evaluation.overallStatus !== evaluation.overallStatus
    ) {
      riskTransitions += 1;
    }

    const primaryTransferId =
      evaluation.transferEvaluations[0]?.transferId ?? 'summary';
    const assessmentId = `assess-${record.journeyId}-${Date.parse(evaluatedAt) || Date.now()}`;

    const assessmentRecord: RiskAssessmentRecord = {
      journeyId: record.journeyId,
      sortKey: `${evaluatedAt}#${primaryTransferId}`,
      assessmentId,
      transferId: primaryTransferId,
      createdAt: evaluatedAt,
      contractAssessment: evaluation.contractAssessment,
      evaluation,
    };

    await input.store.putRiskAssessment(assessmentRecord);
    assessmentsSaved += 1;

    await input.store.putJourney({
      ...record,
      journey: {
        ...updatedJourney,
        transfers: evaluation.updatedTransfers,
      },
      updatedAt: evaluatedAt,
    });

    const alerts = await input.notificationService.notifyRiskTransition({
      journey: record,
      previousEvaluation: previousRecord?.evaluation ?? null,
      currentEvaluation: evaluation,
      assessmentId,
      now: evaluatedAt,
    });

    alertsEmitted += alerts.length;
  }

  const latencyMs = Date.now() - startedMs;
  await metrics.recordMetric('PollingLatencyMs', latencyMs, 'Milliseconds');
  await metrics.recordMetric('ProviderFailures', providerFailures, 'Count');
  await metrics.recordMetric('AlertsSent', alertsEmitted, 'Count');
  await metrics.recordMetric('RiskTransitions', riskTransitions, 'Count');

  return {
    evaluatedAt,
    activeJourneysCount: activeJourneys.length,
    assessmentsSaved,
    alertsEmitted,
    providerFailures,
    riskTransitions,
  };
}
