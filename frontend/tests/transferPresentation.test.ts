import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Journey, JourneyLeg, RiskAssessment, Transfer } from '../../shared/src/contracts.ts'
import { formatExpectedTime, getTransferDetails } from '../src/components/dashboard/transferPresentation.ts'

const stamp = '2026-12-19T11:19:16.977Z'
const provenance = { source: 'fixture', status: 'SIMULATED' as const, isSimulated: true, fetchedAt: stamp }
const leg = (legId: string, originStation: string, destinationStation: string): JourneyLeg => ({
  legId, trainNumber: legId, originStation, destinationStation,
  scheduledDeparture: stamp, scheduledArrival: stamp,
  expectedDeparture: '2026-12-19T21:57:00.000Z', expectedArrival: '2026-12-19T21:52:00.000Z',
  delayMinutes: 22, provenance,
})
const transfer: Transfer = {
  transferId: 'tr-1', stationCode: 'KOTA', fromLegId: 'leg-1', toLegId: 'leg-2',
  scheduledBufferMinutes: 5, effectiveBufferMinutes: 5, minimumRequiredMinutes: 15, riskLevel: 'HIGH',
}
const second: Transfer = {
  ...transfer, transferId: 'tr-2', stationCode: 'BCT', fromLegId: 'leg-2', toLegId: 'leg-3',
  scheduledBufferMinutes: 25, effectiveBufferMinutes: 25, riskLevel: 'LOW',
}
const journey: Journey = {
  journeyId: 'jrn-demo',
  legs: [leg('leg-1','NDLS','KOTA'), leg('leg-2','KOTA','BCT'), leg('leg-3','BCT','PUNE')],
  transfers: [transfer, second], createdAt: stamp, updatedAt: stamp,
}
const assessment: RiskAssessment = {
  journeyId: journey.journeyId, overallRisk: 'HIGH', confidence: 0.75,
  transferRisks: [
    { transferId: 'tr-1', riskLevel: 'HIGH', missProbability: 0.72, reason: 'Backend first explanation' },
    { transferId: 'tr-2', riskLevel: 'LOW', missProbability: 0.1, reason: 'Backend second explanation' },
  ],
  provenance, assessedAt: stamp,
}

test('preserves transfer values and linked backend explanation', () => {
  const details = getTransferDetails(journey, assessment, 'tr-1')!
  assert.equal(details.transfer.effectiveBufferMinutes, 5)
  assert.equal(details.riskLevel, 'HIGH')
  assert.equal(details.assessmentRisk?.reason, 'Backend first explanation')
  assert.equal(details.incoming?.legId, 'leg-1')
  assert.equal(details.outgoing?.legId, 'leg-2')
  assert.deepEqual(details.meter, { max: 15, value: 5 })
})

test('selects the correct second connection and retains overall risk independently', () => {
  const details = getTransferDetails(journey, assessment, 'tr-2')!
  assert.equal(details.transfer.stationCode, 'BCT')
  assert.equal(details.riskLevel, 'LOW')
  assert.equal(assessment.overallRisk, 'HIGH')
  assert.equal(details.assessmentRisk?.reason, 'Backend second explanation')
  assert.deepEqual(details.meter, { max: 15, value: 15 })
})

test('negative buffer is unchanged, with only visual meter clamped', () => {
  const details = getTransferDetails({ ...journey, transfers: [{ ...transfer, effectiveBufferMinutes: -5 }] }, assessment, 'tr-1')!
  assert.equal(details.transfer.effectiveBufferMinutes, -5)
  assert.deepEqual(details.meter, { max: 15, value: 0 })
  assert.equal(details.windowStatus, 'Below transfer requirement')
})

test('missing values and zero minimum do not produce a misleading meter', () => {
  const missing = getTransferDetails({ ...journey, transfers: [{ ...transfer, effectiveBufferMinutes: null }] }, assessment, 'tr-1')!
  assert.equal(missing.meter, null)
  assert.equal(missing.windowStatus, 'Effective transfer window unavailable')
  const zero = getTransferDetails({ ...journey, transfers: [{ ...transfer, minimumRequiredMinutes: 0 }] }, assessment, 'tr-1')!
  assert.equal(zero.meter, null)
})

test('direct journey has no transfer and old transfer selection falls back safely', () => {
  assert.equal(getTransferDetails({ ...journey, transfers: [] }, assessment, 'tr-1'), null)
  assert.equal(getTransferDetails(journey, assessment, 'old-transfer')?.transfer.transferId, 'tr-1')
})

test('missing explanation does not invent one or use another transfer', () => {
  const details = getTransferDetails(journey, { ...assessment, transferRisks: [] }, 'tr-2')!
  assert.equal(details.assessmentRisk, undefined)
  assert.equal(details.riskLevel, 'LOW')
})

test('expected timestamps are displayed in IST including midnight rollover', () => {
  assert.match(formatExpectedTime('2026-12-19T21:52:00.000Z'), /20 Dec.*03:22 IST/)
  assert.equal(formatExpectedTime(null), 'Unavailable')
  assert.equal(formatExpectedTime('bad timestamp'), 'Unavailable')
})

test('KOTA missing departure keeps the backend window provisional without inventing a departure', () => {
  const details = getTransferDetails({
    ...journey,
    legs: [
      { ...journey.legs[0], expectedArrival: '2026-12-19T22:41:00.000Z' },
      { ...journey.legs[1], scheduledDeparture: '2026-12-19T22:29:00.000Z',
        expectedDeparture: null, expectedArrival: null, delayMinutes: null,
        provenance: { ...provenance, status: 'MISSING' } },
    ],
    transfers: [{ ...transfer, scheduledBufferMinutes: 10, effectiveBufferMinutes: -12 }],
  }, assessment, 'tr-1')!
  assert.equal(details.transfer.effectiveBufferMinutes, -12)
  assert.equal(details.riskLevel, 'HIGH')
  assert.equal(details.outgoing?.expectedDeparture, null)
  assert.match(details.departureNote!, /03:59 IST.*provisional/)
  assert.equal(getTransferDetails(journey, assessment, 'tr-1')!.departureNote, null)
})
