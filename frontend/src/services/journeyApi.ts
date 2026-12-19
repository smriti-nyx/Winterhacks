import type { Journey, RiskAssessment, RiskLevel } from '../../../shared/src/contracts'
import type { CreateJourneyPayload } from '../components/journey/journeyDraft'

function getApiBaseUrl(): string {
  const base = import.meta.env.VITE_API_BASE_URL?.trim()
  if (base) return base
  if (import.meta.env.DEV) return 'http://localhost:3001'
  throw new Error('Backend URL is not configured. Set VITE_API_BASE_URL.')
}

async function postJson(path: string, payload: unknown, baseUrl: string): Promise<unknown> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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
  const data = await postJson('/journeys', payload, baseUrl)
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
  const source = value.provenance
  return isRecord(source) && typeof source.source === 'string' &&
    (source.status === 'LIVE' || source.status === 'SIMULATED' ||
      source.status === 'STALE' || source.status === 'MISSING') &&
    typeof source.isSimulated === 'boolean' && isTimestamp(source.fetchedAt) &&
    (source.sourceTimestamp == null || isTimestamp(source.sourceTimestamp)) &&
    (source.note === undefined || typeof source.note === 'string')
}

// Only the assessment is consumed in F-06.1. Recovery and alerts are integrated later.
export async function assessJourney(
  journeyId: string,
  baseUrl: string = getApiBaseUrl(),
): Promise<RiskAssessment> {
  const data = await postJson(`/journeys/${encodeURIComponent(journeyId)}/assess`, {}, baseUrl)
  if (!isRecord(data) || !isAssessment(data.assessment, journeyId)) {
    throw new Error('Backend did not return a valid assessment for this journey.')
  }
  return data.assessment
}
