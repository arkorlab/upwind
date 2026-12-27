#!/bin/bash
# caches.sh <output directory>
#
# Can vinext 1.4.9 make the static shell of a page with request-time holes at build time, with any of
# its caches? Sets benchmarks/build-comparison's cache-components fixture up with `vinext init`, once
# per cache and always with `--prerender` (the published run had `--no-prerender`), builds it, prints
# what the build recorded for `/`, and then asks the built Worker what the benchmark asks.
set -e
out=$(realpath -m "$1")
here=$(dirname "$(realpath "$0")")
tools=$here/../../upwind/cache-components
bench=$here/../../../../build-comparison
mkdir -p "$out"
while read -r name flags; do
  app=$out/$name
  rm -rf "$app"
  mkdir -p "$app"
  cp -r "$bench/fixtures/cache-components/." "$app/"
  cp "$bench/overlays/vinext/cache-components/"{package.json,pnpm-lock.yaml,pnpm-workspace.yaml} "$app/"
  # The generated bucket and Worker names come from the package's.
  sed -i "s/build-comparison-cache-components/vinext-$name/" "$app/package.json"
  # shellcheck disable=SC2086
  (cd "$app" && pnpm install --no-frozen-lockfile > "$out/$name.install.log" 2>&1 &&
    node_modules/.bin/vinext init --platform=cloudflare --skip-check --image-optimization=none --prerender $flags > "$out/$name.init.log" 2>&1 &&
    PATH=$app/node_modules/.bin:$PATH CI=1 ${LOCK:+flock "$LOCK"} vite build > "$out/$name.build.log" 2>&1)
  node -e 'const { routes } = JSON.parse(require("fs").readFileSync(process.argv[1])); console.log(process.argv[2], JSON.stringify(routes.find((r) => r.route === "/")))' "$app/dist/server/vinext-prerender.json" "$name"
  "$tools/serve.sh" vinext "$app" 127.0.0.1 "$out/$name.serve.log" -- \
    bash -c "node '$tools/timing.mjs' \$BASE \$SERVER_STARTED_MS --warm 5 --label '$name' 2>/dev/null; node '$tools/revalidate.mjs' \$BASE --trials 5 --label '$name' | grep summary"
done <<'CACHES'
response-store --cdn-cache=response-store --response-store-mode=self-contained
static-assets --cdn-cache=static-assets --data-cache=kv
workers-cache --cdn-cache=workers-cache --data-cache=kv
data-cache --cdn-cache=data-cache --data-cache=kv
CACHES
