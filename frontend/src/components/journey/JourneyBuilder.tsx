import { useState } from 'react'
import { Plus, TrainFront, Trash2, X } from 'lucide-react'
import { buildCreateJourneyPayload, validateJourney, type DraftLeg } from './journeyDraft'
import type { Journey, AssessJourneyResponse } from '../../../../shared/src/contracts'
import { assessJourneyResult, createJourney, getJourney } from '../../services/journeyApi'
import './JourneyBuilder.css'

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
    onViewJourney: (journey: Journey, result: AssessJourneyResponse) => void
}

export default function JourneyBuilder({
    onClose,
    onViewJourney,
}: JourneyBuilderProps) {
    const [legs, setLegs] = useState<DraftLeg[]>(() => [
        createLeg(),
        createLeg(),
    ])

    const [reviewing, setReviewing] = useState(false)
    const [validationErrors, setValidationErrors] = useState<string[]>([])
    const [submitting, setSubmitting] = useState(false)
    const [requestError, setRequestError] = useState('')
    const [createdId, setCreatedId] = useState<string | null>(null)

    const [result, setResult] = useState<AssessJourneyResponse | null>(null)
    const assessment = result?.assessment ?? null
    const [assessing, setAssessing] = useState(false)

    const [loadingJourney, setLoadingJourney] = useState(false)

    async function viewJourney() {
        if (!createdId || !result || loadingJourney) return
        setLoadingJourney(true)
        setRequestError('')
        try {
            const journey = await getJourney(createdId)
            onViewJourney(journey, result)
            setCreatedId(null)
            setResult(null)
            setReviewing(false)
        } catch (error) {
            setRequestError(error instanceof Error ? error.message : 'Could not load journey details.')
        } finally {
            setLoadingJourney(false)
        }
    }

    async function requestAssessment() {
        if (!createdId || assessing || assessment) return
        setAssessing(true)
        setRequestError('')
        try {
            setResult(await assessJourneyResult(createdId))
        } catch (error) {
            setRequestError(error instanceof Error ? error.message : 'Risk assessment failed.')
        } finally {
            setAssessing(false)
        }
    }

    async function submitJourney() {
        const nextErrors = validateJourney(legs)
        setValidationErrors(nextErrors)
        if (nextErrors.length > 0 || submitting || createdId) return

        setSubmitting(true)
        setRequestError('')
        try {
            const result = await createJourney(buildCreateJourneyPayload(legs))
            setCreatedId(result.journeyId)
        } catch (error) {
            setRequestError(error instanceof Error ? error.message : 'Journey creation failed.')
        } finally {
            setSubmitting(false)
        }
    }

    function updateLeg(
        id: string,
        field: keyof Omit<DraftLeg, 'legId'>,
        value: string,
    ) {
        setReviewing(false)
        setValidationErrors([])
        setRequestError('')
        setCreatedId(null)
        setResult(null)
        setLegs(previous =>
            previous.map((leg, index) => {
                if (leg.legId === id) return { ...leg, [field]: value }
                const prior = previous[index - 1]
                if (field === 'destinationStation' && prior?.legId === id &&
                    (!leg.originStation.trim() || leg.originStation === prior.destinationStation)) {
                    return { ...leg, originStation: value }
                }
                return leg
            }),
        )
    }

    function addLeg() {
        setReviewing(false)
        setValidationErrors([])
        setRequestError('')
        setCreatedId(null)
        setResult(null)
        setLegs(previous => previous.length < 10 ? [...previous, { ...createLeg(), originStation: previous.at(-1)?.destinationStation ?? '' }] : previous)
    }

    function removeLeg(id: string) {
        setReviewing(false)
        setValidationErrors([])
        setRequestError('')
        setCreatedId(null)
        setResult(null)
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
                    disabled={submitting || assessing || loadingJourney}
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
                    requestAnimationFrame(() => {
                        const section = document.querySelector<HTMLElement>(nextErrors.length ? '.jb-errors' : '.jb-review')
                        section?.focus()
                        section?.scrollIntoView({ block: 'nearest' })
                    })
                }}
            >
                <fieldset disabled={submitting || assessing || loadingJourney} className="min-w-0 border-0 p-0 m-0">
                {legs.length === 2 && legs.every(leg => !leg.trainNumber && !leg.originStation &&
                  !leg.destinationStation && !leg.departureLocal && !leg.arrivalLocal && leg.minimumTransferMinutes === '15') && (
                    <button type="button" className="jb-secondary" onClick={() => {
                        const day = new Date(Date.now() + (1440 + 330) * 60000).toISOString().slice(0, 10)
                        setValidationErrors([])
                        setLegs([
                            { ...createLeg(), trainNumber: '12301', originStation: 'NDLS', destinationStation: 'KOTA',
                              departureLocal: day + 'T06:00', arrivalLocal: day + 'T11:00' },
                            { ...createLeg(), trainNumber: '12004', originStation: 'KOTA', destinationStation: 'BCT',
                              departureLocal: day + 'T11:45', arrivalLocal: day + 'T19:00' },
                        ])
                    }}>Load sample journey · 45 min at KOTA</button>
                )}
                {legs.map((leg, index) => (
                    <div key={leg.legId}>

                        {index > 0 && (
                            <label className="jb-transfer">
                                Minimum transfer time (minutes)
                                <input
                                    type="number"
                                    min="0"
                                    max="240"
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
                        disabled={legs.length >= 10}
                    >
                        <Plus size={18} />
                        Add another train
                    </button>

                    <button type="submit" className="jb-primary">
                        Review journey
                    </button>
                </div>

                {validationErrors.length > 0 && (
                    <section className="jb-errors" tabIndex={-1} role="alert">
                        <h3>Please check your itinerary</h3>
                        <ul>
                            {validationErrors.map(error => (
                                <li key={error}>{error}</li>
                            ))}
                        </ul>
                    </section>
                )}

                {reviewing && (
                    <section className="jb-review" tabIndex={-1} role="status">
                        <h3>Journey draft</h3>

                        {legs.map(leg => (
                            <p key={leg.legId}>
                                {leg.trainNumber}: {leg.originStation.trim().toUpperCase()}
                                {' → '}
                                {leg.destinationStation.trim().toUpperCase()}
                                <small>{leg.departureLocal.replace('T',' ')} – {leg.arrivalLocal.replace('T',' ')} IST</small>
                            </p>
                        ))}

                        <small>
                            Simulated journey only. Create the journey, then check your connections.
                        </small>
                        <div className="jb-actions">
                            <button
                                type="button"
                                className="jb-primary"
                                onClick={() => void submitJourney()}
                                disabled={submitting || createdId !== null}
                            >
                                {submitting ? 'Creating journey…' : createdId ? 'Journey created' : 'Create demo journey'}
                            </button>
                        </div>
                        {createdId && (
                            <div>
                                <p>Backend journey ID: {createdId}.</p>
                                <div className="jb-actions">
                                    <button
                                        type="button"
                                        className="jb-primary"
                                        disabled={assessing || assessment !== null}
                                        onClick={() => void requestAssessment()}
                                    >
                                        {assessing ? 'Assessing connection…' : assessment ? 'Assessment received' : 'Assess connection risk'}
                                    </button>
                                </div>
                                {assessment && (
                                    <section aria-label="Backend risk assessment">
                                        <h3>Connection risk: {assessment.overallRisk}</h3>
                                        <p>Reported confidence: {Math.round(assessment.confidence * 100)}%</p>
                                        {assessment.transferRisks.length === 0 && <p>No transfer risks returned.</p>}
                                        {assessment.transferRisks.map(risk => (
                                            <p key={risk.transferId}>{risk.transferId}: {risk.riskLevel} — {risk.reason}</p>
                                        ))}
                                        <p>Source: {assessment.provenance.source} · {assessment.provenance.isSimulated ? 'SIMULATED' : assessment.provenance.status}</p>
                                        <p>Demo assessment — do not rely on it for actual travel.</p>
                                        {assessment.provenance.note && <p>{assessment.provenance.note}</p>}
                                        <div className="jb-actions">
                                            <button
                                                type="button"
                                                className="jb-primary"
                                                disabled={loadingJourney}
                                                onClick={() => void viewJourney()}
                                            >
                                                {loadingJourney ? 'Loading journey…' : 'View journey on dashboard'}
                                            </button>
                                        </div>
                                    </section>
                                )}
                            </div>
                        )}
                        {requestError && <p className="jb-errors" tabIndex={-1} role="alert">{requestError}</p>}
                    </section>
                )}
                </fieldset>
            </form>
        </section>
    )
}
