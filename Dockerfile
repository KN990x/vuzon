# Multi-stage build over a single pnpm workspace (see https://pnpm.io/docker).
# Runtime image: Node + backend prod deps + built SPA (no pnpm/corepack).

# The base image is pinned by digest as well as tag, in one place for both stages. The tag
# says which line (Node 26); the digest says which build of it, so one commit always builds
# from the same bytes, and base-image patches arrive as a deliberate digest bump in a commit
# instead of silently on the next build.
ARG NODE_IMAGE=node:26-slim@sha256:94816674c62774da0d099a947bf4613b9e1972a2733abd0d0cd80e795f8411d0

FROM ${NODE_IMAGE} AS base

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME/bin:$PATH"
ENV CI=true

# Node 25+ images no longer ship corepack: install it (pinned) before enabling it.
RUN npm install -g corepack@0.36.0 && corepack enable && corepack prepare pnpm@11.14.0 --activate

# ---- build ----
# Native builder: SPA + JS are arch-independent; only the runtime stage needs $TARGETPLATFORM.
FROM --platform=$BUILDPLATFORM base AS build

WORKDIR /app

# Manifests first so the install layer stays cached.
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/selfhost-server/package.json ./apps/selfhost-server/package.json
COPY apps/selfhost-web/package.json ./apps/selfhost-web/package.json
COPY packages/core/package.json ./packages/core/package.json
COPY packages/panel/package.json ./packages/panel/package.json

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

# Shared packages (the server bundles @vuzon/core), then the SPA sources — backend
# edits must not invalidate the Vite layer.
COPY packages ./packages
COPY apps/selfhost-web ./apps/selfhost-web
RUN pnpm --filter @vuzon/web run build

COPY apps/selfhost-server ./apps/selfhost-server

# Self-contained backend bundle (--legacy: workspace deps such as @vuzon/core are copied
# into node_modules, not linked).
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @vuzon/server deploy --prod --legacy /prod

# This stage runs on $BUILDPLATFORM, so a native addon in the production dependencies would
# be compiled for the builder and break on the other architecture. None is expected: fail
# the build if one shows up instead of shipping an image that crashes on arm64 or amd64.
RUN if find /prod/node_modules \( -name '*.node' -o -name binding.gyp \) | grep -q .; then \
      echo 'native addon in the production dependencies: see the comment above' >&2; exit 1; \
    fi

# ---- runtime ----
FROM ${NODE_IMAGE} AS runtime

WORKDIR /app

# No ca-certificates package: Node verifies HTTPS (every Cloudflare call) against its own
# bundled root store, not the system one.

# Code and SPA stay owned by root: the `node` user can read them but not rewrite them, so a
# bug that writes files cannot persist code changes even without compose's `read_only`.
COPY --from=build /prod ./
COPY --from=build /app/apps/selfhost-web/dist ./public

# Panel credentials + session key; mount a volume or they are lost on recreate.
RUN mkdir -p /app/data && chown node:node /app/data && chmod 700 /app/data

USER node

ENV NODE_ENV=production
ENV PORT=8001
ENV VUZON_PUBLIC_DIR=/app/public
ENV VUZON_DATA_DIR=/app/data
VOLUME ["/app/data"]
EXPOSE 8001

# node:26-slim ships no curl/wget; probe /healthz with fetch.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8001)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
