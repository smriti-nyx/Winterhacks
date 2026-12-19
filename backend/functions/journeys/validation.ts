import type { JourneyLeg, Transfer } from '../../../shared/src/contracts.ts';
import { diffMinutes, parseIsoTimestampMs } from '../../shared/time.ts';
import type {
  JourneyLifecycleStatus,
  NotificationPreferences,
} from '../../storage/types.ts';

export interface CreateJourneyInput {
  journeyId?: string;
  title?: string;
  status?: JourneyLifecycleStatus;
  legs: JourneyLeg[];
  transfers?: Transfer[];
  notificationPreferences?: Partial<NotificationPreferences>;
}

export interface UpdateJourneyInput {
  title?: string;
  status?: JourneyLifecycleStatus;
  legs?: JourneyLeg[];
  transfers?: Transfer[];
  notificationPreferences?: Partial<NotificationPreferences>;
}

export class JourneyValidationError extends Error {
  public readonly code = 'VALIDATION_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'JourneyValidationError';
  }
}

const VALID_STATUSES = new Set<JourneyLifecycleStatus>([
  'draft',
  'active',
  'completed',
  'cancelled',
]);

export function sanitizeString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function validateLegs(legs: unknown): JourneyLeg[] {
  if (!Array.isArray(legs) || legs.length === 0) {
    throw new JourneyValidationError('Journey must include at least one leg.');
  }

  const normalized: JourneyLeg[] = [];
  const seenLegIds = new Set<string>();

  for (let i = 0; i < legs.length; i += 1) {
    const raw = legs[i] as Partial<JourneyLeg> | null;
    if (!raw || typeof raw !== 'object') {
      throw new JourneyValidationError(`Leg at index ${i} must be an object.`);
    }

    const legId = sanitizeString(raw.legId) || `leg-${String(i + 1).padStart(2, '0')}`;
    if (seenLegIds.has(legId)) {
      throw new JourneyValidationError(`Duplicate legId "${legId}".`);
    }
    seenLegIds.add(legId);

    const trainNumber = sanitizeString(raw.trainNumber);
    const originStation = sanitizeString(raw.originStation).toUpperCase();
    const destinationStation = sanitizeString(raw.destinationStation).toUpperCase();
    const scheduledDeparture = sanitizeString(raw.scheduledDeparture);
    const scheduledArrival = sanitizeString(raw.scheduledArrival);

    if (!trainNumber || !originStation || !destinationStation) {
      throw new JourneyValidationError(
        `Leg "${legId}" requires trainNumber, originStation, and destinationStation.`,
      );
    }

    if (
      parseIsoTimestampMs(scheduledDeparture) === null ||
      parseIsoTimestampMs(scheduledArrival) === null
    ) {
      throw new JourneyValidationError(
        `Leg "${legId}" requires valid ISO-8601 scheduledDeparture and scheduledArrival with timezone.`,
      );
    }

    const duration = diffMinutes(scheduledArrival, scheduledDeparture);
    if (duration === null || duration <= 0) {
      throw new JourneyValidationError(
        `Leg "${legId}" scheduledArrival must be strictly after scheduledDeparture.`,
      );
    }

    let expectedDeparture: string | null = null;
    if (raw.expectedDeparture !== undefined && raw.expectedDeparture !== null) {
      if (
        typeof raw.expectedDeparture !== 'string' ||
        parseIsoTimestampMs(raw.expectedDeparture) === null
      ) {
        throw new JourneyValidationError(
          `Leg "${legId}" expectedDeparture must be null or a valid ISO-8601 timestamp with timezone.`,
        );
      }
      expectedDeparture = raw.expectedDeparture.trim();
    }

    let expectedArrival: string | null = null;
    if (raw.expectedArrival !== undefined && raw.expectedArrival !== null) {
      if (
        typeof raw.expectedArrival !== 'string' ||
        parseIsoTimestampMs(raw.expectedArrival) === null
      ) {
        throw new JourneyValidationError(
          `Leg "${legId}" expectedArrival must be null or a valid ISO-8601 timestamp with timezone.`,
        );
      }
      expectedArrival = raw.expectedArrival.trim();
    }

    const provenance = raw.provenance ?? {
      source: 'user-submitted-schedule',
      status: 'MISSING',
      isSimulated: false,
      fetchedAt: new Date().toISOString(),
      sourceTimestamp: null,
      note: 'Initial schedule created without live telemetry.',
    };

    normalized.push({
      legId,
      trainNumber,
      trainName: sanitizeString(raw.trainName) || undefined,
      originStation,
      destinationStation,
      scheduledDeparture,
      scheduledArrival,
      expectedDeparture,
      expectedArrival,
      delayMinutes:
        typeof raw.delayMinutes === 'number' && Number.isFinite(raw.delayMinutes)
          ? raw.delayMinutes
          : null,
      provenance,
    });
  }

  return normalized;
}

