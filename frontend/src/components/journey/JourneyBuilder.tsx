import { useState } from 'react'
import { Plus, TrainFront, Trash2, X } from 'lucide-react'
import type { JourneyLeg } from '../../../../shared/src/contracts'
import './JourneyBuilder.css'

type DraftLeg = Pick<
    JourneyLeg,
    'legId' | 'trainNumber' | 'originStation' | 'destinationStation'
> & {
    departureLocal: string
    arrivalLocal: string
    minimumTransferMinutes: string
}
function toUTC(value: string): string | null {
    if (!value) return null

    const date = new Date(`${value}:00+05:30`)

    if (!Number.isFinite(date.getTime())) {
        return null
    }

    return date.toISOString()
}

function validateJourney(legs: DraftLeg[]): string[] {
    const errors: string[] = []

    legs.forEach((leg, index) => {
        const label = `Train ${index + 1}`

        const origin = leg.originStation.trim().toUpperCase()
        const destination =
            leg.destinationStation.trim().toUpperCase()

        const departure = toUTC(leg.departureLocal)
        const arrival = toUTC(leg.arrivalLocal)

        if (!leg.trainNumber.trim() || !origin || !destination) {
            errors.push(`${label}: Complete all required fields.`)
        }

        if (origin && origin === destination) {
            errors.push(
                `${label}: Origin and destination cannot be the same.`,
            )
        }

        if (!departure || !arrival) {
            errors.push(`${label}: Enter valid dates and times.`)
        } else if (arrival <= departure) {
            errors.push(
                `${label}: Arrival must be after departure.`,
            )
        }

        if (index > 0) {
            const previous = legs[index - 1]

            if (
                previous.destinationStation.trim().toUpperCase()
                !== origin
            ) {
                errors.push(
                    `${label}: Origin must match the previous train's destination.`,
                )
            }

            const previousArrival = toUTC(previous.arrivalLocal)

            if (
                departure &&
                previousArrival &&
                departure < previousArrival
            ) {
                errors.push(
                    `${label}: Connecting train departs before the previous train arrives.`,
                )
            }

            const minimum = Number(leg.minimumTransferMinutes)

            if (
                leg.minimumTransferMinutes.trim() === '' ||
                !Number.isInteger(minimum) ||
                minimum < 0
            ) {
                errors.push(`${label}: Invalid minimum transfer time.`)
            }
        }
    })

    return errors
}

function createLeg(): DraftLeg {
    return {
        legId: crypto.randomUUID(),
        trainNumber: '',
        originStation: '',
        destinationStation: '',
        departureLocal: '',
        arrivalLocal: '',
        minimumTransferMinutes: '15',
    }
}

interface JourneyBuilderProps {
    onClose: () => void
}

