import type { JourneyLeg, Transfer, RiskLevel } from '../../../../shared/src/contracts'

export type DraftLeg = Pick<
  JourneyLeg,
  'legId' | 'trainNumber' | 'originStation' | 'destinationStation'
> & {
  departureLocal: string
  arrivalLocal: string
  minimumTransferMinutes: string
}

// Input projection of the backend's create route, not a new domain model.
export type CreateJourneyPayload = {
  legs: Pick<JourneyLeg, 'legId' | 'trainNumber' | 'originStation' |
    'destinationStation' | 'scheduledDeparture' | 'scheduledArrival'>[]
  transfers: Pick<Transfer, 'transferId' | 'stationCode' | 'fromLegId' |
    'toLegId' | 'minimumRequiredMinutes'>[]
  notificationPreferences: { snsEnabled: boolean; minRiskLevel: RiskLevel }
}

export function toUTC(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null
  const date = new Date(`${value}:00+05:30`)
  if (!Number.isFinite(date.getTime())) return null
  const roundTrip = new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 16)
  return roundTrip === value ? date.toISOString() : null
}

export function validateJourney(legs: DraftLeg[]): string[] {
  const errors: string[] = []
  if (legs.length < 1 || legs.length > 10) {
    errors.push('A journey must contain 1 to 10 trains.')
  }
  if (new Set(legs.map(leg => leg.legId)).size !== legs.length) {
    errors.push('Every train must have a unique leg ID.')
  }

  legs.forEach((leg, index) => {
    const label = `Train ${index + 1}`
    const origin = leg.originStation.trim().toUpperCase()
    const destination = leg.destinationStation.trim().toUpperCase()
    const departure = toUTC(leg.departureLocal)
    const arrival = toUTC(leg.arrivalLocal)
    if (!leg.trainNumber.trim() || leg.trainNumber.trim().length > 32) {
      errors.push(`${label}: Enter a train number (1–32 characters).`)
    }
    if ([origin, destination].some(station => station.length < 2 || station.length > 16)) {
      errors.push(`${label}: Station codes must contain 2–16 characters.`)
    }
    if (origin && origin === destination) {
      errors.push(`${label}: Origin and destination cannot be the same.`)
    }
    if (!departure || !arrival) {
      errors.push(`${label}: Enter valid dates and times.`)
    } else if (Date.parse(arrival) <= Date.parse(departure)) {
      errors.push(`${label}: Arrival must be after departure.`)
    }
    if (index > 0) {
      const previous = legs[index - 1]
      if (previous.destinationStation.trim().toUpperCase() !== origin) {
        errors.push(`${label}: Origin must match the previous train's destination.`)
      }
      const previousArrival = toUTC(previous.arrivalLocal)
      if (departure && previousArrival && Date.parse(departure) < Date.parse(previousArrival)) {
        errors.push(`${label}: Connecting train departs before the previous train arrives.`)
      }
      const minimum = Number(leg.minimumTransferMinutes)
      if (!leg.minimumTransferMinutes.trim() || !Number.isInteger(minimum) || minimum < 0 || minimum > 240) {
        errors.push(`${label}: Minimum transfer time must be a whole number from 0 to 240 minutes.`)
      }
    }
  })
  return errors
}

export function buildCreateJourneyPayload(legs: DraftLeg[]): CreateJourneyPayload {
  const errors = validateJourney(legs)
  if (errors.length) throw new Error(errors.join(' '))
  const scheduledLegs = legs.map(leg => ({
    legId: leg.legId,
    trainNumber: leg.trainNumber.trim(),
    originStation: leg.originStation.trim().toUpperCase(),
    destinationStation: leg.destinationStation.trim().toUpperCase(),
    scheduledDeparture: toUTC(leg.departureLocal)!,
    scheduledArrival: toUTC(leg.arrivalLocal)!,
  }))
  return {
    legs: scheduledLegs,
    transfers: scheduledLegs.slice(1).map((leg, index) => ({
      transferId: `tr-${index + 1}`,
      stationCode: leg.originStation,
      fromLegId: scheduledLegs[index].legId,
      toLegId: leg.legId,
      minimumRequiredMinutes: Number(legs[index + 1].minimumTransferMinutes),
    })),
    // Demo creation does not opt passengers into external notifications.
    notificationPreferences: { snsEnabled: false, minRiskLevel: 'HIGH' },
  }
}
