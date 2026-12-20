import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildCreateJourneyPayload, validateJourney, toUTC, type DraftLeg } from '../src/components/journey/journeyDraft.ts'

const first: DraftLeg = {
  legId: 'one', trainNumber: '12301', originStation: ' ndls ', destinationStation: 'kota',
  departureLocal: '2026-12-19T23:00', arrivalLocal: '2026-12-20T03:00', minimumTransferMinutes: '15',
}
const second: DraftLeg = {
  legId: 'two', trainNumber: '12004', originStation: 'KOTA', destinationStation: 'BCT',
  departureLocal: '2026-12-20T03:05', arrivalLocal: '2026-12-20T10:00', minimumTransferMinutes: '20',
}
test('IST conversion handles overnight and invalid calendar days', () => {
  assert.equal(toUTC('2026-12-20T03:00'), '2026-12-19T21:30:00.000Z')
  assert.equal(toUTC('2026-02-30T03:00'), null)
})
test('short connection remains valid; backend owns risk', () => {
  assert.deepEqual(validateJourney([first, second]), [])
  const payload = buildCreateJourneyPayload([first, second])
  assert.equal(payload.legs[0].originStation, 'NDLS')
  assert.deepEqual(payload.transfers, [{ transferId: 'tr-1', stationCode: 'KOTA', fromLegId: 'one', toLegId: 'two', minimumRequiredMinutes: 20 }])
  assert.equal('riskLevel' in payload.transfers[0], false)
  assert.equal('delayMinutes' in payload.legs[0], false)
})
test('direct journey produces no transfers', () => {
  assert.deepEqual(buildCreateJourneyPayload([first]).transfers, [])
})
test('invalid continuity, chronology and transfer times rejected', () => {
  assert.throws(() => buildCreateJourneyPayload([first, { ...second, originStation: 'CDG' }]))
  assert.throws(() => buildCreateJourneyPayload([first, { ...second, departureLocal: '2026-12-20T02:00' }]))
  assert.throws(() => buildCreateJourneyPayload([first, { ...second, minimumTransferMinutes: '241' }]))
})
test('enforces backend leg count', () => {
  assert.ok(validateJourney([]).length > 0)
  assert.ok(validateJourney(Array(11).fill(first)).length > 0)
})
