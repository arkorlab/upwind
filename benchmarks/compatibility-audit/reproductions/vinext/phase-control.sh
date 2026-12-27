#!/usr/bin/env bash
# Diagnostic copies of upstream routes. Run with Node 24 in a new external directory.
set -euo pipefail
upstream=$(realpath "$1")
audit=$(cd "$(dirname "$0")" && pwd)
root=$PWD
test "$(git -C "$upstream" rev-parse HEAD)" = 975316f40fa35190800c810527eeeeba42f09310
src="$upstream/test/e2e/app-dir/cache-components"
if [[ ! -d node_modules ]]; then
  test ! -e package.json && test ! -e pnpm-workspace.yaml || exit 1
  node --input-type=module - "$audit/../../../../tools/deploy-tests/adapters/vinext/package.json" <<'JS'
import {readFileSync,writeFileSync} from 'node:fs'
const p=JSON.parse(readFileSync(process.argv[2]));
p.packageManager='pnpm@12.9.1';
p.dependencies={next:'16.5.3'};
Object.assign(p.devDependencies,{'@types/react':'19.2.18','@types/node':'20.17.7',typescript:'6.0.2'});
writeFileSync('package.json',JSON.stringify(p));
writeFileSync('pnpm-workspace.yaml','strictDepBuilds: false\n')
JS
  pnpm install --no-frozen-lockfile --prod=false
fi
node - "$audit/../../../../tools/deploy-tests/adapters/vinext/package.json" <<'JS'
const pinned=require(process.argv[2]).devDependencies;
for(const [name,version] of Object.entries({...pinned,next:'16.5.3',typescript:'6.0.2','@types/node':'20.17.7','@types/react':'19.2.18'})){
  if(require('./node_modules/'+name+'/package.json').version!==version)throw new Error('unexpected dependency: '+name);
}
JS
vars=(env -i "HOME=$HOME" "PATH=$PATH" CI=1 NEXT_TELEMETRY_DISABLED=1 WRANGLER_SEND_METRICS=false CLOUDFLARE_CF_FETCH_ENABLED=false NEXT_DEPLOYMENT_ID=independent-audit RAYON_NUM_THREADS=2 UV_THREADPOOL_SIZE=2)
for mode in next data-cache static-assets; do
  cd "$root"
  mkdir "$mode"
  cd "$mode"
  cp -al ../node_modules .
  cp ../package.json "$src"/{middleware.ts,my-adapter.mjs,next.config.js} .
  mkdir -p app/{cases,routes}
  cp -r "$src"/app/{layout.tsx,getSentinelValue.tsx,client-utils.ts,random,date,connection,search,cookies,node-crypto,web-crypto} app/
  cp -r "$src"/app/cases/{static,static_async,microtask,microtask_deep_tree,task,full_cached,io_cached,io_mixed,use_cache_cached,use_cache_mixed,dynamic_api_cookies,dynamic_api_headers,dynamic_api_no_store,dynamic_api_search_params_server} app/cases/
  if [[ ${PHASE_REDUCED:-0} != 1 ]]; then
    cp -r "$src"/app/cases/microtask_next_tick_immediate app/cases/
  fi
  cp -r "$src"/app/routes/{static-string-sync,static-string-async,microtask,io-cached,io-mixed,use_cache-cached,use_cache-mixed,dynamic-url} app/routes/
  if [[ "$mode" == next ]]; then
    "${vars[@]}" node_modules/.bin/next build >build.log 2>&1 || { echo "$mode failed"; continue; }
  else
    build=("${vars[@]}" __NEXT_TEST_MODE=e2e VINEXT_NEXT_DEPLOY_CACHE_CONTROL=1)
    "${build[@]}" node_modules/.bin/vinext init --platform=cloudflare --cdn-cache="$mode" --data-cache=kv --image-optimization=cloudflare-images --no-install --skip-check --skip-css-modules --force >init.log 2>&1
    node -e 'const p=require("./package.json");p.devDependencies.cf="1.3.0";require("node:fs").writeFileSync("package.json",JSON.stringify(p))'
    "${build[@]}" node_modules/.bin/vite build >build.log 2>&1 || { echo "$mode failed"; continue; }
    node -e 'const p=require("./package.json");delete p.type;require("node:fs").writeFileSync("package.json",JSON.stringify(p))'
    mv vite.config.ts vite.config.mts
    node --input-type=module - "$audit/../../../../tools/deploy-tests/src/account/local.ts" <<'JS'
const { configurePreview } = await import(process.argv[2]);
configurePreview('vinext',process.cwd(),[{name:'NEXT_PRIVATE_LOCAL_DEV',value:'1'}]);
JS
  fi
  echo "$mode built"
done
