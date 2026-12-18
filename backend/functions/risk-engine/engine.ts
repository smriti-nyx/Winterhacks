import {
  DEFAULT_FRESHNESS_THRESHOLDS,
  assertValidDataOrigin,
  degradeConfidenceByFreshness,
  evaluateDataFreshness,
} from '../../shared/freshness.ts';
import { addMinutesIso, diffMinutes, parseIsoTimestampMs } from '../../shared/time.ts';
import type {
  ConfidenceLevel,
  DataFreshness,
  Journey,
  JourneyLeg,
  JourneyRiskSummary,
  RiskAssessment,
  RiskEngineConfig,
  RiskExplanation,
  RiskLabel,
  RiskLevel,
  RiskThresholds,
  TrainStatusSnapshot,
  Transfer,
  TransferCalculationConfig,
} from '../../shared/types.ts';
import {
  DEFAULT_TRANSFER_CONFIG,
  calculateScheduledConnectionMinutes,
  calculateTransferTime,
} from './transfer.ts';

/**
 * Default risk classification thresholds (ADR-004).
 */
export const DEFAULT_RISK_THRESHOLDS: Readonly<RiskThresholds> = {
  safeMinBufferMinutes: 20,
  watchMinBufferMinutes: 5,
  highMinBufferMinutes: 0,
};

/**
 * Default combined configuration for the Connection Risk Engine.
 */
export const DEFAULT_RISK_ENGINE_CONFIG: Readonly<RiskEngineConfig> = {
  thresholds: DEFAULT_RISK_THRESHOLDS,
  freshness: DEFAULT_FRESHNESS_THRESHOLDS,
  transfer: DEFAULT_TRANSFER_CONFIG,
  useConnectingTrainDelay: false,
};

/**
 * Partial configuration overrides accepted by risk-engine evaluation functions.
 */
export interface RiskEngineConfigOverrides {
  thresholds?: Partial<RiskThresholds>;
  freshness?: Partial<RiskEngineConfig['freshness']>;
  transfer?: Partial<TransferCalculationConfig>;
  useConnectingTrainDelay?: boolean;
}

/**
 * Input parameters for evaluating risk at a single transfer node.
 */
export interface EvaluateConnectionRiskInput {
  journeyId: string;
  incomingLeg: JourneyLeg;
  connectingLeg: JourneyLeg;
  transfer: Transfer;
  incomingSnapshot?: TrainStatusSnapshot | null;
  connectingSnapshot?: TrainStatusSnapshot | null;
  /** Reference evaluation timestamp (ISO-8601). Defaults to snapshot.observedAt or leg arrival. */
  evaluatedAt?: string;
  /** Optional deterministic assessment ID. */
  assessmentId?: string;
  /** Optional threshold/config overrides. */
  config?: RiskEngineConfigOverrides;
}

/**
 * Input parameters for evaluating risk across all transfers in a journey.
 */
export interface EvaluateJourneyRiskInput {
  journey: Journey;
  /** Map keyed by `${serviceDate}#${trainNumber}`, `trainNumber`, or `legId`. */
  snapshotsByKey: Record<string, TrainStatusSnapshot | undefined>;
  evaluatedAt?: string;
  config?: RiskEngineConfigOverrides;
}

const RISK_LABELS: Record<RiskLevel, RiskLabel> = {
  safe: 'SAFE',
  watch: 'WATCH',
  high: 'HIGH RISK',
  missed: 'MISSED',
  unknown: 'UNKNOWN',
};

const RISK_SEVERITY_RANK: Record<RiskLevel, number> = {
  missed: 4,
  high: 3,
  unknown: 2,
  watch: 1,
  safe: 0,
};

/**
 * Converts a canonical lowercase `RiskLevel` into its uppercase display label.
 *
 * @param riskLevel - Machine risk classification.
 * @returns Human-readable badge label (`SAFE`, `WATCH`, `HIGH RISK`, `MISSED`, `UNKNOWN`).
 */
