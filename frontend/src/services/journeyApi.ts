import { authHeaders } from './session.ts'
import type { Alert, AssessJourneyResponse, DataProvenance, Journey, JourneyLeg, RecoveryOption, RiskAssessment, RiskLevel, Transfer } from '../../../shared/src/contracts'
import type { CreateJourneyPayload } from '../components/journey/journeyDraft'

function getApiBaseUrl(): string {
  const base = import.meta.env.VITE_API_BASE_URL?.trim()
  if (base) return base
  if (import.meta.env.DEV) return 'http://localhost:3001'
  throw new Error('Backend URL is not configured. Set VITE_API_BASE_URL.')
}

async function requestJson(
  path: string, baseUrl: string, method: 'GET' | 'POST', payload?: unknown,
): Promise<unknown> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}${path}`, {
      method,
      redirect: 'error',
      headers: { ...await authHeaders(baseUrl), ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
      ...(method === 'POST' ? {
        body: JSON.stringify(payload),
      } : {}),
      signal: controller.signal,
    })
    const data: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const message = data && typeof data === 'object' && 'error' in data &&
        typeof data.error === 'string' ? data.error : `HTTP ${response.status}`
      throw new Error(message)
    }
    return data
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error('Backend request timed out. Check the server before retrying.')
    }
    if (error instanceof TypeError) {
      throw new Error('Could not reach the backend. Check the server and API URL.')
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export async function createJourney(
  payload: CreateJourneyPayload,
  baseUrl: string = getApiBaseUrl(),
): Promise<Pick<Journey, 'journeyId'>> {
  const data = await requestJson('/journeys', baseUrl, 'POST', payload)
  if (!isRecord(data) || typeof data.journeyId !== 'string' || !data.journeyId.trim()) {
    throw new Error('Backend did not return a valid journey ID.')
  }
  return { journeyId: data.journeyId }
}

function isRiskLevel(value: unknown): value is RiskLevel {
  return value === 'LOW' || value === 'MEDIUM' || value === 'HIGH' || value === 'CRITICAL'
}

function isFraction(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

function isAssessment(value: unknown, journeyId: string): value is RiskAssessment {
  if (!isRecord(value) || value.journeyId !== journeyId ||
    !isRiskLevel(value.overallRisk) || !isFraction(value.confidence) ||
    !isTimestamp(value.assessedAt) || !Array.isArray(value.transferRisks)) return false
  if (!value.transferRisks.every((transfer: unknown) => isRecord(transfer) &&
    typeof transfer.transferId === 'string' && isRiskLevel(transfer.riskLevel) &&
    isFraction(transfer.missProbability) && typeof transfer.reason === 'string')) return false
  return isProvenance(value.provenance)
}

function isProvenance(source: unknown): source is DataProvenance {
  return isRecord(source) && typeof source.source === 'string' &&
    (source.status === 'LIVE' || source.status === 'SIMULATED' ||
      source.status === 'STALE' || source.status === 'MISSING') &&
    typeof source.isSimulated === 'boolean' && isTimestamp(source.fetchedAt) &&
    (source.sourceTimestamp == null || isTimestamp(source.sourceTimestamp)) &&
    (source.note === undefined || typeof source.note === 'string')
}

// Scenario names are the backend simulator's public request values.
export const simulatorScenarios = [
  { value: 'on_time', label: 'On time' },
  { value: 'delayed_incoming', label: 'Delayed incoming train' },
  { value: 'sudden_delay', label: 'Sudden delay' },
  { value: 'missed_connection', label: 'Severe delay / missed connection' },
  { value: 'stale_data', label: 'Stale data' },
  { value: 'missing_data', label: 'Missing data' },
] as const
export type SimulatorScenario = (typeof simulatorScenarios)[number]['value']

export async function assessJourney(
  journeyId: string,
  baseUrl: string = getApiBaseUrl(),
): Promise<RiskAssessment> {
  return (await assessJourneyResult(journeyId, undefined, baseUrl)).assessment
}

export async function assessJourneyResult(
  journeyId: string,
  scenario?: SimulatorScenario,
  baseUrl: string = getApiBaseUrl(),
): Promise<AssessJourneyResponse> {
  const body = scenario ? { scenario, forceRefresh: true } : {}
  const data = await requestJson(`/journeys/${encodeURIComponent(journeyId)}/assess`, baseUrl, 'POST', body)
  if (!isRecord(data) || !isAssessment(data.assessment, journeyId)) {
    throw new Error('Backend did not return a valid assessment for this journey.')
  }
  if (!Array.isArray(data.recoveryOptions) || !data.recoveryOptions.every(option => isRecovery(option, journeyId)) ||
    !Array.isArray(data.alerts) || !data.alerts.every(alert => isAlert(alert, journeyId))) {
    throw new Error('Backend returned invalid recovery options or alerts.')
  }
  return { assessment: data.assessment, recoveryOptions: data.recoveryOptions, alerts: data.alerts }
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isLeg(value: unknown): value is JourneyLeg {
  return isRecord(value) &&
    typeof value.legId === 'string' && typeof value.trainNumber === 'string' &&
    (value.trainName === undefined || typeof value.trainName === 'string') &&
    typeof value.originStation === 'string' && typeof value.destinationStation === 'string' &&
    isTimestamp(value.scheduledDeparture) && isTimestamp(value.scheduledArrival) &&
    (value.expectedDeparture === null || isTimestamp(value.expectedDeparture)) &&
    (value.expectedArrival === null || isTimestamp(value.expectedArrival)) &&
    (value.delayMinutes === null || isNumber(value.delayMinutes)) &&
    isProvenance(value.provenance)
}

function isTransfer(value: unknown): value is Transfer {
  return isRecord(value) && typeof value.transferId === 'string' &&
    typeof value.stationCode === 'string' && typeof value.fromLegId === 'string' &&
    typeof value.toLegId === 'string' && isNumber(value.scheduledBufferMinutes) &&
    (value.effectiveBufferMinutes === null || isNumber(value.effectiveBufferMinutes)) &&
    isNumber(value.minimumRequiredMinutes) && isRiskLevel(value.riskLevel)
}

function isJourney(value: unknown, journeyId: string): value is Journey {
  if (!isRecord(value) || value.journeyId !== journeyId ||
    !Array.isArray(value.legs) || value.legs.length === 0 || !value.legs.every(isLeg) ||
    !Array.isArray(value.transfers) || !value.transfers.every(isTransfer) ||
    !isTimestamp(value.createdAt) || !isTimestamp(value.updatedAt)) return false
  const ids = new Set(value.legs.map(leg => leg.legId))
  return ids.size === value.legs.length && value.transfers.every(transfer =>
    ids.has(transfer.fromLegId) && ids.has(transfer.toLegId))
}

export async function getJourney(
  journeyId: string,
  baseUrl: string = getApiBaseUrl(),
): Promise<Journey> {
  const data = await requestJson(`/journeys/${encodeURIComponent(journeyId)}`, baseUrl, 'GET')
  if (!isJourney(data, journeyId)) {
    throw new Error('Backend did not return valid journey details.')
  }
  return data
}

function isRecovery(value: unknown, journeyId: string): value is RecoveryOption {
  return isRecord(value) && value.journeyId === journeyId && typeof value.optionId === 'string' &&
    typeof value.summary === 'string' && isTimestamp(value.estimatedArrival) &&
    isNumber(value.extraWaitMinutes) && isRiskLevel(value.riskLevel) &&
    Array.isArray(value.legs) && value.legs.length > 0 && value.legs.every(isLeg)
}

function isAlert(value: unknown, journeyId: string): value is Alert {
  return isRecord(value) && value.journeyId === journeyId && typeof value.alertId === 'string' &&
    isRiskLevel(value.severity) && typeof value.title === 'string' && typeof value.message === 'string' &&
    isTimestamp(value.createdAt) && typeof value.acknowledged === 'boolean'
}
