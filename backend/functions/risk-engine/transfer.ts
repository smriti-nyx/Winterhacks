import { diffMinutes } from '../../shared/time.ts';
import type {
  JourneyLeg,
  MobilityAid,
  Transfer,
  TransferCalculationConfig,
  TransferTimeBreakdown,
  WalkingMinutesSource,
} from '../../shared/types.ts';

/**
 * Conservative default parameters for station transfer time estimation.
 */
export const DEFAULT_TRANSFER_CONFIG: Readonly<TransferCalculationConfig> = {
  defaultWalkingMinutes: 8,
  platformChangePenaltyMinutes: 5,
  unknownPlatformPenaltyMinutes: 4,
  safetyAllowanceMinutes: 2,
  stepFreeAccessMinutes: 5,
  mobilityAidMinutes: {
    none: 0,
    wheelchair: 6,
    elderly_assistance: 5,
    stroller: 3,
    luggage: 3,
  },
};

function mergeTransferConfig(
  overrides?: Partial<TransferCalculationConfig>,
): TransferCalculationConfig {
  const mobilityAidMinutes: Record<MobilityAid, number> = {
    ...DEFAULT_TRANSFER_CONFIG.mobilityAidMinutes,
    ...(overrides?.mobilityAidMinutes ?? {}),
  };

  return {
    defaultWalkingMinutes:
      overrides?.defaultWalkingMinutes ?? DEFAULT_TRANSFER_CONFIG.defaultWalkingMinutes,
    platformChangePenaltyMinutes:
      overrides?.platformChangePenaltyMinutes ??
      DEFAULT_TRANSFER_CONFIG.platformChangePenaltyMinutes,
    unknownPlatformPenaltyMinutes:
      overrides?.unknownPlatformPenaltyMinutes ??
      DEFAULT_TRANSFER_CONFIG.unknownPlatformPenaltyMinutes,
    safetyAllowanceMinutes:
      overrides?.safetyAllowanceMinutes ?? DEFAULT_TRANSFER_CONFIG.safetyAllowanceMinutes,
    stepFreeAccessMinutes:
      overrides?.stepFreeAccessMinutes ?? DEFAULT_TRANSFER_CONFIG.stepFreeAccessMinutes,
    mobilityAidMinutes,
  };
}

/**
 * Computes the scheduled connection window `(connectingLeg.scheduledDeparture - incomingLeg.scheduledArrival)`
 * in minutes, handling midnight and date rollovers safely.
 *
 * @param incomingLeg - Arriving train leg.
 * @param connectingLeg - Departing connecting train leg.
 * @returns Scheduled connection window in minutes, or `null` if timestamps are invalid.
 */
export function calculateScheduledConnectionMinutes(
  incomingLeg: JourneyLeg,
  connectingLeg: JourneyLeg,
): number | null {
  const diff = diffMinutes(connectingLeg.scheduledDeparture, incomingLeg.scheduledArrival);
  if (diff === null) {
    return null;
  }
  return Math.floor(diff);
}

/**
 * Estimates total required transfer time (`Ttransfer`) and returns a transparent,
 * component-by-component breakdown with explicit assumptions and unknown factors.
 *
 * @param transfer - Transfer definition between two legs.
 * @param config - Optional partial overrides for transfer estimation constants.
 * @param scheduledConnectionMinutes - Optional precomputed scheduled connection window.
 * @returns Detailed `TransferTimeBreakdown`.
 */
