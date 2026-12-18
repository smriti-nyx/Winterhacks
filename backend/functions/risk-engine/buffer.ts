import type {
  DataStatus,
  ISOTimestamp,
  JourneyLeg,
  Transfer,
} from '../../../shared/src/contracts.ts';
import { addMinutesIso, diffMinutes, parseIsoTimestampMs } from '../../shared/time.ts';

/**
 * Direct inputs for the deterministic connection buffer formula:
 * `Remaining Buffer = Connecting Train Departure - Predicted Arrival - Estimated Transfer Time`.
 */
export interface ConnectionBufferInput {
  /** ISO-8601 timestamp (with timezone) for the connecting train departure. */
  connectingDeparture: ISOTimestamp | null | undefined;
  /** ISO-8601 timestamp (with timezone) for the incoming train predicted arrival. */
  predictedArrival: ISOTimestamp | null | undefined;
  /** Estimated station transfer duration in minutes (>= 0). */
  estimatedTransferMinutes: number | null | undefined;
}

/**
 * Result of computing the deterministic connection buffer.
 */
export interface ConnectionBufferResult {
  /** True when all inputs were valid and a numeric buffer could be computed. */
  isValid: boolean;
  /** Conservative integer buffer in minutes (`Math.floor(exactBufferMinutes)`), or `null` if invalid. */
  remainingBufferMinutes: number | null;
  /** Unrounded floating-point buffer in minutes (`connectionWindowMinutes - estimatedTransferMinutes`), or `null` if invalid. */
  exactBufferMinutes: number | null;
  /** Exact time between `predictedArrival` and `connectingDeparture` in minutes, or `null` if invalid. */
  connectionWindowMinutes: number | null;
  /** Validated transfer minutes used in the calculation, or `null` if invalid. */
  estimatedTransferMinutes: number | null;
  /** Reason the buffer could not be calculated when `isValid === false`. */
  invalidReason?: string;
}

/**
 * Provenance-aware predicted arrival resolution for an incoming `JourneyLeg`.
 */
export interface PredictedArrivalResolution {
  predictedArrival: ISOTimestamp | null;
  arrivalSource: 'expected' | 'scheduled_plus_delay' | 'unavailable';
  reason?: string;
}

/**
 * Options controlling how `calculateTransferBuffer` resolves leg departures and transfer duration.
 */
export interface TransferBufferOptions {
  /**
   * When `true`, uses `connectingLeg.expectedDeparture` if valid and fresh (`LIVE` or `SIMULATED`).
   * Defaults to `false` (conservative: uses `connectingLeg.scheduledDeparture`).
   */
  useExpectedConnectingDeparture?: boolean;
  /**
   * Optional override for station transfer time in minutes; defaults to `transfer.minimumRequiredMinutes`.
   */
  estimatedTransferMinutesOverride?: number;
}

/**
 * Full buffer calculation output for a transfer between two `JourneyLeg` records.
 */
export interface TransferBufferResult extends ConnectionBufferResult {
  transferId: string;
  stationCode: string;
  resolvedConnectingDeparture: ISOTimestamp;
  departureSource: 'scheduled' | 'expected';
  resolvedPredictedArrival: ISOTimestamp | null;
  arrivalSource: PredictedArrivalResolution['arrivalSource'];
  scheduledConnectionWindowMinutes: number | null;
  scheduledBufferMinutes: number | null;
}

function isUntrustedDataStatus(status: DataStatus): boolean {
  return status === 'MISSING' || status === 'STALE';
}

/**
 * Computes the deterministic remaining connection buffer using:
 * `Remaining Buffer = Connecting Train Departure - Predicted Arrival - Estimated Transfer Time`.
 *
 * Uses conservative `Math.floor` rounding for `remainingBufferMinutes` so fractional seconds
 * never round a tight connection upward into a safer band.
 *
 * @param input - Departure timestamp, predicted arrival timestamp, and estimated transfer minutes.
 * @returns Structured `ConnectionBufferResult` with exact and conservative integer buffers.
 */