export function formatRiskLabel(riskLevel: RiskLevel): RiskLabel {
  return RISK_LABELS[riskLevel];
}

function mergeEngineConfig(overrides?: RiskEngineConfigOverrides): RiskEngineConfig {
  const thresholds: RiskThresholds = {
    safeMinBufferMinutes:
      overrides?.thresholds?.safeMinBufferMinutes ?? DEFAULT_RISK_THRESHOLDS.safeMinBufferMinutes,
    watchMinBufferMinutes:
      overrides?.thresholds?.watchMinBufferMinutes ??
      DEFAULT_RISK_THRESHOLDS.watchMinBufferMinutes,
    highMinBufferMinutes:
      overrides?.thresholds?.highMinBufferMinutes ?? DEFAULT_RISK_THRESHOLDS.highMinBufferMinutes,
  };

  if (
    thresholds.safeMinBufferMinutes < thresholds.watchMinBufferMinutes ||
    thresholds.watchMinBufferMinutes < thresholds.highMinBufferMinutes
  ) {
    throw new Error(
      `Invalid RiskThresholds ordering: safe (${thresholds.safeMinBufferMinutes}) >= watch (${thresholds.watchMinBufferMinutes}) >= high (${thresholds.highMinBufferMinutes}) is required.`,
    );
  }

  return {
    thresholds,
    freshness: {
      ...DEFAULT_FRESHNESS_THRESHOLDS,
      ...(overrides?.freshness ?? {}),
    },
    transfer: {
      ...DEFAULT_TRANSFER_CONFIG,
      ...(overrides?.transfer ?? {}),
      mobilityAidMinutes: {
        ...DEFAULT_TRANSFER_CONFIG.mobilityAidMinutes,
        ...(overrides?.transfer?.mobilityAidMinutes ?? {}),
      },
    },
    useConnectingTrainDelay:
      overrides?.useConnectingTrainDelay ?? DEFAULT_RISK_ENGINE_CONFIG.useConnectingTrainDelay,
  };
}

/**
 * Maps a numeric connection buffer (in minutes) to a deterministic risk level
 * using configurable thresholds.
 *
 * @param bufferMinutes - Computed buffer (`D2 - ETA1 - Ttransfer`).
 * @param thresholds - Optional threshold overrides.
 * @returns `'safe' | 'watch' | 'high' | 'missed'`.
 */
export function classifyBuffer(
  bufferMinutes: number,
  thresholds?: Partial<RiskThresholds>,
): Exclude<RiskLevel, 'unknown'> {
  const merged = mergeEngineConfig({ thresholds }).thresholds;

  if (bufferMinutes >= merged.safeMinBufferMinutes) {
    return 'safe';
  }
  if (bufferMinutes >= merged.watchMinBufferMinutes) {
    return 'watch';
  }
  if (bufferMinutes >= merged.highMinBufferMinutes) {
    return 'high';
  }
  return 'missed';
}

function getRecommendedAction(riskLevel: RiskLevel): string {
  switch (riskLevel) {
    case 'safe':
      return 'Continue as scheduled; Fog Mode will keep monitoring for incoming delays.';
    case 'watch':
      return 'Monitor closely and check platform signage upon arrival; review backup options just in case.';
    case 'high':
      return 'Prepare for a tight connection and inspect ranked alternative services immediately.';
    case 'missed':
      return 'Connection is unlikely under current estimates. Review alternative services and verify tickets with the official rail operator.';
    case 'unknown':
      return 'Status cannot be reliably confirmed due to missing, stale, or inconsistent data. Check official station boards or operator feeds.';
  }
}

