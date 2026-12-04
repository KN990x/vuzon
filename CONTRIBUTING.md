# Contributing to vuzon

Thanks for your interest in improving vuzon. This guide covers how to set up your environment, coding conventions, and how to propose changes.

**Note:** most people run vuzon with **Docker Compose** using only `docker-compose.yml` and `.env` (often from a release), without cloning. The sections below are for **contributors** working from a clone.

You can open issues for bugs or ideas, and pull requests for fixes or features.

## Before you start

- Read the [README](README.md) for the homelab-oriented install path and minimal environment variables.
- Use this document for **repository layout**, **build flow**, **HTTP routes**, and **deployment details** when developing or reviewing changes.
- For large or ambiguous changes, open an issue first to agree on scope.

## Development environment

- **Node.js 26** (LTS) or newer, matching the `Dockerfile` base image and CI (`setup-node`); see `engines` in `package.json`.
- **pnpm 11+** only (do not use npm or Yarn). Enable Corepack so the version in `package.json` → `packageManager` is used: `corepack enable` (Node 25+ no longer ships Corepack, so `npm install -g corepack` first). Project settings live in [`pnpm-workspace.yaml`](pnpm-workspace.yaml) (pnpm 11 no longer reads non-auth settings from `.npmrc`).
- Create a `.env` in the project root with the same fields end users set: `CF_API_TOKEN` and `DOMAIN`. Panel credentials are **not** among them — they are chosen in the browser on first visit (see *Deployment notes*). [`.env.example`](.env.example) is a minimal template; the full list of optional environment variables is in [README.md](README.md).

```bash
corepack enable
pnpm install
```

This is a single **pnpm workspace** with **one root `pnpm-lock.yaml`**; `pnpm install` at the root installs everything:

- `apps/selfhost-server/` (`@vuzon/server`) and `apps/selfhost-web/` (`@vuzon/web`): the self-hosted panel — the Express backend and the React + Vite SPA that wraps the panel UI.
- `packages/core/` (`@vuzon/core`) and `packages/panel/` (`@vuzon/panel`): the Email Routing logic and the panel UI, shared by the self-hosted panel and the hosted service.
- `apps/cloud/` (`@vuzon/cloud`): the hosted service at app.vuzon.cc — a Cloudflare Worker (Hono, D1, a Durable Object and a cron) plus its SPA. Licensed **FSL-1.1-ALv2**; everything else is Apache-2.0.
- `apps/site/` (`@vuzon/site`): the static Astro website at vuzon.cc, served by the same Worker as the hosted service.

The commands below are for the self-hosted panel; each app has its own README (`apps/cloud/README.md`, `apps/site/README.md`).

```bash
pnpm run build    # builds the SPA (@vuzon/web) → apps/selfhost-web/dist
pnpm start        # production-like preview: build + Express on :8001
pnpm dev          # local development: API + Vite (hot reload) on :5173
```

Copy `.env.example` to `.env` at the **repo root** and fill in the required values. The server loads that file when it exists, resolving the path from `server.js` rather than from the process cwd, so `pnpm start` / `pnpm dev` work without symlinks. It is skipped entirely when there is no repo root to resolve — which is the case inside the Docker image, where `server.js` sits at `/app/` and configuration arrives through `env_file` instead.

`pnpm start` runs `pnpm run build` first (`pnpm --filter @vuzon/web run build`, which produces `apps/selfhost-web/dist`), then starts the backend (`pnpm --filter @vuzon/server run start`). Use it to smoke-test with real credentials the same way Docker serves the built SPA.

`pnpm dev` starts the API and the Vite SPA in parallel (`pnpm --parallel --filter @vuzon/server --filter @vuzon/web run dev`). Vite proxies `/api` to `http://127.0.0.1:8001` (see `apps/selfhost-web/vite.config.ts`). Ctrl+C stops both.

Both listeners bind **every interface**, so the panel can be opened from another device on the LAN or over a Tailscale tailnet:

