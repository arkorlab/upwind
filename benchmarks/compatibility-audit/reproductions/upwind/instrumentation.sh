#!/usr/bin/env bash
# Run from the repository with Node 24.24.0, pnpm 12.18.0 and an unused local port.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
fixture=$1/test/e2e/app-dir/inject-instrumentation
test "$(git -C "$1" rev-parse HEAD)" = 975316f40fa35190800c810527eeeeba42f09310
port=${PORT:-43801}
mkdir "$2"
for server in next upwind; do
  (
    mkdir "$2/$server"
    cp -R "$fixture"/{app,middleware.ts,injected,fixtures/inject/next.config.ts} "$2/$server/"
    cp "$root"/benchmarks/build-comparison/overlays/upwind/core/{package.json,pnpm-workspace.yaml,pnpm-lock.yaml} "$2/$server/"
    cd "$2/$server"
    export NEXT_TELEMETRY_DISABLED=1 UPWIND_TELEMETRY_DISABLED=1 CI=1
    pnpm add -DE typescript@6.0.3 @types/node@24.19.5 @types/react@19.3.4 > ../"$server.install" 2>&1
    pnpm exec "$server" build > ../"$server.build" 2>&1
    cmd=start
    if [[ $server == upwind ]]; then cmd=preview; fi
    setsid pnpm exec "$server" "$cmd" --port "$port" > ../"$server.log" 2>&1 &
    pid=$!
    trap 'kill -- -"$pid" 2>/dev/null || true' EXIT
    for try in {1..180}; do
      kill -0 "$pid"
      if (echo >/dev/tcp/127.0.0.1/"$port") 2>/dev/null; then break; fi
      sleep 1
    done
    for attempt in {1..5}; do
      for route in node edge; do
        curl -sS --max-time 30 -o "../$server.$attempt.$route" -w "$server $attempt /$route %{http_code} " "http://127.0.0.1:$port/$route"
        jq -c '{instrumentation, injected}' "../$server.$attempt.$route"
      done
    done
    kill -- -"$pid"
    wait "$pid" || true
    trap - EXIT
  )
done
