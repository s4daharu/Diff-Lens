import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './theme.css'
import './proofDeskShell.css'
import './components/proofDeskSources.css'
import './proofDeskResult.css'
import './proofDeskWorkspace.css'
import App from './App.tsx'
import { appInstall, registerOfflineShell } from './lib/appInstall'

// Capture offers before React mounts (including StrictMode's effect replay).
// The offline worker exists only in production builds.
if (import.meta.env.PROD) {
  appInstall.observe(window)
  void registerOfflineShell(window)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
