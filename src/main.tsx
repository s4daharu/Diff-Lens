import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './proofDeskShell.css'
import './components/proofDeskSources.css'
import './proofDeskResult.css'
import './components/optionPanels.css'
import App from './App.tsx'
import { appInstall, registerOfflineShell } from './lib/appInstall'
import { appUpdate } from './lib/appUpdate'

// Capture offers before React mounts (including StrictMode's effect replay).
// The offline worker exists only in production builds.
if (import.meta.env.PROD) {
  appInstall.observe(window)
  void registerOfflineShell(window, registration => appUpdate.observe(window, registration))
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