function detectSnapshotContradictions(
  leg: JourneyLeg,
  snapshot: TrainStatusSnapshot,
): string[] {
  const issues: string[] = [];

  if (snapshot.trainNumber !== leg.trainNumber) {
    issues.push(
      `Snapshot trainNumber (${snapshot.trainNumber}) does not match leg trainNumber (${leg.trainNumber}).`,
    );
  }

  if (snapshot.estimatedArrival !== undefined && parseIsoTimestampMs(snapshot.estimatedArrival) === null) {
    issues.push('Snapshot estimatedArrival is malformed or lacks a valid ISO-8601 timezone.');
  }

  if (
    snapshot.delayMinutes !== undefined &&
    (!Number.isFinite(snapshot.delayMinutes) || snapshot.delayMinutes < -60)
  ) {
    issues.push(`Snapshot delayMinutes (${snapshot.delayMinutes}) is invalid.`);
  }

  if (
    snapshot.currentStatus === 'on_time' &&
    typeof snapshot.delayMinutes === 'number' &&
    snapshot.delayMinutes > 0
  ) {
    issues.push(
      `Contradictory feed: currentStatus is "on_time" while delayMinutes is ${snapshot.delayMinutes}.`,
    );
  }

  if (
    snapshot.currentStatus === 'delayed' &&
    typeof snapshot.delayMinutes === 'number' &&
    snapshot.delayMinutes < 0
  ) {
    issues.push(
      `Contradictory feed: currentStatus is "delayed" while delayMinutes is negative (${snapshot.delayMinutes}).`,
    );
  }

  const baseScheduledArrival = snapshot.scheduledArrival ?? leg.scheduledArrival;
  if (
    snapshot.estimatedArrival !== undefined &&
    parseIsoTimestampMs(snapshot.estimatedArrival) !== null &&
    parseIsoTimestampMs(baseScheduledArrival) !== null &&
    typeof snapshot.delayMinutes === 'number' &&
    Number.isFinite(snapshot.delayMinutes)
  ) {
    const impliedDelay = diffMinutes(snapshot.estimatedArrival, baseScheduledArrival);
    if (impliedDelay !== null && Math.abs(impliedDelay - snapshot.delayMinutes) > 2) {
      issues.push(
        `Contradictory feed: estimatedArrival implies ${Math.round(impliedDelay)} min delay, but delayMinutes reports ${snapshot.delayMinutes} min.`,
      );
    }
  }

  return issues;
}

function resolvePredictedArrival(
  leg: JourneyLeg,
  snapshot: TrainStatusSnapshot,
  assumptions: string[],
  unknownFactors: string[],
): string | null {
  if (snapshot.currentStatus === 'unknown' || snapshot.currentStatus === 'cancelled') {
    return null;
  }

  if (snapshot.estimatedArrival && parseIsoTimestampMs(snapshot.estimatedArrival) !== null) {
    return snapshot.estimatedArrival;
  }

  if (typeof snapshot.delayMinutes === 'number' && Number.isFinite(snapshot.delayMinutes)) {
    const derived = addMinutesIso(leg.scheduledArrival, snapshot.delayMinutes);
    if (derived) {
      assumptions.push(
        `Predicted arrival derived by adding reported ${snapshot.delayMinutes} min delay to scheduled arrival.`,
      );
      return derived;
    }
  }

  if (snapshot.currentStatus === 'on_time') {
    if (parseIsoTimestampMs(leg.scheduledArrival) !== null) {
      assumptions.push(
        'Predicted arrival set to scheduled arrival because train status explicitly reports on_time.',
      );
      return leg.scheduledArrival;
    }
  }

  unknownFactors.push(
    'Incoming train estimatedArrival and delayMinutes are both missing; arrival time cannot be determined.',
  );
  return null;
}

/**
 * Evaluates connection feasibility and risk for a single transfer between two consecutive legs.
 *
 * Implements the core deterministic formula:
 * `Buffer = Connecting train departure - Predicted arrival - Estimated transfer time`
 *
 * Missing, stale, or contradictory inputs always resolve to `'unknown'` (never `'safe'` or `'on_time'`).
 *
 * @param input - Transfer, leg schedules, train snapshots, and optional configuration.
 * @returns Complete `RiskAssessment` with buffer breakdown, freshness, and explanation.
 */
