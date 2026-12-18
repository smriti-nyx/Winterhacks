import { useRef } from 'react'
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react'
import { BellRing, Info, Route, ShieldAlert } from 'lucide-react'
import dayStreetImage from '../../assets/images/day_street.jpeg'
import nightStreetImage from '../../assets/images/night_street.jpeg'

const capabilities = [
  {
    icon: ShieldAlert,
    title: 'Connection risk assessment',
    description:
      'Evaluates incoming arrival estimates against connecting departure times and transfer assumptions to classify risk transparently.',
  },
  {
    icon: BellRing,
    title: 'Proactive disruption alerts',
    description:
      'Structured to surface meaningful risk transitions, platform shifts, and stale-feed warnings before a connection window closes.',
  },
  {
    icon: Route,
    title: 'Intelligent recovery options',
    description:
      'Compares feasible later services by destination arrival time, transfer count, waiting window, and data confidence.',
  },
] as const

export function JourneyScene() {
  const stageRef = useRef<HTMLDivElement>(null)
  const shouldReduceMotion = useReducedMotion()

  const { scrollYProgress } = useScroll({
    target: stageRef,
    offset: ['start start', 'end end'],
  })

  const nightOpacity = useTransform(scrollYProgress, [0.3, 0.62], [0, 1])
  const backdropScale = useTransform(scrollYProgress, [0, 1], [1, 1.05])
  const dayTextY = useTransform(scrollYProgress, [0, 0.45], ['0px', '-24px'])

  if (shouldReduceMotion) {
    return (
      <div
        id="scene-journey"
        className="fm-journey-stage fm-journey-stage--reduced"
      >
        <section
          className="fm-scene-band fm-scene-day"
          aria-labelledby="scene-day-heading"
          style={{
            backgroundImage: `linear-gradient(90deg, rgba(11, 20, 32, 0.86) 0%, rgba(11, 20, 32, 0.56) 60%, rgba(11, 20, 32, 0.4) 100%), url(${dayStreetImage})`,
          }}
        >
          <div className="fm-scene-day-inner">
            <p className="fm-eyebrow">02 · The Journey</p>
            <h2 id="scene-day-heading" className="fm-display-title fm-scene-headline">
              Every connection matters.
            </h2>
            <p className="fm-scene-copy">
              Travel through uncertainty with confidence. Fog Mode helps you anticipate
              disruptions, protect railway connections and discover alternative journeys.
            </p>
            <div className="fm-scene-day-meta">
              <span>Multi-leg itinerary context</span>
              <span>Transparent buffer assumptions</span>
            </div>
          </div>
        </section>

        <section
          className="fm-scene-band fm-scene-night"
          aria-labelledby="scene-night-heading"
          style={{
            backgroundImage: `linear-gradient(180deg, rgba(11, 20, 32, 0.72) 0%, rgba(11, 20, 32, 0.84) 100%), url(${nightStreetImage})`,
          }}
        >
          <div className="fm-scene-night-header">
            <p className="fm-eyebrow fm-eyebrow--amber">03 · Into the Night</p>
            <h2 id="scene-night-heading" className="fm-display-title fm-scene-headline">
              When conditions change, stay one step ahead.
            </h2>
          </div>

          <div className="fm-capability-grid">
            {capabilities.map((item) => {
              const Icon = item.icon
              return (
                <article key={item.title} className="fm-capability-card">
                  <div className="fm-capability-icon">
                    <Icon size={20} aria-hidden="true" />
                  </div>
                  <h3>{item.title}</h3>
                  <p>{item.description}</p>
                </article>
              )
            })}
          </div>

          <div className="fm-stage-disclosure">
            <Info size={15} aria-hidden="true" />
            <span>
              Preview interface uses simulated demonstration data; live monitoring connects via backend integration.
            </span>
          </div>
        </section>
      </div>
    )
  }

  return (
    <div id="scene-journey" ref={stageRef} className="fm-journey-stage">
      <div className="fm-journey-backdrop" aria-hidden="true">
        <motion.div
          className="fm-journey-frame"
          style={{ scale: backdropScale }}
        >
          <img
            src={dayStreetImage}
            alt=""
            className="fm-journey-image"
            decoding="async"
          />
          <div className="fm-journey-scrim-day" />
        </motion.div>

        <motion.div
          className="fm-journey-frame"
          style={{ opacity: nightOpacity, scale: backdropScale }}
        >
          <img
            src={nightStreetImage}
            alt=""
            className="fm-journey-image"
            decoding="async"
          />
          <div className="fm-journey-scrim-night" />
        </motion.div>
      </div>

      <div className="fm-journey-flow">
        <section
          className="fm-scene-band fm-scene-day"
          aria-labelledby="scene-day-heading"
        >
          <motion.div
            className="fm-scene-day-inner"
            style={{ y: dayTextY }}
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.35 }}
            transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
          >
            <p className="fm-eyebrow">02 · The Journey</p>
            <h2 id="scene-day-heading" className="fm-display-title fm-scene-headline">
              Every connection matters.
            </h2>
            <p className="fm-scene-copy">
              Travel through uncertainty with confidence. Fog Mode helps you anticipate
              disruptions, protect railway connections and discover alternative journeys.
            </p>
            <div className="fm-scene-day-meta">
              <span>Multi-leg itinerary context</span>
              <span>Transparent buffer assumptions</span>
            </div>
          </motion.div>
        </section>

        <section
          className="fm-scene-band fm-scene-night"
          aria-labelledby="scene-night-heading"
        >
          <motion.div
            className="fm-scene-night-header"
            initial={{ opacity: 0, y: 22 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.3 }}
            transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
          >
            <p className="fm-eyebrow fm-eyebrow--amber">03 · Into the Night</p>
            <h2 id="scene-night-heading" className="fm-display-title fm-scene-headline">
              When conditions change, stay one step ahead.
            </h2>
          </motion.div>

          <div className="fm-capability-grid">
            {capabilities.map((item, index) => {
              const Icon = item.icon
              return (
                <motion.article
                  key={item.title}
                  className="fm-capability-card"
                  initial={{ opacity: 0, y: 20 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.25 }}
                  transition={{
                    duration: 0.55,
                    delay: index * 0.08,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                >
                  <div className="fm-capability-icon">
                    <Icon size={20} aria-hidden="true" />
                  </div>
                  <h3>{item.title}</h3>
                  <p>{item.description}</p>
                </motion.article>
              )
            })}
          </div>

          <div className="fm-stage-disclosure">
            <Info size={15} aria-hidden="true" />
            <span>
              Preview interface uses simulated demonstration data; live monitoring connects via backend integration.
            </span>
          </div>
        </section>
      </div>
    </div>
  )
}