export function calculateConnectionBuffer(
  input: ConnectionBufferInput,
): ConnectionBufferResult {
  const departureMs = parseIsoTimestampMs(input.connectingDeparture);
  if (departureMs === null) {
    return {
      isValid: false,
      remainingBufferMinutes: null,
      exactBufferMinutes: null,
      connectionWindowMinutes: null,
      estimatedTransferMinutes: null,
      invalidReason: 'Connecting train departure timestamp is missing or invalid ISO-8601.',
    };
  }

  const arrivalMs = parseIsoTimestampMs(input.predictedArrival);
  if (arrivalMs === null) {
    return {
      isValid: false,
      remainingBufferMinutes: null,
      exactBufferMinutes: null,
      connectionWindowMinutes: null,
      estimatedTransferMinutes: null,
      invalidReason: 'Incoming train predicted arrival timestamp is missing or invalid ISO-8601.',
    };
  }

  const transferMinutes = input.estimatedTransferMinutes;
  if (
    typeof transferMinutes !== 'number' ||
    !Number.isFinite(transferMinutes) ||
    transferMinutes < 0
  ) {
    return {
      isValid: false,
      remainingBufferMinutes: null,
      exactBufferMinutes: null,
      connectionWindowMinutes: null,
      estimatedTransferMinutes: null,
      invalidReason: 'Estimated transfer time must be a finite non-negative number of minutes.',
    };
  }

  const connectionWindowMinutes = diffMinutes(
    input.connectingDeparture,
    input.predictedArrival,
  );
  if (connectionWindowMinutes === null) {
    return {
      isValid: false,
      remainingBufferMinutes: null,
      exactBufferMinutes: null,
      connectionWindowMinutes: null,
      estimatedTransferMinutes: transferMinutes,
      invalidReason: 'Unable to compute time difference between departure and arrival.',
    };
  }

  const exactBufferMinutes = connectionWindowMinutes - transferMinutes;
  const remainingBufferMinutes = Math.floor(exactBufferMinutes);

  return {
    isValid: true,
    remainingBufferMinutes,
    exactBufferMinutes,
    connectionWindowMinutes,
    estimatedTransferMinutes: transferMinutes,
  };
}

/**
 * Resolves the predicted arrival timestamp from a canonical `JourneyLeg`.
 *
 * Refuses to trust legs whose provenance status is `MISSING` or `STALE`, and never
 * guesses an on-time arrival when both `expectedArrival` and `delayMinutes` are absent.
 *
 * @param leg - Canonical `JourneyLeg` from `@winterhacks/shared`.
 * @returns Resolved ISO-8601 arrival timestamp and how it was obtained.
 */
export function resolvePredictedArrival(leg: JourneyLeg): PredictedArrivalResolution {
  if (isUntrustedDataStatus(leg.provenance.status)) {
    return {
      predictedArrival: null,
      arrivalSource: 'unavailable',
      reason: `Incoming leg provenance status is ${leg.provenance.status}; arrival cannot be trusted.`,
    };
  }

  if (leg.expectedArrival !== null) {
    if (parseIsoTimestampMs(leg.expectedArrival) === null) {
      return {
        predictedArrival: null,
        arrivalSource: 'unavailable',
        reason: 'Incoming leg expectedArrival is malformed ISO-8601.',
      };
    }
    return {
      predictedArrival: leg.expectedArrival,
      arrivalSource: 'expected',
    };
  }

  if (typeof leg.delayMinutes === 'number' && Number.isFinite(leg.delayMinutes)) {
    const derived = addMinutesIso(leg.scheduledArrival, leg.delayMinutes);
    if (derived !== null) {
      return {
        predictedArrival: derived,
        arrivalSource: 'scheduled_plus_delay',
      };
    }
    return {
      predictedArrival: null,
      arrivalSource: 'unavailable',
      reason: 'Incoming leg scheduledArrival is malformed ISO-8601.',
    };
  }

  return {
    predictedArrival: null,
    arrivalSource: 'unavailable',
    reason: 'Incoming leg has neither expectedArrival nor delayMinutes.',
  };
}

