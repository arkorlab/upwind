#!/bin/bash
# app.sh <next|main|version on npm>: an application with 13 MiB of server code in /tmp/app-<it>, and what builds it
set -euo pipefail
version=$1
app=/tmp/app-$version
node benchmarks/large-app/src/generate.ts "$app" --routes 36 --handlers 4 --pages 20 --route-modules 4 \
  --shared-modules 0 --shared-per-route 0 --client-modules 0 --shared-client-modules 0 --module-kib 130 --density dense
cd "$app"
own='' overrides=''
case $version in
  next) ;;
  main)
    from="$RUNNER_TEMP/tarballs"
    number=$(basename "$from"/upwind-[0-9]*.tgz .tgz) number=${number#upwind-}
    own=",\"upwind\":\"file:$from/upwind-$number.tgz\",\"@stayingupwind/adapter\":\"file:$from/stayingupwind-adapter-$number.tgz\""
    overrides="overrides:
  upwind: 'file:$from/upwind-$number.tgz'
  '@stayingupwind/adapter': 'file:$from/stayingupwind-adapter-$number.tgz'
  '@stayingupwind/core': 'file:$from/stayingupwind-core-$number.tgz'
  '@stayingupwind/runtime': 'file:$from/stayingupwind-runtime-$number.tgz'";;
  *) own=",\"upwind\":\"$version\",\"@stayingupwind/adapter\":\"$version\"";;
esac
printf '{"private":true,"type":"module","packageManager":"pnpm@12.18.0","dependencies":{"next":"16.5.3","react":"19.3.1","react-dom":"19.3.1"%s}}\n' "$own" > package.json
printf 'packages: []\nminimumReleaseAge: 0\nallowBuilds: { esbuild: true, workerd: false, sharp: false }\n%s\n' "$overrides" > pnpm-workspace.yaml
pnpm install --no-frozen-lockfile 2>&1 | tail -3
[ "$version" = next ] || node -p "'adapter ' + require('./node_modules/@stayingupwind/adapter/package.json').version"
