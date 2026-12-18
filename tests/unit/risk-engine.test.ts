import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyBuffer,
  evaluateConnectionRisk,
  evaluateJourneyRisk,
  formatRiskLabel,
} from '../../backend/functions/risk-engine/index.ts';
import type {
  Journey,
  JourneyLeg,
  TrainStatusSnapshot,
  Transfer,
} from '../../backend/shared/index.ts';

const leg1: JourneyLeg = {
  legId: 'leg-01',
  trainNumber: '12051',
  trainName: 'Winter Fog Express',
  originStationCode: 'NDLS',
  destinationStationCode: 'AGC',
  scheduledDeparture: '2026-12-18T18:30:00+05:30',
  scheduledArrival: '2026-12-18T20:18:00+05:30',
  serviceDate: '2026-12-18',
};

const leg2: JourneyLeg = {
  legId: 'leg-02',
  trainNumber: '22415',
  trainName: 'Northern Connector',
  originStationCode: 'AGC',
  destinationStationCode: 'JHS',
  scheduledDeparture: '2026-12-18T20:53:00+05:30',
  scheduledArrival: '2026-12-18T23:10:00+05:30',
  serviceDate: '2026-12-18',
};

// Base transfer time = 8 + 5 (different) + 2 (safety) = 15 min
const transfer1: Transfer = {
  transferId: 'transfer-01',
  fromLegId: 'leg-01',
  toLegId: 'leg-02',
  stationCode: 'AGC',
  scheduledConnectionMinutes: 35,
  minimumTransferMinutes: 10,
  walkingMinutes: 8,
  walkingMinutesSource: 'station_data',
  platformChange: 'different',
};

function makeSnapshot(overrides: Partial<TrainStatusSnapshot> = {}): TrainStatusSnapshot {
  return {
    trainNumber: '12051',
    serviceDate: '2026-12-18',
    observedAt: '2026-12-18T20:15:00+05:30',
    source: 'national-rail-feed',
    sourceUpdatedAt: '2026-12-18T20:14:00+05:30',
    currentStatus: 'on_time',
    scheduledArrival: leg1.scheduledArrival,
    estimatedArrival: leg1.scheduledArrival,
    delayMinutes: 0,
    confidence: 'high',
    isSimulated: false,
    ...overrides,
  };
}

