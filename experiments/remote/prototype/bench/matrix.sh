#!/usr/bin/env bash
# The lab's runs, one after the other: two at a time would measure each other. A run whose result is
# there already is skipped, so an interrupted matrix goes on where it stopped.
set -uo pipefail
cd "$(dirname "$0")/.."
out=${1:-results/lab}
mkdir -p "$out"
one() { # name, link, options
  local name=$1 link=$2; shift 2
  [ -f "$out/$name.json" ] && return
  timeout 900 bench/lab-hmr.sh $link --out "$out/$name.json" "$@" >"$out/$name.log" 2>&1 || echo "$name failed"
  [ -f "$out/$name.json" ] && rm "$out/$name.log"
}
sweep=css,client-text,server-text,server-action
one all-local "0 0 0 0" --target local
for target in prototype mutagen remote-first; do
  one "all-$target-20" "20 0 0 0" --target $target
done
for rtt in 0 10 20 30 50 80 100 150 200; do
  one "rtt-prototype-$rtt" "$rtt 0 0 0" --target prototype --scenarios $sweep --samples 50
done
for target in mutagen remote-first; do
  for rtt in 0 10 20 50 100 200; do
    one "rtt-$target-$rtt" "$rtt 0 0 0" --target $target --scenarios $sweep --samples 50
  done
done
for mbps in 10 50 100; do
  one "bandwidth-prototype-$mbps" "20 $mbps 0 0" --target prototype --scenarios $sweep --samples 50
done
one loss-prototype-0.1 "20 100 0.1 0" --target prototype --scenarios $sweep --samples 100
one loss-prototype-1 "20 100 1 0" --target prototype --scenarios $sweep --samples 100
one jitter-prototype-5 "20 100 0 5" --target prototype --scenarios $sweep --samples 50
one settle-0-prototype-20 "20 0 0 0" --target prototype --scenarios $sweep --samples 50 --settle 0
echo done
