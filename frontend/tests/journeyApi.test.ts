import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assessJourney, assessJourneyResult, createJourney, getJourney } from '../src/services/journeyApi.ts'
import type { Journey, RiskAssessment } from '../../shared/src/contracts.ts'

const timestamp = '2026-12-19T11:19:16.977Z'
const assessment: RiskAssessment = {
  journeyId: 'jrn-demo',
  overallRisk: 'HIGH',
  confidence: 0.75,
  transferRisks: [{
    transferId: 'tr-1', riskLevel: 'HIGH',
    missProbability: 0.72, reason: 'Backend example explanation',
  }],
  provenance: { source: 'mock-adapter', status: 'SIMULATED', isSimulated: true, fetchedAt: timestamp },
  assessedAt: timestamp,
}
const base = 'http://localhost:3001'

test('assessment uses the real route and preserves the backend result', async t => {
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, base + '/journeys/jrn-demo/assess')
    assert.equal(init.method, 'POST')
    assert.equal(init.body, '{}')
    return Response.json({ assessment, recoveryOptions: [], alerts: [] })
  })
  assert.deepEqual(await assessJourney('jrn-demo', base), assessment)
})

test('rejects assessment for a different journey', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ assessment }))
  await assert.rejects(assessJourney('jrn-other', base), /valid assessment/)
})

test('rejects malformed risk values instead of inventing a result', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    assessment: { ...assessment, overallRisk: 'UNKNOWN' },
  }))
  await assert.rejects(assessJourney('jrn-demo', base), /valid assessment/)
})

test('reports backend errors', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Journey not found' }, { status: 404 }))
  await assert.rejects(assessJourney('jrn-demo', base), /Journey not found/)
})

test('creating a journey still uses POST /journeys', async t => {
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, base + '/journeys')
    assert.equal(init.method, 'POST')
    return Response.json({ journeyId: 'jrn-demo' }, { status: 201 })
  })
  assert.deepEqual(await createJourney({
    legs: [], transfers: [], notificationPreferences: { snsEnabled: false, minRiskLevel: 'HIGH' },
  }, base), { journeyId: 'jrn-demo' })
})

const journey: Journey = {
  journeyId: 'jrn-demo',
  legs: [{
    legId: 'leg-1', trainNumber: '12301', originStation: 'NDLS', destinationStation: 'KOTA',
    scheduledDeparture: '2026-12-19T17:30:00.000Z', scheduledArrival: '2026-12-19T21:30:00.000Z',
    expectedDeparture: '2026-12-19T17:52:00.000Z', expectedArrival: '2026-12-19T21:52:00.000Z',
    delayMinutes: 22, provenance: assessment.provenance,
  }, {
    legId: 'leg-2', trainNumber: '12004', originStation: 'KOTA', destinationStation: 'BCT',
    scheduledDeparture: '2026-12-19T21:35:00.000Z', scheduledArrival: '2026-12-20T04:30:00.000Z',
    expectedDeparture: '2026-12-19T21:57:00.000Z', expectedArrival: '2026-12-20T04:52:00.000Z',
    delayMinutes: 22, provenance: assessment.provenance,
  }],
  transfers: [{
    transferId: 'tr-1', stationCode: 'KOTA', fromLegId: 'leg-1', toLegId: 'leg-2',
    scheduledBufferMinutes: 5, effectiveBufferMinutes: 5, minimumRequiredMinutes: 15, riskLevel: 'HIGH',
  }],
  createdAt: timestamp, updatedAt: timestamp,
}

test('GET journey returns the backend itinerary unchanged', async t => {
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, base + '/journeys/jrn-demo')
    assert.equal(init.method, 'GET')
    assert.equal(init.body, undefined)
    return Response.json(journey)
  })
  assert.deepEqual(await getJourney('jrn-demo', base), journey)
})

test('GET rejects journey ID mismatch', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(journey))
  await assert.rejects(getJourney('jrn-other', base), /valid journey details/)
})

test('GET rejects invalid leg or transfer fields', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    ...journey, transfers: [{ ...journey.transfers[0], effectiveBufferMinutes: '5' }],
  }))
  await assert.rejects(getJourney('jrn-demo', base), /valid journey details/)
})

test('GET preserves unknown estimates in a direct itinerary', async t => {
  const direct = {
    ...journey, legs: [{ ...journey.legs[0], expectedArrival: null, expectedDeparture: null, delayMinutes: null }],
    transfers: [],
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json(direct))
  assert.deepEqual(await getJourney('jrn-demo', base), direct)
})

const options = [{
  optionId: 'option-1', journeyId: 'jrn-demo', summary: 'Simulated alternative',
  estimatedArrival: timestamp, extraWaitMinutes: 15, riskLevel: 'LOW', legs: [journey.legs[1]],
}]
const alerts = [{
  alertId: 'alert-1', journeyId: 'jrn-demo', severity: 'HIGH', title: 'Demo risk',
  message: 'Backend risk message', createdAt: timestamp, acknowledged: false,
}]

test('scenario request uses backend values, forces refresh and retains all response fields', async t => {
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, base + '/journeys/jrn-demo/assess')
    assert.deepEqual(JSON.parse(init.body), { scenario: 'missed_connection', forceRefresh: true })
    return Response.json({ assessment, recoveryOptions: options, alerts })
  })
  assert.deepEqual(await assessJourneyResult('jrn-demo', 'missed_connection', base),
    { assessment, recoveryOptions: options, alerts })
})

test('invalid recovery option or alert for another journey is rejected', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    assessment, recoveryOptions: options, alerts: [{ ...alerts[0], journeyId: 'different' }],
  }))
  await assert.rejects(assessJourneyResult('jrn-demo', undefined, base), /invalid recovery options or alerts/)
})