export function evaluateConnectionRisk(input: EvaluateConnectionRiskInput): RiskAssessment {
  const config = mergeEngineConfig(input.config);
  const { journeyId, incomingLeg, connectingLeg, transfer, incomingSnapshot, connectingSnapshot } =
    input;

  if (incomingSnapshot) {
    assertValidDataOrigin(incomingSnapshot);
  }
  if (connectingSnapshot) {
    assertValidDataOrigin(connectingSnapshot);
  }

  const evaluatedAt =
    input.evaluatedAt ?? incomingSnapshot?.observedAt ?? incomingLeg.scheduledArrival;
  const createdAt = evaluatedAt;
  const assessmentId =
    input.assessmentId ?? `${journeyId}#${transfer.transferId}#${createdAt}`;

  const scheduledConnectionMinutes = calculateScheduledConnectionMinutes(
    incomingLeg,
    connectingLeg,
  );
  const transferBreakdown = calculateTransferTime(
    transfer,
    config.transfer,
    scheduledConnectionMinutes,
  );

  const reasons: string[] = [];
  const assumptions = [...transferBreakdown.assumptions];
  const unknownFactors = [...transferBreakdown.unknownFactors];

  const dataFreshness: DataFreshness = evaluateDataFreshness(incomingSnapshot, {
    evaluatedAt,
    thresholds: config.freshness,
  });

  const isSimulated = Boolean(incomingSnapshot?.isSimulated || connectingSnapshot?.isSimulated);

  // Resolve connecting train departure (D2)
  let nextDepartureAt = connectingLeg.scheduledDeparture;
  let connectingCancelled = false;

  if (connectingSnapshot) {
    const connectingFreshness = evaluateDataFreshness(connectingSnapshot, {
      evaluatedAt,
      thresholds: config.freshness,
    });

    if (connectingSnapshot.currentStatus === 'cancelled' && !connectingFreshness.isStale) {
      connectingCancelled = true;
      reasons.push(
        `Connecting train ${connectingLeg.trainNumber} is reported cancelled.`,
      );
    } else if (
      typeof connectingSnapshot.delayMinutes === 'number' &&
      connectingSnapshot.delayMinutes > 0 &&
      !connectingFreshness.isStale
    ) {
      if (config.useConnectingTrainDelay) {
        const delayedDep = addMinutesIso(
          connectingLeg.scheduledDeparture,
          connectingSnapshot.delayMinutes,
        );
        if (delayedDep) {
          nextDepartureAt = delayedDep;
          assumptions.push(
            `Connecting train delay (+${connectingSnapshot.delayMinutes} min) applied to departure time.`,
          );
        }
      } else {
        assumptions.push(
          `Connecting train ${connectingLeg.trainNumber} reports +${connectingSnapshot.delayMinutes} min delay, but engine conservatively uses scheduled departure (${connectingLeg.scheduledDeparture}).`,
        );
      }
    }
  }

  const nextDepartureMs = parseIsoTimestampMs(nextDepartureAt);
  if (nextDepartureMs === null) {
    unknownFactors.push('Connecting train scheduledDeparture is missing or invalid ISO-8601.');
  }

  const buildResult = (params: {
    predictedArrivalAt: string | null;
    bufferMinutes: number | null;
    rawBufferMinutes: number | null;
    riskLevel: RiskLevel;
    confidence: ConfidenceLevel;
    summary: string;
  }): RiskAssessment => {
    const explanation: RiskExplanation = {
      summary: params.summary,
      reasons,
      assumptions,
      unknownFactors,
      dataUsed: {
        source: dataFreshness.source,
        sourceUpdatedAt: dataFreshness.sourceUpdatedAt,
        observedAt: dataFreshness.observedAt,
        evaluatedAt: dataFreshness.evaluatedAt,
        ageMinutes: dataFreshness.ageMinutes,
        isSimulated,
      },
      recommendedAction: getRecommendedAction(params.riskLevel),
    };

    return {
      assessmentId,
      journeyId,
      transferId: transfer.transferId,
      fromLegId: incomingLeg.legId,
      toLegId: connectingLeg.legId,
      stationCode: transfer.stationCode,
      predictedArrivalAt: params.predictedArrivalAt,
      nextDepartureAt,
      scheduledConnectionMinutes,
      estimatedTransferMinutes: transferBreakdown.totalEstimatedTransferMinutes,
      transferBreakdown,
      bufferMinutes: params.bufferMinutes,
      rawBufferMinutes: params.rawBufferMinutes,
      riskLevel: params.riskLevel,
      riskLabel: formatRiskLabel(params.riskLevel),
      confidence: params.confidence,
      dataFreshness,
      isSimulated,
      explanation,
      createdAt,
    };
  };

  if (connectingCancelled) {
    return buildResult({
      predictedArrivalAt: incomingSnapshot?.estimatedArrival ?? null,
      bufferMinutes: null,
      rawBufferMinutes: null,
      riskLevel: 'missed',
      confidence: degradeConfidenceByFreshness(
        connectingSnapshot?.confidence ?? 'medium',
        dataFreshness,
      ),
      summary: `Connection missed: connecting train ${connectingLeg.trainNumber} is cancelled.`,
    });
  }

  if (!incomingSnapshot) {
    unknownFactors.push(`No status snapshot received for incoming train ${incomingLeg.trainNumber}.`);
    reasons.push('Missing live/simulated status snapshot for incoming train.');
    return buildResult({
      predictedArrivalAt: null,
      bufferMinutes: null,
      rawBufferMinutes: null,
      riskLevel: 'unknown',
      confidence: 'low',
      summary: `Connection risk is unknown because status for train ${incomingLeg.trainNumber} is unavailable.`,
    });
  }

  const contradictions = detectSnapshotContradictions(incomingLeg, incomingSnapshot);
  if (contradictions.length > 0) {
    reasons.push(...contradictions);
    unknownFactors.push('Upstream train status contains contradictory or malformed fields.');
    return buildResult({
      predictedArrivalAt: null,
      bufferMinutes: null,
      rawBufferMinutes: null,
      riskLevel: 'unknown',
      confidence: 'low',
      summary: `Connection risk is unknown due to contradictory or malformed data for train ${incomingLeg.trainNumber}.`,
    });
  }

  if (incomingSnapshot.currentStatus === 'cancelled') {
    if (dataFreshness.isStale) {
      reasons.push(dataFreshness.reason);
      reasons.push('Last snapshot reported train cancelled, but the data is stale or unverified.');
      unknownFactors.push('Cancellation status has exceeded data freshness threshold.');
      return buildResult({
        predictedArrivalAt: null,
        bufferMinutes: null,
        rawBufferMinutes: null,
        riskLevel: 'unknown',
        confidence: 'low',
        summary: `Connection risk is unknown: snapshot for cancelled train ${incomingLeg.trainNumber} is stale.`,
      });
    }

    reasons.push(`Incoming train ${incomingLeg.trainNumber} is cancelled.`);
    return buildResult({
      predictedArrivalAt: null,
      bufferMinutes: null,
      rawBufferMinutes: null,
      riskLevel: 'missed',
      confidence: degradeConfidenceByFreshness(incomingSnapshot.confidence, dataFreshness),
      summary: `Connection missed: incoming train ${incomingLeg.trainNumber} is cancelled.`,
    });
  }

  if (incomingSnapshot.currentStatus === 'unknown') {
    reasons.push(`Incoming train ${incomingLeg.trainNumber} status is explicitly reported as unknown.`);
    unknownFactors.push('Incoming train operational status is unknown.');
    return buildResult({
      predictedArrivalAt: null,
      bufferMinutes: null,
      rawBufferMinutes: null,
      riskLevel: 'unknown',
      confidence: 'low',
      summary: `Connection risk is unknown because train ${incomingLeg.trainNumber} status is currently unknown.`,
    });
  }

  const predictedArrivalAt = resolvePredictedArrival(
    incomingLeg,
    incomingSnapshot,
    assumptions,
    unknownFactors,
  );

  if (!predictedArrivalAt || nextDepartureMs === null) {
    reasons.push('Cannot calculate buffer without valid predicted arrival and connecting departure times.');
    return buildResult({
      predictedArrivalAt,
      bufferMinutes: null,
      rawBufferMinutes: null,
      riskLevel: 'unknown',
      confidence: 'low',
      summary: `Connection risk is unknown because arrival or departure timestamp is missing.`,
    });
  }

  const arrivalToDepartureMinutes = diffMinutes(nextDepartureAt, predictedArrivalAt);
  if (arrivalToDepartureMinutes === null) {
    unknownFactors.push('Unable to compute duration between predicted arrival and next departure.');
    return buildResult({
      predictedArrivalAt,
      bufferMinutes: null,
      rawBufferMinutes: null,
      riskLevel: 'unknown',
      confidence: 'low',
      summary: `Connection risk is unknown due to unparseable arrival/departure timestamps.`,
    });
  }

  const rawBufferMinutes = Math.floor(
    arrivalToDepartureMinutes - transferBreakdown.totalEstimatedTransferMinutes,
  );

  // Stale or unverified freshness must never produce SAFE/WATCH/HIGH — resolve to UNKNOWN.
  if (dataFreshness.isStale) {
    reasons.push(dataFreshness.reason);
    reasons.push(
      `Outdated reading indicated raw buffer of ${rawBufferMinutes} min, but data cannot be trusted.`,
    );
    unknownFactors.push(
      `Snapshot age (${dataFreshness.ageMinutes ?? 'unknown'} min) fails freshness verification (threshold ${dataFreshness.staleThresholdMinutes} min).`,
    );

    return buildResult({
      predictedArrivalAt,
      bufferMinutes: null,
      rawBufferMinutes,
      riskLevel: 'unknown',
      confidence: 'low',
      summary: `Connection risk is unknown: status data for train ${incomingLeg.trainNumber} is stale (${dataFreshness.reason})`,
    });
  }

  const riskLevel = classifyBuffer(rawBufferMinutes, config.thresholds);

  let confidence = degradeConfidenceByFreshness(incomingSnapshot.confidence, dataFreshness);
  if (unknownFactors.length > 0 && confidence === 'high') {
    confidence = 'medium';
  }

  const delayText =
    typeof incomingSnapshot.delayMinutes === 'number' && incomingSnapshot.delayMinutes > 0
      ? ` (+${incomingSnapshot.delayMinutes} min delay)`
      : ' (on schedule)';

  reasons.push(
    `Incoming train ${incomingLeg.trainNumber}${delayText} predicted to arrive at ${predictedArrivalAt}.`,
  );
  reasons.push(
    `Connecting train ${connectingLeg.trainNumber} departs at ${nextDepartureAt}, leaving ${Math.floor(arrivalToDepartureMinutes)} min before transfer requirements.`,
  );
  reasons.push(
    `Estimated transfer time is ${transferBreakdown.totalEstimatedTransferMinutes} min, resulting in a ${rawBufferMinutes} min buffer.`,
  );

  let summary: string;
  switch (riskLevel) {
    case 'safe':
      summary = `Connection at ${transfer.stationCode} is SAFE with a ${rawBufferMinutes} min buffer (>= ${config.thresholds.safeMinBufferMinutes} min).`;
      break;
    case 'watch':
      summary = `Connection at ${transfer.stationCode} is on WATCH with a ${rawBufferMinutes} min buffer (${config.thresholds.watchMinBufferMinutes}-${config.thresholds.safeMinBufferMinutes - 1} min).`;
      break;
    case 'high':
      summary = `Connection at ${transfer.stationCode} is HIGH RISK: only ${rawBufferMinutes} min buffer remains after ${transferBreakdown.totalEstimatedTransferMinutes} min transfer time.`;
      break;
    case 'missed':
      summary = `Connection at ${transfer.stationCode} is likely MISSED: predicted arrival leaves a ${rawBufferMinutes} min buffer after transfer time.`;
      break;
  }

  return buildResult({
    predictedArrivalAt,
    bufferMinutes: rawBufferMinutes,
    rawBufferMinutes,
    riskLevel,
    confidence,
    summary,
  });
}