export default function JourneyBuilder({
    onClose,
}: JourneyBuilderProps) {
    const [legs, setLegs] = useState<DraftLeg[]>(() => [
        createLeg(),
        createLeg(),
    ])

    const [reviewing, setReviewing] = useState(false)
    const [validationErrors, setValidationErrors] = useState<string[]>([])

    function updateLeg(
        id: string,
        field: keyof Omit<DraftLeg, 'legId'>,
        value: string,
    ) {
        setReviewing(false)
        setValidationErrors([])
        setLegs(previous =>
            previous.map(leg =>
                leg.legId === id
                    ? { ...leg, [field]: value }
                    : leg,
            ),
        )
    }

    function addLeg() {
        setReviewing(false)
        setValidationErrors([])
        setLegs(previous => [...previous, createLeg()])
    }

    function removeLeg(id: string) {
        setReviewing(false)
        setValidationErrors([])
        setLegs(previous =>
            previous.length > 1
                ? previous.filter(leg => leg.legId !== id)
                : previous,
        )
    }

    return (
        <section className="jb-panel">
            <header className="jb-header">
                <div>
                    <h2>Plan your journey</h2>
                    <p>Build your railway itinerary, one train at a time.</p>
                </div>

                <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close journey builder"
                    className="jb-icon-button"
                >
                    <X size={20} />
                </button>
            </header>

            <form
                onSubmit={event => {
                    event.preventDefault()

                    const nextErrors = validateJourney(legs)

                    setValidationErrors(nextErrors)
                    setReviewing(nextErrors.length === 0)
                }}

            >
                {legs.map((leg, index) => (
                    <div key={leg.legId}>

                        {index > 0 && (
                            <label className="jb-transfer">
                                Minimum transfer time (minutes)
                                <input
                                    type="number"
                                    min="0"
                                    value={leg.minimumTransferMinutes}
                                    required
                                    onChange={event =>
                                        updateLeg(
                                            leg.legId,
                                            'minimumTransferMinutes',
                                            event.target.value,
                                        )
                                    }
                                />
                            </label>
                        )}

                        <section className="jb-leg">

                            <header className="jb-leg-header">
                                <h3>
                                    <TrainFront size={20} />
                                    Train {index + 1}
                                </h3>

                                {legs.length > 1 && (
                                    <button
                                        type="button"
                                        className="jb-icon-button"
                                        aria-label={`Remove train ${index + 1}`}
                                        onClick={() => removeLeg(leg.legId)}
                                    >
                                        <Trash2 size={17} />
                                    </button>
                                )}
                            </header>

                            <label>
                                Train number
                                <input
                                    required
                                    value={leg.trainNumber}
                                    placeholder="Enter train number"
                                    onChange={event =>
                                        updateLeg(
                                            leg.legId,
                                            'trainNumber',
                                            event.target.value,
                                        )
                                    }
                                />
                            </label>

                            <div className="jb-fields">
                                <label>
                                    Origin station code
                                    <input
                                        required
                                        value={leg.originStation}
                                        placeholder="NDLS"
                                        onChange={event =>
                                            updateLeg(
                                                leg.legId,
                                                'originStation',
                                                event.target.value,
                                            )
                                        }
                                    />
                                </label>

                                <label>
                                    Destination station code
                                    <input
                                        required
                                        value={leg.destinationStation}
                                        placeholder="KOTA"
                                        onChange={event =>
                                            updateLeg(
                                                leg.legId,
                                                'destinationStation',
                                                event.target.value,
                                            )
                                        }
                                    />
                                </label>

                                <label>
                                    Scheduled departure (IST)
                                    <input
                                        type="datetime-local"
                                        required
                                        value={leg.departureLocal}
                                        onChange={event =>
                                            updateLeg(
                                                leg.legId,
                                                'departureLocal',
                                                event.target.value,
                                            )
                                        }
                                    />
                                </label>

                                <label>
                                    Scheduled arrival (IST)
                                    <input
                                        type="datetime-local"
                                        required
                                        value={leg.arrivalLocal}
                                        onChange={event =>
                                            updateLeg(
                                                leg.legId,
                                                'arrivalLocal',
                                                event.target.value,
                                            )
                                        }
                                    />
                                </label>
                            </div>
                        </section>
                    </div>
                ))}

                <div className="jb-actions">
                    <button
                        type="button"
                        className="jb-secondary"
                        onClick={addLeg}
                    >
                        <Plus size={18} />
                        Add another train
                    </button>

                    <button type="submit" className="jb-primary">
                        Review journey
                    </button>
                </div>

                {validationErrors.length > 0 && (
                    <section className="jb-errors" role="alert">
                        <h3>Please check your itinerary</h3>
                        <ul>
                            {validationErrors.map(error => (
                                <li key={error}>{error}</li>
                            ))}
                        </ul>
                    </section>
                )}

                {reviewing && (
                    <section className="jb-review" role="status">
                        <h3>Journey draft</h3>

                        {legs.map(leg => (
                            <p key={leg.legId}>
                                {leg.trainNumber}: {leg.originStation.trim().toUpperCase()}
                                {' → '}
                                {leg.destinationStation.trim().toUpperCase()}
                            </p>
                        ))}

                        <small>
                            Draft validated locally. Backend connection monitoring
                            and persistence are not yet connected.
                        </small>
                    </section>
                )}
            </form>
        </section>
    )
}