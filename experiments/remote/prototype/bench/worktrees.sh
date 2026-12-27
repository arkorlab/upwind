#!/usr/bin/env bash
# Every comparison of several worktrees, or of a larger application, in results/worktrees. The apps
# are ../workloads' own: `generate.ts <apps>/<size> --size <size>`. A result that is there is kept.
set -uo pipefail
cd "$(dirname "$0")/.."
apps=${1:-/srv/apps}
raw=${2:-/tmp/ur-worktrees}
mkdir -p "$raw"
both() { # name, size, options
  local name=$1 size=$2; shift 2
  for server in local remote; do
    [ -f "$raw/$name-$server/run.json" ] && continue
    timeout 900 bench/lab-worktrees.sh $server 10 "$raw/$name-$server" --app "$apps/$size" "$@" >"$raw/$name-$server.log" 2>&1 || echo "$name-$server failed"
    # What a run that was cut short left on the remote side would be counted in the next one.
    pkill -u remote -f 'agent/[0-9a-f]+/agent.ts' && sleep 3
  done
}
for size in medium large xlarge; do both "one-$size" $size --scenario edits --edits 25 --kinds css,client-text,server-text,shared-util,layout,multi-file; done
for count in 1 2 5 10; do both "simultaneous-medium-$count" medium --scenario simultaneous --worktrees $count --edits 10; done
both simultaneous-large-5 large --scenario simultaneous --worktrees 5 --edits 10
both idle-medium-10 medium --scenario idle --worktrees 10 --edits 10
both bursts-medium-5 medium --scenario bursts --worktrees 5 --edits 15
both isolation-medium-5 medium --scenario isolation --worktrees 5 --edits 5
both mixed-medium-1 medium --scenario mixed --worktrees 1 --edits 10 --background build,typecheck
both new-agent-large large --scenario new-agent --worktrees 1 --edits 5
echo done
