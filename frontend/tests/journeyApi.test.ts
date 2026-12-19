import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assessJourney, createJourney } from '../src/services/journeyApi.ts'
import type { RiskAssessment } from '../../shared/src/contracts.ts'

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
