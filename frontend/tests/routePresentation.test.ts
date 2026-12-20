import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Journey, JourneyLeg, RiskAssessment, Transfer } from '../../shared/src/contracts.ts'
import { buildRouteSegments, formatDelay } from '../src/components/dashboard/routePresentation.ts'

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


test('route preserves ordered legs and matches transfer by both leg IDs', () => {
  const result = buildRouteSegments({ ...journey, transfers: [second, transfer] }, assessment)
  assert.deepEqual(result.map(item => item.leg.legId), ['leg-1', 'leg-2', 'leg-3'])
  assert.equal(result[0].transfer?.stationCode, 'KOTA')
  assert.equal(result[0].riskLevel, 'HIGH')
  assert.equal(result[1].transfer?.stationCode, 'BCT')
  assert.equal(result[1].riskLevel, 'LOW')
  assert.equal(result[2].hasNext, false)
  assert.equal(result[2].transfer, undefined)
})

test('missing transfer is not replaced by an unrelated connection', () => {
  const result = buildRouteSegments({ ...journey, transfers: [second] }, assessment)
  assert.equal(result[0].hasNext, true)
  assert.equal(result[0].transfer, undefined)
  assert.equal(result[0].riskLevel, undefined)
  assert.equal(result[1].transfer?.transferId, 'tr-2')
})

test('direct train has no outgoing transfer', () => {
  const result = buildRouteSegments({ ...journey, legs: [journey.legs[0]], transfers: [] }, assessment)
  assert.equal(result.length, 1)
  assert.equal(result[0].hasNext, false)
})

test('do not use risk assessment of another journey', () => {
  const result = buildRouteSegments(journey, { ...assessment, journeyId: 'other',
    transferRisks: [{ ...assessment.transferRisks[0], riskLevel: 'LOW' }] })
  assert.equal(result[0].riskLevel, 'HIGH')
})

test('delay labels distinguish unknown, zero, late and early', () => {
  assert.equal(formatDelay(null), 'Delay unavailable')
  assert.equal(formatDelay(0), 'On time')
  assert.equal(formatDelay(22), '+22 min delay')
  assert.equal(formatDelay(-4), '4 min early')
})
