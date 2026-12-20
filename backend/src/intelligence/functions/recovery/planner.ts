import type {
  DataStatus,
  ISOTimestamp,
  Journey,
  JourneyLeg,
  RecoveryOption,
  RiskLevel,
} from '@winterhacks/shared/contracts';
import { evaluateProvenanceFreshness } from '../../shared/provenance.js';
import { diffMinutes, parseIsoTimestampMs } from '../../shared/time.js';
import {
  assessJourneyConnections,
  type JourneyConnectionEvaluation,
  type TransferConnectionEvaluation,
} from '../risk-engine/assessment.js';
import { calculateConnectionBuffer } from '../risk-engine/buffer.js';
import {
  classifyConnectionBuffer,
  toContractRiskLevel,
  type ConnectionStatus,
} from '../risk-engine/classification.js';

export const OPERATOR_VERIFICATION_NOTICE =
  'Recommendation only — no ticket is booked or reserved. Verify real-time platform, seat availability, and fare rules with the official rail operator.';

export type CandidateFeasibility = 'FEASIBLE' | 'TIGHT' | 'UNCERTAIN' | 'INFEASIBLE';

export interface RecoveryPlannerOptions {
  /** Override minimum transfer time (minutes) required at the transfer station. */
  transferStationMinimumMinutes?: number;
  /** Connection statuses that trigger recovery search. Default: HIGH_RISK, MISSED, UNKNOWN. */
  triggerStatuses?: ConnectionStatus[];
  /** Include recovery options even if the original connection is SAFE/WATCH. */
  includeEvenWhenSafe?: boolean;
  /** Evaluation timestamp override (ISO-8601). */
  evaluatedAt?: ISOTimestamp;
  /** Stale data threshold in minutes. Default: 10. */
  staleThresholdMinutes?: number;
  /** Optional additional reachable origin stations (e.g. nearby stations). */
  reachableOriginStations?: string[];
  /** Optional maximum number of ranked options to return. */
  maxOptions?: number;
}

export interface PlanRecoveryInput {
  journey: Journey;
  /** Candidate alternative leg chains (1 leg = direct, 2+ legs = multi-transfer). */
  candidateLegs: JourneyLeg[][];
  /** Optional precomputed journey evaluation; computed automatically if omitted. */
  evaluation?: JourneyConnectionEvaluation;
  options?: RecoveryPlannerOptions;
}

export interface RecoveryExplanation {
  summary: string;
  reasons: string[];
  rankingFactors: string[];
  operatorVerificationNotice: string;
}

export interface EvaluatedRecoveryOption {
  optionId: string;
  rank: number;
  feasibility: CandidateFeasibility;
  catchBufferMinutes: number | null;
  stationWaitMinutes: number | null;
  additionalWaitMinutes: number;
  arrivalDeltaMinutes: number | null;
  transfersCount: number;
  estimatedArrival: ISOTimestamp;
  confidence: number;
  dataStatus: DataStatus;
  isSimulated: boolean;
  riskLevel: RiskLevel;
  explanation: RecoveryExplanation;
  /** Exact `@winterhacks/shared` `RecoveryOption` contract payload. */
  contractOption: RecoveryOption;
}

export interface RejectedRecoveryCandidate {
  trainNumbers: string[];
  reason: string;
  catchBufferMinutes: number | null;
}

export interface RecoveryPlanResult {
  journeyId: string;
  recoveryNeeded: boolean;
  impactedTransferId: string | null;
  impactedStationCode: string | null;
  impactedStatus: ConnectionStatus;
  options: EvaluatedRecoveryOption[];
  contractOptions: RecoveryOption[];
  rejectedCandidates: RejectedRecoveryCandidate[];
  evaluatedAt: ISOTimestamp;
}

const DEFAULT_TRIGGER_STATUSES: ReadonlySet<ConnectionStatus> = new Set([
  'HIGH_RISK',
  'MISSED',
  'UNKNOWN',
]);

const FEASIBILITY_RANK: Record<Exclude<CandidateFeasibility, 'INFEASIBLE'>, number> = {
  FEASIBLE: 0,
  TIGHT: 1,
  UNCERTAIN: 2,
};

