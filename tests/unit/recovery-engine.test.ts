import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { JourneyLeg } from '../../shared/src/contracts.ts';
import {
  DeterministicTrainSimulator,
  OPERATOR_VERIFICATION_NOTICE,
  planRecoveryOptions,
} from '../../backend/index.ts';

function makeAltLeg(overrides: Partial<JourneyLeg> = {}): JourneyLeg {
  return {
    legId: 'alt-1',
    trainNumber: '90001',
    trainName: 'Recovery Express',
    originStation: 'AGC',
    destinationStation: 'JHS',
    scheduledDeparture: '2026-12-18T16:00:00Z',
    scheduledArrival: '2026-12-18T18:10:00Z',
    expectedDeparture: '2026-12-18T16:00:00Z',
    expectedArrival: '2026-12-18T18:10:00Z',
    delayMinutes: 0,
    provenance: {
      source: 'national-rail-feed',
      status: 'LIVE',
      isSimulated: false,
      fetchedAt: '2026-12-18T14:45:00Z',
      sourceTimestamp: '2026-12-18T14:44:00Z',
    },
    ...overrides,
  };
}

describe('Phase 4 Recovery Engine', () => {
  it('returns recoveryNeeded=false when connection is SAFE by default', () => {
    const sim = new DeterministicTrainSimulator({ scenarioId: 'train_on_time' });
    const simResult = sim.runScenario();

    const plan = planRecoveryOptions({
      journey: simResult.journey,
      evaluation: simResult.evaluation,
      candidateLegs: sim.getSimulatedAlternativeLegs(),
    });

    assert.equal(plan.recoveryNeeded, false);
    assert.equal(plan.options.length, 0);
    assert.equal(plan.impactedStatus, 'SAFE');
  });

  it('identifies feasible alternatives, rejects too-early options, and ranks deterministically on missed connection', () => {
    const sim = new DeterministicTrainSimulator({ scenarioId: 'connection_missed' });
    const simResult = sim.runScenario();

    const plan = planRecoveryOptions({
      journey: simResult.journey,
      evaluation: simResult.evaluation,
      candidateLegs: sim.getSimulatedAlternativeLegs(),
    });

    assert.equal(plan.recoveryNeeded, true);
    assert.equal(plan.impactedStatus, 'MISSED');
    assert.equal(plan.impactedStationCode, 'AGC');

    // 12002 departs at 15:25Z; incoming arrives 15:18Z + 15m transfer = 15:33Z => rejected (-8m)
    assert.equal(plan.rejectedCandidates.length, 1);
    assert.deepEqual(plan.rejectedCandidates[0].trainNumbers, ['12002']);
    assert.equal(plan.rejectedCandidates[0].catchBufferMinutes, -8);

    // 3 feasible options ranked by earliest final arrival: 12628 (18:00Z), 12156 (18:30Z), 11078 (19:05Z)
    assert.equal(plan.options.length, 3);
    assert.deepEqual(
      plan.options.map((o) => o.contractOption.legs[0].trainNumber),
      ['12628', '12156', '11078'],
    );
    assert.deepEqual(
      plan.options.map((o) => o.rank),
      [1, 2, 3],
    );

    const top = plan.options[0];
    assert.equal(top.feasibility, 'FEASIBLE');
    assert.equal(top.isSimulated, true);
    assert.equal(top.dataStatus, 'SIMULATED');
    assert.equal(top.catchBufferMinutes, 17); // 15:50 - 15:18 - 15 = 17
    assert.equal(top.stationWaitMinutes, 32); // 15:50 - 15:18 = 32
    assert.equal(top.additionalWaitMinutes, 0); // 32 <= original scheduled wait 35
    assert.equal(top.arrivalDeltaMinutes, 20); // 18:00 vs 17:40 original
    assert.ok(top.contractOption.summary.startsWith('[SIMULATED]'));
    assert.equal(top.explanation.operatorVerificationNotice, OPERATOR_VERIFICATION_NOTICE);
    assert.ok(top.explanation.rankingFactors.length >= 4);
  });

  it('prefers direct 0-transfer over multi-transfer when destination arrival ties, and rejects infeasible internal hops', () => {
    const sim = new DeterministicTrainSimulator({ scenarioId: 'connection_missed' });
    const simResult = sim.runScenario();

    const directOption = [
      makeAltLeg({
        legId: 'direct-1',
        trainNumber: 'D-100',
        scheduledDeparture: '2026-12-18T16:00:00Z',
        expectedDeparture: '2026-12-18T16:00:00Z',
        scheduledArrival: '2026-12-18T18:30:00Z',
        expectedArrival: '2026-12-18T18:30:00Z',
      }),
    ];

    const multiTransferSameArrival = [
      makeAltLeg({
        legId: 'hop-1',
        trainNumber: 'M-101',
        originStation: 'AGC',
        destinationStation: 'GWL',
        scheduledDeparture: '2026-12-18T15:55:00Z',
        expectedDeparture: '2026-12-18T15:55:00Z',
        scheduledArrival: '2026-12-18T17:00:00Z',
        expectedArrival: '2026-12-18T17:00:00Z',
      }),
      makeAltLeg({
        legId: 'hop-2',
        trainNumber: 'M-102',
        originStation: 'GWL',
        destinationStation: 'JHS',
        scheduledDeparture: '2026-12-18T17:20:00Z', // 20m - 15m = +5m feasible internal hop
        expectedDeparture: '2026-12-18T17:20:00Z',
        scheduledArrival: '2026-12-18T18:30:00Z',
        expectedArrival: '2026-12-18T18:30:00Z',
      }),
    ];

    const brokenInternalHop = [
      makeAltLeg({
        legId: 'bad-hop-1',
        trainNumber: 'B-201',
        originStation: 'AGC',
        destinationStation: 'GWL',
        scheduledDeparture: '2026-12-18T15:55:00Z',
        expectedDeparture: '2026-12-18T15:55:00Z',
        scheduledArrival: '2026-12-18T17:00:00Z',
        expectedArrival: '2026-12-18T17:00:00Z',
      }),
      makeAltLeg({
        legId: 'bad-hop-2',
        trainNumber: 'B-202',
        originStation: 'GWL',
        destinationStation: 'JHS',
        scheduledDeparture: '2026-12-18T17:05:00Z', // only 5m < 15m minimum -> infeasible
        expectedDeparture: '2026-12-18T17:05:00Z',
        scheduledArrival: '2026-12-18T18:00:00Z',
        expectedArrival: '2026-12-18T18:00:00Z',
      }),
    ];

    const plan = planRecoveryOptions({
      journey: simResult.journey,
      evaluation: simResult.evaluation,
      candidateLegs: [multiTransferSameArrival, brokenInternalHop, directOption],
    });

    assert.equal(plan.options.length, 2);
    assert.equal(plan.options[0].contractOption.legs[0].trainNumber, 'D-100');
    assert.equal(plan.options[0].transfersCount, 0);
    assert.equal(plan.options[1].contractOption.legs[0].trainNumber, 'M-101');
    assert.equal(plan.options[1].transfersCount, 1);
    assert.equal(plan.rejectedCandidates.length, 1);
    assert.deepEqual(plan.rejectedCandidates[0].trainNumbers, ['B-201', 'B-202']);
  });

  it('marks recovery options UNCERTAIN when incoming data or candidate provenance is STALE/MISSING, and supports tight/nearby stations', () => {
    const sim = new DeterministicTrainSimulator({ scenarioId: 'missing_or_stale_data' });
    const missingSim = sim.runScenario('missing_or_stale_data', { tick: 1 });

    const nearbyFreshOption = [
      makeAltLeg({
        legId: 'nearby-1',
        trainNumber: 'N-301',
        originStation: 'AGRA_FORT',
        destinationStation: 'JHS',
        scheduledDeparture: '2026-12-18T15:05:00Z', // 17m after 14:48Z baseline -> 2m buffer (TIGHT if trusted, UNCERTAIN due to missing incoming)
        expectedDeparture: '2026-12-18T15:05:00Z',
        scheduledArrival: '2026-12-18T17:50:00Z',
        expectedArrival: '2026-12-18T17:50:00Z',
      }),
    ];

    const plan = planRecoveryOptions({
      journey: missingSim.journey,
      evaluation: missingSim.evaluation,
      candidateLegs: [nearbyFreshOption],
      options: {
        reachableOriginStations: ['AGRA_FORT'],
      },
    });

    assert.equal(plan.recoveryNeeded, true);
    assert.equal(plan.impactedStatus, 'UNKNOWN');
    assert.equal(plan.options.length, 1);
    assert.equal(plan.options[0].feasibility, 'UNCERTAIN');
    assert.ok(plan.options[0].confidence <= 0.3);
    assert.equal(plan.options[0].riskLevel, 'HIGH');
  });
});
