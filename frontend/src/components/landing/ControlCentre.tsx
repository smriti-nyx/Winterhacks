import { motion, useReducedMotion } from 'motion/react'
import { ArrowRight } from 'lucide-react'
import frostedTimberImage from '../../assets/images/bottom_band_frosted_timber.jpeg'

interface ControlCentreProps {
  onEnter: () => void
}

export function ControlCentre({ onEnter }: ControlCentreProps) {
  const shouldReduceMotion = useReducedMotion()

  return (
    <section
      className="fm-control-centre"
      aria-labelledby="control-centre-heading"
    >
      <div className="fm-timber-transition" aria-hidden="true">
        <img
          src={frostedTimberImage}
          alt=""
          className="fm-timber-image"
          decoding="async"
        />
        <div className="fm-timber-scrim" />
      </div>

      <motion.div
        className="fm-control-body"
        initial={shouldReduceMotion ? false : { opacity: 0, y: 20 }}
        whileInView={shouldReduceMotion ? undefined : { opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.3 }}
        transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
      >
        <p className="fm-eyebrow">04 · The Control Centre</p>
        <h2 id="control-centre-heading" className="fm-display-title fm-control-title">
          Your journey. Protected.
        </h2>

        <p className="fm-control-copy">
          Step inside the Fog Mode workspace to inspect multi-leg timelines,
          transfer buffer calculations, risk explanations, and simulated recovery paths.
        </p>

        <div className="fm-control-actions">
          <button
            type="button"
            className="fm-btn-primary"
            onClick={onEnter}
          >
            <span>Open Journey Dashboard</span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="fm-control-pillars">
          <div className="fm-control-pillar">
            <span>Decision transparency</span>
            <strong>Arrival estimates, transfer time, and buffer math shown openly</strong>
          </div>
          <div className="fm-control-pillar">
            <span>Honest uncertainty</span>
            <strong>Simulated and stale data states are always labelled explicitly</strong>
          </div>
          <div className="fm-control-pillar">
            <span>Passenger-first recovery</span>
            <strong>Alternative comparisons clearly note operator verification</strong>
          </div>
        </div>
      </motion.div>

      <footer className="fm-landing-footer">
        <span>FOG MODE · PREDICTIVE RAILWAY CONNECTION PROTECTION</span>
        <span>Winterhacks MVP · Simulation-ready frontend workspace</span>
      </footer>
    </section>
  )
}
