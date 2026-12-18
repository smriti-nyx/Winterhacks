import type {
  DataProvenance,
  DataStatus,
  ISOTimestamp,
  Journey,
  JourneyLeg,
  RiskAssessment,
  RiskLevel,
  Transfer,
} from '../../../shared/src/contracts.ts';
import {
  evaluateProvenanceFreshness,
  type ProvenanceFreshnessResult,
} from '../../shared/provenance.ts';
import { diffMinutes, parseIsoTimestampMs } from '../../shared/time.ts';
import { calculateTransferBuffer } from './buffer.ts';
import {
  classifyConnectionBuffer,
  resolveEffectiveTransferMinutes,
  toContractRiskLevel,
  toHeuristicMissIndicator,
  type ConnectionRiskThresholds,
  type ConnectionStatus,
  type EffectiveTransferResolution,
  type StationTransferAssumptions,
} from './classification.ts';

export interface AssessTransferConnectionInput {
  journeyId: string;
  incomingLeg: JourneyLeg;
  connectingLeg: JourneyLeg;
  transfer: Transfer;
  /** Evaluation timestamp (ISO-8601). Defaults to incomingLeg.provenance.fetchedAt. */
  evaluatedAt?: ISOTimestamp;
  transferAssumptions?: StationTransferAssumptions;
  thresholds?: Partial<ConnectionRiskThresholds>;
  staleThresholdMinutes?: number;
  /** Conservative default: false (uses connectingLeg.scheduledDeparture). */
  useExpectedConnectingDeparture?: boolean;
}

export interface ExplainableRiskDetails {
  summary: string;
  reasons: string[];
  assumptions: string[];
  unknownFactors: string[];
  recommendedAction: string;
  dataLabel: DataStatus;
  isSimulated: boolean;
}

export interface TransferConnectionEvaluation {
  journeyId: string;
  transferId: string;
  stationCode: string;
  fromLegId: string;
  toLegId: string;
  connectionStatus: ConnectionStatus;
  contractRiskLevel: RiskLevel;
  confidence: number;
  missProbabilityIndicator: number;
  predictedArrivalAt: ISOTimestamp | null;
  connectingDepartureAt: ISOTimestamp;
  departureSource: 'scheduled' | 'expected';
  scheduledBufferMinutes: number | null;
  remainingBufferMinutes: number | null;
  /** Underlying raw buffer when timestamps exist even if data is stale (diagnostics only). */
  rawDiagnosticBufferMinutes: number | null;
  transferResolution: EffectiveTransferResolution;
  freshness: ProvenanceFreshnessResult;
  explanation: ExplainableRiskDetails;
  evaluatedAt: ISOTimestamp;
}

export interface AssessJourneyConnectionsInput {
  journey: Journey;
  evaluatedAt?: ISOTimestamp;
  transferAssumptionsByTransferId?: Record<string, StationTransferAssumptions | undefined>;
  thresholds?: Partial<ConnectionRiskThresholds>;
  staleThresholdMinutes?: number;
  useExpectedConnectingDeparture?: boolean;
}

export interface JourneyConnectionEvaluation {
  journeyId: string;
  overallStatus: ConnectionStatus;
  overallRiskLevel: RiskLevel;
  overallConfidence: number;
  isSimulated: boolean;
  hasMissingOrStaleData: boolean;
  transferEvaluations: TransferConnectionEvaluation[];
  updatedTransfers: Transfer[];
  provenance: DataProvenance;
  assessedAt: ISOTimestamp;
  contractAssessment: RiskAssessment;
}

const CONNECTION_STATUS_SEVERITY: Record<ConnectionStatus, number> = {
  MISSED: 4,
  HIGH_RISK: 3,
  UNKNOWN: 2,
  WATCH: 1,
  SAFE: 0,
};

function getRecommendedAction(status: ConnectionStatus): string {
  switch (status) {
    case 'SAFE':
      return 'Proceed as planned; continue periodic monitoring for upstream delays.';
    case 'WATCH':
      return 'Monitor incoming train progress closely and prepare platform transfer route before arrival.';
    case 'HIGH_RISK':
      return 'Transfer margin is tight; inspect alternative recovery connections immediately.';
    case 'MISSED':
      return 'Connection is unlikely under current estimates. Review recovery options and verify tickets with the official operator.';
    case 'UNKNOWN':
      return 'Do not rely on this connection without confirming live operator updates at the station or official feed.';
  }
}