| Server | Command | Port | Binds to |
|---|---|---|---|
| Vite (SPA, hot reload) | `pnpm dev` (or `pnpm --filter @vuzon/web run dev`) | `5173` (Vite default, not pinned in the config) | `0.0.0.0` / `::` via `server.host: true` |
| Express (backend / built SPA) | `pnpm start` / API half of `pnpm dev` | `8001` (`PORT`, else `VUZON_PORT`) | `0.0.0.0` / `::` — `app.listen(port)` takes no host |

Vite rejects requests whose `Host` header is neither `localhost` nor an IP address, so `server.allowedHosts` lists `.ts.net` for Tailscale MagicDNS names; raw tailnet IPs (`100.x.y.z`) are accepted without it. Reaching the panel through the Vite proxy keeps the CSRF guard happy: the browser sends `Sec-Fetch-Site: same-origin`, and the proxy forwards the original `Host`, so `Origin` and `Host` still match.

Only expose these ports on a trusted network — the Vite dev server has no authentication of its own.

## Where to make changes

- **Email Routing and Cloudflare logic:** `packages/core/` (`@vuzon/core`) — the Cloudflare client, the Email Routing service and diagnostics, error codes, and the panel API contract suite. Plain JavaScript with JSDoc and no Node-only APIs (a guard enforces it).
- **Backend:** routes in `apps/selfhost-server/features/*/routes.js` (thin adapters over `@vuzon/core`); integrations in `apps/selfhost-server/platform/`; configuration in `apps/selfhost-server/config/`. Keep `apps/selfhost-server/server.js` as a thin entrypoint.
- **Panel UI:** `packages/panel/src/` (`@vuzon/panel`) — the dashboard, its components, pure helpers in `lib/`, translations in `i18n/` and the theme tokens in `theme.css`. Keep business logic in `lib/` so it stays unit-testable.
- **Self-hosted shell:** `apps/selfhost-web/src/` — login, setup, the account dialog and the session handling around the panel.
- **Hosted service:** `apps/cloud/` — the Worker in `src/worker/` (OAuth sign-in, sessions, D1, multi-domain, domain purchases) and its SPA in `apps/selfhost-web/`. It reuses `@vuzon/core` and `@vuzon/panel`: never copy their logic or components into the app.
- **Website:** `apps/site/` — pages, docs (MDX in `src/content/docs/`, English at the root and Spanish under `/es/`) and the facts the docs quote, which `scripts/facts-check.ts` compares with the code.
- **Tests:** backend coverage in `apps/selfhost-server/tests/unit/` and `apps/selfhost-server/tests/integration/`; architecture guards in `apps/selfhost-server/tests/architecture/` (invariants no HTTP test can observe — not smoke checks); `packages/core/test/` (`node --test`); frontend tests in `packages/panel/src/**/*.test.ts` and `apps/selfhost-web/src/**/*.test.ts` (Vitest); the hosted service in `apps/cloud/test/` (Vitest on the Workers runtime) and the end-to-end suite for both hosts in `apps/cloud/e2e/` (Playwright).

## Code conventions

- **ESM modules** (`"type": "module"` in `package.json`).
- **Validate HTTP inputs** at the edge with Zod; keep the JSON shapes already consumed by the UI or tests (`{ success: true }`, `{ ok: true, result }`, `{ result }`, `{ error, code }`, etc.). Zod issue messages are translation **slugs** (`alias.charset`), not prose.
- **User-visible copy lives in `packages/panel/src/i18n/`** — never as a literal in a component, and that includes `title`, `aria-label` and `placeholder`. `en.ts` is the source of truth and `es.ts` is type-checked against it, so a string added to one and not the other fails the build.
- **Server error messages are English fallbacks.** The panel picks the language, so a new error must carry a `code` from `packages/core/src/http/error-codes.js` and get an `error.<code>` entry in both catalogues; `tests/architecture/error-codes-guard.test.js` enforces it.
- **Session and cookies:** the client uses `credentials: 'include'`; any auth/session change should stay consistent across server, client, and tests.
- **Environment variables:** do not rename or relocate established conventions (`VUZON_PORT`, `VUZON_DATA_DIR`, etc.) unless that is an explicit part of the change and covered by tests and README updates where applicable.
- Avoid new production or tooling dependencies when the current stack is enough.
- Prefer focused changes: do not mix large refactors with behavior changes in the same PR.

## How to validate changes

