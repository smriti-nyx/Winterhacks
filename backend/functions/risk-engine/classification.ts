import type { RiskLevel, Transfer } from '../../../shared/src/contracts.ts';

/**
 * Fog Mode connection feasibility classification bands.
 */
export type ConnectionStatus =
  | 'SAFE'
  | 'WATCH'
  | 'HIGH_RISK'
  | 'MISSED'
  | 'UNKNOWN';

/**
 * Configurable buffer thresholds (in minutes) for connection classification.
 */
export interface ConnectionRiskThresholds {
  /** Minimum buffer (inclusive) required for `SAFE`. Default: 20. */
  safeMinBufferMinutes: number;
  /** Minimum buffer (inclusive) required for `WATCH`. Default: 5. */
  watchMinBufferMinutes: number;
  /** Minimum buffer (inclusive) required for `HIGH_RISK` (below this => `MISSED`). Default: 0. */
  highRiskMinBufferMinutes: number;
}

/**
 * Default deterministic classification thresholds.
 */
export const DEFAULT_CONNECTION_RISK_THRESHOLDS: Readonly<ConnectionRiskThresholds> = {
  safeMinBufferMinutes: 20,
  watchMinBufferMinutes: 5,
  highRiskMinBufferMinutes: 0,
};

/**
 * Optional station-level transfer adjustments layered on top of `Transfer.minimumRequiredMinutes`.
 */
export interface StationTransferAssumptions {
  platformChange?: 'UNKNOWN' | 'SAME' | 'DIFFERENT';
  walkingMinutesOverride?: number;
  accessibilityExtraMinutes?: number;
  safetyAllowanceMinutes?: number;
}

export interface TransferAllowanceConfig {
  differentPlatformPenaltyMinutes: number;
  unknownPlatformPenaltyMinutes: number;
  defaultSafetyAllowanceMinutes: number;
}

export const DEFAULT_TRANSFER_ALLOWANCE_CONFIG: Readonly<TransferAllowanceConfig> = {
  differentPlatformPenaltyMinutes: 5,
  unknownPlatformPenaltyMinutes: 4,
  defaultSafetyAllowanceMinutes: 0,
};

export interface EffectiveTransferResolution {
  isValid: boolean;
  effectiveTransferMinutes: number | null;
  minimumRequiredMinutes: number;
  baseTransferMinutes: number;
  platformPenaltyMinutes: number;
  accessibilityExtraMinutes: number;
  safetyAllowanceMinutes: number;
  assumptions: string[];
  unknownFactors: string[];
}

function mergeThresholds(
  overrides?: Partial<ConnectionRiskThresholds>,
): ConnectionRiskThresholds {
  const merged: ConnectionRiskThresholds = {
    safeMinBufferMinutes:
      overrides?.safeMinBufferMinutes ??
      DEFAULT_CONNECTION_RISK_THRESHOLDS.safeMinBufferMinutes,
    watchMinBufferMinutes:
      overrides?.watchMinBufferMinutes ??
      DEFAULT_CONNECTION_RISK_THRESHOLDS.watchMinBufferMinutes,
    highRiskMinBufferMinutes:
      overrides?.highRiskMinBufferMinutes ??
      DEFAULT_CONNECTION_RISK_THRESHOLDS.highRiskMinBufferMinutes,
  };

  if (
    !Number.isFinite(merged.safeMinBufferMinutes) ||
    !Number.isFinite(merged.watchMinBufferMinutes) ||
    !Number.isFinite(merged.highRiskMinBufferMinutes) ||
    merged.safeMinBufferMinutes < merged.watchMinBufferMinutes ||
    merged.watchMinBufferMinutes < merged.highRiskMinBufferMinutes
  ) {
    throw new Error(
      `Invalid ConnectionRiskThresholds: require safe (${merged.safeMinBufferMinutes}) >= watch (${merged.watchMinBufferMinutes}) >= highRisk (${merged.highRiskMinBufferMinutes}).`,
    );
  }

  return merged;
}

/**
 * Classifies a remaining connection buffer (in minutes) into
 * `SAFE`, `WATCH`, `HIGH_RISK`, `MISSED`, or `UNKNOWN`.
 *
 * @param bufferMinutes - Remaining buffer in minutes, or `null` when unavailable.
 * @param thresholds - Optional configurable buffer thresholds.
 * @returns Deterministic `ConnectionStatus`.
 */
