#!/bin/bash
# build.sh <kept|none|first> <round> <cpus>: one build of each application, the version that goes first another in each round
set -uo pipefail
what=$1 round=$2 cpus=$3 failed=0
versions=(next 0.10.0 main)
for i in 0 1 2; do
  version=${versions[$(((i + round) % 3))]}
  cd "/tmp/app-$version" || exit 1
  [ "$what" = none ] && rm -rf .next
  command=node_modules/.bin/upwind; [ "$version" = next ] && command=node_modules/.bin/next
  found=$(du -sm .next/cache 2> /dev/null | cut -f1)
  TIMEFORMAT='wall=%R user=%U sys=%S'
  { time taskset -c "0-$((cpus - 1))" "$command" build > /tmp/build.log 2>&1; } 2> /tmp/time.txt
  code=$?
  [ "$code" = 0 ] || { failed=1; tail -40 /tmp/build.log; }
  echo "TRIAL version=$version what=$what round=$round cpus=$cpus code=$code $(tail -n 1 /tmp/time.txt) found=${found:-0} left=$(du -sm .next/cache | cut -f1)"
done
exit "$failed"