function resolveConservativeDeparture(leg: JourneyLeg): ISOTimestamp | null {
  const schedMs = parseIsoTimestampMs(leg.scheduledDeparture);
  if (schedMs === null) {
    return null;
  }
  if (leg.expectedDeparture !== null) {
    const expMs = parseIsoTimestampMs(leg.expectedDeparture);
    if (expMs !== null) {
      // Conservative: if expected is earlier than scheduled, use expected; otherwise scheduled
      // or expected when delayed (for alternative boarding, scheduled is the safe cutoff unless
      // expected is earlier). Using min(sched, exp) avoids assuming an alternative waits for you.
      return expMs < schedMs ? leg.expectedDeparture : leg.scheduledDeparture;
    }
  }
  return leg.scheduledDeparture;
}

function resolveCandidateArrival(leg: JourneyLeg): ISOTimestamp | null {
  if (leg.expectedArrival !== null && parseIsoTimestampMs(leg.expectedArrival) !== null) {
    return leg.expectedArrival;
  }
  if (parseIsoTimestampMs(leg.scheduledArrival) !== null) {
    return leg.scheduledArrival;
  }
  return null;
}

function findImpactedTransfer(
  evaluation: JourneyConnectionEvaluation,
  triggerStatuses: ReadonlySet<ConnectionStatus>,
  includeEvenWhenSafe: boolean,
): TransferConnectionEvaluation | null {
  const triggered = evaluation.transferEvaluations.find((ev) =>
    triggerStatuses.has(ev.connectionStatus),
  );
  if (triggered) {
    return triggered;
  }
  if (includeEvenWhenSafe && evaluation.transferEvaluations.length > 0) {
    return evaluation.transferEvaluations[0] ?? null;
  }
  return null;
}

