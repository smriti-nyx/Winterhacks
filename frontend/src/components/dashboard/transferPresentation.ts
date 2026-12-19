import type { Journey, RiskAssessment } from '../../../../shared/src/contracts'

// Presentation only: all transfer windows, risk and confidence originate in the backend.
export function getTransferDetails(journey: Journey, assessment: RiskAssessment, transferId: string) {
  const transfer = journey.transfers.find(item => item.transferId === transferId) ?? journey.transfers[0]
  if (!transfer) return null

  const incoming = journey.legs.find(leg => leg.legId === transfer.fromLegId)
  const outgoing = journey.legs.find(leg => leg.legId === transfer.toLegId)
  const assessmentRisk = assessment.journeyId === journey.journeyId
    ? assessment.transferRisks.find(item => item.transferId === transfer.transferId)
    : undefined
  const effective = transfer.effectiveBufferMinutes
  const required = transfer.minimumRequiredMinutes

  // Clamp only the visual meter. Never change the displayed backend value.
  const meter = effective !== null && required > 0
    ? { max: required, value: Math.max(0, Math.min(effective, required)) }
    : null

  const departureNote = effective !== null && incoming?.expectedArrival && outgoing?.expectedDeparture === null
    ? `Departure estimate unavailable. Scheduled departure is ${formatExpectedTime(outgoing.scheduledDeparture)}. This window is provisional.`
    : null

  const windowStatus = effective === null ? 'Effective transfer window unavailable'
    : effective < required ? 'Below transfer requirement'
      : 'Meets transfer requirement'

  return {
    transfer, incoming, outgoing, assessmentRisk, meter, windowStatus, departureNote,
    riskLevel: assessmentRisk?.riskLevel ?? transfer.riskLevel,
  }
}

const expectedTimeFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  hourCycle: 'h23', timeZone: 'Asia/Kolkata',
})

export function formatExpectedTime(timestamp: string | null | undefined): string {
  if (!timestamp || !Number.isFinite(Date.parse(timestamp))) return 'Unavailable'
  return expectedTimeFormat.format(new Date(timestamp)) + ' IST'
}
