import { diffMinutes, parseIsoTimestampMs } from './time.ts';
import type {
  ConfidenceLevel,
  DataDisplayState,
  DataFreshness,
  FreshnessStatus,
  FreshnessThresholds,
  TrainStatusSnapshot,
} from './types.ts';

/**
 * Default freshness thresholds matching `.env.example` (`STALE_DATA_THRESHOLD_MINUTES=10`).
 */
export const DEFAULT_FRESHNESS_THRESHOLDS: Readonly<FreshnessThresholds> = {
  freshMaxAgeMinutes: 5,
  staleThresholdMinutes: 10,
  maxFutureSkewMinutes: 1,
};

/**
 * Options for evaluating data freshness of a train snapshot.
 */
export interface EvaluateFreshnessOptions {
  /** Override evaluation reference time (ISO-8601). Defaults to `snapshot.observedAt`. */
  evaluatedAt?: string;
  /** Partial override of default freshness thresholds. */
  thresholds?: Partial<FreshnessThresholds>;
}

function roundToTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function resolveDisplayState(
  snapshot: Pick<TrainStatusSnapshot, 'currentStatus' | 'isSimulated'>,
  freshnessStatus: FreshnessStatus,
): DataDisplayState {
  if (snapshot.isSimulated) {
    return 'simulated';
  }
  if (freshnessStatus === 'unknown' || snapshot.currentStatus === 'unknown') {
    return 'unknown';
  }
  if (freshnessStatus === 'stale') {
    return 'stale';
  }
  if (snapshot.currentStatus === 'delayed' || snapshot.currentStatus === 'cancelled') {
    return 'delayed';
  }
  return 'live';
}

/**
 * Evaluates the freshness and trustworthiness of a train status snapshot.
 *
 * Missing or malformed `sourceUpdatedAt` / `evaluatedAt` timestamps, as well as
 * future timestamps beyond `maxFutureSkewMinutes`, resolve safely to `status: 'unknown'`
 * and `isStale: true` so untrusted data is never treated as fresh.
 *
 * @param snapshot - Normalized train status snapshot (or null/undefined if absent).
 * @param options - Optional evaluation reference timestamp and threshold overrides.
 * @returns Structured `DataFreshness` assessment.
 */
