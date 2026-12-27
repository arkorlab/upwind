#!/usr/bin/env bash
# bench/hmr.ts inside the lab. The dev server gets processors 0 and 1 and the browser gets 2 and 3,
# whichever side the server is on, so local and remote compile on the same hardware.
#
#   bench/lab-hmr.sh <rtt ms> <Mbit/s> <loss %> <jitter ms> --target prototype [options of hmr.ts]
set -euo pipefail
cd "$(dirname "$0")/.."
work=${UR_LAB:-/tmp/ur-lab}
link="$1 $2 $3 $4"; shift 4
bench/lab.sh net $link
taskset -cp 0,1 "$(cat "$work/sshd.pid")" >/dev/null
export UR_LOCAL_INSTALL="pnpm install --frozen-lockfile --offline --store-dir ${UR_STORE:-/srv/store}"
export NEXT_TELEMETRY_DISABLED=1
exec ip netns exec ur-local taskset -c 2,3 node bench/hmr.ts --local-prefix 'taskset -c 0,1' \
  --ssh-config "$work/ssh_config" --mutagen "${UR_MUTAGEN:-/opt/mutagen/mutagen}" \
  --link "emulated rtt_ms=${link%% *} mbps_loss_jitter=${link#* }" "$@"
