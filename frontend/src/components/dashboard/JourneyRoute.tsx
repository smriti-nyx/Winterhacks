import { ArrowRight, Route, TrainFront, ArrowDownUp } from 'lucide-react'
import type { Journey, RiskAssessment } from '../../../../shared/src/contracts'
import { buildRouteSegments, formatDelay } from './routePresentation'
import { formatExpectedTime } from './transferPresentation'

interface JourneyRouteProps {
  journey: Journey
  assessment: RiskAssessment
}

export default function JourneyRoute({ journey, assessment }: JourneyRouteProps) {
  const segments = buildRouteSegments(journey, assessment)

  return (
    <section className="wd-panel wd-route wd-backend-route" aria-label="Journey route">
      <div className="wd-section-head">
        <div className="wd-card-title"><Route size={19} aria-hidden="true" /><h2>Journey route</h2></div>
        <span>{journey.legs.length} train{journey.legs.length === 1 ? '' : 's'} · {journey.transfers.length === 0 ? 'Direct' : `${journey.transfers.length} connection${journey.transfers.length === 1 ? '' : 's'}`}</span>
      </div>
      <ol className="wd-route-timeline">
        {segments.map(({ leg, hasNext, transfer, riskLevel }) => (
          <li key={leg.legId} className="wd-route-segment">
            <div className="wd-route-train">
              <div className="wd-route-train-head">
                <div><TrainFront size={16} aria-hidden="true" /><strong>Train {leg.trainNumber}{leg.trainName ? ` · ${leg.trainName}` : ''}</strong></div>
                <span className="wd-route-delay">{formatDelay(leg.delayMinutes)}</span>
              </div>
              <div className="wd-route-endpoints">
                <div>
                  <p className="wd-stop-role">Departure</p>
                  <strong>{leg.originStation}</strong>
                  <p>Scheduled: {formatExpectedTime(leg.scheduledDeparture)}</p>
                  <p>Expected: {formatExpectedTime(leg.expectedDeparture)}</p>
                </div>
                <ArrowRight size={19} aria-hidden="true" />
                <div>
                  <p className="wd-stop-role">Arrival</p>
                  <strong>{leg.destinationStation}</strong>
                  <p>Scheduled: {formatExpectedTime(leg.scheduledArrival)}</p>
                  <p>Expected: {formatExpectedTime(leg.expectedArrival)}</p>
                </div>
              </div>
            </div>
            {hasNext && (
              <div className="wd-route-transfer">
                <ArrowDownUp size={16} aria-hidden="true" />
                {transfer ? (
                  <div>
                    <strong>Transfer at {transfer.stationCode}</strong>
                    <p>{transfer.effectiveBufferMinutes === null ? 'Effective window unavailable' : `${transfer.effectiveBufferMinutes} min available`} · {transfer.minimumRequiredMinutes} min required</p>
                  </div>
                ) : <div><strong>Transfer details unavailable</strong></div>}
                {riskLevel && <span className="wd-route-risk" data-risk={riskLevel}>{riskLevel} risk</span>}
              </div>
            )}
          </li>
        ))}
      </ol>
      <p className="wd-route-detail-note">Itinerary times in IST. Simulated estimates are not verified train schedules.</p>
    </section>
  )
}
