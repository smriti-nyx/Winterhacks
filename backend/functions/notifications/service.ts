import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import type { ISOTimestamp, RiskLevel } from '../../../shared/src/contracts.ts';
import type {
  FogModeStore,
  StoredAlertRecord,
  StoredJourneyRecord,
} from '../../storage/types.ts';
import { addMinutesIso } from '../../shared/time.ts';
import type {
  JourneyConnectionEvaluation,
  TransferConnectionEvaluation,
} from '../risk-engine/assessment.ts';
import type { ConnectionStatus } from '../risk-engine/classification.ts';

export interface AlertPublishResult {
  delivered: boolean;
  messageId?: string;
  error?: string;
}

export interface AlertPublisher {
  publish(alert: StoredAlertRecord): Promise<AlertPublishResult>;
}

/**
 * In-memory alert publisher for local dev server and automated integration tests.
 */
export class InMemoryAlertPublisher implements AlertPublisher {
  public readonly published: StoredAlertRecord[] = [];

  public async publish(alert: StoredAlertRecord): Promise<AlertPublishResult> {
    this.published.push(structuredClone(alert));
    return {
      delivered: true,
      messageId: `local-msg-${this.published.length}`,
    };
  }
}

/**
 * Amazon SNS publisher for production serverless deployments.
 */
export class SnsAlertPublisher implements AlertPublisher {
  private readonly client: SNSClient;
  private readonly topicArn: string;

  constructor(
    topicArn: string = process.env.SNS_ALERTS_TOPIC_ARN ?? '',
    client?: SNSClient,
  ) {
    this.topicArn = topicArn.trim();
    this.client =
      client ?? new SNSClient({ region: process.env.AWS_REGION ?? 'ap-south-1' });
  }

  public async publish(alert: StoredAlertRecord): Promise<AlertPublishResult> {
    if (!this.topicArn) {
      return {
        delivered: false,
        error: 'SNS_ALERTS_TOPIC_ARN is not configured; stored in-app alert only.',
      };
    }

    try {
      const response = await this.client.send(
        new PublishCommand({
          TopicArn: this.topicArn,
          Subject: `[Fog Mode ${alert.severity}] ${alert.title}`.slice(0, 100),
          Message: JSON.stringify({
            alertId: alert.alertId,
            journeyId: alert.journeyId,
            severity: alert.severity,
            type: alert.type,
            title: alert.title,
            message: alert.message,
            createdAt: alert.createdAt,
          }),
        }),
      );
      return {
        delivered: true,
        messageId: response.MessageId,
      };
    } catch (err) {
      return {
        delivered: false,
        error: err instanceof Error ? err.message : 'SNS publish failed.',
      };
    }
  }
}

/**
 * Builds a deterministic deduplication key for a risk transition on a transfer.
 */
export function buildAlertDeduplicationKey(params: {
  journeyId: string;
  transferId: string;
  previousStatus: ConnectionStatus | 'NONE';
  nextStatus: ConnectionStatus;
}): string {
  return `${params.journeyId}#${params.transferId}#${params.previousStatus}->${params.nextStatus}`;
}

function shouldTriggerForTransition(params: {
  previousStatus: ConnectionStatus | 'NONE';
  nextStatus: ConnectionStatus;
  nextRiskLevel: RiskLevel;
  journey: StoredJourneyRecord;
}): boolean {
  const prefs = params.journey.notificationPreferences;
  if (!prefs.enabled) {
    return false;
  }
  if (params.previousStatus === params.nextStatus) {
    return false;
  }
  if (params.nextStatus === 'SAFE') {
    return false;
  }
  if (params.nextStatus === 'UNKNOWN') {
    return prefs.notifyOnStaleData;
  }
  if (
    params.nextRiskLevel === 'MEDIUM' ||
    params.nextRiskLevel === 'HIGH' ||
    params.nextRiskLevel === 'CRITICAL'
  ) {
    return prefs.notifyOnRiskLevels.includes(params.nextRiskLevel);
  }
  return false;
}

export interface NotifyRiskTransitionInput {
  journey: StoredJourneyRecord;
  previousEvaluation: JourneyConnectionEvaluation | null;
  currentEvaluation: JourneyConnectionEvaluation;
  assessmentId: string;
  now?: ISOTimestamp;
  deduplicationWindowMinutes?: number;
}

/**
 * Manages alert generation, deduplication, persistence, and SNS/in-app delivery.
 */
export class NotificationService {
  private readonly store: FogModeStore;
  private readonly publisher: AlertPublisher;
  private readonly defaultDedupWindowMinutes: number;

