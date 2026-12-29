#!/usr/bin/env bash
# run.sh <Next.js checkout> <check>: what stands behind a group of vinext's failures (README.md).
#
# The application is the one of Next.js's own suite, copied out of the checkout and changed as the check
# says; nothing of the suite is changed, and no result here is one of the suite's. It is built and served
# on this machine. Needs Node.js 24, pnpm 12 and Playwright with its Chromium (`NODE_PATH` may name it).
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
suites=$(cd "$1" && pwd)/test/e2e
check=$2
port=${PORT:-8787}
origin="http://127.0.0.1:$port"
app=$(mktemp -d "${TMPDIR:-/tmp}/vinext-check-XXXXXX")
cd "$app"

export CI=1 NEXT_TELEMETRY_DISABLED=1 WRANGLER_SEND_METRICS=false CLOUDFLARE_CF_FETCH_ENABLED=false
export NEXT_DEPLOYMENT_ID=dpl_check VINEXT_NEXT_DEPLOY_CACHE_CONTROL=1 PORT="$port"

middleware() {
  cp -r "$suites"/middleware-general/app/{lib,pages} .
  cp "$suites/middleware-general/app/middleware-node.js" middleware.js
  shared="$suites/middleware-general/app/node_modules/shared-package"
  cat > next.config.js << 'JS'
module.exports = {
  i18n: { locales: ['en', 'fr', 'nl'], defaultLocale: 'en' },
  redirects: () => [{ source: '/redirect-1', destination: '/somewhere/else', permanent: false }],
}
JS
}

cache=(--cdn-cache=data-cache --data-cache=kv --no-prerender)
tool=vinext
case $check in
  worker) # The Web Worker suite, asked for what its cases are about and not for `?dpl=`.
    cp -r "$suites"/app-dir/worker/{app,public,next.config.js} .
    ask=(node "$here/worker.cjs" "$origin")
    ;;
  loader) # What the loaders of `next.config.js` come to where the server does start.
    cp -r "$suites"/app-dir/webpack-loader-resolve/. .
    ask=(node "$here/text.mjs" "$origin" / /no-options /callback)
    ;;
  middleware) # As it is: a timer awaited at the top of the module.
    middleware
    ask=(node "$here/text.mjs" "$origin" / /redirect-1 /ssr-page /global /test-node-fs)
    ;;
  middleware-without-await) # The same, without those three lines.
    middleware
    node -e '
      const fs = require("node:fs")
      const source = fs.readFileSync("middleware.js", "utf8")
      const without = source.replace(/^await new Promise\(\(resolve\) => \{\n.*\n\}\)\n/mu, "")
      if (without === source) throw new Error("the middleware awaits nothing at its top")
      fs.writeFileSync("middleware.js", without)
    '
    ask=(node "$here/text.mjs" "$origin" / /redirect-1 /ssr-page /global /test-node-fs)
    ;;
  status-kv | status-static-assets) # The same pages, rendered on request or in the build.
    cp -r "$suites"/prerendered-http-status-codes/{app,next.config.js} .
    if [ "$check" = status-static-assets ]; then
      cache=(--cdn-cache=static-assets --data-cache=kv --prerender)
    fi
    ask=(node "$here/status.mjs" "$origin")
    ;;
  app-shell | app-shell-next) # With `navigation` and `prefetch` of `next/cache`, which stop the build, left empty.
    cp -r "$suites"/app-dir/segment-cache/prefetch-app-shell/. .
    if [ "$check" = app-shell ]; then
      node "$here/stub-next-cache.mjs" app
    else
      tool=next
    fi
    ask=(node "$here/app-shell.cjs" "$origin")
    ;;
  *)
    echo "no such check: $check" >&2
    exit 2
    ;;
esac
find . -maxdepth 1 -name '*.test.*' -delete

cat > package.json << 'JSON'
{ "private": true,
  "scripts": { "build": "next build" },
  "dependencies": { "@resvg/resvg-wasm": "2.4.0", "next": "16.5.3", "react": "19.3.1", "react-dom": "19.3.1" },
  "devDependencies": { "@cloudflare/vite-plugin": "2.2.3", "@types/node": "26.1.0", "@types/react": "19.2.2",
    "@types/react-dom": "19.2.1", "@vinext/cloudflare": "1.5.1", "@vitejs/plugin-react": "6.4.0",
    "@vitejs/plugin-rsc": "0.5.41", "cf": "1.3.0", "react-server-dom-webpack": "19.3.1", "typescript": "6.0.3",
    "vinext": "1.4.9", "vite": "8.4.5", "webpack": "5.99.0" } }
JSON
pnpm install --ignore-workspace --no-frozen-lockfile --config.strict-peer-dependencies=false > install.log 2>&1 ||
  [ -d node_modules/next ]
if [ -n "${shared:-}" ]; then
  cp -r "$shared" node_modules/
fi
if [ "$check" = worker ]; then
  mkdir -p public/wasms
  cp node_modules/next/dist/compiled/@vercel/og/resvg.wasm public/wasms/
fi

if [ "$tool" = next ]; then
  pnpm exec next build > build.log 2>&1 || { tail -n 25 build.log; exit 1; }
  serve=(node_modules/.bin/next start -H 127.0.0.1 -p "$port")
else
  pnpm exec vinext init --platform=cloudflare "${cache[@]}" --image-optimization=none \
    --no-install --skip-check --skip-css-modules --force > init.log 2>&1
  pnpm exec vite build > build.log 2>&1 || { tail -n 25 build.log; exit 1; }
  serve=(node_modules/.bin/vite preview --host 127.0.0.1 --port "$port" --strictPort)
fi
"${serve[@]}" > server.log 2>&1 &
server=$!
trap 'kill "$server" 2> /dev/null || true' EXIT
for _ in $(seq 60); do
  curl -s -o /dev/null "$origin/" && break
  if ! kill -0 "$server" 2> /dev/null; then
    echo "$check: the server stopped before it answered"
    grep -m 1 -E 'Disallowed operation|Error:' server.log || true
    exit 0
  fi
  sleep 0.5
done
echo "== $check ($app)"
"${ask[@]}"
