import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

import { signIn, startSession } from './services/session'

const root = createRoot(document.getElementById('root')!)
function gate(failed: boolean) {
  root.render(<main style={{background:'#102842',color:'white',minHeight:'100dvh',padding:'18vh 10vw'}}>
    <h1>Fog Mode</h1>
    <p role="status">{failed ? 'Sign-in failed. Check your connection and Cognito settings.' : 'Sign in to plan your journey.'}</p>
    <button className="wd-primary" onClick={() => failed ? location.replace('/') : void signIn().catch(() => gate(true))}>
      {failed ? 'Try again' : 'Sign in'}
    </button>
  </main>)
}
startSession().then(ready => {
  if (ready) root.render(<StrictMode><App /></StrictMode>)
  else gate(false)
}).catch(() => gate(true))
