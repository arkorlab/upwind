#!/usr/bin/env bash
# The worktree harness of ../workloads in the lab, for a small machine that borrows another like it.
# Processors 2 and 3 are the developer's: the browser, the harness, and local dev servers. Processors
# 0 and 1 are the remote machine's.
#
#   bench/lab-worktrees.sh <local|remote> <rtt ms> <out directory> --app <dir> [options of its run.ts]
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
work=${UR_LAB:-/tmp/ur-lab}
harness=${UR_WORKLOADS:-$here/../workloads}
server=$1 rtt=$2 out=$3; shift 3
"$here/bench/lab.sh" net "$rtt" 0 0 0
taskset -cp 0,1 "$(cat "$work/sshd.pid")" >/dev/null
mkdir -p "$(dirname "$out")"
export NEXT_TELEMETRY_DISABLED=1
command=()
if [ "$server" = remote ]; then
  command=(--server-command "$(command -v node) $here/src/cli.ts dev {dir} --port {port} --host lab --ssh-config $work/ssh_config --stop-on-exit --include .env.local --env WORKLOAD_SEED_CACHE")
  ip netns exec ur-remote node "$harness/src/resources.ts" --match 'next-server|next/dist/bin/next|agent/[0-9a-f]+/agent\.ts|pool_entry' >"$out.remote.jsonl" 2>"$out.remote.log" &
  sampler=$!
  trap 'kill $sampler 2>/dev/null || true' EXIT
fi
ip netns exec ur-local taskset -c 2,3 node "$harness/src/run.ts" --out "$out" --label "$server, 2 vCPU a side, emulated rtt $rtt ms" "${command[@]}" "$@"
