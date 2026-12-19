import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './theme.css'
import './proofDeskShell.css'
import './components/proofDeskSources.css'
import './proofDeskResult.css'
import './proofDeskWorkspace.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
