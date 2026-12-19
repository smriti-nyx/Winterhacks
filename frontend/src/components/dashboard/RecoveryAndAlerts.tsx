import { Compass, Bell, ArrowUpRight } from 'lucide-react'
import type { Alert, RecoveryOption } from '../../../../shared/src/contracts'
import { formatExpectedTime } from './transferPresentation'
import { formatProvenanceTime } from './provenancePresentation'

export function RecoveryOptions({ options }: { options: RecoveryOption[] }) {
  return (
    <section className="wd-panel wd-recovery" aria-label="Recovery options">
      <div className="wd-section-head">
        <div className="wd-card-title"><Compass size={19} aria-hidden="true" /><h2>Recovery options</h2></div>
        <span>{options.length} returned</span>
      </div>
      {options.length === 0 ? <p className="wd-empty">No recovery options returned for this assessment.</p> : (
        <ol className="wd-backend-options">
          {options.map(option => (
            <li key={option.optionId} className="wd-backend-option">
              <div className="wd-recovery-row">
                <div className="wd-recovery-icon"><ArrowUpRight size={19} aria-hidden="true" /></div>
                <div><strong>{option.legs.map(l => l.trainName || l.trainNumber).join(' → ')}</strong><p>Estimated arrival: {formatExpectedTime(option.estimatedArrival)}</p></div>
                <span className="wd-route-risk" data-risk={option.riskLevel}>{option.riskLevel} risk</span>
              </div>
              <p>Extra wait: {option.extraWaitMinutes} min (backend estimate)</p>
              <details><summary>View alternative train details</summary>
                <p>{option.summary}</p><ul>
                  {option.legs.map(leg => (
                    <li key={leg.legId}>
                      <strong>{leg.trainNumber} · {leg.originStation} → {leg.destinationStation}</strong>
                      <p>Departure: {formatExpectedTime(leg.expectedDeparture)}</p>
                      <p>Arrival: {formatExpectedTime(leg.expectedArrival)}</p>
                      <p>Source: {leg.provenance.source} · {leg.provenance.status}{leg.provenance.isSimulated && leg.provenance.status !== 'SIMULATED' ? ' · SIMULATED' : ''}</p>
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          ))}
        </ol>
      )}
      <p className="wd-recovery-note">Demo recommendations only. Verify schedules, seats and tickets with the railway operator. Not a booking guarantee.</p>
    </section>
  )
}

export function ConnectionAlerts({ alerts }: { alerts: Alert[] }) {
  return (
    <section id="fm-dashboard-alerts" tabIndex={-1} className="wd-panel wd-alert" aria-label="Connection alerts">
      <div className="wd-section-head">
        <div className="wd-card-title"><Bell size={19} aria-hidden="true" /><h2>Alert history</h2></div>
        <span>{alerts.length} in session</span>
      </div>
      {alerts.length ? <ul className="wd-backend-options">
        {alerts.map(alert => (
          <li key={alert.alertId} className="wd-backend-option">
            <div className="wd-section-head"><strong>{alert.title}</strong><span className="wd-route-risk" data-risk={alert.severity}>{alert.severity}</span></div>
            <p>{alert.message}</p>
            <p>{formatProvenanceTime(alert.createdAt)} · {alert.acknowledged ? 'Acknowledged' : 'Not acknowledged'}</p>
          </li>
        ))}
      </ul> : <p className="wd-empty">No new alerts returned in this session. This does not mean the connection is safe.</p>}
      <p className="wd-recovery-note">Earlier simulations may appear here. External notification delivery is not verified here.</p>
    </section>
  )
}
