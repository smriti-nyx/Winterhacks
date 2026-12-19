import type { Journey } from '../../../shared/src/contracts'
import type { CreateJourneyPayload } from '../components/journey/journeyDraft'

function getApiBaseUrl(): string {
  const base = import.meta.env.VITE_API_BASE_URL?.trim()
  if (base) return base
  if (import.meta.env.DEV) return 'http://localhost:3001'
  throw new Error('Backend URL is not configured. Set VITE_API_BASE_URL.')
}

export async function createJourney(
  payload: CreateJourneyPayload,
  baseUrl: string = getApiBaseUrl(),
): Promise<Pick<Journey, 'journeyId'>> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/journeys`, {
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
    if (!data || typeof data !== 'object' || !('journeyId' in data) ||
      typeof data.journeyId !== 'string' || !data.journeyId.trim()) {
      throw new Error('Backend did not return a valid journey ID.')
    }
    return { journeyId: data.journeyId }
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
