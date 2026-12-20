import type {
  DataProvenance,
  DataStatus,
  Journey,
  JourneyLeg,
  RecoveryOption,
  RiskAssessment,
  RiskLevel
} from "@winterhacks/shared/contracts";
import type { RiskEnginePort } from "./port.js";

const RISK_ORDER: Record<RiskLevel, number> = {
  LOW: 0,
  MEDIUM: 1,
  HIGH: 2,
  CRITICAL: 3
};

function maxRisk(a: RiskLevel, b: RiskLevel): RiskLevel {
  return RISK_ORDER[a] >= RISK_ORDER[b] ? a : b;
}

function classifyBuffer(
  effectiveBufferMinutes: number | null,
  minRequiredMinutes: number,
  status: DataStatus
): { riskLevel: RiskLevel; missProbability: number; reason: string } {
  if (status === "MISSING" || effectiveBufferMinutes === null) {
    return {
      riskLevel: "HIGH",
      missProbability: 0.5,
      reason: "Arrival telemetry is MISSING; cannot verify connection safely. (mock-adapter)"
    };
  }

  const safetyMargin = effectiveBufferMinutes - minRequiredMinutes;
  const stalePrefix =
    status === "STALE" ? "Data is STALE; treat assessment cautiously. " : "";

  if (effectiveBufferMinutes < 0) {
    return {
      riskLevel: "CRITICAL",
      missProbability: 0.95,
      reason: `${stalePrefix}Predicted arrival exceeds connecting departure (${effectiveBufferMinutes} min buffer). (mock-adapter)`
    };
  }
  if (safetyMargin < 0) {
    return {
      riskLevel: "HIGH",
      missProbability: 0.72,
      reason: `${stalePrefix}Effective buffer (${effectiveBufferMinutes} min) is below required transfer time (${minRequiredMinutes} min). (mock-adapter)`
    };
  }
  if (safetyMargin < 10) {
    return {
      riskLevel: "MEDIUM",
      missProbability: 0.35,
      reason: `${stalePrefix}Tight buffer of ${effectiveBufferMinutes} min (${safetyMargin} min above minimum). (mock-adapter)`
    };
  }
  if (status === "STALE") {
    return {
      riskLevel: "MEDIUM",
      missProbability: 0.3,
      reason: `${stalePrefix}Buffer appears to be ${effectiveBufferMinutes} min based on outdated telemetry. (mock-adapter)`
    };
  }

  return {
    riskLevel: "LOW",
    missProbability: 0.08,
    reason: `Healthy buffer of ${effectiveBufferMinutes} min (${safetyMargin} min above minimum). (mock-adapter)`
  };
}

function worstStatus(legs: JourneyLeg[]): DataStatus {
  if (legs.some((l) => l.provenance.status === "MISSING")) return "MISSING";
  if (legs.some((l) => l.provenance.status === "STALE")) return "STALE";
  if (legs.some((l) => l.provenance.status === "SIMULATED")) return "SIMULATED";
  return "LIVE";
}

function aggregateProvenance(legs: JourneyLeg[], nowIso: string): DataProvenance {
  const status = worstStatus(legs);
  const isSimulated = legs.some((l) => l.provenance.isSimulated);
  const latestSourceTs = legs
    .map((l) => l.provenance.sourceTimestamp ?? null)
    .filter((ts): ts is string => Boolean(ts))
    .sort()
    .at(-1) ?? null;

  return {
    source: "mock-risk-engine-adapter",
    status,
    isSimulated,
    fetchedAt: nowIso,
    sourceTimestamp: latestSourceTs,
    note: isSimulated
      ? "MOCK ADAPTER assessment using SIMULATED data. Replace with Developer 2 risk engine when available."
      : "MOCK ADAPTER assessment. Replace with Developer 2 risk engine when available."
  };
}

/**
 * Clearly isolated MOCK adapter for the Risk Engine.
 * Do NOT add complex risk/ML algorithms here — Developer 2 owns the real engine.
 */
export class MockRiskEngineAdapter implements RiskEnginePort {
  public readonly engineKind = "mock-adapter" as const;

