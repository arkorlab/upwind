#!/usr/bin/env bash
# Diagnostic. Preserve all Worker bindings and use the fixture's default Next.js options.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
cd "$here/../../../build-comparison"
out="${1:?give an empty absolute directory outside the repository}"
[[ "$out" = /* && ! -e "$out" ]]
mkdir -p "$out"
node src/prepare.ts --work-dir "$out/apps" --fixtures cache-components --targets opennext
cp fixtures/cache-components/next.config.mjs "$out/apps/cache-components/opennext/next.config.mjs"
node src/bench.ts --work-dir "$out/apps" --fixtures cache-components --targets opennext --preflight-only --out "$out/result"
python3 "$here/inspect.py" "$out/apps" > "$out/result/rendered.json"
