import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  addMinutesIso,
  assertValidDataOrigin,
  degradeConfidenceByFreshness,
  diffMinutes,
  evaluateDataFreshness,
  parseIsoTimestampMs,
} from '../../backend/shared/index.ts';
import type { TrainStatusSnapshot } from '../../backend/shared/index.ts';

describe('time utilities', () => {
  it('parses valid ISO-8601 timestamps across timezones', () => {
    const utc = parseIsoTimestampMs('2026-12-18T14:45:00Z');
    const ist = parseIsoTimestampMs('2026-12-18T20:15:00+05:30');
    assert.notEqual(utc, null);
    assert.equal(utc, ist);
  });

  it('rejects malformed timestamps, missing timezones, and invalid calendar dates', () => {
    assert.equal(parseIsoTimestampMs(undefined), null);
    assert.equal(parseIsoTimestampMs(''), null);
    assert.equal(parseIsoTimestampMs('2026-12-18T20:15:00'), null); // missing timezone
    assert.equal(parseIsoTimestampMs('2026-02-30T10:00:00Z'), null); // Feb 30 invalid
    assert.equal(parseIsoTimestampMs('2026-13-01T10:00:00Z'), null); // month 13 invalid
    assert.equal(parseIsoTimestampMs('not-a-date'), null);
  });

  it('computes signed minute differences across midnight and year rollovers', () => {
    assert.equal(
      diffMinutes('2026-12-19T00:20:00+05:30', '2026-12-18T23:50:00+05:30'),
      30,
    );
    assert.equal(
      diffMinutes('2027-01-01T00:10:00Z', '2026-12-31T23:55:00Z'),
      15,
    );
    assert.equal(
      diffMinutes('2026-12-18T20:00:00+05:30', '2026-12-18T20:15:00+05:30'),
      -15,
    );
  });

  it('adds minutes while preserving original timezone offset', () => {
    assert.equal(
      addMinutesIso('2026-12-18T23:50:00+05:30', 25),
      '2026-12-19T00:15:00+05:30',
    );
    assert.equal(
      addMinutesIso('2026-12-18T00:10:00Z', -20),
      '2026-12-17T23:50:00Z',
    );
    assert.equal(addMinutesIso('2026-12-18T20:00:00Z', Number.NaN), null);
  });
});

describe('data freshness detection', () => {
  const baseLiveSnapshot: TrainStatusSnapshot = {
    trainNumber: '12051',
    serviceDate: '2026-12-18',
    observedAt: '2026-12-18T20:15:00+05:30',
    source: 'national-rail-feed',
    sourceUpdatedAt: '2026-12-18T20:12:00+05:30',
    currentStatus: 'on_time',
    delayMinutes: 0,
    confidence: 'high',
    isSimulated: false,
  };

  it('classifies fresh, aging, and stale boundaries accurately', () => {
    const fresh = evaluateDataFreshness(baseLiveSnapshot);
    assert.equal(fresh.status, 'fresh');
    assert.equal(fresh.displayState, 'live');
    assert.equal(fresh.ageMinutes, 3);
    assert.equal(fresh.isStale, false);

    const aging = evaluateDataFreshness(baseLiveSnapshot, {
      evaluatedAt: '2026-12-18T20:22:00+05:30', // 10 min old == threshold (not yet stale)
    });
    assert.equal(aging.status, 'aging');
    assert.equal(aging.ageMinutes, 10);
    assert.equal(aging.isStale, false);
    assert.equal(degradeConfidenceByFreshness('high', aging), 'medium');

    const stale = evaluateDataFreshness(baseLiveSnapshot, {
      evaluatedAt: '2026-12-18T20:22:06+05:30', // 10.1 min old > 10 min threshold
    });
    assert.equal(stale.status, 'stale');
    assert.equal(stale.displayState, 'stale');
    assert.equal(stale.isStale, true);
    assert.equal(degradeConfidenceByFreshness('high', stale), 'low');
  });

  it('labels delayed live feeds as delayed and simulated feeds as simulated', () => {
    const delayed = evaluateDataFreshness({
      ...baseLiveSnapshot,
      currentStatus: 'delayed',
      delayMinutes: 12,
    });
    assert.equal(delayed.displayState, 'delayed');

    const simulated = evaluateDataFreshness({
      ...baseLiveSnapshot,
      source: 'fog-mode-simulator',
      isSimulated: true,
    });
    assert.equal(simulated.displayState, 'simulated');
    assert.equal(simulated.isSimulated, true);
  });

  it('marks missing snapshot, missing sourceUpdatedAt, and excessive future skew as unknown/stale', () => {
    const missing = evaluateDataFreshness(null);
    assert.equal(missing.status, 'unknown');
    assert.equal(missing.isStale, true);
    assert.equal(missing.ageMinutes, null);

    const noSourceTime = evaluateDataFreshness({
      ...baseLiveSnapshot,
      sourceUpdatedAt: undefined,
    });
    assert.equal(noSourceTime.status, 'unknown');
    assert.equal(noSourceTime.isStale, true);

    const futureSkew = evaluateDataFreshness({
      ...baseLiveSnapshot,
      sourceUpdatedAt: '2026-12-18T20:20:00+05:30', // 5 min ahead of observedAt
    });
    assert.equal(futureSkew.status, 'unknown');
    assert.equal(futureSkew.isStale, true);
  });

  it('rejects simulator-sourced snapshots claiming isSimulated: false', () => {
    assert.throws(() => {
      assertValidDataOrigin({
        ...baseLiveSnapshot,
        source: 'fog-mode-simulator',
        isSimulated: false,
      });
    }, /Data integrity violation/);
  });
});
