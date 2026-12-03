// @ts-check
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import { rename, rm } from 'node:fs/promises';

/**
 * Workers Assets (`not_found_handling: "404-page"`) serves the 404.html nearest to the
 * requested path. Astro only writes the root one as 404.html; the Spanish page comes out as
 * es/404/index.html, so it is moved to es/404.html after the build.
 */
const localized404 = {
  name: 'localized-404',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      const es = new URL('es/', dir);
      await rename(new URL('404/index.html', es), new URL('404.html', es));
      await rm(new URL('404/', es), { recursive: true });
    },
  },
};

// https://astro.build/config
export default defineConfig({
  site: 'https://vuzon.cc',
  output: 'static',
  integrations: [
    localized404,
    mdx(),
    sitemap({
      filter: (page) => !page.includes('/404'),
      i18n: {
        defaultLocale: 'en',
        locales: {
          en: 'en',
          es: 'es',
        },
      },
    }),
  ],
  build: {
    // Keep the shared stylesheet (global + @font-face) as one external hashed
    // file instead of inlining a copy into every page's HTML. Combined with the
    // immutable caching in public/_headers, it's fetched once and reused across
    // all pages and repeat visits.
    inlineStylesheets: 'never',
  },
  // Prefetch internal pages only when the user shows intent (hover/focus),
  // so navigation feels instant without eagerly downloading everything.
  prefetch: {
    prefetchAll: false,
    defaultStrategy: 'hover',
  },
  // /docs/ used to redirect to the introduction; since 2026-12-03 it is the docs map.
  i18n: {
    defaultLocale: 'en',
    locales: ['en', 'es'],
    routing: {
      prefixDefaultLocale: false,
    },
  },
  security: {
    // Astro owns the CSP because it is the only thing that knows the hashes of its own
    // inline scripts (the plain <script> islands for canvas, toggles and copy buttons):
    // it emits a per-page <meta http-equiv> policy with them. public/_headers keeps only
    // `frame-ancestors`, which <meta> cannot express.
    //
    // Everything is 'self' except:
    //  - `frame-src`, which lets the footer's Ko-fi button open the donation form in a
    //    dialog (KofiDialog.astro);
    //  - Cloudflare Web Analytics (cookieless). Cloudflare injects its beacon at the edge,
    //    into browser responses only (curl never sees it): the script comes from
    //    static.cloudflareinsights.com and reports to cloudflareinsights.com. Without both,
    //    every page logged a CSP violation and Web Analytics recorded nothing.
    // The JSON-LD in Base.astro is a data block (application/ld+json), not script, so it
    // needs no hash. `data:` covers Astro's inlined tiny images.
    csp: {
      directives: [
        "default-src 'self'",
        "base-uri 'self'",
        "img-src 'self' data:",
        "font-src 'self'",
        "connect-src 'self' https://cloudflareinsights.com",
        "frame-src https://ko-fi.com",
        "form-action 'none'",
        "object-src 'none'",
      ],
      scriptDirective: {
        resources: ["'self'", 'https://static.cloudflareinsights.com'],
      },
      // Components set style="" attributes (icon colours, sizes), which a hash-only
      // style-src blocks. Allow inline styles for ATTRIBUTES only: stylesheets and <style>
      // blocks stay 'self' + hashes and every script stays hash-only. An attribute is not
      // a script and needs HTML injection to abuse.
      styleDirective: {
        resources: [
          { resource: "'self'", kind: 'element' },
          { resource: "'unsafe-inline'", kind: 'attribute' },
        ],
      },
    },
  },
  // Code blocks are hand-styled via the CodeBlock component; keep shiki for MDX fences.
  markdown: {
    shikiConfig: {
      theme: 'css-variables',
    },
  },
});
