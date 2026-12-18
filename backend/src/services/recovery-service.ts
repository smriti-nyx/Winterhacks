import type {
  Journey,
  RecoveryOption,
  RiskAssessment
} from "@winterhacks/shared/contracts";
import type { RecoveryResponse } from "../models/backend.js";
import type { TrainDataProvider } from "../providers/interfaces.js";
import type { RiskAssessmentRepository } from "../repositories/interfaces.js";
import type { RiskEnginePort } from "../risk-engine/port.js";
import type { JourneyService } from "./journey-service.js";

export const RECOVERY_DISCLAIMER =
  "Recovery options are recommendations only. Verify seat availability, schedules, and ticket rules with the official railway operator.";

export class RecoveryService {
  constructor(
    private readonly journeyService: JourneyService,
    private readonly provider: TrainDataProvider,
    private readonly riskEngine: RiskEnginePort,
    private readonly assessments: RiskAssessmentRepository,
    private readonly now: () => Date = () => new Date()
  ) {}

  async findOptions(
    journey: Journey,
    assessment: RiskAssessment,
    scenario?: string
  ): Promise<RecoveryOption[]> {
    const firstTransfer = journey.transfers[0];
    const finalLeg = journey.legs[journey.legs.length - 1];
    if (!finalLeg) return [];

    const originStation = firstTransfer?.stationCode ?? finalLeg.originStation;
    const destinationStation = finalLeg.destinationStation;
    const earliestDeparture =
      journey.legs[0]?.expectedArrival ??
      journey.legs[0]?.scheduledArrival ??
      finalLeg.scheduledDeparture;

    const candidates = await this.provider.findAlternatives({
      journeyId: journey.journeyId,
      originStation,
      destinationStation,
      earliestDeparture,
      scenario
    });

    return this.riskEngine.rankRecoveryOptions(journey, assessment, candidates);
  }

  async getRecoveryResponse(journeyId: string): Promise<RecoveryResponse> {
    const record = await this.journeyService.getJourneyRecord(journeyId);
    const latestRecord = await this.assessments.getLatestByJourneyId(journeyId);
    const assessment =
      latestRecord?.assessment ?? (await this.riskEngine.assessJourney(record.journey));

    const recoveryOptions = await this.findOptions(
      record.journey,
      assessment,
      record.scenario
    );

    const isSimulated =
      this.provider.isSimulated ||
      assessment.provenance.isSimulated ||
      recoveryOptions.some((opt) => opt.legs.some((leg) => leg.provenance.isSimulated));

    return {
      journeyId,
      generatedAt: this.now().toISOString(),
      isSimulated,
      disclaimer: RECOVERY_DISCLAIMER,
      recoveryOptions,
      latestAssessment: assessment
    };
  }
}