export function evaluateDataFreshness(
  snapshot:
    | Pick<
        TrainStatusSnapshot,
        'source' | 'sourceUpdatedAt' | 'observedAt' | 'currentStatus' | 'isSimulated'
      >
    | null
    | undefined,
  options?: EvaluateFreshnessOptions,
): DataFreshness {
  const thresholds: FreshnessThresholds = {
    freshMaxAgeMinutes:
      options?.thresholds?.freshMaxAgeMinutes ??
      DEFAULT_FRESHNESS_THRESHOLDS.freshMaxAgeMinutes,
    staleThresholdMinutes:
      options?.thresholds?.staleThresholdMinutes ??
      DEFAULT_FRESHNESS_THRESHOLDS.staleThresholdMinutes,
    maxFutureSkewMinutes:
      options?.thresholds?.maxFutureSkewMinutes ??
      DEFAULT_FRESHNESS_THRESHOLDS.maxFutureSkewMinutes,
  };

  if (!snapshot) {
    const fallbackEvalTime = options?.evaluatedAt ?? '';
    return {
      status: 'unknown',
      displayState: 'unknown',
      source: 'none',
      observedAt: fallbackEvalTime,
      evaluatedAt: fallbackEvalTime,
      ageMinutes: null,
      staleThresholdMinutes: thresholds.staleThresholdMinutes,
      isStale: true,
      isSimulated: false,
      reason: 'No train status snapshot is available.',
    };
  }

  const evaluatedAt = options?.evaluatedAt ?? snapshot.observedAt;
  const evaluatedAtMs = parseIsoTimestampMs(evaluatedAt);
  const observedAtMs = parseIsoTimestampMs(snapshot.observedAt);
  const sourceUpdatedAtMs = parseIsoTimestampMs(snapshot.sourceUpdatedAt);

  if (evaluatedAtMs === null || observedAtMs === null) {
    return {
      status: 'unknown',
      displayState: snapshot.isSimulated ? 'simulated' : 'unknown',
      source: snapshot.source || 'unknown',
      sourceUpdatedAt: snapshot.sourceUpdatedAt,
      observedAt: snapshot.observedAt,
      evaluatedAt,
      ageMinutes: null,
      staleThresholdMinutes: thresholds.staleThresholdMinutes,
      isStale: true,
      isSimulated: snapshot.isSimulated,
      reason: 'Observation or evaluation timestamp is missing or malformed.',
    };
  }

  if (sourceUpdatedAtMs === null) {
    return {
      status: 'unknown',
      displayState: snapshot.isSimulated ? 'simulated' : 'unknown',
      source: snapshot.source || 'unknown',
      sourceUpdatedAt: snapshot.sourceUpdatedAt,
      observedAt: snapshot.observedAt,
      evaluatedAt,
      ageMinutes: null,
      staleThresholdMinutes: thresholds.staleThresholdMinutes,
      isStale: true,
      isSimulated: snapshot.isSimulated,
      reason:
        'Upstream sourceUpdatedAt timestamp is missing or malformed; freshness cannot be verified.',
    };
  }

  const rawAgeMinutes = diffMinutes(evaluatedAt, snapshot.sourceUpdatedAt!);
  if (rawAgeMinutes === null) {
    return {
      status: 'unknown',
      displayState: snapshot.isSimulated ? 'simulated' : 'unknown',
      source: snapshot.source || 'unknown',
      sourceUpdatedAt: snapshot.sourceUpdatedAt,
      observedAt: snapshot.observedAt,
      evaluatedAt,
      ageMinutes: null,
      staleThresholdMinutes: thresholds.staleThresholdMinutes,
      isStale: true,
      isSimulated: snapshot.isSimulated,
      reason: 'Unable to calculate data age from timestamps.',
    };
  }

  if (rawAgeMinutes < -thresholds.maxFutureSkewMinutes) {
    return {
      status: 'unknown',
      displayState: snapshot.isSimulated ? 'simulated' : 'unknown',
      source: snapshot.source || 'unknown',
      sourceUpdatedAt: snapshot.sourceUpdatedAt,
      observedAt: snapshot.observedAt,
      evaluatedAt,
      ageMinutes: null,
      staleThresholdMinutes: thresholds.staleThresholdMinutes,
      isStale: true,
      isSimulated: snapshot.isSimulated,
      reason: `sourceUpdatedAt is ahead of evaluation time by ${roundToTwoDecimals(Math.abs(rawAgeMinutes))} minutes (exceeds ${thresholds.maxFutureSkewMinutes} min clock-skew limit).`,
    };
  }

  const ageMinutes = rawAgeMinutes < 0 ? 0 : roundToTwoDecimals(rawAgeMinutes);

  let status: FreshnessStatus;
  let isStale: boolean;
  let reason: string;

  if (ageMinutes > thresholds.staleThresholdMinutes) {
    status = 'stale';
    isStale = true;
    reason = `Data is stale: last updated ${ageMinutes} min ago (exceeds ${thresholds.staleThresholdMinutes} min threshold).`;
  } else if (ageMinutes > thresholds.freshMaxAgeMinutes) {
    status = 'aging';
    isStale = false;
    reason = `Data is aging: last updated ${ageMinutes} min ago (threshold ${thresholds.staleThresholdMinutes} min).`;
  } else {
    status = 'fresh';
    isStale = false;
    reason = `Data is fresh: last updated ${ageMinutes} min ago.`;
  }

  return {
    status,
    displayState: resolveDisplayState(snapshot, status),
    source: snapshot.source || 'unknown',
    sourceUpdatedAt: snapshot.sourceUpdatedAt,
    observedAt: snapshot.observedAt,
    evaluatedAt,
    ageMinutes,
    staleThresholdMinutes: thresholds.staleThresholdMinutes,
    isStale,
    isSimulated: snapshot.isSimulated,
    reason,
  };
}

/**
 * Degrades a snapshot's reported confidence level based on data freshness.
 * Stale or unknown freshness always caps confidence at `'low'`.
 * Aging freshness caps confidence at `'medium'`.
 *
 * @param baseConfidence - Confidence reported by the upstream provider.
 * @param freshness - Evaluated `DataFreshness` metadata.
 * @returns Adjusted `ConfidenceLevel`.
 */
export function degradeConfidenceByFreshness(
  baseConfidence: ConfidenceLevel,
  freshness: DataFreshness,
): ConfidenceLevel {
  if (freshness.status === 'stale' || freshness.status === 'unknown') {
    return 'low';
  }
  if (freshness.status === 'aging' && baseConfidence === 'high') {
    return 'medium';
  }
  return baseConfidence;
}

/**
 * Validates that simulated and live data origins are never conflated.
 * Throws an Error if a simulator-sourced snapshot has `isSimulated !== true`.
 *
 * @param snapshot - Train status snapshot to validate.
 * @throws Error if simulated source claims `isSimulated: false`.
 */
export function assertValidDataOrigin(snapshot: TrainStatusSnapshot): void {
  const normalizedSource = snapshot.source.trim().toLowerCase();
  const isSimulatorSource =
    normalizedSource.includes('simulator') || normalizedSource.includes('simulated');

  if (isSimulatorSource && !snapshot.isSimulated) {
    throw new Error(
      `Data integrity violation: snapshot from "${snapshot.source}" must set isSimulated: true.`,
    );
  }
}
