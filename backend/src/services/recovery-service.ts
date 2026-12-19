import type {
  Journey,
  JourneyLeg,
  RecoveryOption,
  RiskAssessment,
  RiskLevel,
  Transfer
} from "@winterhacks/shared/contracts";
import type { RecoveryResponse } from "../models/backend.js";
import type { TrainDataProvider } from "../providers/interfaces.js";
import type { RiskAssessmentRepository } from "../repositories/interfaces.js";
import type { RiskEnginePort } from "../risk-engine/port.js";
import type { JourneyService } from "./journey-service.js";

export const RECOVERY_DISCLAIMER =
  "Recovery options are recommendations only. Verify seat availability, schedules, and ticket rules with the official railway operator.";

const RISK_RANK: Record<RiskLevel, number> = {
  LOW: 0,
  MEDIUM: 1,
  HIGH: 2,
  CRITICAL: 3
};

export class RecoveryService {
  constructor(
    private readonly journeyService: JourneyService,
    private readonly provider: TrainDataProvider,
    private readonly riskEngine: RiskEnginePort,
    private readonly assessments: RiskAssessmentRepository,
    private readonly now: () => Date = () => new Date()
  ) {}

  private selectThreatenedTransfer(
    journey: Journey,
    assessment: RiskAssessment
  ): { transfer: Transfer; fromLeg: JourneyLeg } | null {
    if (journey.transfers.length === 0) return null;

    const legMap = new Map(journey.legs.map((leg) => [leg.legId, leg]));
    const riskMap = new Map(assessment.transferRisks.map((r) => [r.transferId, r]));

    // Pick the highest-risk transfer; break ties by earliest chronological transfer.
    const ordered = [...journey.transfers].sort((a, b) => {
      const rankA = RISK_RANK[riskMap.get(a.transferId)?.riskLevel ?? a.riskLevel];
      const rankB = RISK_RANK[riskMap.get(b.transferId)?.riskLevel ?? b.riskLevel];
      if (rankB !== rankA) return rankB - rankA;
      const fromA = legMap.get(a.fromLegId);
      const fromB = legMap.get(b.fromLegId);
      const timeA = fromA ? Date.parse(fromA.scheduledArrival) : Number.MAX_SAFE_INTEGER;
      const timeB = fromB ? Date.parse(fromB.scheduledArrival) : Number.MAX_SAFE_INTEGER;
      return timeA - timeB;
    });

    for (const transfer of ordered) {
      const fromLeg = legMap.get(transfer.fromLegId);
      if (fromLeg) {
        return { transfer, fromLeg };
      }
    }
    return null;
  }

