import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assessJourneyResult, createJourney, getJourney } from '../src/services/journeyApi.ts'
import { buildCreateJourneyPayload } from '../src/components/journey/journeyDraft.ts'

const url = process.env.FOG_MODE_INTEGRATION_URL
test('local demo backend: create, assess scenarios, fetch journey, validate provenance and results', {
  skip: !url, timeout: 60_000,
}, async () => {
  assert.ok(url)
  const endpoint = new URL(url)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname), 'Use a local demo backend only.')
  const seed = Date.now()
  const payload = buildCreateJourneyPayload([
    { legId: `smoke-a-${seed}`, trainNumber: '12301', originStation: 'NDLS', destinationStation: 'KOTA',
      departureLocal: '2026-12-19T23:00', arrivalLocal: '2026-12-20T03:00', minimumTransferMinutes: '15' },
    { legId: `smoke-b-${seed}`, trainNumber: '12004', originStation: 'KOTA', destinationStation: 'BCT',
      departureLocal: '2026-12-20T03:45', arrivalLocal: '2026-12-20T10:00', minimumTransferMinutes: '15' },
  ])
  const { journeyId } = await createJourney(payload, url)
  const baseline = await assessJourneyResult(journeyId, 'on_time', url)
  const baselineJourney = await getJourney(journeyId, url)
  assert.equal(baseline.assessment.journeyId, journeyId)
  assert.equal(baselineJourney.legs[0].delayMinutes, 0)
  assert.equal(baselineJourney.legs.length, 2)
  assert.equal(baseline.assessment.overallRisk, "LOW")
  assert.equal(baselineJourney.transfers[0].effectiveBufferMinutes, 45)

  const severe = await assessJourneyResult(journeyId, 'missed_connection', url)
  const severeJourney = await getJourney(journeyId, url)
  assert.equal(severe.assessment.overallRisk, "CRITICAL")
  assert.equal(severeJourney.transfers[0].effectiveBufferMinutes, -10)
  assert.equal(severe.recoveryOptions.length, 3)
  assert.ok((severeJourney.legs[0].delayMinutes ?? 0) > 0)
  assert.ok((severeJourney.transfers[0].effectiveBufferMinutes ?? Infinity) <
    (baselineJourney.transfers[0].effectiveBufferMinutes ?? -Infinity))
  assert.ok(severe.recoveryOptions.every(option => option.journeyId === journeyId))
  assert.ok(severe.alerts.every(alert => alert.journeyId === journeyId))

  await assessJourneyResult(journeyId, 'stale_data', url)
  const stale = await getJourney(journeyId, url)
  assert.equal(stale.legs[0].provenance.status, 'STALE')
  await assessJourneyResult(journeyId, 'missing_data', url)
  const missing = await getJourney(journeyId, url)
  assert.equal(missing.legs[0].provenance.status, 'MISSING')
  assert.equal(missing.legs[0].expectedArrival, null)
  assert.equal(missing.legs[0].delayMinutes, null)

  // A second draft shares train 12004 and its service date with the outage.
  const next = await createJourney(payload, url)
  assert.notEqual(next.journeyId, journeyId)
  await assessJourneyResult(next.journeyId, undefined, url)
  const fresh = await getJourney(next.journeyId, url)
  assert.notEqual(fresh.legs[1].provenance.status, 'MISSING')
  assert.ok(fresh.legs[1].expectedDeparture)
})
