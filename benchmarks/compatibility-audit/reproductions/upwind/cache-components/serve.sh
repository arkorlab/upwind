#!/bin/bash
# serve.sh <next|upwind|opennext|vinext> <built app directory> <host> <log> -- <command>
#
# Starts one built app the way benchmarks/build-comparison does, from clean runtime state, runs the
# command with $BASE and $SERVER_STARTED_MS set, and stops the server. Shared by the reproductions in
# ../../opennext/cache-components and ../../vinext/cache-components.
#   NO_WARM=1  return as soon as the port is open, so that the command's first request is the first one
#
#   ./serve.sh next /work/cache-components/next 127.0.0.1 /work/serve.log -- bash -c 'node revalidate.mjs $BASE'
target=$1 app=$2 host=$3 log=$4
shift 5
export PATH=$app/node_modules/.bin:$PATH CI=1 NO_COLOR=1 FORCE_COLOR=0 WRANGLER_SEND_METRICS=false DO_NOT_TRACK=1 CLOUDFLARE_CF_FETCH_ENABLED=false
free() { node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
port=$(free) inspector=$(free)
case $target in
  next) set -- next start --port "$port" --hostname 127.0.0.1 -- "$@" ;;
  upwind) set -- upwind preview --port "$port" -- "$@" ;;
  opennext) rm -rf "$app/.wrangler/state"; set -- opennextjs-cloudflare preview --ip 127.0.0.1 --port "$port" --inspector-port "$inspector" -- "$@" ;;
  vinext) rm -rf "$app/.cloudflare/state"; set -- vite preview --host 127.0.0.1 --port "$port" --strictPort -- "$@" ;;
  *) echo "unknown target $target" >&2; exit 2 ;;
esac
server=()
while [ "$1" != -- ]; do server+=("$1"); shift; done
shift
export BASE=http://$host:$port SERVER_STARTED_MS
SERVER_STARTED_MS=$(date +%s%3N)
(cd "$app" && exec setsid "${server[@]}") > "$log" 2>&1 &
pid=$!
for _ in $(seq 1 300); do
  if [ "$target" = upwind ] && ! grep -q '^upwind: serving' "$log"; then sleep 0.2; continue; fi
  if [ -n "$NO_WARM" ]; then (exec 3<> "/dev/tcp/127.0.0.1/$port") 2> /dev/null && break
  elif [ "$(curl -s --noproxy '*' -m 20 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/")" = 200 ]; then break; fi
  sleep 0.2
done
"$@"
code=$?
# OpenNext's preview starts Wrangler in a process group of its own, so the session is what is stopped.
pkill -TERM -s "$pid"; sleep 1; pkill -KILL -s "$pid"
exit $code
