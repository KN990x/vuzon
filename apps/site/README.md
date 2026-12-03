<p align="center">
  <img src="./public/favicon.svg" alt="vuzon" width="120"/>
</p>

# vuzon website

Website of **vuzon** ([vuzon.cc](https://vuzon.cc)): a free panel for Cloudflare Email Routing,
hosted at [app.vuzon.cc](https://app.vuzon.cc), whose panel and Cloudflare logic are open source
in [KN990x/vuzon](https://github.com/KN990x/vuzon) for anyone who prefers to self-host it.
Static site built with [Astro](https://astro.build), deployed to Cloudflare Workers (static
assets).

## Pages

| Route | Description |
| --- | --- |
| `/` · `/es/` | Landing — one screen: the service first, routing diagram, feature drawer, demo dialog. |
| `/cloud/` · `/es/cloud/` | How the service works: what it stores, permissions, revoking, limits. |
| `/demo/` · `/es/demo/` | Interactive mock of the routing panel (aliases, catch-all, destinations). |
| `/docs/` · `/es/docs/` | The docs map: every page of the three blocks with its description, and the search (Ctrl/⌘ K or `/`: titles, descriptions and section headings). |
| `/docs/*` · `/es/docs/*` | 15-page documentation in three blocks (Get started, Using vuzon, Self-hosted), with a foldable sidebar index. |
| `/quickstart/` · `/es/quickstart/` | The self-host page: 4 steps with a sticky progress rail, and what is open. `/open-source/` redirects here. |
| `/legal/`, `/privacy/`, `/cookies/`, `/terms/`, `/accessibility/` | Legal pages (also under `/es/`). |
| `404` · `/es/404` | Not found, one per language (Workers serves the nearest `404.html`). |

English is the default locale (root); Spanish lives under `/es/`. The chosen
language is remembered in `localStorage` and the landing redirects to it.

## Development

```bash
pnpm install      # from the repository root (one workspace, one lockfile)
pnpm dev:site     # from the root, or `pnpm dev` here: http://127.0.0.1:3040
```

## Build & deploy

`pnpm build` starts with `astro check`, so a change that fails it is never published.
`pnpm check:all` adds oxlint, the facts check (the numbers and labels the docs quote must match
the hosted app's constants and catalogues) and the links check over `dist/` (every internal link
resolves, every doc is in the sidebar and both languages have the same pages).

The self-hosted facts (version, `docker-compose.yml`, `.env.example`, token permissions) are read
from the **latest stable release tag** (`v*` without a pre-release suffix), not from `main`, so the
docs describe what users can install. A checkout without tags fails with a hint
(`git fetch --tags`); after a release, deploy so the site picks the new tag up.

```bash
pnpm build        # astro check + static output → dist/
pnpm preview      # serve the build through wrangler on :3041
pnpm check:all    # lint + build + facts and links checks
```

There is no separate deployment: `dist/` is merged into the Worker of `apps/cloud`, which
`pnpm run deploy:worker` publishes from the repository root. Every page is also checked by the
end-to-end suite (`pnpm test:e2e` from the root): axe (WCAG 2.1 AA), no CSP violations and
reciprocal `hreflang` links.

## Stack

- **Astro 7** (`output: 'static'`), MDX content collections for docs.
- Vanilla `<script>` islands for the canvas animations, toggles, scrollspy and
  copy buttons — no client framework at runtime.
- Self-hosted fonts via `@fontsource` (Space Grotesk, JetBrains Mono).
- Served as static assets by the app's Worker (`apps/cloud`, deployed with `pnpm run deploy:worker`);
  `wrangler.jsonc` here is only for the local preview.

The favicon and the PNG icons (`apple-touch-icon.png`, `icon-192.png`, `icon-512.png`) are
byte-for-byte copies of the ones in `packages/panel/src/` (rendered there by
`packages/panel/scripts/icons.mjs`); a guard test fails if they drift. Only the social cards
(`og.png`, `og-es.png`) are rendered here, by `scripts/brand-assets.ts`, by hand when the copy or
the logo changes (it needs Playwright, which is not a dependency of this repo).

Content and design mirror the product: values shown (env vars, ports, the
`docker-compose.yml`) are the real ones from this repository.
