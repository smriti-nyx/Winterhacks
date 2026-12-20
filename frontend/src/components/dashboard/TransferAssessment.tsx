import { useState } from 'react'
import { Activity, Clock3 } from 'lucide-react'
import type { Journey, RiskAssessment } from '../../../../shared/src/contracts'
import { formatExpectedTime, getTransferDetails } from './transferPresentation'

interface TransferAssessmentProps {
  journey: Journey
  assessment: RiskAssessment
}

export default function TransferAssessment({ journey, assessment }: TransferAssessmentProps) {
  const [transferId, setTransferId] = useState(journey.transfers[0]?.transferId ?? '')
  const details = getTransferDetails(journey, assessment, transferId)

  return (
    <section id="fm-dashboard-monitoring" tabIndex={-1} className="wd-monitor" aria-label="Connection assessment">
      <div className="wd-panel wd-window">
        <div className="wd-card-title"><Clock3 size={19} aria-hidden="true" /><h2>Transfer window</h2></div>
        {details ? (
          <>
            {journey.transfers.length > 1 ? (
              <label className="wd-transfer-select">
                Connection
                <select aria-label="Select connection" value={details.transfer.transferId} onChange={event => setTransferId(event.target.value)}>
                  {journey.transfers.map((transfer, index) => (
                    <option key={transfer.transferId} value={transfer.transferId}>
                      {index + 1}. {transfer.stationCode}
                    </option>
                  ))}
                </select>
              </label>
            ) : <p className="wd-window-sub">Transfer at {details.transfer.stationCode}</p>}
            <p className="wd-window-value">
              {details.transfer.effectiveBufferMinutes === null ? 'Unknown' : (
                <>{details.transfer.effectiveBufferMinutes} <small>min</small></>
              )}
            </p>
            <p className="wd-window-sub">{details.transfer.minimumRequiredMinutes} min required for transfer</p>
            <p className="wd-window-sub">{details.transfer.scheduledBufferMinutes} min scheduled</p>
            {details.meter && (
              <meter className="wd-window-track" min={0} max={details.meter.max}
                value={details.meter.value}
                aria-label={`Effective transfer window relative to required time at ${details.transfer.stationCode}`} />
            )}
            <p className="wd-window-foot">{(details.transfer.effectiveBufferMinutes ?? 0) < 0
                ? 'The departure time used is before your estimated arrival.' : details.windowStatus}</p>
            {details.departureNote && <p className="wd-window-sub">{details.departureNote}</p>}
          </>
        ) : (
          <><p className="wd-window-value">Direct</p><p className="wd-window-sub">No transfer window required.</p></>
        )}
      </div>
      <div className="wd-panel wd-health wd-transfer-health" data-risk={details?.riskLevel}>
        <div className="wd-card-title"><Activity size={19} aria-hidden="true" /><h2>Connection health</h2></div>
        {details ? (
          <>
            <p className="wd-health-value">{details.riskLevel} risk</p>
            <p className="wd-health-sub">{details.assessmentRisk?.reason ?? 'No detailed explanation was returned for this connection.'}</p>
            <dl className="wd-time-pair">
              <div><dt>Expected arrival</dt><dd>{formatExpectedTime(details.incoming?.expectedArrival)}</dd></div>
              <div><dt>Expected departure</dt><dd>{formatExpectedTime(details.outgoing?.expectedDeparture)}</dd></div>
            </dl>
            <p className="wd-health-sub wd-confidence">Journey confidence: {Math.round(assessment.confidence * 100)}% (backend reported)</p>
          </>
        ) : (
          <><p className="wd-health-value">Not applicable</p><p className="wd-health-sub">This journey has no connecting trains.</p></>
        )}
      </div>
    </section>
  )
}
