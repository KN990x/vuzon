import type { Locale } from '@vuzon/panel'

// Links to vuzon.cc (the app has no marketing or legal pages of its own). The service pages, the panel
// guide and the legal pages are published by the website, in English and under /es/.
const SITE = 'https://vuzon.cc'

const prefix = (locale: Locale) => (locale === 'es' ? '/es' : '')
const page = (path: string) => (locale: Locale) => `${SITE}${prefix(locale)}${path}`

export const siteLinks = {
  docs: page('/docs/cloud-getting-started/'),
  /** Panel guide (account menu, "Help"). */
  panelGuide: page('/docs/using-the-panel/'),
  /** How the service works and what it stores. */
  howItWorks: page('/cloud/'),
  demo: page('/demo/'),
  privacy: page('/privacy/'),
  terms: page('/terms/'),
}

/** App support (vuzon's support address is the KN990x one). */
export const SUPPORT_MAIL = 'mailto:support@kn990x.dev'