  async findOptions(
    journey: Journey,
    assessment: RiskAssessment,
    scenario?: string
  ): Promise<RecoveryOption[]> {
    const finalLeg = journey.legs[journey.legs.length - 1];
    if (!finalLeg) return [];

    const nowMs = this.now().getTime();
    const threatened = this.selectThreatenedTransfer(journey, assessment);

    let originStation: string;
    let earliestDepartureMs: number;
    let incomingTelemetryMissing = false;
    let incomingTelemetryStale = false;

    if (threatened) {
      originStation = threatened.transfer.stationCode.trim().toUpperCase();
      const { fromLeg } = threatened;
      const minTransferMs = threatened.transfer.minimumRequiredMinutes * 60_000;

      if (fromLeg.expectedArrival && fromLeg.provenance.status !== "MISSING") {
        earliestDepartureMs = Math.max(nowMs, Date.parse(fromLeg.expectedArrival) + minTransferMs);
        if (fromLeg.provenance.status === "STALE") {
          incomingTelemetryStale = true;
        }
      } else {
        // Conservative fallback when incoming telemetry is missing:
        // assume at least scheduled arrival + transfer requirement (and never before now).
        incomingTelemetryMissing = true;
        earliestDepartureMs = Math.max(nowMs, Date.parse(fromLeg.scheduledArrival) + minTransferMs);
      }
    } else {
      originStation = finalLeg.originStation.trim().toUpperCase();
      earliestDepartureMs = Math.max(nowMs, Date.parse(finalLeg.scheduledDeparture));
    }

    const destinationStation = finalLeg.destinationStation.trim().toUpperCase();
    const earliestDeparture = new Date(earliestDepartureMs).toISOString();

    const candidates = await this.provider.findAlternatives({
      journeyId: journey.journeyId,
      originStation,
      destinationStation,
      earliestDeparture,
      scenario
    });

    // Reject disconnected, expired, chronologically invalid, or missing-schedule candidates.
    const feasibleCandidates = candidates.filter((candidate) => {
      if (candidate.originStation.trim().toUpperCase() !== originStation) return false;
      if (candidate.destinationStation.trim().toUpperCase() !== destinationStation) return false;

      const depIso = candidate.expectedDeparture ?? candidate.scheduledDeparture;
      const arrIso = candidate.expectedArrival ?? candidate.scheduledArrival;
      const depMs = Date.parse(depIso);
      const arrMs = Date.parse(arrIso);

      if (!Number.isFinite(depMs) || !Number.isFinite(arrMs)) return false;
      if (depMs < earliestDepartureMs || depMs < nowMs) return false;
      if (arrMs <= depMs) return false;
      if (
        candidate.provenance.status === "MISSING" &&
        (!candidate.expectedDeparture || !candidate.expectedArrival)
      ) {
        return false;
      }

      return true;
    });

    if (feasibleCandidates.length === 0) {
      return [];
    }

    const ranked = await this.riskEngine.rankRecoveryOptions(
      journey,
      assessment,
      feasibleCandidates, threatened?.transfer.transferId
    );

    if (incomingTelemetryMissing) {
      // Conservatively raise risk when incoming train arrival telemetry is missing.
      return ranked.map((opt) => ({
        ...opt,
        riskLevel: RISK_RANK[opt.riskLevel] < RISK_RANK.HIGH ? "HIGH" : opt.riskLevel,
        summary: opt.summary.includes("incoming arrival unverified")
          ? opt.summary
          : `${opt.summary} [Conservative: incoming arrival unverified]`
      }));
    }

    if (incomingTelemetryStale) {
      // Downgrade recovery risk conservatively when incoming train telemetry is stale.
      return ranked.map((opt) => ({
        ...opt,
        riskLevel: RISK_RANK[opt.riskLevel] < RISK_RANK.MEDIUM ? "MEDIUM" : opt.riskLevel,
        summary: opt.summary.includes("incoming telemetry stale")
          ? opt.summary
          : `${opt.summary} [Conservative: incoming telemetry stale]`
      }));
    }

    return ranked;
  }

  async getRecoveryResponse(
    journeyId: string,
    requesterUserId?: string
  ): Promise<RecoveryResponse> {
    const record = await this.journeyService.getJourneyRecord(journeyId, requesterUserId);
    const latestRecord = await this.assessments.getLatestByJourneyId(journeyId);
    const rawAssessment =
      latestRecord?.assessment ?? (await this.riskEngine.assessJourney(record.journey));

    const threatened = this.selectThreatenedTransfer(record.journey, rawAssessment);
    const incomingStatus = threatened?.fromLeg.provenance.status;
    let assessment: RiskAssessment = rawAssessment;
    if (incomingStatus === "MISSING") {
      assessment = {
        ...rawAssessment,
        confidence: Math.min(rawAssessment.confidence, 0.2),
        provenance: { ...rawAssessment.provenance, status: "MISSING" }
      };
    } else if (incomingStatus === "STALE") {
      assessment = {
        ...rawAssessment,
        confidence: Math.min(rawAssessment.confidence, 0.45),
        provenance: { ...rawAssessment.provenance, status: "STALE" }
      };
    }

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
