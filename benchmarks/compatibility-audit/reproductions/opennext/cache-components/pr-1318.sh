#!/bin/bash
# pr-1318.sh <prepared OpenNext app> <output directory>
#
# DIAGNOSIS ONLY, not a result of any release: the same app, the same Wrangler and the same requests,
# with @opennextjs/cloudflare built from the open pull request 1318 ("Cache Components") instead of
# 1.21.2 from npm. It says whether what 1.21.2 lacks is what that pull request adds. The pull request
# is based on 1.20.20, so it differs from 1.21.2 in more than its own commits.
set -e
src=$(realpath "$1") out=$(realpath -m "$2")
tools=$(dirname "$(realpath "$0")")/../../upwind/cache-components
mkdir -p "$out"
git clone --quiet --filter=blob:none --no-checkout https://github.com/opennextjs/opennextjs-cloudflare "$out/repo"
git -C "$out/repo" fetch --quiet origin 2ebf10d8f201ee953884d406b53cd51e0ede8be4
git -C "$out/repo" checkout --quiet FETCH_HEAD
(cd "$out/repo" && corepack pnpm@10.33.0 install --filter @opennextjs/cloudflare --frozen-lockfile &&
  cd packages/cloudflare && ${LOCK:+flock "$LOCK"} ./node_modules/.bin/tsc && corepack pnpm@10.33.0 pack --pack-destination "$out") > "$out/pack.log" 2>&1
app=$out/app
mkdir -p "$app"
tar -C "$src" --exclude=./node_modules --exclude=./.next --exclude=./.open-next --exclude=./.wrangler --exclude=./.build-comparison-upload --exclude=./pnpm-lock.yaml -cf - . | tar -C "$app" -xf -
sed -i "s#\"@opennextjs/cloudflare\": \"[^\"]*\"#\"@opennextjs/cloudflare\": \"file:$(echo "$out"/opennextjs-cloudflare-*.tgz)\"#" "$app/package.json"
(cd "$app" && pnpm install --no-frozen-lockfile > "$out/install.log" 2>&1 &&
  PATH=$app/node_modules/.bin:$PATH CI=1 WRANGLER_SEND_METRICS=false ${LOCK:+flock "$LOCK"} opennextjs-cloudflare build > "$out/build.log" 2>&1)
for run in 1 2 3 4 5; do
  "$tools/serve.sh" opennext "$app" 127.0.0.1 "$out/$run.serve.log" -- \
    bash -c "node '$tools/revalidate.mjs' \$BASE --trials 1 --deadline 20000 --label 'pr-1318 $run'" | grep summary
done
