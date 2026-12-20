import { useCallback } from 'react'
import { LayoutDashboard } from 'lucide-react'
import { useReducedMotion } from 'motion/react'
import { FrozenEntrance } from '../components/landing/FrozenEntrance'
import { JourneyScene } from '../components/landing/JourneyScene'
import { ControlCentre } from '../components/landing/ControlCentre'
import '../styles/landing.css'

interface LandingPageProps {
  onEnter: () => void
}

function LandingPage({ onEnter }: LandingPageProps) {
  const shouldReduceMotion = useReducedMotion()

  const handleExplore = useCallback(() => {
    const target = document.getElementById('scene-journey')
    if (target) {
      target.scrollIntoView({
        behavior: shouldReduceMotion ? 'auto' : 'smooth',
        block: 'start',
      })
    }
  }, [shouldReduceMotion])

  return (
    <div className="fm-landing">
      <header className="fm-landing-nav">
        <div className="fm-landing-nav-brand">
          <div className="fm-landing-monogram" aria-hidden="true">
            F
          </div>
          <div className="fm-landing-wordmark">
            <strong>FOG MODE</strong>
            <span>Connection Guardian</span>
          </div>
        </div>

        <button
          type="button"
          className="fm-landing-nav-cta"
          onClick={onEnter}
        >
          <LayoutDashboard size={15} aria-hidden="true" />
          <span>Journey Dashboard</span>
        </button>
      </header>

      <main>
        <FrozenEntrance onEnter={onEnter} onExplore={handleExplore} />
        <JourneyScene />
        <ControlCentre onEnter={onEnter} />
      </main>
    </div>
  )
}

export default LandingPage
