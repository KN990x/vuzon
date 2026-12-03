export type Locale = 'en' | 'es';

export const locales: Locale[] = ['en', 'es'];
export const defaultLocale: Locale = 'en';

/** GitHub repository of the product (defined with the other product URLs). */
export { GITHUB_URL } from '../lib/product';

/**
 * Language names as endonyms: identical in both catalogues on purpose — each
 * language is always shown in its own name, so "Español" reads Español even
 * while the surrounding page is English.
 */
export const langNames: Record<Locale, string> = { en: 'English', es: 'Español' };

/**
 * Build a URL for `path` (locale-less, always starting with "/") in `locale`.
 * EN lives at the root, ES under /es/.
 */
export function localePath(locale: Locale, path: string): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  if (locale === defaultLocale) return clean;
  return clean === '/' ? '/es/' : `/es${clean}`;
}

/** The other locale (we only have two). */
export function otherLocale(locale: Locale): Locale {
  return locale === 'en' ? 'es' : 'en';
}

/** Strip the locale prefix from a pathname, returning the locale-less path. */
export function stripLocale(pathname: string): { locale: Locale; path: string } {
  if (pathname === '/es' || pathname.startsWith('/es/')) {
    const rest = pathname.slice(3) || '/';
    return { locale: 'es', path: rest.startsWith('/') ? rest : `/${rest}` };
  }
  return { locale: 'en', path: pathname || '/' };
}

/**
 * Shared UI strings (headers, language menu, footer).
 */
export const ui = {
  en: {
    // Site navigation (SiteHeader + Footer), shared by every page.
    howItWorks: 'How it works',
    startFree: 'Start free',
    breadcrumb: 'Breadcrumb',
    menuOpen: 'Open menu',
    menuClose: 'Close menu',
    mainNav: 'Main',
    skipToContent: 'Skip to content',
    footerNav: 'Site',
    footerProduct: 'Product',
    footerResources: 'Resources',
    footerLegal: 'Legal',
    footerLegalNav: 'Legal pages',
    footerTagline: 'Unlimited email aliases on your own domain, with Cloudflare Email Routing. Free, and the panel is open source.',
    app: 'Open the app',
    support: 'Support',
    selfHost: 'Self-host',
    // Copy buttons (CodeBlock).
    copy: 'Copy',
    copied: 'Copied',
    copyFailed: 'Copy failed',
    docs: 'Docs',
    demo: 'Demo',
    github: 'GitHub',
    demoBadge: 'Demo',
    language: 'Language',
    onThisPage: 'On this page',
    previous: 'Previous',
    next: 'Next',
    searchDocs: 'Search docs…',
    noResults: 'Nothing matches.',
    // Docs map (/docs/) and the search dialog (DocsSearch.astro).
    docsOverview: 'Overview',
    docsHomeTitle: 'Documentation',
    docsHomeLede:
      'Everything about vuzon: getting started with the app, the panel day to day, and self-hosting it.',
    docsHomeDescription:
      'vuzon documentation: start with the free app, manage aliases and destinations, permissions and limits, and self-host it with Docker.',
    pagesCount: '{n} pages',
    searchLabel: 'Search the docs',
    searchPlaceholder: 'Search pages and sections…',
    searchResults: 'Results',
    searchClose: 'Close the search',
    searchMove: 'move',
    searchOpen: 'open',
    searchDismiss: 'close',
    docsMenuOpen: 'Open the docs index',
    docsMenuClose: 'Close the docs index',
    goTo: 'Go to',
    anchorTo: 'Link to “{heading}”',
    demoDomainFallback: 'yourdomain.com',
    // The footer control opens the Ko-fi widget in a modal (KofiDialog.astro) rather than
    // navigating away, which is what the aria label spells out — the visible label is the
    // invitation, and a button that reads like a link owes a screen reader the difference.
    kofi: 'Buy me a coffee',
    kofiAria: 'Buy me a coffee on Ko-fi (opens a dialog)',

    // Ko-fi support dialog. Same catalogue as the product panel, minus the two strings
    // that talk about "this panel" / an offline host — here it is a public site.
    kofiTitle: 'Support vuzon',
    kofiSubtitle: 'Ko-fi handles the payment — this site sends nothing.',
    kofiFrameTitle: 'Ko-fi support panel',
    kofiLoading: 'Loading Ko-fi…',
    kofiBlocked: 'The widget did not load. A content blocker will do that.',
    kofiOpenExternal: 'Open on ko-fi.com',
    kofiClose: 'Close',
  },
  es: {
    howItWorks: 'Cómo funciona',
    startFree: 'Empezar gratis',
    breadcrumb: 'Ruta de navegación',
    menuOpen: 'Abrir el menú',
    menuClose: 'Cerrar el menú',
    mainNav: 'Principal',
    skipToContent: 'Saltar al contenido',
    footerNav: 'Sitio',
    footerProduct: 'Producto',
    footerResources: 'Recursos',
    footerLegal: 'Legal',
    footerLegalNav: 'Páginas legales',
    footerTagline: 'Alias de correo ilimitados en tu dominio, con Cloudflare Email Routing. Gratis, y el panel es código abierto.',
    app: 'Abrir la app',
    support: 'Soporte',
    selfHost: 'Autoalojar',
    copy: 'Copiar',
    copied: 'Copiado',
    copyFailed: 'No se pudo copiar',
    docs: 'Docs',
    demo: 'Demo',
    github: 'GitHub',
    demoBadge: 'Demo',
    language: 'Idioma',
    onThisPage: 'En esta página',
    previous: 'Anterior',
    next: 'Siguiente',
    searchDocs: 'Buscar en docs…',
    noResults: 'No hay coincidencias.',
    docsOverview: 'Visión general',
    docsHomeTitle: 'Documentación',
    docsHomeLede:
      'Todo sobre vuzon: empezar con la app, el panel en el día a día y cómo autoalojarlo.',
    docsHomeDescription:
      'Documentación de vuzon: empieza con la app gratuita, gestiona alias y destinos, permisos y límites, y autoalójalo con Docker.',
    pagesCount: '{n} páginas',
    searchLabel: 'Buscar en las docs',
    searchPlaceholder: 'Busca páginas y secciones…',
    searchResults: 'Resultados',
    searchClose: 'Cerrar la búsqueda',
    searchMove: 'moverte',
    searchOpen: 'abrir',
    searchDismiss: 'cerrar',
    docsMenuOpen: 'Abrir el índice de las docs',
    docsMenuClose: 'Cerrar el índice de las docs',
    goTo: 'Ir a',
    anchorTo: 'Enlace a «{heading}»',
    demoDomainFallback: 'tudominio.com',
    kofi: 'Invítame a un café',
    kofiAria: 'Invítame a un café en Ko-fi (abre un diálogo)',

    kofiTitle: 'Apoya vuzon',
    kofiSubtitle: 'Ko-fi gestiona el pago; este sitio no envía nada.',
    kofiFrameTitle: 'Panel de apoyo de Ko-fi',
    kofiLoading: 'Cargando Ko-fi…',
    kofiBlocked: 'El widget no cargó. Un bloqueador de contenido lo provoca.',
    kofiOpenExternal: 'Abrir en ko-fi.com',
    kofiClose: 'Cerrar',
  },
} as const;
