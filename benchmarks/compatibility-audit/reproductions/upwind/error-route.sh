#!/usr/bin/env bash
# Run in an isolated directory with Node 24.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
fixture=$1/test/e2e/routing-server/router/docs-route-selection
mkdir "$2"
cp -R "$fixture"/{app,pages,public} "$2/"
cp "$root"/benchmarks/build-comparison/overlays/upwind/core/{package.json,pnpm-workspace.yaml,pnpm-lock.yaml} "$2/"
cd "$2"
echo "export default { images: { qualities: [75], localPatterns: [{ pathname: '/allowed/**', search: '' }] } }" >next.config.mjs
export NEXT_TELEMETRY_DISABLED=1 UPWIND_TELEMETRY_DISABLED=1 CI=1
pnpm add -DE typescript@6.0.3 @types/node@24.19.5 @types/react@19.3.4
for server in next upwind; do
  pnpm exec "$server" build > "$server.build" 2>&1
  cmd=start
  if [[ $server == upwind ]]; then cmd=preview; fi
  setsid pnpm exec "$server" "$cmd" --port 43791 > "$server.log" 2>&1 &
  pid=$!
  trap 'kill -- -"$pid" 2>/dev/null || true' EXIT
  for try in {1..120}; do
    if curl -sf --max-time 5 http://127.0.0.1:43791/about >/dev/null; then break; fi
    kill -0 "$pid"
    sleep 1
  done
  for path in about _error missing; do
    curl -sS --max-time 20 -o "$server.$path" -w "$server /$path %{http_code} %{content_type}\n" "http://127.0.0.1:43791/$path"
  done
  kill -- -"$pid"
  wait "$pid" || true
  trap - EXIT
done
