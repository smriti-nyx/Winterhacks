import { signedInMode, signOut } from '../services/session'
import { buildCreateJourneyPayload } from '../components/journey/journeyDraft'
import { createJourney } from '../services/journeyApi'
import JourneyBuilder from '../components/journey/JourneyBuilder'
import TransferAssessment from '../components/dashboard/TransferAssessment'
import JourneyRoute from '../components/dashboard/JourneyRoute'
import DataTransparency from '../components/dashboard/DataTransparency'
import { ConnectionAlerts, RecoveryOptions } from '../components/dashboard/RecoveryAndAlerts'
import { mergeSessionAlerts } from '../components/dashboard/alertPresentation'
import { assessJourneyResult, getJourney, simulatorScenarios, type SimulatorScenario } from '../services/journeyApi'
import { useRef, useState } from 'react'
import type { AssessJourneyResponse, Journey } from '../../../shared/src/contracts'
import {
  Activity, ArrowLeft, ArrowRight, ArrowUpRight, Bell, Clock3,
  Compass, Database, LayoutGrid, Plus, Route, ShieldCheck, TrainFront,
  TriangleAlert,
} from 'lucide-react'
import dayStreet from '../assets/images/day_street.jpeg'
import './Dashboard.css'

// Existing, explicitly simulated presentation fixtures. Real journey and risk
// data will come from the shared-contract API in the integration milestone.
const journeys = [
  {
    id: 1,
    name: 'Delhi → Mumbai',
    date: '18–19 December',
    trains: '2 trains · 1 connection',
    status: 'Connection at risk',
    stops: [
      { name: 'New Delhi', role: 'Departure', detail: '18 Dec · 16:55', transfer: false },
      { name: 'Kota Junction', role: 'Transfer', detail: '45 min scheduled', transfer: true },
      { name: 'Mumbai Central', role: 'Destination', detail: '19 Dec · 09:40', transfer: false },
    ],
  },
  {
    id: 2,
    name: 'Mumbai → Pune',
    date: '19 December',
    trains: '1 train · Direct',
    status: 'No connecting train',
    stops: [
      { name: 'Mumbai', role: 'Departure', detail: 'Time not provided', transfer: false },
      { name: 'Pune', role: 'Destination', detail: 'Time not provided', transfer: false },
    ],
  },
]

const navigation = [
  { name: 'Overview', icon: LayoutGrid, target: 'overview' },
  { name: 'My journeys', icon: Route, target: 'journeys' },
  { name: 'Monitoring', icon: Activity, target: 'monitoring' },
  { name: 'Alerts', icon: Bell, target: 'alerts' },
] as const

type Tab = (typeof navigation)[number]['name']

interface DashboardProps {
  onReturnToLanding?: () => void
}