export function calculateTransferTime(
  transfer: Transfer,
  config?: Partial<TransferCalculationConfig>,
  scheduledConnectionMinutes: number | null = null,
): TransferTimeBreakdown {
  const cfg = mergeTransferConfig(config);
  const assumptions: string[] = [];
  const unknownFactors: string[] = [];

  let baseWalkingMinutes: number;
  let walkingMinutesSource: WalkingMinutesSource;

  if (
    typeof transfer.walkingMinutes === 'number' &&
    Number.isFinite(transfer.walkingMinutes) &&
    transfer.walkingMinutes >= 0
  ) {
    baseWalkingMinutes = transfer.walkingMinutes;
    walkingMinutesSource = transfer.walkingMinutesSource ?? 'user_configured';
    assumptions.push(
      `Base walking time of ${baseWalkingMinutes} min (${walkingMinutesSource.replace('_', ' ')}).`,
    );
  } else {
    baseWalkingMinutes = cfg.defaultWalkingMinutes;
    walkingMinutesSource = 'conservative_default';
    assumptions.push(
      `Station walking time not provided; using conservative default of ${baseWalkingMinutes} min.`,
    );
    unknownFactors.push('Actual station walking time is unconfirmed.');
  }

  let platformChangeMinutes = 0;
  if (transfer.platformChange === 'different') {
    platformChangeMinutes = cfg.platformChangePenaltyMinutes;
    assumptions.push(
      `Different arrival/departure platforms confirmed; added ${platformChangeMinutes} min platform transition allowance.`,
    );
  } else if (transfer.platformChange === 'unknown') {
    platformChangeMinutes = cfg.unknownPlatformPenaltyMinutes;
    assumptions.push(
      `Platform assignment unknown; added conservative ${platformChangeMinutes} min contingency.`,
    );
    unknownFactors.push('Arrival or departure platform change status is unknown.');
  } else {
    assumptions.push('Same-platform transfer assumed (0 min platform-change penalty).');
  }

  let accessibilityMinutes = 0;
  const access = transfer.accessibilityRequirements;
  if (access) {
    if (
      typeof access.extraTransferMinutes === 'number' &&
      Number.isFinite(access.extraTransferMinutes) &&
      access.extraTransferMinutes >= 0
    ) {
      accessibilityMinutes = access.extraTransferMinutes;
      assumptions.push(
        `Applied user-specified accessibility allowance of ${accessibilityMinutes} min.`,
      );
    } else {
      if (access.requiresStepFreeAccess) {
        accessibilityMinutes += cfg.stepFreeAccessMinutes;
        assumptions.push(
          `Step-free access requested; added ${cfg.stepFreeAccessMinutes} min allowance.`,
        );
      }
      if (access.mobilityAid && access.mobilityAid !== 'none') {
        const aidExtra = cfg.mobilityAidMinutes[access.mobilityAid] ?? 0;
        if (aidExtra > 0) {
          accessibilityMinutes += aidExtra;
          assumptions.push(
            `Mobility aid (${access.mobilityAid}) specified; added ${aidExtra} min allowance.`,
          );
        }
      }
    }
  }

  const safetyAllowanceMinutes = Math.max(0, cfg.safetyAllowanceMinutes);
  if (safetyAllowanceMinutes > 0) {
    assumptions.push(`Included ${safetyAllowanceMinutes} min safety margin.`);
  }

  const minimumTransferMinutes =
    typeof transfer.minimumTransferMinutes === 'number' &&
    Number.isFinite(transfer.minimumTransferMinutes) &&
    transfer.minimumTransferMinutes >= 0
      ? transfer.minimumTransferMinutes
      : 0;

  if (
    typeof transfer.minimumTransferMinutes !== 'number' ||
    !Number.isFinite(transfer.minimumTransferMinutes) ||
    transfer.minimumTransferMinutes < 0
  ) {
    unknownFactors.push('Station minimum transfer time is missing or invalid; treated as 0 min.');
  }

  const componentSum =
    baseWalkingMinutes + platformChangeMinutes + accessibilityMinutes + safetyAllowanceMinutes;
  const totalEstimatedTransferMinutes = Math.ceil(Math.max(minimumTransferMinutes, componentSum));

  if (minimumTransferMinutes > componentSum) {
    assumptions.push(
      `Station minimum transfer time (${minimumTransferMinutes} min) exceeds component sum (${componentSum} min); enforced minimum.`,
    );
  }

  const resolvedScheduledConnection =
    scheduledConnectionMinutes !== null
      ? scheduledConnectionMinutes
      : typeof transfer.scheduledConnectionMinutes === 'number' &&
          Number.isFinite(transfer.scheduledConnectionMinutes)
        ? transfer.scheduledConnectionMinutes
        : null;

  return {
    scheduledConnectionMinutes: resolvedScheduledConnection,
    baseWalkingMinutes,
    walkingMinutesSource,
    minimumTransferMinutes,
    platformChangeMinutes,
    accessibilityMinutes,
    safetyAllowanceMinutes,
    totalEstimatedTransferMinutes,
    assumptions,
    unknownFactors,
  };
}
