import { randomUUID } from "node:crypto";
import type {
  AssessJourneyResponse,
  Journey,
  JourneyLeg,
  Transfer
} from "@winterhacks/shared/contracts";
import type { JourneyRecord, RiskAssessmentRecord } from "../models/backend.js";
import {
  extractServiceDate,
  type TrainDataProvider
} from "../providers/interfaces.js";
import type { RiskAssessmentRepository } from "../repositories/interfaces.js";
import type { RiskEnginePort } from "../risk-engine/port.js";
import type { AlertService } from "./alert-service.js";
import { computeScheduledBufferMinutes, type JourneyService } from "./journey-service.js";
import type { RecoveryService } from "./recovery-service.js";

export interface AssessOptions {
  overrideJourney?: Journey;
  scenario?: string;
  forceRefresh?: boolean;
  requesterUserId?: string;
}

const INCOMING_DELAY_SCENARIOS = new Set([
  "delayed_incoming",
  "sudden_delay",
  "missed_connection"
]);

export class AssessmentService {
  constructor(
    private readonly journeyService: JourneyService,
    private readonly provider: TrainDataProvider,
    private readonly riskEngine: RiskEnginePort,
    private readonly assessments: RiskAssessmentRepository,
    private readonly alertService: AlertService,
    private readonly recoveryService: RecoveryService,
    private readonly defaultScenario?: string,
    private readonly now: () => Date = () => new Date()
  ) {}

  async assessJourney(
    journeyId: string,
    options: AssessOptions = {}
  ): Promise<AssessJourneyResponse> {
    const existingRecord = await this.journeyService.getJourneyRecord(
      journeyId,
      options.requesterUserId
    );
    const baseJourney: Journey = options.overrideJourney
      ? { ...options.overrideJourney, journeyId }
      : existingRecord.journey;

    // Resolve scenario BEFORE enriching legs so incoming-delay scenarios delay only leg 0.
    const effectiveScenario = this.provider.isSimulated
      ? (options.scenario ?? existingRecord.scenario ?? this.defaultScenario)
      : options.scenario;

    const updatedLegs = await this.enrichLegs(
      baseJourney.legs,
      effectiveScenario,
      options.forceRefresh
    );
    const updatedAt = this.now().toISOString();
    const legMap = new Map(updatedLegs.map((leg) => [leg.legId, leg]));

    // Calculate updated transfer buffers BEFORE invoking the risk engine.
    const transfersWithBuffers: Transfer[] = baseJourney.transfers.map((transfer) => {
      const fromLeg = legMap.get(transfer.fromLegId);
      const toLeg = legMap.get(transfer.toLegId);
      const scheduledBufferMinutes =
        fromLeg && toLeg
          ? computeScheduledBufferMinutes(fromLeg, toLeg)
          : transfer.scheduledBufferMinutes;
      const effectiveBufferMinutes =
        fromLeg?.expectedArrival && toLeg
          ? Math.round(
              (Date.parse(toLeg.expectedDeparture ?? toLeg.scheduledDeparture) -
                Date.parse(fromLeg.expectedArrival)) /
                60_000
            )
          : null;

      return {
        ...transfer,
        scheduledBufferMinutes,
        effectiveBufferMinutes
      };
    });

    const provisionalJourney: Journey = {
      ...baseJourney,
      legs: updatedLegs,
      transfers: transfersWithBuffers,
      updatedAt
    };

    const previousRecord = await this.assessments.getLatestByJourneyId(journeyId);
    const assessment = await this.riskEngine.assessJourney(provisionalJourney);

    const riskByTransfer = new Map(
      assessment.transferRisks.map((risk) => [risk.transferId, risk])
    );

    const updatedTransfers: Transfer[] = transfersWithBuffers.map((transfer) => ({
      ...transfer,
      riskLevel: riskByTransfer.get(transfer.transferId)?.riskLevel ?? transfer.riskLevel
    }));

    const refreshedJourney: Journey = {
      ...provisionalJourney,
      transfers: updatedTransfers
    };

    const updatedRecord: JourneyRecord = {
      ...existingRecord,
      journey: refreshedJourney,
      scenario: this.provider.isSimulated ? effectiveScenario : existingRecord.scenario,
      updatedAt
    };
    await this.journeyService.saveJourney(updatedRecord);

    const assessmentId = `asmt-${randomUUID().slice(0, 8)}`;
    const assessmentRecord: RiskAssessmentRecord = {
      journeyId,
      assessmentSortKey: `${assessment.assessedAt}#${assessmentId}`,
      assessmentId,
      assessedAt: assessment.assessedAt,
      assessment
    };
    await this.assessments.save(assessmentRecord);

    const alertResult = await this.alertService.evaluateAndDispatch(
      updatedRecord,
      previousRecord?.assessment ?? null,
      assessment
    );

    const shouldFetchRecovery =
      assessment.overallRisk === "MEDIUM" ||
      assessment.overallRisk === "HIGH" ||
      assessment.overallRisk === "CRITICAL";

    const recoveryOptions = shouldFetchRecovery
      ? await this.recoveryService.findOptions(refreshedJourney, assessment, effectiveScenario)
      : [];

    return {
      assessment,
      recoveryOptions,
      alerts: alertResult.alertsCreated
    };
  }

  private async enrichLegs(
    legs: JourneyLeg[],
    scenario?: string,
    forceRefresh?: boolean
  ): Promise<JourneyLeg[]> {
    return Promise.all(
      legs.map(async (leg, index) => {
        const legScenario =
          this.provider.isSimulated && index > 0 && scenario && INCOMING_DELAY_SCENARIOS.has(scenario)
            ? "on_time"
            : scenario;

        const update = await this.provider.getTrainStatus({
          trainNumber: leg.trainNumber,
          serviceDate: extractServiceDate(leg.scheduledDeparture),
          scheduledDeparture: leg.scheduledDeparture,
          scheduledArrival: leg.scheduledArrival,
          originStation: leg.originStation,
          destinationStation: leg.destinationStation,
          scenario: legScenario,
          forceRefresh
        });

        return {
          ...leg,
          expectedDeparture: update.expectedDeparture,
          expectedArrival: update.expectedArrival,
          delayMinutes: update.delayMinutes,
          provenance: update.provenance
        };
      })
    );
  }
}