function Dashboard({ onReturnToLanding }: DashboardProps) {
  const [activeTab, setActiveTab] = useState<Tab>('Overview')
  const [activeJourney, setActiveJourney] = useState<number | 'backend'>(1)
  const [viewedJourney, setViewedJourney] = useState<(AssessJourneyResponse & {
    journey: Journey
    scenario?: SimulatorScenario
  }) | null>(null)
  const [demoBusy, setDemoBusy] = useState(false)
  const [demoError, setDemoError] = useState('')
  const [simulating, setSimulating] = useState(false)
  const [simulationError, setSimulationError] = useState('')
  const [showBuilder, setShowBuilder] = useState(false)
  const workspace = useRef<HTMLDivElement>(null)
  const journey = journeys.find((item) => item.id === activeJourney) ?? journeys[0]
  const hasTransfer = journey.id === 1
  const selected = activeJourney === 'backend' ? viewedJourney : null
  const backendJourney = selected?.journey
  const backendAssessment = selected?.assessment
  const firstLeg = backendJourney?.legs[0]
  const finalLeg = backendJourney?.legs.at(-1)
  const backendTitle = firstLeg && finalLeg
    ? `${firstLeg.originStation} → ${finalLeg.destinationStation}`
    : ''
  const dateFormatter = new Intl.DateTimeFormat('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
  })
  const dates = firstLeg && finalLeg
    ? [...new Set([dateFormatter.format(new Date(firstLeg.scheduledDeparture)),
      dateFormatter.format(new Date(finalLeg.scheduledArrival))])].join(' – ') + ' IST'
    : journey.date
  const counts = backendJourney
    ? `${backendJourney.legs.length} train${backendJourney.legs.length === 1 ? '' : 's'} · ${backendJourney.transfers.length === 0 ? 'Direct' : `${backendJourney.transfers.length} connection${backendJourney.transfers.length === 1 ? '' : 's'}`}`
    : journey.trains
  const riskLabel = backendJourney && backendAssessment
    ? backendJourney.transfers.length === 0 ? 'No connecting train' : `${backendAssessment.overallRisk} risk`
    : journey.status
  const showWarning = backendJourney && backendAssessment
    ? backendJourney.transfers.length > 0 && backendAssessment.overallRisk !== 'LOW'
    : hasTransfer

  function viewJourney(details: Journey, result: AssessJourneyResponse) {
    setViewedJourney({ journey: details, ...result })
    setDemoError('')
    setSimulationError('')
    setActiveJourney('backend')
    setShowBuilder(false)
    requestAnimationFrame(() => navigate('My journeys'))
  }

  async function demo() {
    if (simulating || showBuilder) return
    setSimulating(true)
    setDemoBusy(true)
    setDemoError('')
    try {
      const day = new Date(Date.now()+330*60000+2*86400000).toISOString().slice(0,10)
      const leg = (trainNumber:string, originStation:string, destinationStation:string, start:string, end:string) => ({
        legId:crypto.randomUUID(), trainNumber, originStation, destinationStation,
        departureLocal:day+'T'+start, arrivalLocal:day+'T'+end, minimumTransferMinutes:'15'
      })
      const {journeyId} = await createJourney(buildCreateJourneyPayload([
        leg('12301','NDLS','KOTA','07:00','11:00'),
        leg('12004','KOTA','BCT','11:45','18:00')
      ]))
      const result = await assessJourneyResult(journeyId,'on_time')
      const journey = await getJourney(journeyId)
      setViewedJourney({journey,...result,scenario:'on_time'})
      setActiveJourney('backend')
      setActiveTab('Overview')
      setSimulationError('')
    } catch (e) {
      setDemoError(e instanceof Error ? e.message : 'Could not load demo')
    } finally { setSimulating(false); setDemoBusy(false) }
  }

  async function runSimulation(nextScenario: SimulatorScenario) {
    if (!selected || simulating) return
    const current = selected

    setSimulating(true)
    setSimulationError('')
    try {
      const result = await assessJourneyResult(current.journey.journeyId, nextScenario)
      const details = await getJourney(current.journey.journeyId)
      setViewedJourney({
        journey: details,
        ...result,
        alerts: mergeSessionAlerts(current.alerts, result.alerts),
        scenario: nextScenario,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Simulation failed.'
      setSimulationError(`${message} Showing the previous complete assessment; the backend may have changed. Retry to refresh.`)
    } finally {
      setSimulating(false)
    }
  }

  function navigate(tab: Tab) {
    setActiveTab(tab)
    const target = navigation.find((item) => item.name === tab)?.target
    const section = workspace.current?.querySelector<HTMLElement>(
      `#fm-dashboard-${target}`,
    )
    section?.focus({ preventScroll: true })
    section?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }

  return (
    <div className="winter-dashboard">
      <div className="wd-workspace" ref={workspace}>
        <header className="wd-header">
          <div className="wd-brand">
            <div className="wd-brand-mark" aria-hidden="true"><TrainFront size={21} strokeWidth={1.7} /></div>
            <div><strong>FOG MODE</strong><small>Connection Guardian</small></div>
          </div>
          <nav className="wd-nav" aria-label="Dashboard navigation">
            {navigation.map(({ name, icon: Icon }) => (
              <button
                key={name}
                type="button"
                aria-current={activeTab === name ? 'page' : undefined}
                className={activeTab === name ? 'wd-nav-item is-active' : 'wd-nav-item'}
                onClick={() => navigate(name)}
              >
                <Icon size={17} aria-hidden="true" />{name}
              </button>
            ))}
          </nav>
          {onReturnToLanding && (
            <button type="button" className="wd-cover" onClick={onReturnToLanding} aria-label="Return to landing page">
              <ArrowLeft size={16} aria-hidden="true" /> Cover
            </button>
          )}
        </header>

        <main className="wd-main" id="fm-dashboard-overview" tabIndex={-1}>
          <div className="wd-intro">
            <div>
              <span className="wd-mode"><span aria-hidden="true" /> {selected ? 'Simulated journey' : 'Simulated sample data'}</span>
              {signedInMode() && <button type="button" className="wd-cover" onClick={() => void signOut()}>Sign out</button>}
              <h1>Your journey, <em>protected.</em></h1>
              <p>Know the connection. See the risk. Find a way forward.</p>
            </div>
            <div className="fm-actions">
            <button className="fm-chip" disabled={simulating || showBuilder} onClick={demo}>
              <TrainFront size={16}/> {demoBusy ? 'Loading…' : 'Load demo'}
            </button>
            <button type="button" className="wd-primary" disabled={simulating} onClick={() => { setShowBuilder(true); requestAnimationFrame(() => workspace.current?.querySelector<HTMLInputElement>('.jb-panel input')?.focus()) }}>
              <Plus size={19} aria-hidden="true" /> Plan a journey
            </button>
          </div>

          </div>
          {demoError && <p role="alert">{demoError}</p>}
          <div hidden={!showBuilder}>
            <JourneyBuilder
              onClose={() => setShowBuilder(false)}
              onViewJourney={viewJourney}
            />
          </div>
          {selected && (
            <section className="wd-panel wd-simulator" aria-label="Delay simulator">
              <div>
                <div className="wd-card-title"><Activity size={19} aria-hidden="true" /><h2>Delay simulator</h2></div>
                <p role="status">{simulating ? 'Updating…' : 'Simulated · '+(simulatorScenarios.find(x => x.value === selected.scenario)?.label ?? 'Initial assessment')}</p>
              </div>
              <div className="fm-actions" role="group" aria-label="Choose a simulated delay">
                {simulatorScenarios.map(x => (
                  <button className="fm-chip" key={x.value} disabled={simulating || showBuilder}
                    aria-pressed={selected.scenario === x.value} onClick={() => void runSimulation(x.value)}>
                    {x.value === 'missed_connection' ? 'Severe delay' : x.value === 'delayed_incoming' ? 'Incoming delay' : x.label}
                  </button>
                ))}
              </div>
              {simulationError && <p role="alert" className="wd-simulator-error">{simulationError}</p>}
            </section>
          )}
          <div className="wd-grid" aria-busy={simulating}>
            <section id="fm-dashboard-journeys" tabIndex={-1} className="wd-journey wd-panel" aria-label="Selected journey">
              <div className="wd-journey-image" aria-hidden="true" style={{ backgroundImage: `url("${dayStreet}")` }} />
              <div className="wd-journey-top">
                <span className="wd-photo-label"><TrainFront size={15} aria-hidden="true" /> Journey overview</span>
                <span data-risk={backendJourney?.transfers.length ? backendAssessment?.overallRisk : undefined} className={`wd-risk-tag ${showWarning ? 'is-risk' : 'is-direct'}`}>
                  {showWarning ? <TriangleAlert size={14} aria-hidden="true" /> : <TrainFront size={14} aria-hidden="true" />}
                  {riskLabel}
                </span>
              </div>
              <div className="wd-journey-bottom">
                <p className="wd-journey-meta">{dates} <span>·</span> {counts}</p>
                <h2>{backendJourney ? backendTitle : journey.name}</h2>
                {backendJourney && <p className="wd-journey-meta">Journey ID: {backendJourney.journeyId}</p>}
                <div className="wd-journey-selector" aria-label="Switch journey">
                  {viewedJourney && (
                    <button type="button" aria-pressed={activeJourney === 'backend'}
                      className={activeJourney === 'backend' ? 'is-selected' : ''}
                      disabled={simulating} onClick={() => setActiveJourney('backend')}>My assessed journey</button>
                  )}
                  {journeys.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      aria-pressed={activeJourney === item.id}
                      disabled={simulating}
                      onClick={() => setActiveJourney(item.id)}
                      className={activeJourney === item.id ? 'is-selected' : ''}
                    >{item.name}</button>
                  ))}
                </div>
              </div>
            </section>

            {selected ? (
              <>
                <TransferAssessment key={selected.journey.journeyId}
                  journey={selected.journey} assessment={selected.assessment} />
                <JourneyRoute journey={selected.journey} assessment={selected.assessment} />
                <RecoveryOptions options={selected.recoveryOptions} />
                <ConnectionAlerts alerts={selected.alerts} />
                <DataTransparency key={`provenance-${selected.journey.journeyId}-${selected.assessment.assessedAt}`}
                  journey={selected.journey} assessment={selected.assessment} />
              </>
            ) : (
              <>
            <section id="fm-dashboard-monitoring" tabIndex={-1} className="wd-monitor" aria-label="Connection assessment">
              <div className="wd-panel wd-window">
                <div className="wd-card-title"><Clock3 size={19} aria-hidden="true" /><h2>Transfer window</h2></div>
                {hasTransfer ? (
                  <>
                    <p className="wd-window-value">15 <small>min</small></p>
                    <p className="wd-window-sub">20 min required for transfer</p>
                    <meter className="wd-window-track" min={0} max={20} value={15} aria-label="Illustrative transfer time: 15 minutes available out of 20 required" />
                    <p className="wd-window-foot">Below transfer requirement</p>
                  </>
                ) : (
                  <><p className="wd-window-value">Direct</p><p className="wd-window-sub">No transfer window required.</p></>
                )}
              </div>
              <div className={`wd-panel wd-health ${hasTransfer ? 'is-risk' : ''}`}>
                <div className="wd-card-title">
                  {hasTransfer ? <TriangleAlert size={19} aria-hidden="true" /> : <ShieldCheck size={19} aria-hidden="true" />}
                  <h2>Connection health</h2>
                </div>
                <p className="wd-health-value">{hasTransfer ? 'High risk' : 'Not applicable'}</p>
                {hasTransfer ? (
                  <>
                    <p className="wd-health-sub">Incoming delay threatens your transfer at Kota Junction.</p>
                    <dl className="wd-time-pair">
                      <div><dt>Estimated arrival</dt><dd>09:05</dd></div>
                      <div><dt>Next departure</dt><dd>09:20</dd></div>
                    </dl>
                  </>
                ) : <p className="wd-health-sub">This sample journey has no connecting train to assess. Live train status is unavailable.</p>}
              </div>
            </section>

            <section className="wd-panel wd-route" aria-label="Journey route">
              <div className="wd-section-head">
                <div className="wd-card-title"><Route size={19} aria-hidden="true" /><h2>Journey route</h2></div>
                <span>{journey.trains}</span>
              </div>
              <ol className={`wd-stops ${hasTransfer ? '' : 'is-direct'}`}>
                {journey.stops.map((stop) => (
                  <li key={stop.name} className={stop.transfer ? 'is-transfer' : ''}>
                    <div className="wd-stop-marker">{stop.transfer ? <TriangleAlert size={17} aria-hidden="true" /> : <TrainFront size={16} aria-hidden="true" />}</div>
                    <p className="wd-stop-role">{stop.role}</p>
                    <strong>{stop.name}</strong>
                    <p className="wd-stop-detail">{stop.detail}</p>
                    {hasTransfer && stop.role === 'Departure' && <p className="wd-stop-detail">Rajdhani Express</p>}
                  </li>
                ))}
              </ol>
              {hasTransfer && <p className="wd-route-note"><TriangleAlert size={15} aria-hidden="true" /> Transfer needs attention at Kota Junction.</p>}
            </section>

            <section className="wd-panel wd-recovery" aria-label="Recovery options">
              <div className="wd-section-head">
                <div className="wd-card-title"><Compass size={19} aria-hidden="true" /><h2>Recovery options</h2></div>
                <span>{hasTransfer ? '2 demo options' : 'No transfer'}</span>
              </div>
              {hasTransfer ? (
                <>
                  <div className="wd-recovery-row">
                    <div className="wd-recovery-icon"><ArrowUpRight size={19} aria-hidden="true" /></div>
                    <div><strong>Alternative A</strong><p>Different connecting service</p></div>
                    <span className="wd-option-status is-feasible">Feasible</span>
                  </div>
                  <div className="wd-recovery-row">
                    <div className="wd-recovery-icon"><ArrowUpRight size={19} aria-hidden="true" /></div>
                    <div><strong>Alternative B</strong><p>Later departure</p></div>
                    <span className="wd-option-status">Uncertain</span>
                  </div>
                  <p className="wd-recovery-note">Illustrative options only. Verify schedules and tickets with the operator.</p>
                </>
              ) : <p className="wd-empty">No connection recovery options for this direct demo journey.</p>}
            </section>

            <section id="fm-dashboard-alerts" tabIndex={-1} className="wd-panel wd-alert" aria-label="Connection alerts">
              <div className="wd-card-title"><Bell size={19} aria-hidden="true" /><h2>Connection alerts</h2></div>
              <div className="wd-alert-content">
                <div className="wd-alert-icon">{hasTransfer ? <TriangleAlert size={22} aria-hidden="true" /> : <Bell size={20} aria-hidden="true" />}</div>
                <div><strong>{hasTransfer ? 'Kota Junction needs attention' : 'No connection alert'}</strong><p>{hasTransfer ? 'Review the simulated transfer assessment before choosing an alternative.' : 'This demo journey is direct.'}</p></div>
                {hasTransfer && <button type="button" className="wd-icon-button" aria-label="Review transfer assessment" onClick={() => navigate('Monitoring')}><ArrowRight size={20} aria-hidden="true" /></button>}
              </div>
            </section>
            <section className="wd-panel wd-provenance" aria-label="Data transparency">
              <div className="wd-card-title"><Database size={19} aria-hidden="true" /><h2>Data transparency</h2></div>
              <p>Source: local demo fixtures. Freshness and confidence are not available until API integration.</p>
              <span className="wd-source"><span aria-hidden="true" /> Not live railway data</span>
            </section>
              </>
            )}
          </div>

          <footer className="wd-footer">
            <span><ShieldCheck size={15} aria-hidden="true" /> Fog Mode · Journey protection</span>
            <span>Demo workspace · No live monitoring</span>
          </footer>
        </main>
      </div>
    </div>
  )
}

export default Dashboard
