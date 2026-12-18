import type {
  DataProvenance,
  DataStatus,
  ISOTimestamp,
} from '../../shared/src/contracts.ts';
import { diffMinutes, parseIsoTimestampMs } from './time.ts';

/**
 * Default freshness thresholds (aligned with `.env.example` `STALE_DATA_THRESHOLD_MINUTES=10`).
 */
export const DEFAULT_PROVENANCE_FRESHNESS_THRESHOLDS = {
  freshMaxAgeMinutes: 5,
  staleThresholdMinutes: 10,
  maxFutureSkewMinutes: 1,
} as const;

export type FreshnessBand = 'FRESH' | 'AGING' | 'STALE' | 'UNKNOWN';

export interface EvaluateProvenanceOptions {
  /** Evaluation timestamp (ISO-8601). Defaults to `provenance.fetchedAt`. */
  evaluatedAt?: ISOTimestamp;
  /** Maximum minutes before data becomes STALE. Default: 10. */
  staleThresholdMinutes?: number;
  /** Maximum minutes considered FRESH. Default: 5. */
  freshMaxAgeMinutes?: number;
  /** Maximum allowed clock skew for future source timestamps. Default: 1. */
  maxFutureSkewMinutes?: number;
}

export interface ProvenanceFreshnessResult {
  /** Effective data status after freshness and consistency checks. */
  effectiveStatus: DataStatus;
  /** Granular freshness classification. */
  freshnessBand: FreshnessBand;
  /** True when age exceeds threshold or status is STALE. */
  isStale: boolean;
  /** True when provenance is missing, status is MISSING, or required timestamps are invalid. */
  isMissing: boolean;
  /** True when data originates from a simulator. */
  isSimulated: boolean;
  /** True only when data is neither stale, missing, nor contradictory. */
  isTrusted: boolean;
  /** Computed data age in minutes (null if unavailable). */
  ageMinutes: number | null;
  /** Timestamp used as evaluation reference. */
  evaluatedAt: ISOTimestamp;
  /** Deterministic data-quality confidence score in [0, 1]. */
  confidenceScore: number;
  /** Unknowns discovered while verifying provenance. */
  unknownFactors: string[];
  /** Human-readable explanation of the freshness state. */
  reason: string;
}