function validateLegChainConnectivity(chain: JourneyLeg[]): boolean {
  if (chain.length === 0) {
    return false;
  }
  for (let i = 0; i < chain.length - 1; i += 1) {
    if (
      chain[i]!.destinationStation.trim().toUpperCase() !==
      chain[i + 1]!.originStation.trim().toUpperCase()
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Discovers, validates, calculates waiting times for, ranks, and explains alternative
 * recovery journeys from an impacted transfer station (or reachable nearby station)
 * to the passenger's final destination.
 *
 * Ranks feasible options by:
 * 1. Feasibility (`FEASIBLE` > `TIGHT` > `UNCERTAIN`)
 * 2. Final destination arrival time (earliest first)
 * 3. Number of transfers (fewest first)
 * 4. Station waiting time (shortest first)
 * 5. Data freshness & confidence (highest first)
 *
 * @param input - Current `Journey`, candidate alternative leg chains, and optional settings.
 * @returns Ranked `RecoveryPlanResult` including `@winterhacks/shared` `RecoveryOption[]`.
 */
export function planRecoveryOptions(input: PlanRecoveryInput): RecoveryPlanResult {
  const { journey, candidateLegs, options } = input;
  const evaluation =
    input.evaluation ??
    assessJourneyConnections({
      journey,
      evaluatedAt: options?.evaluatedAt,
      staleThresholdMinutes: options?.staleThresholdMinutes,
    });

  const evaluatedAt = options?.evaluatedAt ?? evaluation.assessedAt;
  const triggerSet = options?.triggerStatuses
    ? new Set(options.triggerStatuses)
    : DEFAULT_TRIGGER_STATUSES;
  const includeEvenWhenSafe = options?.includeEvenWhenSafe ?? false;

  const impacted = findImpactedTransfer(evaluation, triggerSet, includeEvenWhenSafe);
  if (!impacted) {
    return {
      journeyId: journey.journeyId,
      recoveryNeeded: false,
      impactedTransferId: null,
      impactedStationCode: null,
      impactedStatus: evaluation.overallStatus,
      options: [],
      contractOptions: [],
      rejectedCandidates: [],
      evaluatedAt,
    };
  }

  const legsById = new Map<string, JourneyLeg>(journey.legs.map((l) => [l.legId, l]));
  const transfersById = new Map(journey.transfers.map((t) => [t.transferId, t]));

  const incomingLeg = legsById.get(impacted.fromLegId);
  const impactedTransfer = transfersById.get(impacted.transferId);
  const originalFinalLeg = journey.legs[journey.legs.length - 1];

  if (!incomingLeg || !impactedTransfer || !originalFinalLeg) {
    return {
      journeyId: journey.journeyId,
      recoveryNeeded: true,
      impactedTransferId: impacted.transferId,
      impactedStationCode: impacted.stationCode,
      impactedStatus: impacted.connectionStatus,
      options: [],
      contractOptions: [],
      rejectedCandidates: [],
      evaluatedAt,
    };
  }

  const transferMinutes =
    options?.transferStationMinimumMinutes ??
    impacted.transferResolution.effectiveTransferMinutes ??
    impactedTransfer.minimumRequiredMinutes;

  const finalDestination = originalFinalLeg.destinationStation.trim().toUpperCase();
  const allowedOrigins = new Set<string>([
    impacted.stationCode.trim().toUpperCase(),
    ...(options?.reachableOriginStations ?? []).map((s) => s.trim().toUpperCase()),
  ]);

  const incomingArrivalKnown = impacted.predictedArrivalAt !== null;
  const effectiveIncomingArrival =
    impacted.predictedArrivalAt ??
    incomingLeg.expectedArrival ??
    incomingLeg.scheduledArrival;

  const originalScheduledWait = diffMinutes(
    impacted.connectingDepartureAt,
    incomingLeg.scheduledArrival,
  );
  const originalFinalArrival =
    originalFinalLeg.expectedArrival ?? originalFinalLeg.scheduledArrival;

  const evaluatedCandidates: Array<
    Omit<EvaluatedRecoveryOption, 'rank'> & { sortArrivalMs: number }
  > = [];
  const rejectedCandidates: RejectedRecoveryCandidate[] = [];

  for (let idx = 0; idx < candidateLegs.length; idx += 1) {
    const chain = candidateLegs[idx] ?? [];
    const trainNumbers = chain.map((l) => l.trainNumber);

    if (!validateLegChainConnectivity(chain)) {
      rejectedCandidates.push({
        trainNumbers,
        reason: 'Candidate leg chain is empty or stations are disconnected.',
        catchBufferMinutes: null,
      });
      continue;
    }

    const firstLeg = chain[0]!;
    const lastLeg = chain[chain.length - 1]!;

    if (!allowedOrigins.has(firstLeg.originStation.trim().toUpperCase())) {
      rejectedCandidates.push({
        trainNumbers,
        reason: `Candidate departs from ${firstLeg.originStation}, which is not reachable from ${impacted.stationCode}.`,
        catchBufferMinutes: null,
      });
      continue;
    }

    if (lastLeg.destinationStation.trim().toUpperCase() !== finalDestination) {
      rejectedCandidates.push({
        trainNumbers,
        reason: `Candidate arrives at ${lastLeg.destinationStation}, not final destination ${finalDestination}.`,
        catchBufferMinutes: null,
      });
      continue;
    }

    const catchDeparture = resolveConservativeDeparture(firstLeg);
    const catchBuffer = calculateConnectionBuffer({
      connectingDeparture: catchDeparture,
      predictedArrival: effectiveIncomingArrival,
      estimatedTransferMinutes: transferMinutes,
    });

    if (!catchBuffer.isValid || catchBuffer.remainingBufferMinutes === null) {
      rejectedCandidates.push({
        trainNumbers,
        reason: catchBuffer.invalidReason ?? 'Candidate departure or arrival timestamp is invalid.',
        catchBufferMinutes: null,
      });
      continue;
    }

    if (catchBuffer.remainingBufferMinutes < 0) {
      rejectedCandidates.push({
        trainNumbers,
        reason: `Insufficient transfer margin at ${firstLeg.originStation} (${catchBuffer.remainingBufferMinutes} min buffer after ${transferMinutes} min transfer).`,
        catchBufferMinutes: catchBuffer.remainingBufferMinutes,
      });
      continue;
    }

    // Check internal multi-leg hops if chain has > 1 leg.
    let internalTransferFailed = false;
    let minInternalBuffer = catchBuffer.remainingBufferMinutes;
    for (let h = 0; h < chain.length - 1; h += 1) {
      const legA = chain[h]!;
      const legB = chain[h + 1]!;
      const legAArrival = resolveCandidateArrival(legA);
      const legBDeparture = resolveConservativeDeparture(legB);
      const hopBuffer = calculateConnectionBuffer({
        connectingDeparture: legBDeparture,
        predictedArrival: legAArrival,
        estimatedTransferMinutes: transferMinutes,
      });
      if (!hopBuffer.isValid || hopBuffer.remainingBufferMinutes === null || hopBuffer.remainingBufferMinutes < 0) {
        rejectedCandidates.push({
          trainNumbers,
          reason: `Internal transfer from ${legA.trainNumber} to ${legB.trainNumber} at ${legA.destinationStation} is infeasible.`,
          catchBufferMinutes: hopBuffer.remainingBufferMinutes,
        });
        internalTransferFailed = true;
        break;
      }
      if (hopBuffer.remainingBufferMinutes < minInternalBuffer) {
        minInternalBuffer = hopBuffer.remainingBufferMinutes;
      }
    }
    if (internalTransferFailed) {
      continue;
    }

    const finalArrival = resolveCandidateArrival(lastLeg);
    const finalArrivalMs = parseIsoTimestampMs(finalArrival);
    if (!finalArrival || finalArrivalMs === null) {
      rejectedCandidates.push({
        trainNumbers,
        reason: 'Candidate final arrival timestamp is missing or malformed.',
        catchBufferMinutes: catchBuffer.remainingBufferMinutes,
      });
      continue;
    }

    // Evaluate provenance freshness across all legs in the candidate chain.
    const legFreshnesses = chain.map((l) =>
      evaluateProvenanceFreshness(l.provenance, {
        evaluatedAt,
        staleThresholdMinutes: options?.staleThresholdMinutes,
      }),
    );
    const isSimulated =
      evaluation.isSimulated || legFreshnesses.some((f) => f.isSimulated);
    const hasUntrustedFreshness =
      !incomingArrivalKnown || legFreshnesses.some((f) => !f.isTrusted);

    let minConfidence = legFreshnesses.reduce(
      (min, f) => Math.min(min, f.confidenceScore),
      1,
    );
    if (!incomingArrivalKnown) {
      minConfidence = Math.min(minConfidence, 0.3);
    }

    const isTight = minInternalBuffer < 5;
    const feasibility: Exclude<CandidateFeasibility, 'INFEASIBLE'> = hasUntrustedFreshness
      ? 'UNCERTAIN'
      : isTight
        ? 'TIGHT'
        : 'FEASIBLE';

    const dataStatus: DataStatus = isSimulated
      ? 'SIMULATED'
      : legFreshnesses.some((f) => f.effectiveStatus === 'MISSING')
        ? 'MISSING'
        : legFreshnesses.some((f) => f.effectiveStatus === 'STALE')
          ? 'STALE'
          : 'LIVE';

    const stationWaitRaw = diffMinutes(catchDeparture!, effectiveIncomingArrival);
    const stationWaitMinutes =
      stationWaitRaw !== null ? Math.max(0, Math.floor(stationWaitRaw)) : 0;

    const additionalWaitMinutes =
      originalScheduledWait !== null
        ? Math.max(0, stationWaitMinutes - Math.floor(originalScheduledWait))
        : stationWaitMinutes;

    const arrivalDeltaRaw = diffMinutes(finalArrival, originalFinalArrival);
    const arrivalDeltaMinutes =
      arrivalDeltaRaw !== null ? Math.round(arrivalDeltaRaw) : null;

    const transfersCount = chain.length - 1;
    const candidateStatus: ConnectionStatus = hasUntrustedFreshness
      ? 'UNKNOWN'
      : classifyConnectionBuffer(minInternalBuffer);
    const riskLevel: RiskLevel = toContractRiskLevel(candidateStatus);

    const trainSummary = chain
      .map((l) => `${l.trainNumber}${l.trainName ? ` (${l.trainName})` : ''}`)
      .join(' → ');

    const reasons: string[] = [
      `Departs ${firstLeg.originStation} at ${catchDeparture} with +${catchBuffer.remainingBufferMinutes} min catch buffer after ${transferMinutes} min transfer.`,
      `Station wait time: ${stationWaitMinutes} min (${additionalWaitMinutes} min additional wait beyond original schedule).`,
      `Arrives at ${lastLeg.destinationStation} at ${finalArrival}${arrivalDeltaMinutes !== null ? ` (${arrivalDeltaMinutes >= 0 ? `+${arrivalDeltaMinutes}` : arrivalDeltaMinutes} min vs original arrival)` : ''}.`,
    ];

    if (!incomingArrivalKnown) {
      reasons.push(
        'Incoming arrival prediction is missing/stale; feasibility uses scheduled arrival as baseline and requires live confirmation.',
      );
    }
    if (legFreshnesses.some((f) => !f.isTrusted)) {
      reasons.push(
        'Candidate service schedule relies on stale or missing provenance and should be verified.',
      );
    }

    const rankingFactors: string[] = [
      `Feasibility: ${feasibility}`,
      `Final arrival: ${finalArrival}`,
      `Transfers: ${transfersCount}`,
      `Station wait: ${stationWaitMinutes} min`,
      `Data confidence: ${Math.round(minConfidence * 100)}% (${dataStatus})`,
    ];

    const summaryPrefix = isSimulated ? '[SIMULATED] ' : '';
    const summary = `${summaryPrefix}${trainSummary} — ${feasibility.toLowerCase()} option arriving ${finalArrival} (${transfersCount} transfer${transfersCount === 1 ? '' : 's'}, +${additionalWaitMinutes} min extra wait).`;

    const optionId = `rec-${journey.journeyId}-${chain.map((l) => l.trainNumber).join('-')}`;
    const confidenceRounded = Math.round(minConfidence * 100) / 100;

    const contractOption: RecoveryOption = {
      optionId,
      journeyId: journey.journeyId,
      summary,
      estimatedArrival: finalArrival,
      extraWaitMinutes: additionalWaitMinutes,
      riskLevel,
      legs: chain,
    };

    evaluatedCandidates.push({
      optionId,
      feasibility,
      catchBufferMinutes: catchBuffer.remainingBufferMinutes,
      stationWaitMinutes,
      additionalWaitMinutes,
      arrivalDeltaMinutes,
      transfersCount,
      estimatedArrival: finalArrival,
      confidence: confidenceRounded,
      dataStatus,
      isSimulated,
      riskLevel,
      explanation: {
        summary,
        reasons,
        rankingFactors,
        operatorVerificationNotice: OPERATOR_VERIFICATION_NOTICE,
      },
      contractOption,
      sortArrivalMs: finalArrivalMs,
    });
  }

  // Deterministic multi-criteria sort per ARCHITECTURE.md section 8
  evaluatedCandidates.sort((a, b) => {
    const feasDiff =
      FEASIBILITY_RANK[a.feasibility as Exclude<CandidateFeasibility, 'INFEASIBLE'>] -
      FEASIBILITY_RANK[b.feasibility as Exclude<CandidateFeasibility, 'INFEASIBLE'>];
    if (feasDiff !== 0) return feasDiff;

    if (a.sortArrivalMs !== b.sortArrivalMs) {
      return a.sortArrivalMs - b.sortArrivalMs;
    }

    if (a.transfersCount !== b.transfersCount) {
      return a.transfersCount - b.transfersCount;
    }

    const waitA = a.stationWaitMinutes ?? Number.MAX_SAFE_INTEGER;
    const waitB = b.stationWaitMinutes ?? Number.MAX_SAFE_INTEGER;
    if (waitA !== waitB) {
      return waitA - waitB;
    }

    if (b.confidence !== a.confidence) {
      return b.confidence - a.confidence;
    }

    return a.optionId.localeCompare(b.optionId);
  });

  const limited =
    options?.maxOptions !== undefined && options.maxOptions >= 0
      ? evaluatedCandidates.slice(0, options.maxOptions)
      : evaluatedCandidates;

  const rankedOptions: EvaluatedRecoveryOption[] = limited.map((item, index) => {
    const { sortArrivalMs: _unused, ...rest } = item;
    return {
      ...rest,
      rank: index + 1,
    };
  });

  return {
    journeyId: journey.journeyId,
    recoveryNeeded: true,
    impactedTransferId: impacted.transferId,
    impactedStationCode: impacted.stationCode,
    impactedStatus: impacted.connectionStatus,
    options: rankedOptions,
    contractOptions: rankedOptions.map((o) => o.contractOption),
    rejectedCandidates,
    evaluatedAt,
  };
}