function detectLegContradictions(leg: JourneyLeg): string[] {
  const issues: string[] = [];

  if (
    leg.delayMinutes !== null &&
    (!Number.isFinite(leg.delayMinutes) || leg.delayMinutes < -60)
  ) {
    issues.push(`Leg ${leg.legId} has invalid delayMinutes (${leg.delayMinutes}).`);
  }

  if (
    leg.expectedArrival !== null &&
    parseIsoTimestampMs(leg.expectedArrival) === null
  ) {
    issues.push(`Leg ${leg.legId} has malformed expectedArrival ISO-8601 timestamp.`);
  }

  if (
    leg.expectedArrival !== null &&
    leg.delayMinutes !== null &&
    Number.isFinite(leg.delayMinutes) &&
    parseIsoTimestampMs(leg.scheduledArrival) !== null &&
    parseIsoTimestampMs(leg.expectedArrival) !== null
  ) {
    const impliedDelay = diffMinutes(leg.expectedArrival, leg.scheduledArrival);
    if (impliedDelay !== null && Math.abs(impliedDelay - leg.delayMinutes) > 2) {
      issues.push(
        `Contradictory leg ${leg.legId}: expectedArrival implies ${Math.round(impliedDelay)} min delay while delayMinutes reports ${leg.delayMinutes} min.`,
      );
    }
  }

  return issues;
}

/**
 * Evaluates a single transfer between two canonical `JourneyLeg`s from `@winterhacks/shared`,
 * producing a `ConnectionStatus` (`SAFE`, `WATCH`, `HIGH_RISK`, `MISSED`, `UNKNOWN`),
 * provenance freshness verification, and an explainable breakdown.
 *
 * Missing, stale, or contradictory data always resolves to `UNKNOWN` (never `SAFE`).
 *
 * @param input - Transfer, legs, and optional assumptions/thresholds.
 * @returns Full `TransferConnectionEvaluation`.
 */