function roundTwo(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Evaluates a canonical `DataProvenance` object from `@winterhacks/shared`
 * for freshness, missingness, simulated-origin integrity, and clock skew.
 *
 * @param provenance - Shared `DataProvenance` metadata (or null/undefined).
 * @param options - Optional evaluation time and threshold overrides.
 * @returns Structured `ProvenanceFreshnessResult`.
 */
export function evaluateProvenanceFreshness(
  provenance: DataProvenance | null | undefined,
  options?: EvaluateProvenanceOptions,
): ProvenanceFreshnessResult {
  const freshMaxAgeMinutes =
    options?.freshMaxAgeMinutes ?? DEFAULT_PROVENANCE_FRESHNESS_THRESHOLDS.freshMaxAgeMinutes;
  const staleThresholdMinutes =
    options?.staleThresholdMinutes ??
    DEFAULT_PROVENANCE_FRESHNESS_THRESHOLDS.staleThresholdMinutes;
  const maxFutureSkewMinutes =
    options?.maxFutureSkewMinutes ??
    DEFAULT_PROVENANCE_FRESHNESS_THRESHOLDS.maxFutureSkewMinutes;

  if (!provenance) {
    return {
      effectiveStatus: 'MISSING',
      freshnessBand: 'UNKNOWN',
      isStale: false,
      isMissing: true,
      isSimulated: false,
      isTrusted: false,
      ageMinutes: null,
      evaluatedAt: options?.evaluatedAt ?? '',
      confidenceScore: 0.1,
      unknownFactors: ['No DataProvenance record provided.'],
      reason: 'Data provenance is missing.',
    };
  }

  const unknownFactors: string[] = [];
  const evaluatedAt = options?.evaluatedAt ?? provenance.fetchedAt;

  // Enforce strict separation between simulated and live data.
  if (provenance.isSimulated && provenance.status === 'LIVE') {
    return {
      effectiveStatus: 'SIMULATED',
      freshnessBand: 'UNKNOWN',
      isStale: false,
      isMissing: false,
      isSimulated: true,
      isTrusted: false,
      ageMinutes: null,
      evaluatedAt,
      confidenceScore: 0.15,
      unknownFactors: [
        'Contradictory provenance: isSimulated is true while status claims LIVE.',
      ],
      reason: 'Simulated data cannot be marked as LIVE.',
    };
  }

  if (provenance.status === 'MISSING') {
    return {
      effectiveStatus: 'MISSING',
      freshnessBand: 'UNKNOWN',
      isStale: false,
      isMissing: true,
      isSimulated: provenance.isSimulated,
      isTrusted: false,
      ageMinutes: null,
      evaluatedAt,
      confidenceScore: 0.1,
      unknownFactors: ['Upstream feed reported status MISSING.'],
      reason: 'Train status feed is missing.',
    };
  }

  const evaluatedMs = parseIsoTimestampMs(evaluatedAt);
  const fetchedMs = parseIsoTimestampMs(provenance.fetchedAt);
  if (evaluatedMs === null || fetchedMs === null) {
    return {
      effectiveStatus: 'MISSING',
      freshnessBand: 'UNKNOWN',
      isStale: false,
      isMissing: true,
      isSimulated: provenance.isSimulated,
      isTrusted: false,
      ageMinutes: null,
      evaluatedAt,
      confidenceScore: 0.1,
      unknownFactors: ['Provenance fetchedAt or evaluatedAt timestamp is missing or malformed.'],
      reason: 'Observation timestamp is missing or invalid ISO-8601.',
    };
  }

  const hasSourceTimestamp =
    provenance.sourceTimestamp !== undefined && provenance.sourceTimestamp !== null;
  const referenceTimestamp = hasSourceTimestamp
    ? provenance.sourceTimestamp!
    : provenance.fetchedAt;

  if (!hasSourceTimestamp) {
    unknownFactors.push(
      'Upstream sourceTimestamp omitted; freshness measured from fetchedAt.',
    );
  }

  const rawAge = diffMinutes(evaluatedAt, referenceTimestamp);
  if (rawAge === null) {
    return {
      effectiveStatus: 'MISSING',
      freshnessBand: 'UNKNOWN',
      isStale: false,
      isMissing: true,
      isSimulated: provenance.isSimulated,
      isTrusted: false,
      ageMinutes: null,
      evaluatedAt,
      confidenceScore: 0.15,
      unknownFactors: ['Upstream sourceTimestamp is malformed ISO-8601.'],
      reason: 'Upstream sourceTimestamp is invalid ISO-8601.',
    };
  }

  if (rawAge < -maxFutureSkewMinutes) {
    return {
      effectiveStatus: 'STALE',
      freshnessBand: 'UNKNOWN',
      isStale: true,
      isMissing: false,
      isSimulated: provenance.isSimulated,
      isTrusted: false,
      ageMinutes: null,
      evaluatedAt,
      confidenceScore: 0.2,
      unknownFactors: [
        `Upstream timestamp is ${roundTwo(Math.abs(rawAge))} min ahead of evaluation time.`,
      ],
      reason: `Timestamp exceeds allowed ${maxFutureSkewMinutes} min future clock skew.`,
    };
  }

  const ageMinutes = rawAge < 0 ? 0 : roundTwo(rawAge);

  if (provenance.status === 'STALE' || ageMinutes > staleThresholdMinutes) {
    return {
      effectiveStatus: 'STALE',
      freshnessBand: 'STALE',
      isStale: true,
      isMissing: false,
      isSimulated: provenance.isSimulated,
      isTrusted: false,
      ageMinutes,
      evaluatedAt,
      confidenceScore: 0.2,
      unknownFactors: [
        ...unknownFactors,
        `Data age (${ageMinutes} min) exceeds stale threshold (${staleThresholdMinutes} min).`,
      ],
      reason: `Data is STALE (last updated ${ageMinutes} min ago; threshold ${staleThresholdMinutes} min).`,
    };
  }

  const effectiveStatus: DataStatus = provenance.isSimulated ? 'SIMULATED' : 'LIVE';

  if (ageMinutes > freshMaxAgeMinutes) {
    return {
      effectiveStatus,
      freshnessBand: 'AGING',
      isStale: false,
      isMissing: false,
      isSimulated: provenance.isSimulated,
      isTrusted: true,
      ageMinutes,
      evaluatedAt,
      confidenceScore: hasSourceTimestamp ? 0.65 : 0.55,
      unknownFactors,
      reason: `Data is AGING (${ageMinutes} min old; within ${staleThresholdMinutes} min limit).`,
    };
  }

  return {
    effectiveStatus,
    freshnessBand: 'FRESH',
    isStale: false,
    isMissing: false,
    isSimulated: provenance.isSimulated,
    isTrusted: true,
    ageMinutes,
    evaluatedAt,
    confidenceScore: provenance.isSimulated
      ? hasSourceTimestamp
        ? 0.85
        : 0.75
      : hasSourceTimestamp
        ? 0.92
        : 0.8,
    unknownFactors,
    reason: `Data is FRESH (${ageMinutes} min old).`,
  };
}