/**
 * Computes the deterministic remaining connection buffer for a `Transfer` between two
 * canonical `JourneyLeg` contracts from `@winterhacks/shared`.
 *
 * @param incomingLeg - Arriving leg before the transfer.
 * @param connectingLeg - Departing leg after the transfer.
 * @param transfer - Transfer contract linking `incomingLeg` and `connectingLeg`.
 * @param options - Optional departure strategy and transfer-time override.
 * @returns Complete `TransferBufferResult` including scheduled and remaining buffers.
 */
export function calculateTransferBuffer(
  incomingLeg: JourneyLeg,
  connectingLeg: JourneyLeg,
  transfer: Transfer,
  options?: TransferBufferOptions,
): TransferBufferResult {
  const estimatedTransferMinutes =
    options?.estimatedTransferMinutesOverride ?? transfer.minimumRequiredMinutes;

  const scheduledWindowRaw = diffMinutes(
    connectingLeg.scheduledDeparture,
    incomingLeg.scheduledArrival,
  );
  const scheduledConnectionWindowMinutes =
    scheduledWindowRaw !== null ? Math.floor(scheduledWindowRaw) : null;
  const scheduledBufferMinutes =
    scheduledWindowRaw !== null &&
    typeof estimatedTransferMinutes === 'number' &&
    Number.isFinite(estimatedTransferMinutes) &&
    estimatedTransferMinutes >= 0
      ? Math.floor(scheduledWindowRaw - estimatedTransferMinutes)
      : null;

  let resolvedConnectingDeparture = connectingLeg.scheduledDeparture;
  let departureSource: 'scheduled' | 'expected' = 'scheduled';

  if (
    options?.useExpectedConnectingDeparture &&
    connectingLeg.expectedDeparture !== null &&
    !isUntrustedDataStatus(connectingLeg.provenance.status) &&
    parseIsoTimestampMs(connectingLeg.expectedDeparture) !== null
  ) {
    resolvedConnectingDeparture = connectingLeg.expectedDeparture;
    departureSource = 'expected';
  }

  const arrivalResolution = resolvePredictedArrival(incomingLeg);
  if (arrivalResolution.predictedArrival === null) {
    return {
      transferId: transfer.transferId,
      stationCode: transfer.stationCode,
      resolvedConnectingDeparture,
      departureSource,
      resolvedPredictedArrival: null,
      arrivalSource: arrivalResolution.arrivalSource,
      scheduledConnectionWindowMinutes,
      scheduledBufferMinutes,
      isValid: false,
      remainingBufferMinutes: null,
      exactBufferMinutes: null,
      connectionWindowMinutes: null,
      estimatedTransferMinutes:
        typeof estimatedTransferMinutes === 'number' &&
        Number.isFinite(estimatedTransferMinutes) &&
        estimatedTransferMinutes >= 0
          ? estimatedTransferMinutes
          : null,
      invalidReason: arrivalResolution.reason,
    };
  }

  const buffer = calculateConnectionBuffer({
    connectingDeparture: resolvedConnectingDeparture,
    predictedArrival: arrivalResolution.predictedArrival,
    estimatedTransferMinutes,
  });

  return {
    transferId: transfer.transferId,
    stationCode: transfer.stationCode,
    resolvedConnectingDeparture,
    departureSource,
    resolvedPredictedArrival: arrivalResolution.predictedArrival,
    arrivalSource: arrivalResolution.arrivalSource,
    scheduledConnectionWindowMinutes,
    scheduledBufferMinutes,
    ...buffer,
  };
}
