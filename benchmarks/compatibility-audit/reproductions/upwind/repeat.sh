#!/usr/bin/env bash
# Use the output of instrumentation.sh. Start a fresh server for every sequence.
set -euo pipefail
echo "trial,first,server,sequence,path,http,instrumentation,injected"
port=${PORT:-43802}
export NEXT_TELEMETRY_DISABLED=1 UPWIND_TELEMETRY_DISABLED=1 CI=1
for trial in {1..5}; do
  for first in node edge; do
    second=edge
    if [[ $first == edge ]]; then second=node; fi
    for server in next upwind; do
      (
        cd "$1/$server"
        cmd=start
        if [[ $server == upwind ]]; then cmd=preview; fi
        setsid pnpm exec "$server" "$cmd" --port "$port" > "../$server-$trial-$first.log" 2>&1 &
        pid=$!
        trap 'kill -- -"$pid" 2>/dev/null || true' EXIT
        for try in {1..120}; do
          kill -0 "$pid"
          if (echo >/dev/tcp/127.0.0.1/"$port") 2>/dev/null; then break; fi
          sleep 1
        done
        n=0
        for path in "$first" "$second" "$first" "$second"; do
          n=$((n+1))
          url="http://127.0.0.1:$port/$path"
          file="../$server-$trial-$first-$n.json"
          curl -sS --max-time 30 "$url" -o "$file" -w "$trial,$first,$server,$n,$path,%{http_code},"
          jq -r '.instrumentation + "," + (.injected|join("|"))' "$file"
        done
        kill -- -"$pid"
        wait "$pid" || true
        trap - EXIT
      )
    done
  done
done
