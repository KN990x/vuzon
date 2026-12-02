import { StrictMode, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import {
  createHttpPanelApi,
  Dashboard,
  I18nProvider,
  type AccountMenuItem,
  type DashboardHandle,
  type PanelApi,
} from '@vuzon/panel';
import { CORE_API_VERSION, createEmailRoutingService, ERROR_CODES } from '@vuzon/core';
import './index.css';

// The core is plain JS with JSDoc: these only need to resolve and keep their shape.
const coreSurface: [string, typeof createEmailRoutingService, string] = [
  CORE_API_VERSION,
  createEmailRoutingService,
  ERROR_CODES.ROUTING_FOREIGN_MX,
];

const api: PanelApi = createHttpPanelApi({ base: '/api/zones/example' });

function Host() {
  const dashboard = useRef<DashboardHandle>(null);
  const items: AccountMenuItem[] = [
    { key: 'billing', label: 'Billing', onSelect: () => dashboard.current?.notify(`core API ${coreSurface[0]}`) },
  ];
  return (
    <Dashboard
      ref={dashboard}
      api={api}
      profile={{ rootDomain: 'example.com' }}
      slots={{ headerStart: <span>example.com</span>, accountMenuItems: items }}
      onUnauthorized={() => undefined}
    />
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider catalogues={{ en: { 'host.billing': 'Billing' } }}>
      <Host />
    </I18nProvider>
  </StrictMode>,
);