export function classifyConnectionBuffer(
  bufferMinutes: number | null | undefined,
  thresholds?: Partial<ConnectionRiskThresholds>,
): ConnectionStatus {
  const merged = mergeThresholds(thresholds);

  if (typeof bufferMinutes !== 'number' || !Number.isFinite(bufferMinutes)) {
    return 'UNKNOWN';
  }
  if (bufferMinutes >= merged.safeMinBufferMinutes) {
    return 'SAFE';
  }
  if (bufferMinutes >= merged.watchMinBufferMinutes) {
    return 'WATCH';
  }
  if (bufferMinutes >= merged.highRiskMinBufferMinutes) {
    return 'HIGH_RISK';
  }
  return 'MISSED';
}

/**
 * Maps a Fog Mode `ConnectionStatus` to the canonical `@winterhacks/shared` `RiskLevel`.
 * Note: `UNKNOWN` maps conservatively to `'HIGH'` so uncertain connections are never labelled `'LOW'`.
 *
 * @param status - Fog Mode connection classification.
 * @returns Shared contract `RiskLevel` (`LOW | MEDIUM | HIGH | CRITICAL`).
 */
export function toContractRiskLevel(status: ConnectionStatus): RiskLevel {
  switch (status) {
    case 'SAFE':
      return 'LOW';
    case 'WATCH':
      return 'MEDIUM';
    case 'HIGH_RISK':
      return 'HIGH';
    case 'MISSED':
      return 'CRITICAL';
    case 'UNKNOWN':
      return 'HIGH';
  }
}

/**
 * Maps a `ConnectionStatus` to a deterministic heuristic indicator in `[0, 1]`
 * for the shared `RiskAssessment.transferRisks[].missProbability` field.
 * Note: This is a deterministic band indicator, not a calibrated statistical probability.
 */
export function toHeuristicMissIndicator(status: ConnectionStatus): number {
  switch (status) {
    case 'SAFE':
      return 0.05;
    case 'WATCH':
      return 0.35;
    case 'HIGH_RISK':
      return 0.7;
    case 'MISSED':
      return 0.95;
    case 'UNKNOWN':
      return 0.5;
  }
}

/**
 * Resolves the effective station transfer duration (`Ttransfer`) from a canonical
 * `Transfer` contract and optional station/accessibility assumptions.
 *
 * Always respects `transfer.minimumRequiredMinutes` as a lower bound when valid.
 *
 * @param transfer - Canonical `Transfer` from `@winterhacks/shared`.
 * @param assumptions - Optional platform, walking, accessibility, and safety adjustments.
 * @param allowanceConfig - Optional penalty defaults.
 * @returns Detailed `EffectiveTransferResolution`.
 */
