#!/usr/bin/env bash
# run.sh <application> <setup>: build one of the applications beside this file, serve it, request paths.txt.
#   setup: next | cloudflare | cloudflare-prerender | response-store | node | node-prerender
#   PROJECT=apps/web builds that directory of the application instead of its root.
# The application is copied to a new temporary directory; nothing is deployed and no account is asked.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
app=$1 setup=$2 port=${PORT:-8787}
work=$(mktemp -d "${TMPDIR:-/tmp}/vinext-repro-XXXXXX")
cp -r "$here/$app/." "$work"
cd "$work/${PROJECT:-.}"
[ "$app" = behaviour ] && mkdir -p public && base64 -d > public/test.png <<< 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
cat > package.json <<'JSON'
{ "private": true,
  "scripts": { "build": "next build" },
  "dependencies": { "next": "16.5.3", "react": "19.3.1", "react-dom": "19.3.1" },
  "devDependencies": { "@types/node": "26.1.0", "@types/react": "19.2.2", "@types/react-dom": "19.2.1", "typescript": "6.0.3",
    "@cloudflare/vite-plugin": "2.2.3", "@vinext/cloudflare": "1.5.1", "@vitejs/plugin-react": "6.4.0", "@vitejs/plugin-rsc": "0.5.41",
    "cf": "1.3.0", "react-server-dom-webpack": "19.3.1", "vinext": "1.4.9", "vite": "8.4.5" } }
JSON
export CI=1 NEXT_TELEMETRY_DISABLED=1 WRANGLER_SEND_METRICS=false CLOUDFLARE_CF_FETCH_ENABLED=false VINEXT_NEXT_DEPLOY_CACHE_CONTROL=1
pnpm install --ignore-workspace --no-frozen-lockfile --config.strict-peer-dependencies=false > install.log 2>&1 || [ -d node_modules/next ]
if [ "$setup" = next ]; then
  pnpm exec next build > build.log 2>&1 || { tail -n 25 build.log; exit 1; }
  serve=(node_modules/.bin/next start -H 127.0.0.1 -p "$port")
else
  case $setup in
    node*) flags=(--platform=node) serve=(node_modules/.bin/vinext start --hostname 127.0.0.1 --port "$port") ;;
    response-store) flags=(--platform=cloudflare --cdn-cache=response-store --response-store-mode=self-contained --data-cache=none --image-optimization=cloudflare-images) ;;
    *) flags=(--platform=cloudflare --cdn-cache=data-cache --data-cache=kv --image-optimization=cloudflare-images) ;;
  esac
  [[ $setup == *prerender ]] && flags+=(--prerender) || flags+=(--no-prerender)
  [ "$setup" = node ] || [ "$setup" = node-prerender ] || serve=(node_modules/.bin/vite preview --host 127.0.0.1 --port "$port" --strictPort)
  pnpm exec vinext init "${flags[@]}" --no-install --skip-check --skip-css-modules --force > init.log 2>&1 || { tail -n 25 init.log; exit 1; }
  [ "$setup" = response-store ] && pnpm install --ignore-workspace --no-frozen-lockfile >> install.log 2>&1
  pnpm exec vite build > build.log 2>&1 || { grep -v INEFFECTIVE build.log | grep -A12 'error during build' || tail -n 25 build.log; exit 1; }
fi
"${serve[@]}" > server.log 2>&1 &
server=$!
trap 'kill $server 2> /dev/null || true' EXIT
for _ in $(seq 100); do curl -s -o /dev/null "http://127.0.0.1:$port/" && break; sleep 0.3; done
echo "== $app on $setup ($work)"
while read -r url; do
  curl -s -o body -w "%{http_code} %{content_type}  $url\n" "http://127.0.0.1:$port$url"
  case $url in /metadata) grep -o '<meta [^>]*\(determiner\|verification\)[^>]*>' body || echo '  (no such tags)' ;; /_next/image*) ;; *) [ "$(wc -c < body)" -lt 200 ] && sed 's/^/  /' body && echo ;; esac
done < "$work/paths.txt"
if [ -f "$here/$app/check.cjs" ]; then node "$here/$app/check.cjs" "http://127.0.0.1:$port"; fi
if [ "$app" = behaviour ]; then
  curl -s -o /dev/null -c jar "http://127.0.0.1:$port/api/preview?set"
  # The cookies are `Secure`, so curl would not send them back over http by itself.
  sent=$(awk -F'\t' '/__(prerender_bypass|next_preview_data)/ { printf "%s=%s; ", $6, $7 }' jar)
  echo "preview mode, asked again with its cookies: $(curl -s -H "Cookie: $sent" "http://127.0.0.1:$port/api/preview")"
fi
grep -iE 'error|disallowed|unsupported' server.log | sort | uniq -c | sort -rn | head -n 5 || true
