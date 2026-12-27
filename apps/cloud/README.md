# apps/cloud

The hosted vuzon panel at **app.vuzon.cc**: sign in with Cloudflare, pick your domain and
manage your Email Routing aliases in your own Cloudflare account. Mail never passes through
vuzon.

- A Cloudflare Worker (Hono) with a React SPA, a D1 database, a Durable Object and a daily cron.
- The panel UI and the Cloudflare logic are the shared packages of this repository
  (`packages/panel`, `packages/core`), the same ones the self-hosted panel uses.
- Website and docs: [vuzon.cc](https://vuzon.cc).
- License: [FSL-1.1-ALv2](LICENSE.md) (each version becomes Apache-2.0 two years after release).

## Development

```bash
pnpm dev:cloud          # from the repository root
pnpm --filter @vuzon/cloud run check
pnpm test:e2e           # Playwright, against a fake Cloudflare; needs no secrets
```

The Worker also serves the website: `vite build` merges `apps/site/dist` into its assets, so
the website must be built first (`pnpm --filter @vuzon/site run build`). The root scripts
(`pnpm run check`, `pnpm test:e2e`) already run them in that order; on a fresh clone, running this
package's `check` on its own stops with a message saying so.

Local secrets live in `.dev.vars` (never committed); `.dev.vars.example` lists them.

## Deployment

Only by hand, with `pnpm run deploy:worker` from the repository root: it deploys `origin/main` once
both workflows have passed on that commit, from a clean checkout, after recording a D1 Time
Travel bookmark and the live Worker version, and finishes with a production smoke test. It
prints the rollback commands.

The Cloudflare account is pinned per clone and never committed; without it, the script stops before
touching anything:

```sh
git config --local vuzon.cloudflareAccountId <account id>
```
