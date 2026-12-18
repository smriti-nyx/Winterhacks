import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { JourneyLeg, Transfer } from '../../shared/src/contracts.ts';
import {
  calculateConnectionBuffer,
  calculateTransferBuffer,
  resolvePredictedArrival,
} from '../../backend/functions/risk-engine/buffer.ts';

function makeLeg(overrides: Partial<JourneyLeg> = {}): JourneyLeg {
  return {
    legId: 'leg-1',
    trainNumber: '12051',
    trainName: 'Winter Fog Express',
    originStation: 'NDLS',
    destinationStation: 'AGC',
    scheduledDeparture: '2026-12-18T13:00:00Z',
    scheduledArrival: '2026-12-18T14:48:00Z',
    expectedDeparture: '2026-12-18T13:00:00Z',
    expectedArrival: '2026-12-18T14:48:00Z',
    delayMinutes: 0,
    provenance: {
      source: 'fog-mode-simulator',
      status: 'SIMULATED',
      isSimulated: true,
      fetchedAt: '2026-12-18T14:45:00Z',
      sourceTimestamp: '2026-12-18T14:44:00Z',
    },
    ...overrides,
  };
}

describe('deterministic connection buffer calculator', () => {
  it('computes positive, tight, zero, and negative buffers accurately', () => {
    // 15:23 - 14:48 = 35 min; minus 15 transfer = +20 min
    const safe = calculateConnectionBuffer({
      connectingDeparture: '2026-12-18T15:23:00Z',
      predictedArrival: '2026-12-18T14:48:00Z',
      estimatedTransferMinutes: 15,
    });
    assert.equal(safe.isValid, true);
    assert.equal(safe.connectionWindowMinutes, 35);
    assert.equal(safe.remainingBufferMinutes, 20);
    assert.equal(safe.exactBufferMinutes, 20);

    // Zero buffer: 15:03 - 14:48 = 15 min; minus 15 transfer = 0 min
    const exactZero = calculateConnectionBuffer({
      connectingDeparture: '2026-12-18T15:03:00Z',
      predictedArrival: '2026-12-18T14:48:00Z',
      estimatedTransferMinutes: 15,
    });
    assert.equal(exactZero.isValid, true);
    assert.equal(exactZero.remainingBufferMinutes, 0);

    // Negative buffer: 15:20 - 15:12 = 8 min; minus 15 transfer = -7 min
    const missed = calculateConnectionBuffer({
      connectingDeparture: '2026-12-18T15:20:00Z',
      predictedArrival: '2026-12-18T15:12:00Z',
      estimatedTransferMinutes: 15,
    });
    assert.equal(missed.isValid, true);
    assert.equal(missed.remainingBufferMinutes, -7);
  });

  it('floors fractional buffers conservatively and handles midnight/timezone rollovers', () => {
    // 15:20:00 - 15:00:12 = 19.8 min; minus 15 = 4.8 min -> floor = 4 min
    const fractional = calculateConnectionBuffer({
      connectingDeparture: '2026-12-18T15:20:00Z',
      predictedArrival: '2026-12-18T15:00:12Z',
      estimatedTransferMinutes: 15,
    });
    assert.equal(fractional.isValid, true);
    assert.equal(fractional.remainingBufferMinutes, 4);
    assert.ok(Math.abs((fractional.exactBufferMinutes ?? 0) - 4.8) < 1e-9);

    // Midnight rollover & mixed timezone offsets (+05:30 vs Z):
    // 2026-12-18T23:50:00+05:30 == 18:20Z; 2026-12-19T00:25:00+05:30 == 18:55Z => 35 min - 10 = 25 min
    const rollover = calculateConnectionBuffer({
      connectingDeparture: '2026-12-18T18:55:00Z',
      predictedArrival: '2026-12-18T23:50:00+05:30',
      estimatedTransferMinutes: 10,
    });
    assert.equal(rollover.isValid, true);
    assert.equal(rollover.connectionWindowMinutes, 35);
    assert.equal(rollover.remainingBufferMinutes, 25);
  });

  it('rejects missing/malformed timestamps and negative/NaN transfer durations safely', () => {
    const missingDeparture = calculateConnectionBuffer({
      connectingDeparture: null,
      predictedArrival: '2026-12-18T14:48:00Z',
      estimatedTransferMinutes: 15,
    });
    assert.equal(missingDeparture.isValid, false);
    assert.equal(missingDeparture.remainingBufferMinutes, null);

    const invalidArrival = calculateConnectionBuffer({
      connectingDeparture: '2026-12-18T15:20:00Z',
      predictedArrival: '2026-02-30T14:48:00Z',
      estimatedTransferMinutes: 15,
    });
    assert.equal(invalidArrival.isValid, false);
    assert.equal(invalidArrival.remainingBufferMinutes, null);

    const negativeTransfer = calculateConnectionBuffer({
      connectingDeparture: '2026-12-18T15:20:00Z',
      predictedArrival: '2026-12-18T14:48:00Z',
      estimatedTransferMinutes: -5,
    });
    assert.equal(negativeTransfer.isValid, false);
    assert.equal(negativeTransfer.remainingBufferMinutes, null);
  });

  it('integrates with shared JourneyLeg and Transfer contracts and respects provenance status', () => {
    const incomingDelayed = makeLeg({
      expectedArrival: null,
      delayMinutes: 12, // 14:48 + 12 = 15:00Z
    });
    const connectingLeg = makeLeg({
      legId: 'leg-2',
      trainNumber: '22415',
      originStation: 'AGC',
      destinationStation: 'JHS',
      scheduledDeparture: '2026-12-18T15:23:00Z',
      scheduledArrival: '2026-12-18T17:40:00Z',
      expectedDeparture: '2026-12-18T15:33:00Z', // connecting train delayed +10 min
      expectedArrival: '2026-12-18T17:50:00Z',
      delayMinutes: 10,
    });
    const transfer: Transfer = {
      transferId: 'tr-1',
      stationCode: 'AGC',
      fromLegId: 'leg-1',
      toLegId: 'leg-2',
      scheduledBufferMinutes: 20,
      effectiveBufferMinutes: null,
      minimumRequiredMinutes: 15,
      riskLevel: 'LOW',
    };

    // Conservative default uses connectingLeg.scheduledDeparture (15:23 - 15:00 - 15 = 8 min)
    const conservative = calculateTransferBuffer(incomingDelayed, connectingLeg, transfer);
    assert.equal(conservative.isValid, true);
    assert.equal(conservative.arrivalSource, 'scheduled_plus_delay');
    assert.equal(conservative.departureSource, 'scheduled');
    assert.equal(conservative.scheduledBufferMinutes, 20);
    assert.equal(conservative.remainingBufferMinutes, 8);

    // Optional expected connecting departure (15:33 - 15:00 - 15 = 18 min)
    const withExpectedConnecting = calculateTransferBuffer(
      incomingDelayed,
      connectingLeg,
      transfer,
      { useExpectedConnectingDeparture: true },
    );
    assert.equal(withExpectedConnecting.departureSource, 'expected');
    assert.equal(withExpectedConnecting.remainingBufferMinutes, 18);

    // Override transfer time
    const withOverride = calculateTransferBuffer(incomingDelayed, connectingLeg, transfer, {
      estimatedTransferMinutesOverride: 20,
    });
    assert.equal(withOverride.remainingBufferMinutes, 3);
  });

  it('refuses to compute a numeric buffer when provenance is STALE or MISSING or arrival is unknown', () => {
    const staleIncoming = makeLeg({
      provenance: {
        source: 'national-rail',
        status: 'STALE',
        isSimulated: false,
        fetchedAt: '2026-12-18T14:50:00Z',
        sourceTimestamp: '2026-12-18T14:15:00Z',
      },
    });
    const missingDataIncoming = makeLeg({
      expectedArrival: null,
      delayMinutes: null,
      provenance: {
        source: 'national-rail',
        status: 'MISSING',
        isSimulated: false,
        fetchedAt: '2026-12-18T14:50:00Z',
      },
    });
    const connectingLeg = makeLeg({
      legId: 'leg-2',
      scheduledDeparture: '2026-12-18T15:23:00Z',
    });
    const transfer: Transfer = {
      transferId: 'tr-1',
      stationCode: 'AGC',
      fromLegId: 'leg-1',
      toLegId: 'leg-2',
      scheduledBufferMinutes: 20,
      effectiveBufferMinutes: null,
      minimumRequiredMinutes: 15,
      riskLevel: 'LOW',
    };

    assert.equal(resolvePredictedArrival(staleIncoming).arrivalSource, 'unavailable');
    const staleResult = calculateTransferBuffer(staleIncoming, connectingLeg, transfer);
    assert.equal(staleResult.isValid, false);
    assert.equal(staleResult.remainingBufferMinutes, null);
    assert.equal(staleResult.scheduledBufferMinutes, 20);

    const missingResult = calculateTransferBuffer(missingDataIncoming, connectingLeg, transfer);
    assert.equal(missingResult.isValid, false);
    assert.equal(missingResult.remainingBufferMinutes, null);
  });
});