function findSnapshotForLeg(
  leg: JourneyLeg,
  snapshotsByKey: Record<string, TrainStatusSnapshot | undefined>,
): TrainStatusSnapshot | null {
  const trainKey = `${leg.serviceDate}#${leg.trainNumber}`;
  return (
    snapshotsByKey[leg.legId] ??
    snapshotsByKey[trainKey] ??
    snapshotsByKey[leg.trainNumber] ??
    null
  );
}

/**
 * Evaluates connection risk across every transfer in a multi-leg journey and aggregates
 * the worst-case journey status.
 *
 * @param input - Complete `Journey`, snapshot map, evaluation time, and optional config.
 * @returns Aggregated `JourneyRiskSummary`.
 */
export function evaluateJourneyRisk(input: EvaluateJourneyRiskInput): JourneyRiskSummary {
  const { journey, snapshotsByKey, evaluatedAt, config } = input;
  const legsById = new Map<string, JourneyLeg>(journey.legs.map((leg) => [leg.legId, leg]));

  const assessments: RiskAssessment[] = [];

  for (const transfer of journey.transfers) {
    const incomingLeg = legsById.get(transfer.fromLegId);
    const connectingLeg = legsById.get(transfer.toLegId);

    if (!incomingLeg || !connectingLeg) {
      throw new Error(
        `Invalid transfer "${transfer.transferId}": references missing leg(s) (${transfer.fromLegId} -> ${transfer.toLegId}).`,
      );
    }

    const incomingSnapshot = findSnapshotForLeg(incomingLeg, snapshotsByKey);
    const connectingSnapshot = findSnapshotForLeg(connectingLeg, snapshotsByKey);

    assessments.push(
      evaluateConnectionRisk({
        journeyId: journey.journeyId,
        incomingLeg,
        connectingLeg,
        transfer,
        incomingSnapshot,
        connectingSnapshot,
        evaluatedAt,
        config,
      }),
    );
  }

  let overallRiskLevel: RiskLevel = 'safe';
  let highestRiskTransferId: string | null = null;
  let overallConfidence: ConfidenceLevel = 'high';
  let hasStaleOrMissingData = false;
  let isSimulated = false;

  for (const assessment of assessments) {
    if (assessment.isSimulated) {
      isSimulated = true;
    }
    if (assessment.dataFreshness.isStale || assessment.riskLevel === 'unknown') {
      hasStaleOrMissingData = true;
    }
    if (RISK_SEVERITY_RANK[assessment.riskLevel] > RISK_SEVERITY_RANK[overallRiskLevel]) {
      overallRiskLevel = assessment.riskLevel;
      highestRiskTransferId = assessment.transferId;
    } else if (highestRiskTransferId === null) {
      highestRiskTransferId = assessment.transferId;
    }

    if (assessment.confidence === 'low') {
      overallConfidence = 'low';
    } else if (assessment.confidence === 'medium' && overallConfidence === 'high') {
      overallConfidence = 'medium';
    }
  }

  const resolvedEvaluatedAt =
    evaluatedAt ?? assessments[0]?.createdAt ?? journey.updatedAt;

  return {
    journeyId: journey.journeyId,
    overallRiskLevel,
    overallRiskLabel: formatRiskLabel(overallRiskLevel),
    overallConfidence,
    hasStaleOrMissingData,
    isSimulated,
    assessments,
    highestRiskTransferId,
    evaluatedAt: resolvedEvaluatedAt,
  };
}
