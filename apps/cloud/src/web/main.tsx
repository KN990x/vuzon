import { ErrorBoundary, I18nProvider } from '@vuzon/panel'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import './index.css'
import { App } from './App'
import { cloudCatalogues } from './i18n'
import { listenForInstallPrompt } from './lib/install'

listenForInstallPrompt()

// Service worker (src/web/pwa/sw.js): only in production and in the E2E build; in `pnpm dev`
// it would cache Vite's modules. Registered after `load` so it does not compete with the app load.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined)
  })
}

const root = document.getElementById('root')
if (!root) throw new Error('#root does not exist in index.html')

createRoot(root).render(
  <StrictMode>
    {/* Inside the provider: the panel's ErrorBoundary shows translated text. */}
    <I18nProvider catalogues={cloudCatalogues}>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </I18nProvider>
  </StrictMode>,
)