export function assessTransferConnection(
  input: AssessTransferConnectionInput,
): TransferConnectionEvaluation {
  const {
    journeyId,
    incomingLeg,
    connectingLeg,
    transfer,
    transferAssumptions,
    thresholds,
    staleThresholdMinutes,
    useExpectedConnectingDeparture = false,
  } = input;

  const evaluatedAt = input.evaluatedAt ?? incomingLeg.provenance.fetchedAt;
  const freshness = evaluateProvenanceFreshness(incomingLeg.provenance, {
    evaluatedAt,
    staleThresholdMinutes,
  });

  const transferResolution = resolveEffectiveTransferMinutes(
    transfer,
    transferAssumptions,
  );

  const reasons: string[] = [];
  const assumptions = [...transferResolution.assumptions];
  const unknownFactors = [
    ...transferResolution.unknownFactors,
    ...freshness.unknownFactors,
  ];

  // Inspect connecting leg delay note even in conservative mode.
  if (
    typeof connectingLeg.delayMinutes === 'number' &&
    connectingLeg.delayMinutes > 0 &&
    !useExpectedConnectingDeparture
  ) {
    assumptions.push(
      `Connecting train ${connectingLeg.trainNumber} reports +${connectingLeg.delayMinutes} min delay, but calculation conservatively uses scheduledDeparture.`,
    );
  } else if (useExpectedConnectingDeparture && connectingLeg.expectedDeparture) {
    assumptions.push(
      `Using expectedDeparture (${connectingLeg.expectedDeparture}) for connecting train ${connectingLeg.trainNumber}.`,
    );
  }

  const isSimulated =
    freshness.isSimulated || connectingLeg.provenance.isSimulated;

  const contradictions = detectLegContradictions(incomingLeg);
  const transferMinutes = transferResolution.effectiveTransferMinutes;

  const buffer = calculateTransferBuffer(incomingLeg, connectingLeg, transfer, {
    useExpectedConnectingDeparture,
    estimatedTransferMinutesOverride: transferMinutes ?? undefined,
  });

  // Compute diagnostic raw buffer if timestamps exist even when provenance is STALE.
  let rawDiagnosticBufferMinutes: number | null = buffer.remainingBufferMinutes;
  if (
    rawDiagnosticBufferMinutes === null &&
    freshness.isStale &&
    transferMinutes !== null
  ) {
    const fallbackArrival =
      incomingLeg.expectedArrival ?? incomingLeg.scheduledArrival;
    const rawWindow = diffMinutes(buffer.resolvedConnectingDeparture, fallbackArrival);
    if (rawWindow !== null) {
      rawDiagnosticBufferMinutes = Math.floor(rawWindow - transferMinutes);
    }
  }

  let connectionStatus: ConnectionStatus;
  let remainingBufferMinutes: number | null = buffer.remainingBufferMinutes;
  let confidence = freshness.confidenceScore;
  let summary: string;

  if (!transferResolution.isValid || transferMinutes === null) {
    connectionStatus = 'UNKNOWN';
    remainingBufferMinutes = null;
    confidence = Math.min(confidence, 0.2);
    reasons.push('Station transfer time requirement is invalid or unavailable.');
    summary = `Connection status at ${transfer.stationCode} is UNKNOWN due to invalid transfer time parameters.`;
  } else if (contradictions.length > 0) {
    connectionStatus = 'UNKNOWN';
    remainingBufferMinutes = null;
    confidence = 0.15;
    reasons.push(...contradictions);
    unknownFactors.push('Incoming train leg contains contradictory schedule/delay fields.');
    summary = `Connection status at ${transfer.stationCode} is UNKNOWN due to contradictory train status data.`;
  } else if (!freshness.isTrusted || freshness.isStale || freshness.isMissing) {
    connectionStatus = 'UNKNOWN';
    remainingBufferMinutes = null;
    confidence = Math.min(confidence, 0.25);
    reasons.push(freshness.reason);
    if (rawDiagnosticBufferMinutes !== null) {
      reasons.push(
        `Outdated snapshot suggests ${rawDiagnosticBufferMinutes} min buffer, but data is not trusted.`,
      );
    }
    summary = `Connection status at ${transfer.stationCode} is UNKNOWN: ${freshness.reason}`;
  } else if (!buffer.isValid || buffer.remainingBufferMinutes === null) {
    connectionStatus = 'UNKNOWN';
    remainingBufferMinutes = null;
    confidence = Math.min(confidence, 0.2);
    if (buffer.invalidReason) {
      reasons.push(buffer.invalidReason);
      unknownFactors.push(buffer.invalidReason);
    }
    summary = `Connection status at ${transfer.stationCode} is UNKNOWN because arrival or departure prediction is unavailable.`;
  } else {
    connectionStatus = classifyConnectionBuffer(
      buffer.remainingBufferMinutes,
      thresholds,
    );

    if (unknownFactors.length > 0) {
      confidence = Math.min(confidence, 0.75);
    }

    const delayLabel =
      typeof incomingLeg.delayMinutes === 'number' && incomingLeg.delayMinutes > 0
        ? ` (+${incomingLeg.delayMinutes} min delay)`
        : ' (on time)';

    reasons.push(
      `Incoming train ${incomingLeg.trainNumber}${delayLabel} predicted arrival: ${buffer.resolvedPredictedArrival}.`,
    );
    reasons.push(
      `Connecting train ${connectingLeg.trainNumber} ${buffer.departureSource} departure: ${buffer.resolvedConnectingDeparture}.`,
    );
    reasons.push(
      `Remaining buffer: ${buffer.remainingBufferMinutes} min after subtracting ${transferMinutes} min station transfer time.`,
    );

    switch (connectionStatus) {
      case 'SAFE':
        summary = `Connection at ${transfer.stationCode} is SAFE with ${buffer.remainingBufferMinutes} min buffer.`;
        break;
      case 'WATCH':
        summary = `Connection at ${transfer.stationCode} is WATCH with ${buffer.remainingBufferMinutes} min buffer remaining.`;
        break;
      case 'HIGH_RISK':
        summary = `Connection at ${transfer.stationCode} is HIGH RISK with only ${buffer.remainingBufferMinutes} min buffer remaining.`;
        break;
      case 'MISSED':
        summary = `Connection at ${transfer.stationCode} is MISSED (${buffer.remainingBufferMinutes} min buffer).`;
        break;
      case 'UNKNOWN':
        summary = `Connection status at ${transfer.stationCode} is UNKNOWN: the buffer could not be classified.`;
        break;
    }
  }

  return {
    journeyId,
    transferId: transfer.transferId,
    stationCode: transfer.stationCode,
    fromLegId: incomingLeg.legId,
    toLegId: connectingLeg.legId,
    connectionStatus,
    contractRiskLevel: toContractRiskLevel(connectionStatus),
    confidence: Math.round(confidence * 100) / 100,
    missProbabilityIndicator: toHeuristicMissIndicator(connectionStatus),
    predictedArrivalAt: buffer.resolvedPredictedArrival,
    connectingDepartureAt: buffer.resolvedConnectingDeparture,
    departureSource: buffer.departureSource,
    scheduledBufferMinutes: buffer.scheduledBufferMinutes,
    remainingBufferMinutes,
    rawDiagnosticBufferMinutes,
    transferResolution,
    freshness,
    explanation: {
      summary,
      reasons,
      assumptions,
      unknownFactors,
      recommendedAction: getRecommendedAction(connectionStatus),
      dataLabel: freshness.effectiveStatus,
      isSimulated,
    },
    evaluatedAt,
  };
}

/**
 * Evaluates all transfers across a canonical `Journey` from `@winterhacks/shared`,
 * returning both detailed per-transfer explanations and a canonical `RiskAssessment`
 * contract object.
 *
 * @param input - Canonical `Journey` and optional evaluation parameters.
 * @returns `JourneyConnectionEvaluation` including `contractAssessment`.
 */
