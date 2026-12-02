import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary, I18nProvider } from '@vuzon/panel';
import './index.css';
import App from './App.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* Inside the provider, not outside: the boundary renders translated copy, so it needs
        the translator to be available when it catches. */}
    <I18nProvider>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </I18nProvider>
  </StrictMode>,
);
