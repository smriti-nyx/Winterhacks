import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_TRANSFER_CONFIG,
  calculateScheduledConnectionMinutes,
  calculateTransferTime,
} from '../../backend/functions/risk-engine/index.ts';
import type { JourneyLeg, Transfer } from '../../backend/shared/index.ts';

const incomingLeg: JourneyLeg = {
  legId: 'leg-1',
  trainNumber: '12051',
  trainName: 'Winter Fog Express',
  originStationCode: 'NDLS',
  destinationStationCode: 'AGC',
  scheduledDeparture: '2026-12-18T18:30:00+05:30',
  scheduledArrival: '2026-12-18T23:50:00+05:30',
  serviceDate: '2026-12-18',
};

const connectingLeg: JourneyLeg = {
  legId: 'leg-2',
  trainNumber: '22415',
  trainName: 'Midnight Connector',
  originStationCode: 'AGC',
  destinationStationCode: 'JHS',
  scheduledDeparture: '2026-12-19T00:25:00+05:30',
  scheduledArrival: '2026-12-19T02:40:00+05:30',
  serviceDate: '2026-12-19',
};

describe('transfer-time calculations', () => {
  it('computes scheduled connection minutes across midnight rollover', () => {
    const minutes = calculateScheduledConnectionMinutes(incomingLeg, connectingLeg);
    assert.equal(minutes, 35);
  });

  it('computes transfer time breakdown for same vs different vs unknown platforms', () => {
    const baseTransfer: Transfer = {
      transferId: 't-1',
      fromLegId: 'leg-1',
      toLegId: 'leg-2',
      stationCode: 'AGC',
      scheduledConnectionMinutes: 35,
      minimumTransferMinutes: 8,
      walkingMinutes: 7,
      walkingMinutesSource: 'station_data',
      platformChange: 'same',
    };

    const samePlatform = calculateTransferTime(baseTransfer);
    // 7 walking + 0 platform + 2 safety = 9
    assert.equal(samePlatform.totalEstimatedTransferMinutes, 9);
    assert.equal(samePlatform.platformChangeMinutes, 0);
    assert.equal(samePlatform.unknownFactors.length, 0);

    const diffPlatform = calculateTransferTime({
      ...baseTransfer,
      platformChange: 'different',
    });
    // 7 + 5 + 2 = 14
    assert.equal(
      diffPlatform.totalEstimatedTransferMinutes,
      7 + DEFAULT_TRANSFER_CONFIG.platformChangePenaltyMinutes + DEFAULT_TRANSFER_CONFIG.safetyAllowanceMinutes,
    );

    const unknownPlatform = calculateTransferTime({
      ...baseTransfer,
      walkingMinutes: undefined,
      platformChange: 'unknown',
    });
    // 8 conservative default + 4 unknown platform + 2 safety = 14
    assert.equal(unknownPlatform.walkingMinutesSource, 'conservative_default');
    assert.equal(unknownPlatform.totalEstimatedTransferMinutes, 14);
    assert.equal(unknownPlatform.unknownFactors.length, 2);
  });

  it('applies accessibility and mobility aid allowances and respects station minimum transfer floor', () => {
    const transfer: Transfer = {
      transferId: 't-acc',
      fromLegId: 'leg-1',
      toLegId: 'leg-2',
      stationCode: 'AGC',
      scheduledConnectionMinutes: 35,
      minimumTransferMinutes: 10,
      walkingMinutes: 6,
      platformChange: 'different',
      accessibilityRequirements: {
        requiresStepFreeAccess: true,
        mobilityAid: 'wheelchair',
      },
    };

    const breakdown = calculateTransferTime(transfer);
    // 6 walking + 5 platform + (5 step-free + 6 wheelchair) + 2 safety = 24
    assert.equal(breakdown.accessibilityMinutes, 11);
    assert.equal(breakdown.totalEstimatedTransferMinutes, 24);

    // Explicit extraTransferMinutes overrides heuristic calculation
    const explicitOverride = calculateTransferTime({
      ...transfer,
      accessibilityRequirements: {
        requiresStepFreeAccess: true,
        mobilityAid: 'wheelchair',
        extraTransferMinutes: 15,
      },
    });
    assert.equal(explicitOverride.accessibilityMinutes, 15);
    assert.equal(explicitOverride.totalEstimatedTransferMinutes, 28);

    // Enforces minimumTransferMinutes when higher than component sum
    const minimumFloor = calculateTransferTime({
      transferId: 't-floor',
      fromLegId: 'leg-1',
      toLegId: 'leg-2',
      stationCode: 'AGC',
      scheduledConnectionMinutes: 35,
      minimumTransferMinutes: 25,
      walkingMinutes: 5,
      platformChange: 'same',
    });
    assert.equal(minimumFloor.totalEstimatedTransferMinutes, 25);
  });
});