export function buildOrValidateTransfers(
  legs: JourneyLeg[],
  rawTransfers: unknown,
): Transfer[] {
  const legsById = new Map<string, JourneyLeg>(legs.map((l) => [l.legId, l]));

  if (rawTransfers === undefined) {
    const auto: Transfer[] = [];
    for (let i = 0; i < legs.length - 1; i += 1) {
      const fromLeg = legs[i];
      const toLeg = legs[i + 1];
      const windowMin = diffMinutes(toLeg.scheduledDeparture, fromLeg.scheduledArrival);
      const minRequired = 15;
      auto.push({
        transferId: `transfer-${String(i + 1).padStart(2, '0')}`,
        stationCode: fromLeg.destinationStation,
        fromLegId: fromLeg.legId,
        toLegId: toLeg.legId,
        scheduledBufferMinutes:
          windowMin !== null ? Math.floor(windowMin - minRequired) : 0,
        effectiveBufferMinutes: null,
        minimumRequiredMinutes: minRequired,
        riskLevel: 'LOW',
      });
    }
    return auto;
  }

  if (!Array.isArray(rawTransfers)) {
    throw new JourneyValidationError('transfers must be an array.');
  }

  return rawTransfers.map((item, idx) => {
    const raw = item as Partial<Transfer> | null;
    if (!raw || typeof raw !== 'object') {
      throw new JourneyValidationError(`Transfer at index ${idx} must be an object.`);
    }

    const fromLegId = sanitizeString(raw.fromLegId);
    const toLegId = sanitizeString(raw.toLegId);
    const fromLeg = legsById.get(fromLegId);
    const toLeg = legsById.get(toLegId);

    if (!fromLeg || !toLeg) {
      throw new JourneyValidationError(
        `Transfer at index ${idx} references unknown legId(s): "${fromLegId}" -> "${toLegId}".`,
      );
    }

    const minReq = raw.minimumRequiredMinutes ?? 15;
    if (typeof minReq !== 'number' || !Number.isFinite(minReq) || minReq < 0) {
      throw new JourneyValidationError(
        `Transfer "${raw.transferId ?? idx}" minimumRequiredMinutes must be >= 0.`,
      );
    }

    const windowMin = diffMinutes(toLeg.scheduledDeparture, fromLeg.scheduledArrival);
    const scheduledBuffer =
      typeof raw.scheduledBufferMinutes === 'number' &&
      Number.isFinite(raw.scheduledBufferMinutes)
        ? raw.scheduledBufferMinutes
        : windowMin !== null
          ? Math.floor(windowMin - minReq)
          : 0;

    return {
      transferId:
        sanitizeString(raw.transferId) ||
        `transfer-${String(idx + 1).padStart(2, '0')}`,
      stationCode:
        sanitizeString(raw.stationCode).toUpperCase() || fromLeg.destinationStation,
      fromLegId,
      toLegId,
      scheduledBufferMinutes: scheduledBuffer,
      effectiveBufferMinutes: raw.effectiveBufferMinutes ?? null,
      minimumRequiredMinutes: minReq,
      riskLevel: raw.riskLevel ?? 'LOW',
    };
  });
}

export function normalizeNotificationPreferences(
  prefs?: Partial<NotificationPreferences>,
): NotificationPreferences {
  return {
    enabled: prefs?.enabled ?? true,
    channels:
      Array.isArray(prefs?.channels) && prefs.channels.length > 0
        ? prefs.channels
        : ['in_app'],
    notifyOnRiskLevels:
      Array.isArray(prefs?.notifyOnRiskLevels) && prefs.notifyOnRiskLevels.length > 0
        ? prefs.notifyOnRiskLevels
        : ['MEDIUM', 'HIGH', 'CRITICAL'],
    notifyOnStaleData: prefs?.notifyOnStaleData ?? true,
    quietHours: prefs?.quietHours,
  };
}

export function validateCreateJourneyPayload(body: unknown): CreateJourneyInput {
  if (!body || typeof body !== 'object') {
    throw new JourneyValidationError('Request body must be a JSON object.');
  }

  const raw = body as Partial<CreateJourneyInput>;
  const status = raw.status ?? 'active';
  if (!VALID_STATUSES.has(status)) {
    throw new JourneyValidationError(`Invalid journey status "${status}".`);
  }

  const legs = validateLegs(raw.legs);
  const transfers = buildOrValidateTransfers(legs, raw.transfers);

  return {
    journeyId: sanitizeString(raw.journeyId) || undefined,
    title: sanitizeString(raw.title) || undefined,
    status,
    legs,
    transfers,
    notificationPreferences: normalizeNotificationPreferences(
      raw.notificationPreferences,
    ),
  };
}

export function validateUpdateJourneyPayload(body: unknown): UpdateJourneyInput {
  if (!body || typeof body !== 'object') {
    throw new JourneyValidationError('Request body must be a JSON object.');
  }
  const raw = body as Partial<UpdateJourneyInput>;

  if (raw.status !== undefined && !VALID_STATUSES.has(raw.status)) {
    throw new JourneyValidationError(`Invalid journey status "${raw.status}".`);
  }

  const result: UpdateJourneyInput = {};
  if (raw.title !== undefined) {
    result.title = sanitizeString(raw.title);
  }
  if (raw.status !== undefined) {
    result.status = raw.status;
  }
  if (raw.legs !== undefined) {
    result.legs = validateLegs(raw.legs);
  }
  if (raw.transfers !== undefined) {
    if (!result.legs) {
      throw new JourneyValidationError(
        'Cannot update transfers without providing the corresponding legs array.',
      );
    }
    result.transfers = buildOrValidateTransfers(result.legs, raw.transfers);
  }
  if (raw.notificationPreferences !== undefined) {
    result.notificationPreferences = raw.notificationPreferences;
  }

  return result;
}
