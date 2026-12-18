import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { Journey, JourneyLeg, Transfer } from '../../shared/src/contracts.ts';
import {
  DeterministicTrainSimulator,
  assessJourneyConnections,
  assessTransferConnection,
  planRecoveryOptions,
} from '../../backend/index.ts';

function makeLeg(overrides: Partial<JourneyLeg> = {}): JourneyLeg {
  return {
    legId: 'leg-1',
    trainNumber: '12051',
    trainName: 'Winter Fog Express',
    originStation: 'NDLS',
    destinationStation: 'AGC',
    scheduledDeparture: '2026-12-31T22:00:00+05:30',
    scheduledArrival: '2026-12-31T23:50:00+05:30',
    expectedDeparture: '2026-12-31T22:00:00+05:30',
    expectedArrival: '2026-12-31T23:50:00+05:30',
    delayMinutes: 0,
    provenance: {
      source: 'national-rail-feed',
      status: 'LIVE',
      isSimulated: false,
      fetchedAt: '2026-12-31T23:45:00+05:30',
      sourceTimestamp: '2026-12-31T23:44:00+05:30',
    },
    ...overrides,
  };
}

function makeTransfer(overrides: Partial<Transfer> = {}): Transfer {
  return {
    transferId: 'tr-1',
    stationCode: 'AGC',
    fromLegId: 'leg-1',
    toLegId: 'leg-2',
    scheduledBufferMinutes: 25,
    effectiveBufferMinutes: null,
    minimumRequiredMinutes: 10,
    riskLevel: 'LOW',
    ...overrides,
  };
}

