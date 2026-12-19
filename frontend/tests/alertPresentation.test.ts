import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Alert } from '../../shared/src/contracts.ts'
import { mergeSessionAlerts } from '../src/components/dashboard/alertPresentation.ts'

const first: Alert = { alertId: 'a1', journeyId: 'demo', severity: 'HIGH', title: 'Demo alert',
  message: 'First alert', createdAt: '2026-12-19T10:00:00Z', acknowledged: false }
const second: Alert = { ...first, alertId: 'a2', createdAt: '2026-12-19T11:00:00Z' }
test('keep returned session alerts without duplicates, newest first', () => {
  assert.deepEqual(mergeSessionAlerts([first], [first, second]), [second, first])
  assert.deepEqual(mergeSessionAlerts([first], []), [first])
})
test('new record for existing alert supersedes the old record', () => {
  const updated = { ...first, acknowledged: true }
  assert.deepEqual(mergeSessionAlerts([first], [updated]), [updated])
})
