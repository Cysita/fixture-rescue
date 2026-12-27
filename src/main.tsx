import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { Pilot } from './pilot'

// Only on first load. Never reroute a workbench with unsaved edits.
const hash = window.location.hash
const pilot = hash === '#pilot' || hash === '#pilot-en'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {pilot ? <Pilot english={hash === '#pilot-en'}/> : <App/>}
  </StrictMode>,
)
