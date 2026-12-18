import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import Dashboard from './pages/Dashboard'
import LandingPage from './pages/LandingPage'

type AppView = 'landing' | 'dashboard'

function App() {
  const [view, setView] = useState<AppView>('landing')
  const previousView = useRef<AppView>('landing')

  const handleEnterDashboard = useCallback(() => {
    setView('dashboard')
  }, [])

  const handleReturnToLanding = useCallback(() => {
    setView('landing')
  }, [])

  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
    if (previousView.current === view) return
    previousView.current = view
    const screen = document.querySelector<HTMLElement>(
      view === 'dashboard' ? '.wd-main' : '.fm-landing-nav-cta',
    )
    screen?.focus({ preventScroll: true })
  }, [view])

  return (
    <>
      {view === 'landing' && (
        <LandingPage onEnter={handleEnterDashboard} />
      )}
      <div hidden={view !== 'dashboard'}>
        <Dashboard onReturnToLanding={handleReturnToLanding} />
      </div>
    </>
  )
}

export default App
