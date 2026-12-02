#!/usr/bin/env bash
# Installs @vuzon/core and @vuzon/panel the way an outside host does — from the tarballs
# `pnpm pack` produces, in a project outside this workspace — then type-checks and builds
# a small app on top of them. Catches what the workspace hides: a file left out of
# `files`, an export pointing nowhere, a `workspace:` range, a peer the host must provide,
# TSX the host's stricter compiler rejects, Tailwind classes the host fails to generate.
#
# Usage: .github/scripts/consumer-fixture.sh [work-dir]   (defaults to a fresh temp dir)
# Needs the workspace installed (`pnpm install`).
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="${1:-$(mktemp -d)}"
packs="$work/packs"
app="$work/app"

rm -rf "$packs" "$app"
mkdir -p "$packs"
# `pnpm pack` rewrites the panel's `workspace:` dev dependency on core, so the workspace
# must be installed first (`pnpm install --frozen-lockfile`).
for pkg in core panel; do
  (cd "$repo_root/packages/$pkg" && pnpm pack --pack-destination "$packs" | tail -n 1)
done
ls "$packs"

cp -R "$repo_root/.github/consumer-fixture" "$app"
cd "$app"
# Fresh resolution on purpose (no lockfile): what a new host would get today.
pnpm install --no-frozen-lockfile
pnpm add "$packs"/vuzon-core-*.tgz "$packs"/vuzon-panel-*.tgz

pnpm exec tsc -p tsconfig.json
pnpm exec vite build

# The panel's utility classes must reach the host's CSS (the @source line works).
css="$(cat dist/assets/*.css)"
for class in bg-accent text-accent; do
  if ! grep -q "\.$class" <<<"$css"; then
    echo "consumer fixture: .$class missing from the built CSS" >&2
    exit 1
  fi
done
echo "consumer fixture: OK"