describe('Connection Risk Engine', () => {
  it('classifies exact threshold boundaries into SAFE, WATCH, HIGH RISK, and MISSED', () => {
    assert.equal(classifyBuffer(20), 'safe');
    assert.equal(classifyBuffer(19), 'watch');
    assert.equal(classifyBuffer(5), 'watch');
    assert.equal(classifyBuffer(4), 'high');
    assert.equal(classifyBuffer(0), 'high');
    assert.equal(classifyBuffer(-1), 'missed');

    assert.equal(formatRiskLabel('safe'), 'SAFE');
    assert.equal(formatRiskLabel('watch'), 'WATCH');
    assert.equal(formatRiskLabel('high'), 'HIGH RISK');
    assert.equal(formatRiskLabel('missed'), 'MISSED');
    assert.equal(formatRiskLabel('unknown'), 'UNKNOWN');
  });

  it('supports configurable risk thresholds and rejects invalid ordering', () => {
    const custom = { safeMinBufferMinutes: 30, watchMinBufferMinutes: 12, highMinBufferMinutes: 3 };
    assert.equal(classifyBuffer(25, custom), 'watch');
    assert.equal(classifyBuffer(3, custom), 'high');
    assert.equal(classifyBuffer(2, custom), 'missed');

    assert.throws(() => {
      classifyBuffer(10, { safeMinBufferMinutes: 5, watchMinBufferMinutes: 10 });
    }, /Invalid RiskThresholds/);
  });

  it('calculates Buffer = D2 - ETA1 - Ttransfer accurately with explanation fields', () => {
    // 20:53 - 20:45 = 8 min; 8 - 15 transfer = -7 min buffer => MISSED
    const assessment = evaluateConnectionRisk({
      journeyId: 'j-1',
      incomingLeg: leg1,
      connectingLeg: leg2,
      transfer: transfer1,
      incomingSnapshot: makeSnapshot({
        currentStatus: 'delayed',
        estimatedArrival: '2026-12-18T20:45:00+05:30',
        delayMinutes: 27,
        isSimulated: true,
        source: 'fog-mode-simulator',
      }),
    });

    assert.equal(assessment.estimatedTransferMinutes, 15);
    assert.equal(assessment.bufferMinutes, -7);
    assert.equal(assessment.riskLevel, 'missed');
    assert.equal(assessment.riskLabel, 'MISSED');
    assert.equal(assessment.isSimulated, true);
    assert.ok(assessment.explanation.summary.includes('MISSED'));
    assert.ok(assessment.explanation.reasons.length >= 3);
    assert.equal(assessment.explanation.dataUsed.source, 'fog-mode-simulator');
  });

  it('floors fractional buffers conservatively so 4.8 min does not round up to WATCH', () => {
    // ETA1 = 20:33:12 -> D2 (20:53:00) - ETA1 = 19.8 min; minus 15 = 4.8 min -> floor = 4 (HIGH RISK)
    const assessment = evaluateConnectionRisk({
      journeyId: 'j-frac',
      incomingLeg: leg1,
      connectingLeg: leg2,
      transfer: transfer1,
      incomingSnapshot: makeSnapshot({
        currentStatus: 'delayed',
        estimatedArrival: '2026-12-18T20:33:12+05:30',
        delayMinutes: 15,
      }),
    });

    assert.equal(assessment.bufferMinutes, 4);
    assert.equal(assessment.riskLevel, 'high');
  });

  it('derives predicted arrival from delayMinutes or on_time when estimatedArrival is omitted', () => {
    const derivedFromDelay = evaluateConnectionRisk({
      journeyId: 'j-derive',
      incomingLeg: leg1,
      connectingLeg: leg2,
      transfer: transfer1,
      incomingSnapshot: makeSnapshot({
        currentStatus: 'delayed',
        estimatedArrival: undefined,
        delayMinutes: 10,
      }),
    });

    assert.equal(derivedFromDelay.predictedArrivalAt, '2026-12-18T20:28:00+05:30');
    assert.equal(derivedFromDelay.bufferMinutes, 10);
    assert.equal(derivedFromDelay.riskLevel, 'watch');

    const derivedOnTime = evaluateConnectionRisk({
      journeyId: 'j-ontime',
      incomingLeg: leg1,
      connectingLeg: leg2,
      transfer: transfer1,
      incomingSnapshot: makeSnapshot({
        currentStatus: 'on_time',
        estimatedArrival: undefined,
        delayMinutes: undefined,
      }),
    });

    assert.equal(derivedOnTime.predictedArrivalAt, leg1.scheduledArrival);
    assert.equal(derivedOnTime.bufferMinutes, 20);
    assert.equal(derivedOnTime.riskLevel, 'safe');
  });

  it('resolves missing, stale, and contradictory snapshots to UNKNOWN (never SAFE)', () => {
    const missing = evaluateConnectionRisk({
      journeyId: 'j-missing',
      incomingLeg: leg1,
      connectingLeg: leg2,
      transfer: transfer1,
      incomingSnapshot: null,
      evaluatedAt: '2026-12-18T20:15:00+05:30',
    });
    assert.equal(missing.riskLevel, 'unknown');
    assert.equal(missing.confidence, 'low');
    assert.equal(missing.bufferMinutes, null);

    const stale = evaluateConnectionRisk({
      journeyId: 'j-stale',
      incomingLeg: leg1,
      connectingLeg: leg2,
      transfer: transfer1,
      incomingSnapshot: makeSnapshot({
        sourceUpdatedAt: '2026-12-18T20:00:00+05:30', // 15 min old > 10 min
      }),
      evaluatedAt: '2026-12-18T20:15:00+05:30',
    });
    assert.equal(stale.riskLevel, 'unknown');
    assert.equal(stale.confidence, 'low');
    assert.equal(stale.bufferMinutes, null);
    assert.equal(stale.rawBufferMinutes, 20); // Diagnostic value retained, never treated as SAFE
    assert.equal(stale.dataFreshness.isStale, true);

    const contradictoryOnTime = evaluateConnectionRisk({
      journeyId: 'j-contra-1',
      incomingLeg: leg1,
      connectingLeg: leg2,
      transfer: transfer1,
      incomingSnapshot: makeSnapshot({
        currentStatus: 'on_time',
        delayMinutes: 15,
      }),
    });
    assert.equal(contradictoryOnTime.riskLevel, 'unknown');
    assert.equal(contradictoryOnTime.confidence, 'low');

    const contradictoryMismatch = evaluateConnectionRisk({
      journeyId: 'j-contra-2',
      incomingLeg: leg1,
      connectingLeg: leg2,
      transfer: transfer1,
      incomingSnapshot: makeSnapshot({
        currentStatus: 'delayed',
        estimatedArrival: '2026-12-18T20:48:00+05:30', // +30m
        delayMinutes: 5, // contradicts +30m
      }),
    });
    assert.equal(contradictoryMismatch.riskLevel, 'unknown');
  });

  it('handles cancelled trains and conservative connecting train delays', () => {
    const incomingCancelled = evaluateConnectionRisk({
      journeyId: 'j-cancel-1',
      incomingLeg: leg1,
      connectingLeg: leg2,
      transfer: transfer1,
      incomingSnapshot: makeSnapshot({
        currentStatus: 'cancelled',
        estimatedArrival: undefined,
        delayMinutes: undefined,
      }),
    });
    assert.equal(incomingCancelled.riskLevel, 'missed');

    // Connecting train reports +15m delay; default conservative mode still uses scheduled departure
    const connectingDelayedSnapshot = makeSnapshot({
      trainNumber: '22415',
      currentStatus: 'delayed',
      delayMinutes: 15,
      estimatedArrival: '2026-12-18T23:25:00+05:30',
    });

    const conservative = evaluateConnectionRisk({
      journeyId: 'j-conn-delay',
      incomingLeg: leg1,
      connectingLeg: leg2,
      transfer: transfer1,
      incomingSnapshot: makeSnapshot({
        currentStatus: 'delayed',
        estimatedArrival: '2026-12-18T20:40:00+05:30', // 13 min before 20:53 - 15 = -2
        delayMinutes: 22,
      }),
      connectingSnapshot: connectingDelayedSnapshot,
    });
    assert.equal(conservative.riskLevel, 'missed');
    assert.equal(conservative.nextDepartureAt, leg2.scheduledDeparture);

    const optimistic = evaluateConnectionRisk({
      journeyId: 'j-conn-delay-opt',
      incomingLeg: leg1,
      connectingLeg: leg2,
      transfer: transfer1,
      incomingSnapshot: makeSnapshot({
        currentStatus: 'delayed',
        estimatedArrival: '2026-12-18T20:40:00+05:30',
        delayMinutes: 22,
      }),
      connectingSnapshot: connectingDelayedSnapshot,
      config: { useConnectingTrainDelay: true },
    });
    assert.equal(optimistic.bufferMinutes, 13);
    assert.equal(optimistic.riskLevel, 'watch');
  });

  it('evaluates multi-leg journeys and aggregates worst-case risk properly', () => {
    const leg3: JourneyLeg = {
      legId: 'leg-03',
      trainNumber: '12951',
      trainName: 'Final Link',
      originStationCode: 'JHS',
      destinationStationCode: 'BPL',
      scheduledDeparture: '2026-12-18T23:45:00+05:30',
      scheduledArrival: '2026-12-19T02:30:00+05:30',
      serviceDate: '2026-12-18',
    };

    const transfer2: Transfer = {
      transferId: 'transfer-02',
      fromLegId: 'leg-02',
      toLegId: 'leg-03',
      stationCode: 'JHS',
      scheduledConnectionMinutes: 35,
      minimumTransferMinutes: 10,
      walkingMinutes: 5,
      platformChange: 'same',
    };

    const journey: Journey = {
      journeyId: 'j-multi',
      userId: 'u-1',
      status: 'active',
      legs: [leg1, leg2, leg3],
      transfers: [transfer1, transfer2],
      notificationPreferences: {
        enabled: true,
        channels: ['in_app'],
        notifyOnRiskLevels: ['watch', 'high', 'missed'],
        notifyOnStaleData: true,
        notifyOnPlatformChange: true,
      },
      createdAt: '2026-12-18T18:00:00+05:30',
      updatedAt: '2026-12-18T20:15:00+05:30',
    };

    const summary = evaluateJourneyRisk({
      journey,
      evaluatedAt: '2026-12-18T20:15:00+05:30',
      snapshotsByKey: {
        '2026-12-18#12051': makeSnapshot({ currentStatus: 'on_time', delayMinutes: 0 }), // safe (20m)
        '2026-12-18#22415': makeSnapshot({
          trainNumber: '22415',
          currentStatus: 'delayed',
          scheduledArrival: leg2.scheduledArrival,
          estimatedArrival: '2026-12-18T23:33:00+05:30', // 12 min before 23:45; transfer min = 10 -> buffer = 2 (HIGH)
          delayMinutes: 23,
        }),
      },
    });

    assert.equal(summary.assessments.length, 2);
    assert.equal(summary.overallRiskLevel, 'high');
    assert.equal(summary.overallRiskLabel, 'HIGH RISK');
    assert.equal(summary.highestRiskTransferId, 'transfer-02');
    assert.equal(summary.assessments[1].bufferMinutes, 2);
  });

  it('rejects contradictory trainNumber or malformed estimatedArrival and throws on invalid transfer leg references', () => {
    const wrongTrain = evaluateConnectionRisk({
      journeyId: 'j-wrong-train',
      incomingLeg: leg1,
      connectingLeg: leg2,
      transfer: transfer1,
      incomingSnapshot: makeSnapshot({ trainNumber: '99999' }),
    });
    assert.equal(wrongTrain.riskLevel, 'unknown');

    const malformedEta = evaluateConnectionRisk({
      journeyId: 'j-bad-eta',
      incomingLeg: leg1,
      connectingLeg: leg2,
      transfer: transfer1,
      incomingSnapshot: makeSnapshot({
        currentStatus: 'delayed',
        estimatedArrival: '2026-02-30T20:30:00+05:30',
        delayMinutes: 12,
      }),
    });
    assert.equal(malformedEta.riskLevel, 'unknown');

    const badJourney: Journey = {
      journeyId: 'j-bad',
      userId: 'u-1',
      status: 'active',
      legs: [leg1],
      transfers: [transfer1],
      notificationPreferences: {
        enabled: true,
        channels: ['in_app'],
        notifyOnRiskLevels: ['high'],
        notifyOnStaleData: true,
        notifyOnPlatformChange: true,
      },
      createdAt: '2026-12-18T18:00:00+05:30',
      updatedAt: '2026-12-18T20:15:00+05:30',
    };

    assert.throws(() => {
      evaluateJourneyRisk({ journey: badJourney, snapshotsByKey: {} });
    }, /Invalid transfer/);
  });
});