  constructor(
    store: FogModeStore,
    publisher: AlertPublisher,
    defaultDedupWindowMinutes = 30,
  ) {
    this.store = store;
    this.publisher = publisher;
    this.defaultDedupWindowMinutes = defaultDedupWindowMinutes;
  }

  public async notifyRiskTransition(
    input: NotifyRiskTransitionInput,
  ): Promise<StoredAlertRecord[]> {
    const now = input.now ?? input.currentEvaluation.assessedAt;
    const dedupMinutes =
      input.deduplicationWindowMinutes ?? this.defaultDedupWindowMinutes;
    const sinceIso = addMinutesIso(now, -dedupMinutes) ?? now;

    const prevMap = new Map<string, TransferConnectionEvaluation>(
      (input.previousEvaluation?.transferEvaluations ?? []).map((t) => [
        t.transferId,
        t,
      ]),
    );

    const emitted: StoredAlertRecord[] = [];

    for (const transferEval of input.currentEvaluation.transferEvaluations) {
      const prev = prevMap.get(transferEval.transferId);
      const previousStatus: ConnectionStatus | 'NONE' =
        prev?.connectionStatus ?? 'NONE';
      const nextStatus = transferEval.connectionStatus;

      if (
        !shouldTriggerForTransition({
          previousStatus,
          nextStatus,
          nextRiskLevel: transferEval.contractRiskLevel,
          journey: input.journey,
        })
      ) {
        continue;
      }

      const deduplicationKey = buildAlertDeduplicationKey({
        journeyId: input.journey.journeyId,
        transferId: transferEval.transferId,
        previousStatus,
        nextStatus,
      });

      const recentDuplicate = await this.store.findRecentAlertByDeduplicationKey(
        input.journey.journeyId,
        deduplicationKey,
        sinceIso,
      );

      if (recentDuplicate) {
        continue;
      }

      const alertId = `alert-${input.journey.journeyId}-${transferEval.transferId}-${Date.parse(now) || Date.now()}`;
      const alertType =
        nextStatus === 'MISSED'
          ? 'connection_missed'
          : nextStatus === 'UNKNOWN'
            ? 'stale_data'
            : 'risk_escalation';

      const simPrefix = transferEval.explanation.isSimulated ? '[SIMULATED] ' : '';
      const title = `${simPrefix}Connection ${nextStatus.replace('_', ' ')} at ${transferEval.stationCode}`;
      const message = `${transferEval.explanation.summary} ${transferEval.explanation.recommendedAction}`;

      const usesSns = input.journey.notificationPreferences.channels.includes('sns');
      const record: StoredAlertRecord = {
        alertId,
        journeyId: input.journey.journeyId,
        severity: transferEval.contractRiskLevel,
        title,
        message,
        createdAt: now,
        acknowledged: false,
        sortKey: `${now}#${alertId}`,
        riskAssessmentId: input.assessmentId,
        type: alertType,
        deliveryStatus: 'pending',
        deduplicationKey,
      };

      if (usesSns) {
        const pubResult = await this.publisher.publish(record);
        record.deliveryStatus = pubResult.delivered ? 'sent' : 'failed';
      } else {
        record.deliveryStatus = 'sent';
      }

      await this.store.putAlert(record);
      emitted.push(record);
    }

    return emitted;
  }

  public async sendTestAlert(
    journey: StoredJourneyRecord,
    now: ISOTimestamp = new Date().toISOString(),
  ): Promise<StoredAlertRecord> {
    const alertId = `alert-test-${journey.journeyId}-${Date.now()}`;
    const record: StoredAlertRecord = {
      alertId,
      journeyId: journey.journeyId,
      severity: 'LOW',
      title: 'Fog Mode Test Alert',
      message: `Test notification for journey ${journey.journeyId}. Alerts will fire automatically on risk escalation or stale data.`,
      createdAt: now,
      acknowledged: false,
      sortKey: `${now}#${alertId}`,
      riskAssessmentId: 'test-assessment',
      type: 'test',
      deliveryStatus: 'pending',
      deduplicationKey: `${journey.journeyId}#test#${now}`,
    };

    const usesSns = journey.notificationPreferences.channels.includes('sns');
    if (usesSns) {
      const pubResult = await this.publisher.publish(record);
      record.deliveryStatus = pubResult.delivered ? 'sent' : 'failed';
    } else {
      await this.publisher.publish(record);
      record.deliveryStatus = 'sent';
    }

    await this.store.putAlert(record);
    return record;
  }
}
