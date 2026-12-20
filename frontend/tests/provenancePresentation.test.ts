import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DataProvenance } from '../../shared/src/contracts.ts'
import { formatProvenanceTime, formatSourceAge, provenanceLabel } from '../src/components/dashboard/provenancePresentation.ts'

const stamp = '2026-12-19T21:30:00.000Z'
const now = Date.parse(stamp)
const source: DataProvenance = {
  source: 'mock-adapter', status: 'SIMULATED', isSimulated: true, fetchedAt: stamp,
}

test('source timestamp is formatted with IST date rollover and seconds', () => {
  assert.match(formatProvenanceTime(stamp), /20 Dec 2026.*03:00:00 IST/)
})

test('missing or invalid source timestamps are unavailable, not replaced by fetch time', () => {
  assert.equal(formatProvenanceTime(null), 'Unavailable')
  assert.equal(formatSourceAge(source.sourceTimestamp, now), 'Unavailable')
  assert.equal(formatSourceAge('invalid', now), 'Unavailable')
  assert.equal(formatSourceAge(stamp, Number.NaN), 'Unavailable')
})

test('elapsed source age uses real timestamps, with minute, hour and day display', () => {
  assert.equal(formatSourceAge(stamp, now + 25_000), 'Less than 1 min')
  assert.equal(formatSourceAge(stamp, now + 125_000), '2 min')
  assert.equal(formatSourceAge(stamp, now + 3_900_000), '1 h 5 min')
  assert.equal(formatSourceAge(stamp, now + 90_000_000), '1 d 1 h')
})

test('future source time is a clock mismatch, not a falsely fresh reading', () => {
  assert.equal(formatSourceAge(stamp, now - 1_000), 'Future timestamp — check clocks')
})

test('backend status and simulation flags are preserved independently', () => {
  assert.equal(provenanceLabel(source), 'SIMULATED')
  assert.equal(provenanceLabel({ ...source, status: 'STALE' }), 'STALE · SIMULATED')
  assert.equal(provenanceLabel({ ...source, status: 'MISSING' }), 'MISSING · SIMULATED')
  assert.equal(provenanceLabel({ ...source, status: 'LIVE' }), 'LIVE · SIMULATED')
  assert.equal(provenanceLabel({ ...source, status: 'STALE', isSimulated: false }), 'STALE')
})
