import { useRef } from 'react'
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react'
import { ArrowRight, ChevronDown, Compass } from 'lucide-react'
import frontCoverImage from '../../assets/images/front_cover.jpeg'

interface FrozenEntranceProps {
  onEnter: () => void
  onExplore: () => void
}

export function FrozenEntrance({ onEnter, onExplore }: FrozenEntranceProps) {
  const sectionRef = useRef<HTMLElement>(null)
  const shouldReduceMotion = useReducedMotion()

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start start', 'end start'],
  })

  const leftHalfX = useTransform(scrollYProgress, [0, 1], ['0%', '-18%'])
  const rightHalfX = useTransform(scrollYProgress, [0, 1], ['0%', '18%'])
  const gateOpacity = useTransform(scrollYProgress, [0, 0.85, 1], [1, 0.85, 0.25])
  const contentY = useTransform(scrollYProgress, [0, 1], ['0%', '14%'])
  const contentOpacity = useTransform(scrollYProgress, [0, 0.75], [1, 0])

  return (
    <section
      ref={sectionRef}
      className="fm-entrance"
      aria-label="Fog Mode entrance"
    >
      <div className="fm-gate-layer" aria-hidden="true">
        <motion.div
          className="fm-gate-half fm-gate-half--left"
          initial={shouldReduceMotion ? false : { x: '0%' }}
          animate={shouldReduceMotion ? undefined : { x: '-2.2%' }}
          transition={{ duration: 1.0, ease: [0.22, 1, 0.36, 1] }}
          style={
            shouldReduceMotion
              ? undefined
              : { x: leftHalfX, opacity: gateOpacity }
          }
        >
          <img
            src={frontCoverImage}
            alt=""
            className="fm-gate-image"
            decoding="async"
          />
        </motion.div>

        <motion.div
          className="fm-gate-half fm-gate-half--right"
          initial={shouldReduceMotion ? false : { x: '0%' }}
          animate={shouldReduceMotion ? undefined : { x: '2.2%' }}
          transition={{ duration: 1.0, ease: [0.22, 1, 0.36, 1] }}
          style={
            shouldReduceMotion
              ? undefined
              : { x: rightHalfX, opacity: gateOpacity }
          }
        >
          <img
            src={frontCoverImage}
            alt=""
            className="fm-gate-image"
            decoding="async"
          />
        </motion.div>
      </div>

      <div className="fm-entrance-scrim" aria-hidden="true" />

      <motion.div
        className="fm-entrance-content"
        initial={shouldReduceMotion ? false : { opacity: 0, y: 16 }}
        animate={shouldReduceMotion ? undefined : { opacity: 1, y: 0 }}
        transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
        style={
          shouldReduceMotion
            ? undefined
            : { y: contentY, opacity: contentOpacity }
        }
      >
        <div className="fm-entrance-badge">
          <Compass size={14} aria-hidden="true" />
          <span>Predictive Railway Connection Intelligence</span>
        </div>

        <h1 className="fm-display-title fm-entrance-title">
          Fog Mode
        </h1>

        <p className="fm-entrance-subtitle">
          Know when an incoming delay threatens your next rail connection — with
          transparent transfer math, honest uncertainty, and practical recovery paths.
        </p>

        <div className="fm-entrance-actions">
          <button
            type="button"
            className="fm-btn-primary"
            onClick={onEnter}
          >
            <span>Open Journey Dashboard</span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="fm-btn-secondary"
            onClick={onExplore}
          >
            <span>Explore the Story</span>
            <ChevronDown size={16} aria-hidden="true" />
          </button>
        </div>
      </motion.div>

      <div className="fm-entrance-scroll-hint" aria-hidden="true">
        <span>Scroll to descend</span>
        <ChevronDown size={14} />
      </div>
    </section>
  )
}