describe('Phase 5 comprehensive edge cases', () => {
  it('handles normal, tight, and missed connections across New Year midnight rollover', () => {
    const leg1 = makeLeg();
    const leg2 = makeLeg({
      legId: 'leg-2',
      trainNumber: '22415',
      originStation: 'AGC',
      destinationStation: 'JHS',
      scheduledDeparture: '2027-01-01T00:25:00+05:30', // 35 min after 23:50
      scheduledArrival: '2027-01-01T02:45:00+05:30',
      expectedDeparture: '2027-01-01T00:25:00+05:30',
      expectedArrival: '2027-01-01T02:45:00+05:30',
    });
    const transfer = makeTransfer({ minimumRequiredMinutes: 10 });

    // Normal: 35 - 10 = 25 min => SAFE
    const normal = assessTransferConnection({
      journeyId: 'ny-normal',
      incomingLeg: leg1,
      connectingLeg: leg2,
      transfer,
    });
    assert.equal(normal.connectionStatus, 'SAFE');
    assert.equal(normal.remainingBufferMinutes, 25);

    // Tight boundary (0 min): +25 min delay => arrival 2027-01-01T00:15:00+05:30 => 10 - 10 = 0 => HIGH_RISK
    const tightZero = assessTransferConnection({
      journeyId: 'ny-tight',
      incomingLeg: makeLeg({
        expectedArrival: '2027-01-01T00:15:00+05:30',
        delayMinutes: 25,
      }),
      connectingLeg: leg2,
      transfer,
    });
    assert.equal(tightZero.connectionStatus, 'HIGH_RISK');
    assert.equal(tightZero.remainingBufferMinutes, 0);

    // Missed (-1 min): +26 min delay => arrival 00:16 => 9 - 10 = -1 => MISSED
    const missedOne = assessTransferConnection({
      journeyId: 'ny-missed',
      incomingLeg: makeLeg({
        expectedArrival: '2027-01-01T00:16:00+05:30',
        delayMinutes: 26,
      }),
      connectingLeg: leg2,
      transfer,
    });
    assert.equal(missedOne.connectionStatus, 'MISSED');
    assert.equal(missedOne.remainingBufferMinutes, -1);
  });

  it('handles delayed connecting trains both conservatively and optimistically', () => {
    const leg1 = makeLeg({
      expectedArrival: '2027-01-01T00:20:00+05:30', // +30m delay
      delayMinutes: 30,
    });
    const delayedLeg2 = makeLeg({
      legId: 'leg-2',
      trainNumber: '22415',
      originStation: 'AGC',
      destinationStation: 'JHS',
      scheduledDeparture: '2027-01-01T00:25:00+05:30',
      scheduledArrival: '2027-01-01T02:45:00+05:30',
      expectedDeparture: '2027-01-01T00:45:00+05:30', // +20m delay
      expectedArrival: '2027-01-01T03:05:00+05:30',
      delayMinutes: 20,
    });
    const transfer = makeTransfer({ minimumRequiredMinutes: 10 });

    const conservative = assessTransferConnection({
      journeyId: 'conn-delay-cons',
      incomingLeg: leg1,
      connectingLeg: delayedLeg2,
      transfer,
      useExpectedConnectingDeparture: false,
    });
    assert.equal(conservative.connectionStatus, 'MISSED');
    assert.equal(conservative.remainingBufferMinutes, -5);

    const expectedDep = assessTransferConnection({
      journeyId: 'conn-delay-exp',
      incomingLeg: leg1,
      connectingLeg: delayedLeg2,
      transfer,
      useExpectedConnectingDeparture: true,
    });
    assert.equal(expectedDep.connectionStatus, 'WATCH');
    assert.equal(expectedDep.remainingBufferMinutes, 15);
  });

  it('evaluates single-leg journeys cleanly and rejects invalid transfer leg links', () => {
    const singleLegJourney: Journey = {
      journeyId: 'single-leg',
      legs: [makeLeg()],
      transfers: [],
      createdAt: '2026-12-31T20:00:00+05:30',
      updatedAt: '2026-12-31T23:45:00+05:30',
    };

    const singleSafe = assessJourneyConnections({ journey: singleLegJourney });
    assert.equal(singleSafe.overallStatus, 'SAFE');
    assert.equal(singleSafe.contractAssessment.transferRisks.length, 0);

    const singleMissing: Journey = {
      ...singleLegJourney,
      legs: [
        makeLeg({
          provenance: {
            source: 'national-rail-feed',
            status: 'MISSING',
            isSimulated: false,
            fetchedAt: '2026-12-31T23:45:00+05:30',
          },
        }),
      ],
    };
    const singleUnknown = assessJourneyConnections({ journey: singleMissing });
    assert.equal(singleUnknown.overallStatus, 'UNKNOWN');
    assert.equal(singleUnknown.hasMissingOrStaleData, true);

    const brokenTransferJourney: Journey = {
      ...singleLegJourney,
      transfers: [makeTransfer({ toLegId: 'non-existent-leg' })],
    };
    assert.throws(() => {
      assessJourneyConnections({ journey: brokenTransferJourney });
    }, /Invalid transfer/);
  });

  it('respects custom staleThresholdMinutes and triggers recovery on 3-leg journey when second transfer fails', () => {
    const leg1 = makeLeg({
      scheduledDeparture: '2026-12-18T12:00:00Z',
      scheduledArrival: '2026-12-18T14:00:00Z',
      expectedDeparture: '2026-12-18T12:00:00Z',
      expectedArrival: '2026-12-18T14:00:00Z',
      provenance: {
        source: 'national-rail-feed',
        status: 'LIVE',
        isSimulated: false,
        fetchedAt: '2026-12-18T14:30:00Z',
        sourceTimestamp: '2026-12-18T14:24:00Z', // 6 min old
      },
    });
    const leg2 = makeLeg({
      legId: 'leg-2',
      trainNumber: '22415',
      originStation: 'AGC',
      destinationStation: 'JHS',
      scheduledDeparture: '2026-12-18T14:40:00Z',
      scheduledArrival: '2026-12-18T16:00:00Z',
      expectedDeparture: '2026-12-18T14:40:00Z',
      expectedArrival: '2026-12-18T16:35:00Z', // +35m delay => arrives 16:35Z
      delayMinutes: 35,
      provenance: leg1.provenance,
    });
    const leg3 = makeLeg({
      legId: 'leg-3',
      trainNumber: '12951',
      originStation: 'JHS',
      destinationStation: 'BPL',
      scheduledDeparture: '2026-12-18T16:40:00Z', // only 5m before 16:40; minus 10m = -5m MISSED
      scheduledArrival: '2026-12-18T19:00:00Z',
      expectedDeparture: '2026-12-18T16:40:00Z',
      expectedArrival: '2026-12-18T19:00:00Z',
      provenance: leg1.provenance,
    });

    const journey: Journey = {
      journeyId: 'three-leg',
      legs: [leg1, leg2, leg3],
      transfers: [
        makeTransfer({
          transferId: 'tr-1',
          stationCode: 'AGC',
          fromLegId: 'leg-1',
          toLegId: 'leg-2',
          scheduledBufferMinutes: 30,
          minimumRequiredMinutes: 10,
        }),
        makeTransfer({
          transferId: 'tr-2',
          stationCode: 'JHS',
          fromLegId: 'leg-2',
          toLegId: 'leg-3',
          scheduledBufferMinutes: 30,
          minimumRequiredMinutes: 10,
        }),
      ],
      createdAt: '2026-12-18T11:00:00Z',
      updatedAt: '2026-12-18T14:30:00Z',
    };

    // With strict 5-min staleThresholdMinutes, 6-min-old provenance becomes STALE -> UNKNOWN
    const strictStale = assessJourneyConnections({
      journey,
      staleThresholdMinutes: 5,
    });
    assert.equal(strictStale.overallStatus, 'UNKNOWN');
    assert.equal(strictStale.hasMissingOrStaleData, true);

    // With default 10-min threshold: tr-1 is SAFE (+30m), tr-2 is MISSED (-5m) -> triggers recovery from JHS
    const recoveryAlt = [
      makeLeg({
        legId: 'jhs-bpl-alt',
        trainNumber: '12616',
        originStation: 'JHS',
        destinationStation: 'BPL',
        scheduledDeparture: '2026-12-18T17:15:00Z',
        expectedDeparture: '2026-12-18T17:15:00Z',
        scheduledArrival: '2026-12-18T19:30:00Z',
        expectedArrival: '2026-12-18T19:30:00Z',
        provenance: leg1.provenance,
      }),
    ];

    const plan = planRecoveryOptions({
      journey,
      candidateLegs: [recoveryAlt],
    });
    assert.equal(plan.recoveryNeeded, true);
    assert.equal(plan.impactedTransferId, 'tr-2');
    assert.equal(plan.impactedStationCode, 'JHS');
    assert.equal(plan.options.length, 1);
    assert.equal(plan.options[0].catchBufferMinutes, 30); // 17:15 - 16:35 - 10 = 30
  });

  it('runs end-to-end simulator -> risk engine -> recovery engine pipeline preserving SIMULATED markers', () => {
    const sim = new DeterministicTrainSimulator({ scenarioId: 'connection_missed' });
    const simRun = sim.runScenario();
    const recovery = planRecoveryOptions({
      journey: simRun.journey,
      evaluation: simRun.evaluation,
      candidateLegs: sim.getSimulatedAlternativeLegs(),
    });

    assert.equal(simRun.isSimulated, true);
    assert.equal(simRun.contractAssessment.overallRisk, 'CRITICAL');
    assert.equal(recovery.recoveryNeeded, true);
    assert.ok(recovery.contractOptions.length >= 1);
    assert.equal(recovery.options[0].isSimulated, true);
    assert.ok(recovery.contractOptions[0].summary.includes('[SIMULATED]'));
  });
});
