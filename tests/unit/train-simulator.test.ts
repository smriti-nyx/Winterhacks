import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DeterministicTrainSimulator,
  evaluateJourneyRisk,
} from '../../backend/index.ts';
import type { SimulatorScenarioId } from '../../backend/index.ts';

describe('DeterministicTrainSimulator', () => {
  it('exposes all 7 required scenarios', () => {
    const sim = new DeterministicTrainSimulator();
    const scenarios = sim.listScenarios();
    const ids = scenarios.map((s) => s.id).sort();

    assert.deepEqual(ids, [
      'decreasing_delay',
      'increasing_delay',
      'missed_connection',
      'missing_data',
      'on_time',
      'stale_data',
      'sudden_delay',
    ]);
  });

  it('produces identical repeatable outputs for the same scenario and tick', async () => {
    const simA = new DeterministicTrainSimulator({ scenarioId: 'increasing_delay', tick: 2 });
    const simB = new DeterministicTrainSimulator({ scenarioId: 'increasing_delay', tick: 2 });

    const snapA = await simA.getTrainStatus('12051', '2026-12-18');
    const snapB = await simB.getTrainStatus('12051', '2026-12-18');

    assert.deepEqual(snapA, snapB);
    assert.equal(snapA.isSimulated, true);
    assert.equal(snapA.source, 'fog-mode-simulator');
  });

  it('matches expected risk progression across all 7 scenarios', () => {
    const sim = new DeterministicTrainSimulator();
    const scenarioIds: SimulatorScenarioId[] = [
      'on_time',
      'increasing_delay',
      'decreasing_delay',
      'sudden_delay',
      'missing_data',
      'stale_data',
      'missed_connection',
    ];

    for (const id of scenarioIds) {
      const metadata = sim.getScenarioMetadata(id);
      const timeline = sim.getScenarioTimeline(id);

      assert.equal(
        timeline.length,
        metadata.totalTicks,
        `Scenario ${id} tick count mismatch`,
      );
      assert.deepEqual(
        timeline.map((step) => step.riskLevel),
        metadata.expectedRiskProgression,
        `Scenario ${id} risk progression mismatch`,
      );

      for (const step of timeline) {
        assert.equal(step.incomingSnapshot.isSimulated, true);
        assert.equal(step.connectingSnapshot.isSimulated, true);
      }
    }
  });

  it('integrates seamlessly with evaluateJourneyRisk and clamps tick advancement', () => {
    const sim = new DeterministicTrainSimulator({ scenarioId: 'stale_data', tick: 0 });
    const journey = sim.getJourney();

    const tick0 = evaluateJourneyRisk({
      journey,
      snapshotsByKey: sim.getJourneySnapshots(),
    });
    assert.equal(tick0.overallRiskLevel, 'safe');
    assert.equal(tick0.isSimulated, true);

    sim.advanceTick(); // tick 1 (aging, 7 min old)
    sim.advanceTick(); // tick 2 (stale, 15 min old)
    assert.equal(sim.getCurrentTick(), 2);

    // Clamps at final tick
    sim.advanceTick();
    assert.equal(sim.getCurrentTick(), 2);

    const tick2 = evaluateJourneyRisk({
      journey,
      snapshotsByKey: sim.getJourneySnapshots(),
    });
    assert.equal(tick2.overallRiskLevel, 'unknown');
    assert.equal(tick2.hasStaleOrMissingData, true);
    assert.equal(tick2.assessments[0].dataFreshness.isStale, true);
  });

  it('returns honest unknown status for unconfigured trains and provides simulated alternatives', async () => {
    const sim = new DeterministicTrainSimulator({ scenarioId: 'missed_connection' });

    const unknownTrain = await sim.getTrainStatus('99999', '2026-12-18');
    assert.equal(unknownTrain.currentStatus, 'unknown');
    assert.equal(unknownTrain.confidence, 'low');
    assert.equal(unknownTrain.isSimulated, true);

    const alternatives = await sim.findAlternatives('AGC', '2026-12-18T20:45:00+05:30');
    assert.equal(alternatives.length, 3);
    for (const alt of alternatives) {
      assert.equal(alt.isSimulated, true);
      assert.equal(alt.source, 'fog-mode-simulator');
      assert.ok(alt.operatorVerificationNotice.toLowerCase().includes('verify'));
    }

    const filteredLater = await sim.findAlternatives('AGC', '2026-12-18T21:30:00+05:30');
    assert.equal(filteredLater.length, 2);
  });
});