export function resolveEffectiveTransferMinutes(
  transfer: Transfer,
  assumptions?: StationTransferAssumptions,
  allowanceConfig?: Partial<TransferAllowanceConfig>,
): EffectiveTransferResolution {
  const cfg: TransferAllowanceConfig = {
    differentPlatformPenaltyMinutes:
      allowanceConfig?.differentPlatformPenaltyMinutes ??
      DEFAULT_TRANSFER_ALLOWANCE_CONFIG.differentPlatformPenaltyMinutes,
    unknownPlatformPenaltyMinutes:
      allowanceConfig?.unknownPlatformPenaltyMinutes ??
      DEFAULT_TRANSFER_ALLOWANCE_CONFIG.unknownPlatformPenaltyMinutes,
    defaultSafetyAllowanceMinutes:
      allowanceConfig?.defaultSafetyAllowanceMinutes ??
      DEFAULT_TRANSFER_ALLOWANCE_CONFIG.defaultSafetyAllowanceMinutes,
  };

  const notes: string[] = [];
  const unknownFactors: string[] = [];

  if (
    typeof transfer.minimumRequiredMinutes !== 'number' ||
    !Number.isFinite(transfer.minimumRequiredMinutes) ||
    transfer.minimumRequiredMinutes < 0
  ) {
    unknownFactors.push('Station minimumRequiredMinutes is missing or invalid.');
    return {
      isValid: false,
      effectiveTransferMinutes: null,
      minimumRequiredMinutes: 0,
      baseTransferMinutes: 0,
      platformPenaltyMinutes: 0,
      accessibilityExtraMinutes: 0,
      safetyAllowanceMinutes: 0,
      assumptions: notes,
      unknownFactors,
    };
  }

  const minimumRequiredMinutes = transfer.minimumRequiredMinutes;

  let baseTransferMinutes = minimumRequiredMinutes;
  if (assumptions?.walkingMinutesOverride !== undefined) {
    if (
      !Number.isFinite(assumptions.walkingMinutesOverride) ||
      assumptions.walkingMinutesOverride < 0
    ) {
      unknownFactors.push('Provided walkingMinutesOverride is invalid.');
      return {
        isValid: false,
        effectiveTransferMinutes: null,
        minimumRequiredMinutes,
        baseTransferMinutes: 0,
        platformPenaltyMinutes: 0,
        accessibilityExtraMinutes: 0,
        safetyAllowanceMinutes: 0,
        assumptions: notes,
        unknownFactors,
      };
    }
    baseTransferMinutes = assumptions.walkingMinutesOverride;
    notes.push(`Used walking time assumption of ${baseTransferMinutes} min.`);
  } else {
    notes.push(`Used station minimumRequiredMinutes (${minimumRequiredMinutes} min).`);
  }

  let platformPenaltyMinutes = 0;
  if (assumptions?.platformChange === 'DIFFERENT') {
    platformPenaltyMinutes = cfg.differentPlatformPenaltyMinutes;
    notes.push(
      `Platform change confirmed: added ${platformPenaltyMinutes} min transition allowance.`,
    );
  } else if (assumptions?.platformChange === 'UNKNOWN') {
    platformPenaltyMinutes = cfg.unknownPlatformPenaltyMinutes;
    notes.push(
      `Platform assignment unknown: added conservative ${platformPenaltyMinutes} min contingency.`,
    );
    unknownFactors.push('Arrival/departure platform assignment is unconfirmed.');
  } else if (assumptions?.platformChange === 'SAME') {
    notes.push('Same-platform transfer assumed (0 min platform penalty).');
  }

  let accessibilityExtraMinutes = 0;
  if (assumptions?.accessibilityExtraMinutes !== undefined) {
    if (
      !Number.isFinite(assumptions.accessibilityExtraMinutes) ||
      assumptions.accessibilityExtraMinutes < 0
    ) {
      unknownFactors.push('Provided accessibilityExtraMinutes is invalid.');
      return {
        isValid: false,
        effectiveTransferMinutes: null,
        minimumRequiredMinutes,
        baseTransferMinutes,
        platformPenaltyMinutes,
        accessibilityExtraMinutes: 0,
        safetyAllowanceMinutes: 0,
        assumptions: notes,
        unknownFactors,
      };
    }
    accessibilityExtraMinutes = assumptions.accessibilityExtraMinutes;
    if (accessibilityExtraMinutes > 0) {
      notes.push(`Added ${accessibilityExtraMinutes} min accessibility allowance.`);
    }
  }

  const safetyAllowanceMinutes =
    assumptions?.safetyAllowanceMinutes ?? cfg.defaultSafetyAllowanceMinutes;
  if (!Number.isFinite(safetyAllowanceMinutes) || safetyAllowanceMinutes < 0) {
    unknownFactors.push('Provided safetyAllowanceMinutes is invalid.');
    return {
      isValid: false,
      effectiveTransferMinutes: null,
      minimumRequiredMinutes,
      baseTransferMinutes,
      platformPenaltyMinutes,
      accessibilityExtraMinutes,
      safetyAllowanceMinutes: 0,
      assumptions: notes,
      unknownFactors,
    };
  }
  if (safetyAllowanceMinutes > 0) {
    notes.push(`Included ${safetyAllowanceMinutes} min safety margin.`);
  }

  const summed =
    baseTransferMinutes +
    platformPenaltyMinutes +
    accessibilityExtraMinutes +
    safetyAllowanceMinutes;
  const effectiveTransferMinutes = Math.ceil(Math.max(minimumRequiredMinutes, summed));

  if (minimumRequiredMinutes > summed) {
    notes.push(
      `Enforced station minimumRequiredMinutes floor (${minimumRequiredMinutes} min > ${summed} min).`,
    );
  }

  return {
    isValid: true,
    effectiveTransferMinutes,
    minimumRequiredMinutes,
    baseTransferMinutes,
    platformPenaltyMinutes,
    accessibilityExtraMinutes,
    safetyAllowanceMinutes,
    assumptions: notes,
    unknownFactors,
  };
}
