import type {
  Journey,
  JourneyLeg,
  RecoveryOption,
  RiskAssessment
} from "@winterhacks/shared/contracts";

/**
 * Replaceable integration port for Developer 2's Risk Intelligence Engine.
 * When the real engine package is ready, implement this interface in a single
 * adapter file and swap it inside `src/container.ts` — no handler or service changes needed.
 */
export interface RiskEnginePort {
  readonly engineKind: "mock-adapter" | "external";
  assessJourney(journey: Journey): Promise<RiskAssessment>;
  rankRecoveryOptions(
    journey: Journey,
    assessment: RiskAssessment,
    candidateLegs: JourneyLeg[], transferId?: string
  ): Promise<RecoveryOption[]>;
}
