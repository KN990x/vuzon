import type { Locale } from '../i18n';

export interface DocsNavItem {
  slug: string;
  title: Record<Locale, string>;
}

export interface DocsNavGroup {
  /** Unlabelled when it is the section's only group. */
  label?: Record<Locale, string>;
  items: DocsNavItem[];
}

/** A block of the sidebar: Get started, Using vuzon, Self-hosted. */
export interface DocsNavSection {
  /** Anchor on the docs map (/docs/#id) and key of the sidebar's remembered open/closed state. */
  id: string;
  /** Icon.astro name shown beside the block's label. */
  icon: 'play' | 'inbox' | 'server';
  label: Record<Locale, string>;
  /** One line under the block's title on the docs map. */
  intro: Record<Locale, string>;
  groups: DocsNavGroup[];
}

/**
 * Sidebar structure — adapted to the real product (no dead links). Three blocks with unique
 * names (2026-12-03): getting in, using the panel and the account (the same panel in both
 * products), and self-hosting. Previous/next never crosses a block.
 */
export const docsNavSections: DocsNavSection[] = [
  {
    id: 'start',
    icon: 'play',
    label: { en: 'Get started', es: 'Empezar' },
    intro: {
      en: 'What vuzon is, and how to start with the free app at app.vuzon.cc.',
      es: 'Qué es vuzon y cómo empezar con la app gratuita en app.vuzon.cc.',
    },
    groups: [
      {
        items: [
          { slug: 'introduction', title: { en: 'Introduction', es: 'Introducción' } },
          {
            slug: 'cloud-getting-started',
            title: { en: 'Getting started with the app', es: 'Primeros pasos con la app' },
          },
          { slug: 'cloud-buy-domain', title: { en: 'Buy a domain', es: 'Comprar un dominio' } },
        ],
      },
    ],
  },
  {
    id: 'use',
    icon: 'inbox',
    label: { en: 'Using vuzon', es: 'Usar vuzon' },
    intro: {
      en: 'The panel day to day, and your account: permissions, data and limits.',
      es: 'El panel en el día a día y tu cuenta: permisos, datos y límites.',
    },
    groups: [
      {
        label: { en: 'The panel', es: 'El panel' },
        items: [
          { slug: 'using-the-panel', title: { en: 'Using the panel', es: 'Usar el panel' } },
          { slug: 'destinations', title: { en: 'Destination addresses', es: 'Direcciones de destino' } },
        ],
      },
      {
        label: { en: 'Your account', es: 'Tu cuenta' },
        items: [
          { slug: 'cloud-permissions', title: { en: 'Permissions and data', es: 'Permisos y datos' } },
          {
            slug: 'cloud-revoke-and-delete',
            title: { en: 'Revoke access and delete', es: 'Revocar el acceso y borrar' },
          },
          { slug: 'cloud-limits', title: { en: 'Limits', es: 'Límites' } },
        ],
      },
    ],
  },
  {
    id: 'self-hosted',
    icon: 'server',
    label: { en: 'Self-hosted', es: 'Autoalojado' },
    intro: {
      en: 'vuzon on your own server, with Docker: install, configure and keep it running.',
      es: 'vuzon en tu propio servidor, con Docker: instalarlo, configurarlo y mantenerlo.',
    },
    // Seven pages (fewer pages on purpose): install + initial setup, token + Email
    // Routing, Compose + variables and updates + backups each became one. public/_redirects
    // sends the old URLs to the merged pages.
    groups: [
      {
        label: { en: 'Set up', es: 'Puesta en marcha' },
        items: [
          { slug: 'install-docker', title: { en: 'Install with Docker', es: 'Instalación con Docker' } },
          { slug: 'cloudflare', title: { en: 'Cloudflare', es: 'Cloudflare' } },
          { slug: 'configuration', title: { en: 'Configuration', es: 'Configuración' } },
          { slug: 'reverse-proxy', title: { en: 'Reverse proxy & TLS', es: 'Reverse proxy y TLS' } },
        ],
      },
      {
        label: { en: 'Operation', es: 'Operación' },
        items: [
          { slug: 'maintenance', title: { en: 'Updates and backups', es: 'Actualizaciones y copias' } },
          { slug: 'security', title: { en: 'Security', es: 'Seguridad' } },
          { slug: 'troubleshooting', title: { en: 'Troubleshooting', es: 'Solución de problemas' } },
        ],
      },
    ],
  },
];

/** Every group, in sidebar order. */
export const docsNav: DocsNavGroup[] = docsNavSections.flatMap((section) => section.groups);

export const flatDocs: Array<DocsNavItem & { group: DocsNavGroup; section: DocsNavSection }> =
  docsNavSections.flatMap((section) =>
    section.groups.flatMap((group) => group.items.map((item) => ({ ...item, group, section }))),
  );

/**
 * The page, its neighbours inside its own block, and — on the last page of a block — the
 * first page of the next block, offered as "Go to <block>" instead of a plain "Next".
 */
export function docMeta(slug: string) {
  const idx = flatDocs.findIndex((d) => d.slug === slug);
  const item = flatDocs[idx];
  const before = idx > 0 ? flatDocs[idx - 1] : undefined;
  const after = idx >= 0 && idx < flatDocs.length - 1 ? flatDocs[idx + 1] : undefined;
  const sameBlock = (d: (typeof flatDocs)[number] | undefined) =>
    Boolean(d && item && d.section === item.section);
  return {
    item,
    prev: sameBlock(before) ? before : undefined,
    next: sameBlock(after) ? after : undefined,
    nextBlock: after && !sameBlock(after) ? after : undefined,
  };
}
