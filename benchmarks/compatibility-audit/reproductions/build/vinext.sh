#!/usr/bin/env bash
# Diagnostic only. Leave data-cache=kv enabled and change just the prerender option.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
cd "$here/../../../build-comparison"
out="${1:?give an empty absolute directory outside the repository}"
[[ "$out" = /* && ! -e "$out" ]]
mkdir -p "$out"
node src/prepare.ts --work-dir "$out/apps" --fixtures cache-components --targets vinext
config="$out/apps/cache-components/vinext/vite.config.ts"
sed -i "/^    vinext({$/a\      prerender: { routes: '*' }," "$config"
grep -F "prerender: { routes: '*' }" "$config"
node src/bench.ts --work-dir "$out/apps" --fixtures cache-components --targets vinext --preflight-only --out "$out/result"
python3 "$here/inspect.py" "$out/apps" > "$out/result/rendered.json"
