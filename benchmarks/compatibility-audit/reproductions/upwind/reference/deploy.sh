#!/usr/bin/env bash
# Reference deployment for the audit: the application under `next build && next start`, driven by the
# deploy-mode suite through the same three hooks. No adapter. Prints the URL alone on stdout.
set -euo pipefail
export NEXT_PRIVATE_TEST_MODE=e2e
export NEXT_DEPLOYMENT_ID="${NEXT_DEPLOYMENT_ID:-dpl_reference$(date +%s%N)}"
case "${JEST_SUITE_NAME:-}" in
  *test/e2e/app-dir/next-config-ts-native-ts/* | *test/e2e/app-dir/next-config-ts-native-mts/*)
    export __NEXT_NODE_NATIVE_TS_LOADER_ENABLED=true ;;
esac
export COREPACK_ENABLE_STRICT=0 COREPACK_DEFAULT_TO_LATEST=0
pnpm install --no-frozen-lockfile --prod=false >&2
PATH="$PWD/node_modules/.bin:$PATH" pnpm --config.enable-pre-post-scripts=true run build 2>&1 | tee .ref-build-output.log >&2
dist=.next; [ -f .next/BUILD_ID ] || dist=$(find . -name BUILD_ID -path "*/.next/*" -not -path "*/node_modules/*" | head -1 | xargs -r dirname)
{ echo "BUILD_ID: $(cat "$dist/BUILD_ID")"; echo "DEPLOYMENT_ID: ${NEXT_DEPLOYMENT_ID}"; echo "NEXT_SUPPORTS_IMMUTABLE_ASSETS: 0"; cat .ref-build-output.log; } > .adapter-build.log
port=$(node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")
setsid env PATH="$PWD/node_modules/.bin:$PATH" next start -p "$port" >.adapter-runtime.log 2>&1 </dev/null &
echo $! > .ref-pid
for i in $(seq 1 120); do
  if grep -q "Ready in" .adapter-runtime.log 2>/dev/null; then break; fi
  sleep 0.5
done
grep -q "Ready in" .adapter-runtime.log || { cat .adapter-runtime.log >&2; exit 1; }
printf 'http://localhost:%s\n' "$port"
