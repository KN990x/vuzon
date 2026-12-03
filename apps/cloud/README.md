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

Local secrets live in `.dev.vars` (never committed); `.dev.vars.example` lists them.

## Deployment

Only by hand, with `pnpm run deploy:worker` from the repository root: it deploys `origin/main` once
both workflows have passed on that commit, from a clean checkout, after recording a D1 Time
Travel bookmark and the live Worker version, and finishes with a production smoke test. It
prints the rollback commands.
