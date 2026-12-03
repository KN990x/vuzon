import { localePath, type Locale } from '../i18n';
import { APP_URL, AUTHOR, GITHUB_URL } from './product';
import { PRODUCT_VERSION } from './release';

export const SITE_NAME = 'vuzon';
export const SITE_ORIGIN = 'https://vuzon.cc';
/** Latest released product version, read from the newest release tag at build time. */
export { PRODUCT_VERSION };
/** Social card per language, rendered by scripts/brand-assets.ts. */
export const OG_IMAGE_PATH: Record<Locale, string> = {
  en: '/og.png',
  es: '/og-es.png',
};
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;

/** Localized product slogan used in landing titles and JSON-LD. */
export const SITE_SLOGAN: Record<Locale, string> = {
  en: 'your mailbox, your domain',
  es: 'tu buzón, tu dominio',
};

/** Stable node id of the vuzon Organization, so every page's publisher points at one entity. */
export const ORG_ID = `${SITE_ORIGIN}/#organization`;

/** Short reference used as `publisher` / `author` (the full node is `organizationJsonLd`). */
function orgRef(): Record<string, unknown> {
  return { '@type': 'Organization', '@id': ORG_ID, name: SITE_NAME, url: SITE_ORIGIN };
}

/** Self-hosting copy for the open-source SoftwareApplication node. */
const SELF_HOSTED_DESCRIPTION: Record<Locale, string> = {
  en: 'The open-source vuzon panel to self-host with Docker: the same panel that runs at app.vuzon.cc, on your own server.',
  es: 'El panel de vuzon de código abierto para autoalojar con Docker: el mismo panel de app.vuzon.cc, en tu propio servidor.',
};

const OG_LOCALES: Record<Locale, string> = {
  en: 'en_US',
  es: 'es_ES',
};

/** Marketing pages: brand first — `vuzon — …`. */
export function brandTitle(segment: string): string {
  return `${SITE_NAME} — ${segment}`;
}

/** Docs pages: page first — `Introduction — vuzon docs` (es: `… — documentación de vuzon`). */
const DOCS_SUFFIX: Record<Locale, string> = {
  en: `${SITE_NAME} docs`,
  es: `documentación de ${SITE_NAME}`,
};

export function docsTitle(page: string, locale: Locale = 'en'): string {
  return `${page} — ${DOCS_SUFFIX[locale]}`;
}

export function absUrl(path: string, site: URL | undefined = undefined): string {
  const origin = site?.origin ?? SITE_ORIGIN;
  return new URL(path, origin).href;
}

export function pageUrl(locale: Locale, path: string, site?: URL): string {
  return absUrl(localePath(locale, path), site);
}

export function ogLocale(locale: Locale): string {
  return OG_LOCALES[locale];
}

export function ogAlternateLocale(locale: Locale): string {
  return locale === 'en' ? OG_LOCALES.es : OG_LOCALES.en;
}

export function jsonLdScript(data: Record<string, unknown> | Record<string, unknown>[]): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export function websiteJsonLd(opts: {
  locale: Locale;
  description: string;
  site?: URL;
}): Record<string, unknown> {
  const { locale, description, site } = opts;
  const slogan = SITE_SLOGAN[locale];
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_NAME,
    alternateName: brandTitle(slogan),
    slogan,
    url: pageUrl(locale, '/', site),
    description,
    inLanguage: locale,
    publisher: orgRef(),
  };
}

/** vuzon self-hosted: the open-source panel (secondary to the hosted service). */
export function softwareApplicationJsonLd(opts: {
  locale: Locale;
  site?: URL;
}): Record<string, unknown> {
  const { locale, site } = opts;
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: `${SITE_NAME} (self-hosted)`,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Docker',
    softwareVersion: PRODUCT_VERSION,
    license: 'https://www.apache.org/licenses/LICENSE-2.0',
    codeRepository: GITHUB_URL,
    isAccessibleForFree: true,
    publisher: orgRef(),
    description: SELF_HOSTED_DESCRIPTION[locale],
    url: pageUrl(locale, '/quickstart/', site),
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
  };
}

/**
 * The product as an Organization founded by KN990x. KN990x is one person publishing under a
 * pseudonym: always a `Person`, never an Organization of its own.
 */
export function organizationJsonLd(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    ...orgRef(),
    logo: `${SITE_ORIGIN}/icon-512.png`,
    sameAs: [GITHUB_URL],
    founder: {
      '@type': 'Person',
      name: AUTHOR.name,
      url: AUTHOR.url,
    },
  };
}

/** vuzon: the hosted panel at app.vuzon.cc, free. The product's primary entity. */
export function cloudApplicationJsonLd(opts: {
  locale: Locale;
  description: string;
}): Record<string, unknown> {
  const { locale, description } = opts;
  const slogan = SITE_SLOGAN[locale];
  return {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: SITE_NAME,
    alternateName: brandTitle(slogan),
    slogan,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Any (web browser)',
    browserRequirements: 'Requires a Cloudflare account and a domain on Cloudflare',
    url: APP_URL,
    description,
    inLanguage: locale,
    isAccessibleForFree: true,
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
    publisher: orgRef(),
  };
}

export function breadcrumbJsonLd(opts: {
  items: { name: string; path?: string }[];
  locale: Locale;
  site?: URL;
}): Record<string, unknown> {
  const { items, locale, site } = opts;
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => {
      const entry: Record<string, unknown> = {
        '@type': 'ListItem',
        position: index + 1,
        name: item.name,
      };
      if (item.path) {
        entry.item = pageUrl(locale, item.path, site);
      }
      return entry;
    }),
  };
}

export function techArticleJsonLd(opts: {
  title: string;
  description: string;
  locale: Locale;
  path: string;
  site?: URL;
}): Record<string, unknown> {
  const { title, description, locale, path, site } = opts;
  return {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: title,
    description,
    inLanguage: locale,
    mainEntityOfPage: pageUrl(locale, path, site),
    author: orgRef(),
    publisher: orgRef(),
  };
}

export function howToJsonLd(opts: {
  name: string;
  description: string;
  locale: Locale;
  path: string;
  steps: string[];
  site?: URL;
}): Record<string, unknown> {
  const { name, description, locale, path, steps, site } = opts;
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name,
    description,
    inLanguage: locale,
    url: pageUrl(locale, path, site),
    step: steps.map((text, index) => ({
      '@type': 'HowToStep',
      position: index + 1,
      name: text,
      url: `${pageUrl(locale, path, site)}#step-${index + 1}`,
    })),
  };
}
