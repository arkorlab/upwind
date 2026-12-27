#!/bin/bash
# variants.sh <prepared OpenNext app> <output directory> [variant…]
#
# Does the benchmark's `revalidateTag(tag, 'max')` failure go away when one thing about OpenNext's
# setup is changed? Takes the cache-components app that benchmarks/build-comparison prepares for
# OpenNext (node src/bench.ts --preflight-only --work-dir <dir>, then <dir>/cache-components/opennext),
# makes a copy per variant that differs from it in exactly one thing, builds it, and asks five fresh
# servers, one trial each. A trial after a failed one on the same server is not independent of it: the
# regeneration that hung is still in Next.js's response cache, and the later ones wait for it.
set -e
src=$(realpath "$1") out=$(realpath -m "$2")
shift 2
here=$(dirname "$(realpath "$0")")
tools=$here/../../upwind/cache-components
mkdir -p "$out"
[ $# -gt 0 ] || set -- baseline webpack compat-date memory-queue sharded-tags no-postponed-size
for variant in "$@"; do
  app=$out/$variant
  rm -rf "$app"
  mkdir -p "$app"
  tar -C "$src" --exclude=./node_modules --exclude=./.next --exclude=./.open-next --exclude=./.wrangler --exclude=./.build-comparison-upload -cf - . | tar -C "$app" -xf -
  (cd "$app" && pnpm install --frozen-lockfile > /dev/null)
  case $variant in
    baseline) ;;
    webpack) sed -i 's/"next build"/"next build --webpack"/' "$app/package.json" ;;
    # What OpenNext's own examples/e2e/cache-components has at 1.21.2.
    compat-date) sed -i 's/"compatibility_date": "[^"]*"/"compatibility_date": "2026-11-10"/' "$app/wrangler.jsonc" ;;
    memory-queue) sed -i 's#overrides/queue/do-queue#overrides/queue/memory-queue#' "$app/open-next.config.ts" ;;
    sharded-tags) cp "$here/sharded-tags/open-next.config.ts" "$here/sharded-tags/wrangler.jsonc" "$app/" ;;
    no-postponed-size) cp "$here/../../../../build-comparison/fixtures/cache-components/next.config.mjs" "$app/" ;;
    *) echo "unknown variant $variant" >&2; exit 2 ;;
  esac
  diff -r "$src" "$app" -x node_modules -x .next -x .open-next -x .wrangler -x .build-comparison-upload -x next-env.d.ts -x cache || true
  (cd "$app" && PATH=$app/node_modules/.bin:$PATH CI=1 WRANGLER_SEND_METRICS=false ${LOCK:+flock "$LOCK"} opennextjs-cloudflare build > "$out/$variant.build.log" 2>&1)
  for run in 1 2 3 4 5; do
    "$tools/serve.sh" opennext "$app" 127.0.0.1 "$out/$variant.$run.serve.log" -- \
      bash -c "node '$tools/revalidate.mjs' \$BASE --trials 1 --deadline 20000 --label '$variant $run'" | grep summary
  done
done
