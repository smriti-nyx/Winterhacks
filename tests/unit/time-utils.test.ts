import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  addMinutesIso,
  diffMinutes,
  parseIsoTimestampMs,
} from '../../backend/shared/time.ts';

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
    assert.equal(parseIsoTimestampMs('2026-12-18T20:15:00'), null);
    assert.equal(parseIsoTimestampMs('2026-02-30T10:00:00Z'), null);
    assert.equal(parseIsoTimestampMs('2026-13-01T10:00:00Z'), null);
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
