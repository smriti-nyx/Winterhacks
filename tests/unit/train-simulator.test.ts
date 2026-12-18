import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { DeterministicTrainSimulator } from '../../backend/index.ts';
import type { SimulatedScenarioId } from '../../backend/index.ts';

describe('Phase 3 DeterministicTrainSimulator', () => {
  it('exposes all 7 required scenarios with explicit simulation metadata', () => {
    const sim = new DeterministicTrainSimulator();
    const scenarios = sim.listScenarios();
    const ids = scenarios.map((s) => s.id).sort();

    assert.deepEqual(ids, [
      'connecting_train_delayed',
      'connection_missed',
      'major_delay',
      'minor_delay',
      'missing_or_stale_data',
      'severe_delay',
      'train_on_time',
    ]);
    assert.equal(sim.isSimulated, true);
    assert.equal(sim.providerName, 'fog-mode-simulator');
  });

  it('produces identical repeatable outputs for the same scenario and tick', () => {
    const simA = new DeterministicTrainSimulator({ scenarioId: 'major_delay', tick: 1 });
    const simB = new DeterministicTrainSimulator({ scenarioId: 'major_delay', tick: 1 });

    const resA = simA.runScenario();
    const resB = simB.runScenario();

    assert.deepEqual(resA, resB);
    assert.equal(resA.isSimulated, true);
    assert.equal(resA.simulationLabel, 'SIMULATED');
    assert.equal(resA.contractAssessment.provenance.isSimulated, true);
  });

  it('verifies all 7 scenarios produce expected ConnectionStatus, RiskLevel, and SIMULATED labels', () => {
    const sim = new DeterministicTrainSimulator();
    const scenarioIds: SimulatedScenarioId[] = [
      'train_on_time',
      'minor_delay',
      'major_delay',
      'severe_delay',
      'connecting_train_delayed',
      'connection_missed',
      'missing_or_stale_data',
    ];

    for (const id of scenarioIds) {
      const info = sim.getScenarioInfo(id);
      const result = sim.runScenario(id);

      assert.equal(result.isSimulated, true);
      assert.equal(result.simulationLabel, 'SIMULATED');
      assert.equal(
        result.evaluation.overallStatus,
        info.expectedStatus,
        `Scenario ${id} status mismatch`,
      );
      assert.equal(
        result.contractAssessment.overallRisk,
        info.expectedRiskLevel,
        `Scenario ${id} contract RiskLevel mismatch`,
      );

      for (const leg of result.journey.legs) {
        assert.equal(leg.provenance.isSimulated, true);
        assert.ok(leg.provenance.note?.startsWith('SIMULATED:'));
      }
    }
  });

  it('handles connecting_train_delayed conservatively vs with expected departure', () => {
    const sim = new DeterministicTrainSimulator({
      scenarioId: 'connecting_train_delayed',
    });

    const conservative = sim.runScenario('connecting_train_delayed', {
      useExpectedConnectingDeparture: false,
    });
    assert.equal(conservative.evaluation.overallStatus, 'MISSED');
    assert.equal(conservative.journey.transfers[0].effectiveBufferMinutes, -2);

    const expectedDep = sim.runScenario('connecting_train_delayed', {
      useExpectedConnectingDeparture: true,
    });
    assert.equal(expectedDep.evaluation.overallStatus, 'WATCH');
    assert.equal(expectedDep.journey.transfers[0].effectiveBufferMinutes, 13);
  });

  it('simulates both STALE and MISSING frames in missing_or_stale_data as UNKNOWN', () => {
    const sim = new DeterministicTrainSimulator({ scenarioId: 'missing_or_stale_data' });
    const timeline = sim.getScenarioTimeline();

    assert.equal(timeline.length, 2);

    // Tick 0: STALE
    assert.equal(timeline[0].journey.legs[0].provenance.status, 'STALE');
    assert.equal(timeline[0].journey.legs[0].provenance.isSimulated, true);
    assert.equal(timeline[0].evaluation.overallStatus, 'UNKNOWN');

    // Tick 1: MISSING
    assert.equal(timeline[1].journey.legs[0].provenance.status, 'MISSING');
    assert.equal(timeline[1].journey.legs[0].provenance.isSimulated, true);
    assert.equal(timeline[1].evaluation.overallStatus, 'UNKNOWN');
  });

  it('returns null for unknown train numbers and clamps tick bounds', () => {
    const sim = new DeterministicTrainSimulator({ scenarioId: 'train_on_time' });
    assert.equal(sim.getLegStatus('99999'), null);
    assert.notEqual(sim.getLegStatus('12051'), null);

    sim.setTick(99);
    assert.equal(sim.getCurrentTick(), 1);
    sim.setTick(-5);
    assert.equal(sim.getCurrentTick(), 0);
    assert.equal(sim.advanceTick(), 1);
    assert.equal(sim.advanceTick(), 1);
  });
});