export function assessJourneyConnections(
  input: AssessJourneyConnectionsInput,
): JourneyConnectionEvaluation {
  const {
    journey,
    transferAssumptionsByTransferId,
    thresholds,
    staleThresholdMinutes,
    useExpectedConnectingDeparture,
  } = input;

  const legsById = new Map<string, JourneyLeg>(journey.legs.map((l) => [l.legId, l]));
  const assessedAt =
    input.evaluatedAt ?? journey.legs[0]?.provenance.fetchedAt ?? journey.updatedAt;

  const transferEvaluations: TransferConnectionEvaluation[] = [];
  const updatedTransfers: Transfer[] = [];

  for (const transfer of journey.transfers) {
    const incomingLeg = legsById.get(transfer.fromLegId);
    const connectingLeg = legsById.get(transfer.toLegId);

    if (!incomingLeg || !connectingLeg) {
      throw new Error(
        `Invalid transfer "${transfer.transferId}": missing leg (${transfer.fromLegId} -> ${transfer.toLegId}).`,
      );
    }

    const evaluation = assessTransferConnection({
      journeyId: journey.journeyId,
      incomingLeg,
      connectingLeg,
      transfer,
      evaluatedAt: assessedAt,
      transferAssumptions: transferAssumptionsByTransferId?.[transfer.transferId],
      thresholds,
      staleThresholdMinutes,
      useExpectedConnectingDeparture,
    });

    transferEvaluations.push(evaluation);
    updatedTransfers.push({
      ...transfer,
      scheduledBufferMinutes:
        evaluation.scheduledBufferMinutes ?? transfer.scheduledBufferMinutes,
      effectiveBufferMinutes: evaluation.remainingBufferMinutes,
      riskLevel: evaluation.contractRiskLevel,
    });
  }

  let overallStatus: ConnectionStatus = 'SAFE';
  let overallConfidence = 0.92;
  let isSimulated = journey.legs.some((l) => l.provenance.isSimulated);
  let hasMissingOrStaleData = false;

  for (const ev of transferEvaluations) {
    if (ev.explanation.isSimulated) {
      isSimulated = true;
    }
    if (ev.freshness.isStale || ev.freshness.isMissing || ev.connectionStatus === 'UNKNOWN') {
      hasMissingOrStaleData = true;
    }
    if (
      CONNECTION_STATUS_SEVERITY[ev.connectionStatus] >
      CONNECTION_STATUS_SEVERITY[overallStatus]
    ) {
      overallStatus = ev.connectionStatus;
    }
    if (ev.confidence < overallConfidence) {
      overallConfidence = ev.confidence;
    }
  }

  if (transferEvaluations.length === 0) {
    const firstLeg = journey.legs[0];
    const legFreshness = evaluateProvenanceFreshness(firstLeg?.provenance, {
      evaluatedAt: assessedAt,
      staleThresholdMinutes,
    });
    overallConfidence = legFreshness.confidenceScore;
    if (!legFreshness.isTrusted) {
      overallStatus = 'UNKNOWN';
      hasMissingOrStaleData = true;
    }
  }

  const overallRiskLevel = toContractRiskLevel(overallStatus);
  const aggregatedStatus: DataStatus = isSimulated
    ? 'SIMULATED'
    : hasMissingOrStaleData
      ? transferEvaluations.some((e) => e.freshness.effectiveStatus === 'MISSING')
        ? 'MISSING'
        : 'STALE'
      : 'LIVE';

  const provenance: DataProvenance = {
    source: journey.legs[0]?.provenance.source ?? 'fog-mode-risk-engine',
    status: aggregatedStatus,
    isSimulated,
    fetchedAt: assessedAt,
    sourceTimestamp: journey.legs[0]?.provenance.sourceTimestamp ?? null,
    note: isSimulated
      ? 'Assessment includes simulated train data. Miss indicators are deterministic heuristics.'
      : 'Miss indicators are deterministic band heuristics, not calibrated statistical probabilities.',
  };

  const contractAssessment: RiskAssessment = {
    journeyId: journey.journeyId,
    overallRisk: overallRiskLevel,
    confidence: Math.round(overallConfidence * 100) / 100,
    transferRisks: transferEvaluations.map((ev) => ({
      transferId: ev.transferId,
      riskLevel: ev.contractRiskLevel,
      missProbability: ev.missProbabilityIndicator,
      reason: ev.explanation.summary,
    })),
    provenance,
    assessedAt,
  };

  return {
    journeyId: journey.journeyId,
    overallStatus,
    overallRiskLevel,
    overallConfidence: contractAssessment.confidence,
    isSimulated,
    hasMissingOrStaleData,
    transferEvaluations,
    updatedTransfers,
    provenance,
    assessedAt,
    contractAssessment,
  };
}
