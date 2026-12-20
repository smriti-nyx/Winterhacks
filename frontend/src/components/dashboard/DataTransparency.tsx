import { useEffect, useState } from 'react'
import { Database } from 'lucide-react'
import type { DataProvenance, Journey, RiskAssessment } from '../../../../shared/src/contracts'
import { formatProvenanceTime, formatSourceAge, provenanceLabel } from './provenancePresentation'

function ProvenanceDetails({ provenance, now }: { provenance: DataProvenance, now: number }) {
  const simulated = provenance.isSimulated || provenance.status === 'SIMULATED'
  return (
    <>
      <div className="wd-provenance-status">
        <span className="wd-provenance-badge" data-status={provenance.status} data-simulated={simulated}>
          {provenanceLabel(provenance)}
        </span>
        <span>Backend-reported status</span>
      </div>
      <dl className="wd-provenance-fields">
        <div><dt>Source</dt><dd>{provenance.source || 'Unavailable'}</dd></div>
        <div><dt>Source timestamp</dt><dd>{formatProvenanceTime(provenance.sourceTimestamp)}</dd></div>
        <div><dt>Source age</dt><dd>{formatSourceAge(provenance.sourceTimestamp, now)}</dd></div>
        <div><dt>Fetched at</dt><dd>{formatProvenanceTime(provenance.fetchedAt)}</dd></div>
      </dl>
      {provenance.note && <p className="wd-provenance-note">{provenance.note}</p>}
    </>
  )
}

export default function DataTransparency({ journey, assessment }: { journey: Journey, assessment: RiskAssessment }) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <section className="wd-panel wd-provenance wd-backend-provenance" aria-label="Data transparency">
      <div className="wd-card-title"><Database size={19} aria-hidden="true" /><h2>Data transparency</h2></div>
      <h3>Risk assessment</h3>
      <ProvenanceDetails provenance={assessment.provenance} now={now} />
      <dl className="wd-provenance-fields wd-assessment-metadata">
        <div><dt>Assessed at</dt><dd>{formatProvenanceTime(assessment.assessedAt)}</dd></div>
        <div><dt>Confidence (backend reported)</dt><dd>{Math.round(assessment.confidence * 100)}%</dd></div>
      </dl>
      <h3>Train data sources</h3>
      <div className="wd-provenance-trains">
        {journey.legs.map(leg => (
          <details key={leg.legId} className="wd-provenance-train">
            <summary>
              <span>Train {leg.trainNumber} · {leg.originStation} → {leg.destinationStation}</span>
              <span className="wd-provenance-train-status">{provenanceLabel(leg.provenance)}</span>
            </summary>
            <ProvenanceDetails provenance={leg.provenance} now={now} />
          </details>
        ))}
      </div>
      <p className="wd-provenance-note">Source age is measured against your device clock. Age updates locally every 30 seconds; this does not fetch or refresh railway data.</p>
      <span className="wd-source"><span aria-hidden="true" /> Demo workspace · Not for actual travel</span>
    </section>
  )
}