Before submitting a PR, on your machine:

```bash
pnpm run check
```

This runs `check:selfhost` (the SPA build, ESLint and oxlint, the core and panel type checks, and every unit suite) and then `check:apps` (the website and the hosted service). See [Validation (details)](#validation-details) below for more context. Changes under `apps/*` or `packages/*` should also pass `pnpm run test:e2e`.

If you changed the **Dockerfile**, **docker-compose**, or **server startup**, also run:

```bash
docker build -t vuzon-local .
```

To run the stack from a clone **building the image locally** (instead of GHCR):

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up --build -d
```

End users normally use only [`docker-compose.yml`](docker-compose.yml) with the published image; see the [README](README.md).

Integration tests under `apps/selfhost-server/tests/integration/server/` start a temporary local server; in heavily restricted environments you may see `listen EPERM` even when the logic is correct.

## Cutting a release (maintainers)

The **version bump comes before the tag, never after**:

```bash
pnpm run release:prep 2.1.0   # bumps all five manifests at once, no leading "v"
pnpm run check                # must pass
# commit the bump, push it, wait for CI to pass on it,
# then tag v2.1.0 on that commit and publish the GitHub release
```

`release:prep` writes the same semver into `package.json`, `apps/selfhost-server/package.json`, `apps/selfhost-web/package.json`, `packages/core/package.json` and `packages/panel/package.json`; it only edits the working tree — no commit, no tag, no push. The five must move together, and [`repository-guard.test.js`](apps/selfhost-server/tests/architecture/repository-guard.test.js) fails if they drift.

**Why the order matters:** the image tag comes from the release tag, while the bundle inside comes from the commit. `Release → GHCR` (the shared pipeline in [KN990x/.github](https://github.com/KN990x/.github)) verifies the two agree as the *first* step of the job and refuses to publish a mismatch, so a tag cut from an unbumped tree fails the release instead of shipping an image labelled with a version it does not contain. It then requires `ci.yml` to have passed on the tagged commit, and boots both architectures before pushing. Recovering means moving the tag onto the bump commit and re-running the workflow from `workflow_dispatch` with the existing tag as `tag` and `push` ticked; without `push` it only builds and smoke-tests.

## Pull requests

- Describe in full sentences **what** changes and **why**.
- Reference related issues when applicable.
- Add or update tests when behavior or HTTP/JSON contracts change.
- Confirm `pnpm run check` passes and `pnpm run build` still produces `apps/selfhost-web/dist` (the SPA bundle served by Express).

## License

By contributing, you agree your contributions are distributed under the same license as the project (see [LICENSE](LICENSE)).

---

## Technical reference

### Docker Compose (from a clone)

The bundled [`docker-compose.yml`](docker-compose.yml) pulls **`ghcr.io/kn990x/vuzon:latest`**, updated on stable GitHub Releases. Place `.env` in the project root and run `docker compose pull && docker compose up -d` like end users.

**Pin the image to match release files:** if you downloaded `docker-compose.yml` and `env.example` from a given Git tag (release assets; same template as `.env.example` in the repo), set the service `image` to the **same semver** published on GHCR for that release (registry tags usually **omit** the leading `v` from the Git tag). That keeps the running image aligned with the compose and env template you fetched.

**Build locally instead of pulling:** merge with [`docker-compose.build.yml`](docker-compose.build.yml):

`docker compose -f docker-compose.yml -f docker-compose.build.yml up --build -d`

**Compose details:**

- **`PORT=8001` inside the container** is set in Compose; **`VUZON_PORT`** in `.env` only changes the **host** side of `ports`. You do not need `PORT` in `.env` for this setup.
- **`env_file`**: `.env` is optional at Compose parse time (**Docker Compose v2.24+**); create it from `.env.example` so the app receives **`CF_API_TOKEN`** and **`DOMAIN`**. Panel credentials never go in `.env`.

> The repository includes `.dockerignore` for faster local builds.

### Local execution without Docker

```bash
pnpm install
pnpm start   # production-like preview → http://localhost:8001
pnpm dev     # hot-reload development → http://localhost:5173
```

Put credentials in a repo-root `.env` (see `.env.example`). The server loads it automatically when it is there.
### Validation details

- `pnpm run check` runs two halves:
  - `check:selfhost`: the SPA build (TypeScript + Vite), ESLint (backend, `packages/`, scripts) and oxlint with `--deny-warnings` (the React packages share the root `.oxlintrc.json`), `tsc` over the JSDoc of `@vuzon/core` and over `@vuzon/panel`, then `pnpm test`, which runs the unit suites of core and server (`node --test`) and of panel and web (Vitest).
  - `check:apps`: the website (oxlint, `astro check`, build, the facts and links checks) and the hosted service (types, `tsc`, oxlint, Vitest and a `wrangler deploy --dry-run`).
- `pnpm run test:e2e` builds the website and runs the Playwright suite against both hosts of the Worker (the app, and every page of the website with axe and a CSP check).
- `pnpm --filter @vuzon/panel run test:coverage` reports the panel's coverage (v8) over `src/lib` and `src/i18n` — the modules the suites actually target (`@vuzon/web` has the same script for the shell's `src/lib`). Screens and components are excluded on purpose: nothing tests them, and including them would report a number that describes the missing infrastructure rather than the covered code.
- `.github/scripts/consumer-fixture.sh` installs `@vuzon/core` and `@vuzon/panel` from `pnpm pack` tarballs in a small app outside the workspace, then type-checks and builds it (CI runs it too). Run it after changing either package's `exports`, `files` or dependencies.
- Container validation stays aligned with the same layout assumptions via `docker build -t vuzon-local .`.
- Integration tests under `apps/selfhost-server/tests/integration/server/` open a temporary local server. In restricted sandboxes you may see `listen EPERM` even when the assertions are correct.

### Repository layout

- Single **pnpm workspace** (`packages: [packages/*, apps/*]`) with one root `pnpm-lock.yaml`. The root `package.json` is private and only orchestrates.
- `apps/selfhost-server/`: `@vuzon/server` backend source split into `bootstrap/`, `features/`, `platform/`, and `config/`; entrypoint `server.js`.
- `packages/core/`: `@vuzon/core` — Email Routing and Cloudflare logic shared by the server and other hosts, published as source (no build step).
- `packages/panel/`: `@vuzon/panel` — the panel UI as TSX source; the host's Vite compiles it and its TypeScript checks it. A host imports `@vuzon/panel/theme.css` after Tailwind and points `@source` at the panel's sources.
- `apps/selfhost-web/`: `@vuzon/web` — the self-hosted React + Vite SPA: the shell (`screens/` for login and setup, the account dialog, `lib/`) around `@vuzon/panel`.
- The two packages carry the same version as the rest of the workspace (`pnpm run release:prep` bumps all five manifests). The apps have no version: the hosted service ships when it is deployed, and the website describes the latest release tag.
- `apps/cloud/` and `apps/site/`: the hosted service and the website, one Cloudflare Worker between them.
- `apps/selfhost-web/dist/`: generated SPA bundle and the only directory served by Express at runtime (not versioned).
- `packages/core/src/email-routing/verified-status-cases.json`: data shared by the server and the panel — the truth table for "is this destination verified?". Backend and frontend each implement that predicate separately, and each has a test that runs the same table (`apps/selfhost-server/tests/architecture/verified-status-guard.test.js` and `packages/panel/src/lib/verification.test.ts`), so the two cannot drift. Add to it rather than forking the logic. `rule-action-cases.json`, next to it, does the same for how a rule's actions are classified (`describeRuleActions` in core, `rules.ts` in the panel).
- `docs/assets/`: images referenced by the README (not served by the app).

#### The brand mark

The mailbox-on-amber-disc mark lives in three places, and they must stay identical:

| Where | What for |
|---|---|
| `packages/panel/src/favicon.svg` | Browser tab — the canonical copy (`apps/selfhost-web/public/`, `apps/cloud/public/` and `apps/site/public/` each serve a byte-for-byte copy, and the PNG app icons are rendered from it with `packages/panel/scripts/icons.mjs`) |
| `VuzonMark` in `packages/panel/src/components/primitives.tsx` | Header and login screen (inline SVG) |
| `docs/assets/logo.svg` | README |

All three are **vectors on purpose**: an architecture test asserts they share the same `d` attributes, so editing one without the others fails CI. Keep it that way — a raster copy could not be diffed and would silently drift, which is exactly how the favicon ended up in a different brand's palette.

Colours come from the theme, never hardcoded twice: `VuzonMark` uses `currentColor` on `text-accent` plus `var(--color-ink)`, both defined in the `@theme` block of `packages/panel/src/theme.css`.
- `apps/selfhost-server/tests/unit/` and `apps/selfhost-server/tests/integration/`: primary backend coverage. `apps/selfhost-server/tests/integration/server/app.test.js` doubles as the HTTP contract — it exercises every route, so update it whenever a route or payload changes.
- `apps/selfhost-server/tests/architecture/`: invariants **no runtime test can observe**, not smoke checks. Alongside repository layout and version alignment it holds the guards for the four CSRF pillars, the KDF ordering in the credential routes, the setup revocation, the route-registration order for the catch-all, the server-side session age check, the password-policy mirror and the error-code/i18n pairing. A failure here is a real regression in something that cannot be caught by making a request — treat it as such, never as cosmetic.

#### About the `node_modules` directories

You will see more than one: the root `node_modules/` holds the real pnpm store (`node_modules/.pnpm/`), while `apps/selfhost-server/node_modules/` and `apps/selfhost-web/node_modules/` contain only **symlinks** into it. This is how pnpm workspaces work and nothing is duplicated on disk. If they ever look inconsistent, reinstall from the root rather than inside a package:

```bash
rm -rf node_modules apps/selfhost-server/node_modules apps/selfhost-web/node_modules
pnpm install
```

### Deployment notes

- **Panel credentials** are chosen in the browser on the first visit (`POST /api/setup`) and stored as a scrypt hash in **`<data dir>/auth.json`** (mode `0600`, atomic write). There are no `AUTH_USER` / `AUTH_PASS` variables. To start over in development, **`rm -rf data/`** and reload the panel.
- **Sessions** use **`cookie-session`**: login payload is signed and stored in the **`vuzon_session`** cookie. There is no server-side session directory. The signing key is **not configurable**: it is generated into **`<data dir>/session-secret`** (mode `0600`) on first boot and reused, so sessions survive restarts with nothing to set up. Session cookies are **not** `Secure` by default (`COOKIE_SECURE` opt-in) so homelab HTTP keeps working. Logout / credential-change revocation is persisted in **`<data dir>/session-epoch`** so stolen cookies stay invalid across restarts.
- **`VUZON_DATA_DIR`**: where `auth.json`, `session-secret` and `session-epoch` live. Default **`./data`** resolved from the package layout (not the CWD); the Docker image sets **`/app/data`** and `docker-compose.yml` mounts the `vuzon-data` volume there. Startup fails with an actionable message if the directory cannot be created or written to.
- **Single process.** The supported deployment is one replica. Several replicas sharing a volume still race on setup (`auth.json`) and on the epoch file; do not run more than one.
- **Startup rejects `.env.example` placeholder values** (`CF_API_TOKEN`, `DOMAIN`): a template value in a public repo is a value everybody knows. The signing key used to be the dangerous one here — it is no longer read from the environment at all, which removes that failure mode instead of guarding it.
- **Logs** in typical production-style `NODE_ENV` do not print the panel username; only whether credentials are configured. While they are not, every boot repeats a warning: the setup wizard is public until someone completes it.
- **`TRUST_PROXY`**: value for Express `app.set('trust proxy', …)`. Accepts a hop count (`1`, `2`, …), `loopback` / `linklocal` / `uniquelocal`, or an IP/CIDR list. **Off** unless you set it (e.g. `TRUST_PROXY=1` behind nginx/Traefik); an unrecognised value stays off and logs a warning. Needed for correct client IPs when rate-limiting `/api/login`. If the panel is reachable without a trusted proxy, leave it off — a spoofable `X-Forwarded-For` bypasses that limit. Pair with `COOKIE_SECURE=1` when terminating TLS in front.
- **Graceful shutdown**: `SIGTERM` / `SIGINT` close the HTTP server and exit `0`, with a 10s forced-exit fallback. `docker-compose.yml` sets `init: true` so the signal actually reaches the process.
- **JSON request bodies** for API routes are limited to **256kb**.
- **`CF_ZONE_ID` / `CF_ACCOUNT_ID`**: after autodetection or manual configuration, both must be non-empty and match Cloudflare-style identifiers (startup fails otherwise).
- **`VUZON_PUBLIC_DIR`**: optional override for the static/HTML directory (default `apps/selfhost-web/dist` resolved from the package layout; the Docker image sets it to `/app/public`).
- **`BASE_URL`:** **not a vuzon variable.** It appears in some reverse-proxy guides; the application never reads it. Setting it does nothing.

### Build and runtime flow

1. `pnpm --filter @vuzon/web run build` (`tsc -b && vite build`) generates the SPA bundle in `apps/selfhost-web/dist/`.
2. Express serves only `apps/selfhost-web/dist` (see `apps/selfhost-server/bootstrap/resolve-public-dir.js`; override with `VUZON_PUBLIC_DIR`), while backend routes stay in `apps/selfhost-server/features/*`.
3. Any non-`/api` GET serves `index.html` (SPA catch-all); the login screen is client state, not a separate page.

### Backend routes

The backend exposes setup/login/session endpoints plus a REST proxy to Cloudflare. Cloudflare-facing routes and `GET /api/me` require an authenticated session (except while the panel has no credentials yet — then `requireAuth` answers `401 auth.setup_required`).

Response envelope: reads return `{ result }`, mutations `{ ok: true }` (plus `result` when Cloudflare returns the resource), errors `{ error, code, params? }` — `error` is an English fallback and `code` is what the bilingual panel renders from. Exceptions with a flat envelope: `GET /api/me` → `{ rootDomain, username }`; auth mutations (`/api/login`, `/api/logout`, `/api/setup`, `/api/account/*`) keep `{ success: true }`. All `/api/*` responses are sent with `Cache-Control: no-store`.

- `GET  /healthz` — Public endpoint that returns `{ ok: true }`.
- `POST /api/setup` — First-install wizard `{ username, password, passwordConfirm }` (public once; then `409 setup.already_done`).
- `POST /api/login` — Authenticates with `{ username, password }`. Wrong credentials return `401`.
- `POST /api/logout` — Closes the current session (revokes other cookies only when the caller had a live session).
- `POST /api/account/password` — `{ currentPassword, newPassword, newPasswordConfirm }` (requireAuth). Wrong current password → `400`.
- `POST /api/account/username` — `{ newUsername, currentPassword }` (requireAuth). Wrong current password → `400`.
- `GET  /api/me` — Returns `{ rootDomain, username }` for the authenticated user (flat envelope, not `{ result }`).
- `GET  /api/addresses` — Lists destination addresses.
- `POST /api/addresses` — Creates destination address `{ email }`.
- `DELETE /api/addresses/:id` — Deletes destination address (refused with `dest.in_use` when still referenced by a rule or catch-all).
- `GET  /api/rules` — Lists rules/aliases.
- `GET  /api/rules/catch-all` — Reads the catch-all rule (must stay registered before any `GET /api/rules/:id` if one is ever added: `cloudflareResourceIdSchema` accepts hyphens).
- `POST /api/rules` — Creates rule `{ localPart, action }` where `action` is `forward` (exactly one verified destination) or `drop`.
- `PUT  /api/rules/catch-all` — Updates the catch-all (`action` / `enabled`); the only door that mutates it.
- `PUT  /api/rules/:id` — Patches an existing alias (`action` / `name` / `enabled`). Catch-all and undescribable actions are refused.
- `DELETE /api/rules/:id` — Deletes rule (catch-all refused). An undescribable action is still deletable: deleting reconstructs nothing.
- `POST /api/rules/:id/enable` — Enables rule (same editability guard as PUT).
- `POST /api/rules/:id/disable` — Disables rule (same editability guard as PUT).

Unauthenticated requests to `/api/*` return `401` with `auth.unauthorized` (or `auth.setup_required` before the wizard is completed) and do not redirect to the login page.

> Cloudflare API references for rules and addresses: official Cloudflare documentation.