  constructor(private readonly now: () => Date = () => new Date()) {}

  async assessJourney(journey: Journey): Promise<RiskAssessment> {
    const assessedAt = this.now().toISOString();
    const legMap = new Map(journey.legs.map((leg) => [leg.legId, leg]));

    let overallRisk: RiskLevel = "LOW";
    const transferRisks = journey.transfers.map((transfer) => {
      const fromLeg = legMap.get(transfer.fromLegId);
      const toLeg = legMap.get(transfer.toLegId);
      const legStatus: DataStatus = fromLeg && toLeg
        ? worstStatus([fromLeg, toLeg])
        : "MISSING";

      let effectiveBufferMinutes: number | null = null;
      if (fromLeg?.expectedArrival && toLeg) {
        const nextDeparture = toLeg.expectedDeparture ?? toLeg.scheduledDeparture;
        effectiveBufferMinutes = Math.round(
          (Date.parse(nextDeparture) - Date.parse(fromLeg.expectedArrival)) / 60_000
        );
      }

      const evaluated = classifyBuffer(
        effectiveBufferMinutes,
        transfer.minimumRequiredMinutes,
        legStatus
      );
      overallRisk = maxRisk(overallRisk, evaluated.riskLevel);

      return {
        transferId: transfer.transferId,
        riskLevel: evaluated.riskLevel,
        missProbability: evaluated.missProbability,
        reason: evaluated.reason
      };
    });

    const overallStatus = worstStatus(journey.legs);
    if (journey.legs.length > 1 && journey.transfers.length < journey.legs.length - 1) {
      overallRisk = maxRisk(overallRisk, "HIGH");
    }
    if (journey.transfers.length === 0) {
      if (overallStatus === "MISSING") overallRisk = maxRisk(overallRisk, "HIGH");
      else if (overallStatus === "STALE") overallRisk = maxRisk(overallRisk, "MEDIUM");
    }

    const confidence =
      overallStatus === "MISSING"
        ? 0.2
        : overallStatus === "STALE"
          ? 0.45
          : overallStatus === "SIMULATED"
            ? 0.75
            : 0.9;

    return {
      journeyId: journey.journeyId,
      overallRisk,
      confidence,
      transferRisks,
      provenance: aggregateProvenance(journey.legs, assessedAt),
      assessedAt
    };
  }

  async rankRecoveryOptions(
    journey: Journey,
    _assessment: RiskAssessment,
    candidateLegs: JourneyLeg[]
  ): Promise<RecoveryOption[]> {
    const finalLeg = journey.legs[journey.legs.length - 1];
    const baselineArrivalMs = finalLeg
      ? Date.parse(finalLeg.scheduledArrival)
      : Date.now();
    const earliestDepartureMs = finalLeg
      ? Date.parse(finalLeg.scheduledDeparture)
      : baselineArrivalMs;

    return candidateLegs
      .map((leg, index) => {
        const estArrival = leg.expectedArrival ?? leg.scheduledArrival;
        const estDeparture = leg.expectedDeparture ?? leg.scheduledDeparture;
        const extraWaitMinutes = Math.max(
          0,
          Math.round((Date.parse(estDeparture) - earliestDepartureMs) / 60_000)
        );
        const riskLevel: RiskLevel =
          leg.provenance.status === "MISSING"
            ? "HIGH"
            : leg.provenance.status === "STALE"
              ? "MEDIUM"
              : (leg.delayMinutes ?? 0) >= 20
                ? "HIGH"
                : (leg.delayMinutes ?? 0) >= 10
                  ? "MEDIUM"
                  : "LOW";

        return {
          optionId: `${journey.journeyId}-rec-${index + 1}`,
          journeyId: journey.journeyId,
          summary: `${leg.trainName ?? leg.trainNumber} (${leg.originStation} -> ${leg.destinationStation}) [Verify with official operator]`,
          estimatedArrival: estArrival,
          extraWaitMinutes,
          riskLevel,
          legs: [leg]
        };
      })
      .sort((a, b) => Date.parse(a.estimatedArrival) - Date.parse(b.estimatedArrival));
  }
}
