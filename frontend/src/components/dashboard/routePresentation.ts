import type { Journey, RiskAssessment } from '../../../../shared/src/contracts'

/** Ordered train legs and their actual outgoing transfer records; no risk math. */
export function buildRouteSegments(journey: Journey, assessment: RiskAssessment) {
  return journey.legs.map((leg, index) => {
    const next = journey.legs[index + 1]
    const transfer = next ? journey.transfers.find(item =>
      item.fromLegId === leg.legId && item.toLegId === next.legId) : undefined
    const risk = transfer && assessment.journeyId === journey.journeyId
      ? assessment.transferRisks.find(item => item.transferId === transfer.transferId)
      : undefined
    return { leg, hasNext: Boolean(next), transfer, riskLevel: risk?.riskLevel ?? transfer?.riskLevel }
  })
}

export function formatDelay(minutes: number | null): string {
  if (minutes === null) return 'Delay unavailable'
  if (minutes === 0) return 'On time'
  return minutes > 0 ? `+${minutes} min delay` : `${Math.abs(minutes)} min early`
}
