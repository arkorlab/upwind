#!/usr/bin/env bash
# Deploy hook for Next.js's own deploy-mode test suite (`NEXT_TEST_DEPLOY_SCRIPT_PATH`).
#
# The suite's harness runs this with the working directory set to an isolated copy of the test
# application. It builds that application through this adapter and has it served — by a host, over the
# host's public API; on a Cloudflare account, by this adapter or by another one to compare it with
# (`ADAPTER_TEST_ADAPTER`); or on this machine on Cloudflare's runtime or on Node.js's, by this
# adapter or, on Cloudflare's, by another one
# (`ADAPTER_TEST_TARGET`, `src/target.ts`) — and prints the URL it is served on: the only thing
# allowed on standard output.
set -euo pipefail

# Where everything is, from this script's own place rather than from one another.
tool_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Where the application is served: a host (the default), a Cloudflare account, or this machine —
# Cloudflare's runtime, by a local stack on workerd, or Node.js's, by the native server `upwind start`
# runs; or Cloudflare's as OpenNext or vinext previews its own build there; or Node.js's by `next
# start`, with no adapter at all.
target="${ADAPTER_TEST_TARGET:-host}"
case "$target" in
  host | account | cloudflare | node | opennext | vinext | next) ;;
  *)
    echo 'ADAPTER_TEST_TARGET must be host, account, cloudflare, node, opennext, vinext or next when set' >&2
    exit 1
    ;;
esac

# Whether another adapter than this one builds and serves the application: with the application's
# packages it installs its own, and has a build of its own around it (`src/account/`), so what is this
# adapter's below is not run for it.
own_build=1
case "$target" in
  opennext | vinext | next) own_build=0 ;;
  account) if [ "${ADAPTER_TEST_ADAPTER:-}" != upwind ]; then own_build=0; fi ;;
esac

# How far this got, for any run but a host's to tell a build an adapter does not take from a
# deployment that failed, and the bundle this adapter's build left, which says whether it split the
# application (`src/account/record.ts`). This adapter's own is asked the same as the others.
stage=build
if [ "$target" != host ]; then
  trap 'node "${tool_dir}/src/account/record.ts" "$stage" "${bundle_file:-}" || true' EXIT
fi

# The runtime cache a build for a host is given (`ADAPTER_TEST_CACHE`): none, the adapter alone as a
# release gives it to a project (`none`, the default); or the cache as a host serves it from behind
# an edge of its own (`hosted`), whose Functions learn where the scope stands from that edge alone.
# The targets on this machine serve a cache of their own, or none, and take no other.
cache="${ADAPTER_TEST_CACHE:-none}"
case "$cache" in
  none) ;;
  hosted)
    if [ "$target" != host ]; then
      echo 'ADAPTER_TEST_CACHE=hosted is for a host; the targets on this machine serve their own' >&2
      exit 1
    fi
    ;;
  *)
    echo 'ADAPTER_TEST_CACHE must be none or hosted when set' >&2
    exit 1
    ;;
esac

# Select only the install step. The harness's build and its appended pnpm post-build stay unchanged.
install_manager="${ADAPTER_TEST_INSTALL_MANAGER-pnpm}"
case "$install_manager" in
  npm | pnpm) ;;
  *)
    echo 'ADAPTER_TEST_INSTALL_MANAGER must be npm or pnpm when set' >&2
    exit 1
    ;;
esac

# The suite's own variables (`createNext({ env })`): what the harness handed this hook beyond its own
# environment, read before anything below sets a variable of its own (`src/suite-env.ts`). The harness
# is this script's parent; a caller that starts the hook through something else names it.
ADAPTER_TEST_SUITE_ENV="$(node "${tool_dir}/src/read-suite-env.ts" "${ADAPTER_TEST_HARNESS_PID:-$PPID}")"
export ADAPTER_TEST_SUITE_ENV

# When the suite's hook began, for the deployment to end its waits where the hook's timeout would cut it
# off (`src/hook.ts`): the build below spends the same time.
export ADAPTER_TEST_HOOK_STARTED_MS="${ADAPTER_TEST_HOOK_STARTED_MS:-$(node -p 'Date.now()')}"

# The Node.js the application is built and served under, where the run names one other than the
# harness's (`ADAPTER_TEST_NODE_DIR`, a directory holding `node`): first on the `PATH` of everything
# below, the server this starts included. A build and the server that loads it then agree on it, as
# the adapter requires of a native Function. Only after the suite's variables are read above, which
# would otherwise take this `PATH` for one of the suite's and hand it to the application.
if [ -n "${ADAPTER_TEST_NODE_DIR:-}" ]; then
  if [ ! -x "${ADAPTER_TEST_NODE_DIR}/node" ]; then
    echo "ADAPTER_TEST_NODE_DIR holds no node: ${ADAPTER_TEST_NODE_DIR}" >&2
    exit 1
  fi
  export PATH="${ADAPTER_TEST_NODE_DIR}:${PATH}"
fi
echo "Node.js $(node --version) builds and serves the application" >&2

repo_root="$(cd "${tool_dir}/../.." && pwd)"
# The contract's own variable, and it names the adapter's repository: keep it working, since the
# workflow in Next.js's documentation sets it and people copy that workflow.
adapter_dir="${ADAPTER_DIR:-${repo_root}}"
core_dir="${adapter_dir}/packages/core"

# `dist` is the adapter as a release gives it to a project, which is what should be tested; `src` is
# what a working copy has before `pnpm build`, and failing over to it beats failing on a forgotten
# build step. An adapter named already is the one tested: this one's default export is configured with
# nothing, so its Functions answer every cache read a miss, and a host that plugs its own cache in
# (`createAdapter({ cacheHostModule })`) tests what it deploys by naming the adapter that does.
if [ -n "${NEXT_ADAPTER_PATH:-}" ]; then
  echo "the adapter named by NEXT_ADAPTER_PATH: ${NEXT_ADAPTER_PATH}" >&2
elif [ -f "${adapter_dir}/packages/adapter/dist/index.js" ]; then
  export NEXT_ADAPTER_PATH="${adapter_dir}/packages/adapter/dist/index.js"
else
  echo 'no built adapter; running it from source (pnpm --filter @stayingupwind/adapter build)' >&2
  export NEXT_ADAPTER_PATH="${adapter_dir}/packages/adapter/src/index.ts"
fi

# An id is 21 Base58 characters and the adapter refuses a deployment id that is not one, so mint it the
# way a host does rather than spell a literal here that would be rejected. Leaving it unset is not the
# same thing: the build would mint its own, and the assets would go out without the `?dpl=` the suite
# reads.
export NEXT_DEPLOYMENT_ID="${NEXT_DEPLOYMENT_ID:-$(
  # The directory travels in the environment and is turned into a URL there: a path interpolated into
  # this source would end the string it sits in the moment somebody's checkout has a quote in its name.
  # The prefix is read from the module core's `exports` names (`./bundle`): nothing that checks this
  # repository sees an import in a shell script, so one no package promises could go without a word.
  CORE_DIR="${core_dir}" node --input-type=module -e "
    import { pathToFileURL } from 'node:url';
    const core = pathToFileURL(process.env.CORE_DIR + '/');
    const { DEPLOYMENT_ID_PREFIX } = await import(new URL('src/bundle/index.ts', core).href);
    const { createId } = await import(new URL('src/util/id.ts', core).href);
    process.stdout.write(createId(DEPLOYMENT_ID_PREFIX));
  "
)}"

# What the suite's own deploy mode builds with (`--build-env NEXT_PRIVATE_TEST_MODE=e2e`): the config it
# writes turns this into `__NEXT_TEST_MODE`, which puts the hydration signal the browser waits for into
# the client. Without it every page the suite opens is waited on for ten seconds.
export NEXT_PRIVATE_TEST_MODE=e2e

# What a build for the target is told beside the adapter, through the environment its default export
# reads. For Cloudflare's runtime, on an account or on this machine, what `upwind deploy` builds with:
# the runtime cache's host in every Function — this checkout's own, as `upwind build` names it from its
# sources — the prefetch segments left out of them, for the prefetch Worker to serve, and the routes
# split across several where one would be over its size limit. For Node.js, the native target, which
# writes `.arkor/node/` instead of Workers. A host builds with the adapter alone, unless the run asks
# for the runtime cache a host serves behind its own edge (`ADAPTER_TEST_CACHE=hosted`): then its host
# goes into every Function without the beacon a standalone cache's Functions keep, so that where the
# scope stands is what the host's edge says, and the prefetch segments stay out of them for that edge
# to answer — as they are for a deployment the host builds itself.
#
# A host that takes a Function at less than the platform's 64 MiB names that size, in bytes
# (`ADAPTER_TEST_FUNCTION_LIMIT_BYTES`), and its build is told it: where it leaves page bodies to the
# hosted cache's storage, it leaves them out until every app Function fits the host's size rather
# than the platform's, or the host refuses the upload after the whole build. The adapter reads it only
# beside a cache host or where it splits routes by size, and a value that is not a size fails the
# build. For Cloudflare's runtime a run may name one as well, to have an application split that is far
# smaller than 64 MiB, as those of the suite are.
case "$target" in
  host)
    if [ -n "${ADAPTER_TEST_FUNCTION_LIMIT_BYTES:-}" ]; then
      export UPWIND_FUNCTION_LIMIT_BYTES="$ADAPTER_TEST_FUNCTION_LIMIT_BYTES"
    fi
    if [ "$cache" = hosted ]; then
      export UPWIND_CACHE_HOST_MODULE="${adapter_dir}/packages/cache/src/function/hosted.ts"
      export UPWIND_UNSHIPPED_OUTPUTS=prefetch-segments
      if [ ! -f "$UPWIND_CACHE_HOST_MODULE" ]; then
        echo "no runtime cache host at ${UPWIND_CACHE_HOST_MODULE}" >&2
        exit 1
      fi
    fi
    ;;
  account | cloudflare)
    export UPWIND_CACHE_HOST_MODULE="${adapter_dir}/packages/cache/src/function/host.ts"
    export UPWIND_UNSHIPPED_OUTPUTS=prefetch-segments
    export UPWIND_BUILD_SPLIT_ROUTING=1
    export UPWIND_BUILD_SPLIT_BY_SIZE=1
    if [ -n "${ADAPTER_TEST_FUNCTION_LIMIT_BYTES:-}" ]; then
      export UPWIND_FUNCTION_LIMIT_BYTES="$ADAPTER_TEST_FUNCTION_LIMIT_BYTES"
    fi
    if [ ! -f "$UPWIND_CACHE_HOST_MODULE" ]; then
      echo "no runtime cache host at ${UPWIND_CACHE_HOST_MODULE}" >&2
      exit 1
    fi
    ;;
  node)
    export UPWIND_BUILD_TARGET=node
    ;;
esac

# Everything below runs the application's own code — its install scripts, its build, its `post-build` —
# and none of it is ours. So it runs without this tool's configuration in the environment: the token
# that deploys the bundle has no business inside a fixture's `package.json` scripts, and a fixture that
# printed its environment would otherwise print it into the suite's log.
#
# This is a reduction, not a boundary: the deploy hook and the fixture's build run as the same user on
# the same machine, and a process can read what another process of its own user can. What it removes is
# the ordinary way a secret escapes — something dumping the environment it was handed.
#
# Corepack is told not to refuse: the workflow enables it, and in strict mode it refuses to run pnpm in
# an application whose `packageManager` names another — a fixture may pin npm, and the harness still
# appends `pnpm post-build` to its build. Nor to fetch: such an application pins no pnpm, and Corepack
# would otherwise run the newest there is rather than its last known good one — which the workflow
# makes the version Next.js's harness pins every other fixture to. pnpm 11 and 12 refuse the pin
# themselves (`ERR_PNPM_OTHER_PM_EXPECTED`; no spelling of `package-manager-strict` turns that off),
# where pnpm 10 leaves it alone. `handle-non-hoisted-swc-helpers`, which pins npm, failed on it.
fixture() {
  env -u ARKOR_API_URL -u ARKOR_API_TOKEN -u ARKOR_API_TOKEN_FILE -u ADAPTER_TEST_PROJECT_ID \
    -u ADAPTER_TEST_SETTLE_SECONDS -u ADAPTER_TEST_INSTALL_MANAGER -u ADAPTER_TEST_TARGET \
    -u ADAPTER_TEST_CACHE -u ADAPTER_TEST_FUNCTION_LIMIT_BYTES -u ADAPTER_TEST_ADAPTER \
    -u ADAPTER_TEST_RELAY_URL -u ADAPTER_TEST_RECORDS_DIR -u ADAPTER_TEST_UPWIND_DIR \
    COREPACK_ENABLE_STRICT=0 COREPACK_DEFAULT_TO_LATEST=0 "$@"
}

# Deploy mode makes the isolated copy with `skipInstall: true` (`test/lib/next-modes/next-deploy.ts`),
# so the application arrives without its dependencies and installing them is this script's job.
if [ "$own_build" = 1 ]; then
  case "$install_manager" in
    pnpm) fixture pnpm install --no-frozen-lockfile --prod=false >&2 ;;
    npm) fixture node "${tool_dir}/src/install-npm.ts" >&2 ;;
  esac
fi

# The harness writes the application's own build script and appends `&& pnpm post-build`
# (`test/lib/next-modes/base.ts`). Run its build through pnpm, including prebuild and postbuild:
# fixtures may prepare additional roots before Next.js reads their config. Explicitly enable
# lifecycle scripts even when the fixture's own pnpm settings turn them off. The build script
# still runs exactly what the harness wrote: a fixture's own command and its
# build arguments are not ours to replace with a plain `next build`, and the appended step is not
# ours to drop either — in deploy mode the harness writes a `post-build` of its own that prints the
# three markers, but a fixture that has one keeps it (`...pkgScripts` comes after), and that one may
# do real work.
#
# So both sets of markers can end up in the log. The harness's own gates
# `NEXT_SUPPORTS_IMMUTABLE_ASSETS` on `VERCEL_IMMUTABLE_STATIC_FILES_ENABLED`, which nothing here
# sets, and would say `0`; this adapter turns them on, so ours says `1`. It is read with
# `String.prototype.match` — the first match, not the last (`test/lib/next-modes/next-deploy.ts`,
# `parseIdsFromCliOuput`) — and `.adapter-build.log` below puts ours at the top, ahead of the build's
# own output. Checked against v16.3.6.
build_command="$(
  node -p "typeof JSON.parse(require('fs').readFileSync('package.json','utf8')).scripts?.build === 'string' ? 'pnpm --config.enable-pre-post-scripts=true run build' : 'next build'"
)"
echo "build command: ${build_command}" >&2

# The suites of a `next.config.ts` that Node.js loads itself are built the way Next.js's own CI builds
# them, and only they are: with that loader turned on and type transformation allowed
# (`.github/workflows/build_and_test.yml` sets `__NEXT_NODE_NATIVE_TS_LOADER_ENABLED=true` and
# `NODE_OPTIONS=--experimental-transform-types` for those directories alone). Their configs await at
# the top level on purpose — "this is to ensure that the test is running in Native TS mode" — which
# the loader every other build uses refuses, and the suites skip themselves only on a Node.js without
# TypeScript of its own. Which suite this is, `run-tests.js` names in `JEST_SUITE_NAME`.
case "${JEST_SUITE_NAME:-}" in
  *test/e2e/app-dir/next-config-ts-native-ts/* | *test/e2e/app-dir/next-config-ts-native-mts/*)
    export __NEXT_NODE_NATIVE_TS_LOADER_ENABLED=true
    if node -e "process.exit(process.allowedNodeEnvironmentFlags.has('--experimental-transform-types') ? 0 : 1)"; then
      export NODE_OPTIONS="${NODE_OPTIONS:+${NODE_OPTIONS} }--experimental-transform-types"
    fi
    echo 'a suite of a next.config Node.js loads itself: built with that loader, as Next.js builds it' >&2
    ;;
  # This fixture configures a cache handler of its own unless `VERCEL` is set at build
  # (`next.config.js`), and that handler keeps nothing: `get` answers `null`, and `set` stores no
  # value. The case it runs when deployed expects its values to stay cached, as they do on Vercel,
  # where no handler is configured and the deployment's own cache keeps them. Built with `VERCEL=1`,
  # the application leaves its cache to the deployment here as well, which is what the case tests.
  # Next.js 16.4.3 reads `VERCEL` elsewhere only to choose Open Graph's fallback `metadataBase`
  # (`resolve-opengraph.js`) and to upload traces (`trace-uploader.js`); this fixture uses neither. The
  # build alone is given it: the deployment's environment is the fixture's and the suite's.
  #
  # use-cache-streaming-revalidation (Next.js 16.5) is the same: off Vercel its next.config.ts names
  # a remote handler of its own, a Map in the memory of the process that reads it. Its cases wait
  # 11 and then 8 seconds between requests and expect the value the first request left behind, stale
  # and then regenerated behind a response. Where the Function runs in many isolates, a request after
  # such a wait reaches another one, which holds nothing. Built with VERCEL=1, use cache: remote is
  # the cache of the deployment itself, shared by every isolate as on Vercel, and kept stale until
  # its expire as there. Next.js 16.5.3 reads VERCEL nowhere else this fixture reaches.
  #
  # Not for `next start`, which is one process: the fixture names that handler for it, since the cache
  # Next.js has there drops a stale entry, and says so (`next.config.ts`). Two of its cases failed on
  # `next start` with VERCEL=1, and so counted for no adapter.
  *test/e2e/app-dir/non-ascii-cache-item-name/* | *test/e2e/app-dir/use-cache-streaming-revalidation/*)
    if [ "$target" = next ] && [[ "$JEST_SUITE_NAME" == *use-cache-streaming-revalidation/* ]]; then
      echo 'a fixture with a cache handler for next start: built and served with it' >&2
    else
      export VERCEL=1
      echo 'a fixture that leaves its cache to the deployment only on Vercel: built with VERCEL=1' >&2
    fi
    ;;
esac

# The deployment — on a host, on an account, or a server of this machine's that outlives this script,
# whose own output goes to `.adapter-runtime.log` for the logs hook. The URL it prints is this script's
# only standard output; its account of what it did goes to standard error as it happens, and into a
# file for the logs hook as well — the arrangement the build's output has below, for the same reason.
#
# Standard error is the channel that reaches the suite's log when a fixture fails. The harness quotes
# this script's standard output in its error, which is the URL's alone and so empty on a failure, and the
# logs hook is not called when setup itself failed. Kept only in the file, the account never arrived: a
# full run of the manifest reported every failed deployment as `Custom deploy script failed:  undefined
# (1)`, with the reason sitting in a file nothing printed.
#
# A pipeline rather than `2> >(tee …)`: the shell waits for every part of a pipeline, and not for a
# process substitution, so the last lines — the reason, when it failed — could be lost between the tool
# exiting and `tee` writing them out. The descriptors are swapped so that standard error is what goes
# through `tee` and standard output, on 3, is what the command substitution reads; `pipefail` keeps the
# tool's exit status as the pipeline's, so a failed deployment still fails this script.
serve() {
  local url
  stage=deploy
  url="$(
    { node "${tool_dir}/src/main.ts" deploy 2>&1 1>&3 | tee -a .adapter-server.log >&2; } 3>&1
  )"
  stage=served
  printf '%s\n' "$url"
}

# A diagnosis, and never the comparison: the application's Edge routes on Node.js, whatever builds it
# (`src/edge-to-node.ts`).
case "${ADAPTER_TEST_EDGE_ROUTES:-as-written}" in
  as-written) ;;
  nodejs) node "${tool_dir}/src/edge-to-node.ts" "$PWD" ;;
  *)
    echo 'ADAPTER_TEST_EDGE_ROUTES must be as-written or nodejs when set' >&2
    exit 1
    ;;
esac

if [ "$own_build" = 0 ]; then
  node "${tool_dir}/src/main.ts" build 2>&1 | tee .adapter-build-output.log >&2
  # The markers first, as below: the harness reads the first of each.
  cat .adapter-build-markers.log .adapter-build-output.log >.adapter-build.log
  serve
  exit 0
fi

# What the build says is what `next.cliOutput` is read from, so it has to be kept and not only shown:
# `tee` writes it for the logs hook, and standard output stays reserved for the URL.
fixture env PATH="$PWD/node_modules/.bin:$PATH" sh -c "$build_command" 2>&1 |
  tee .adapter-build-output.log >&2

# From the bundle rather than from `.next/BUILD_ID`: a fixture may set `distDir`, and then the build id
# is under that name instead — while the bundle is `.arkor/` whatever the fixture called its output.
# An empty marker here is worse than a missing one, since the harness reads the first match and would
# take the empty string as the build id.
#
# The bundle is beside the project the build built: here, or, in a workspace whose build script builds
# one of its packages (`pnpm run --dir apps/web build`), in that package. The tool finds it, and the
# deployment below reads the same one. A build for Node.js writes no bundle: its native artifact's
# `.arkor/node/runtime.json` says the same of it — the build id, the deployment, the static files — and
# is what the tool names for that target.
bundle_file="$(node "${tool_dir}/src/main.ts" bundle)"
bundle_says() {
  node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))$1" "$bundle_file"
}
build_id="$(bundle_says '.buildId')"

# Whether this build has immutable assets, from the build rather than from a constant. The adapter asks
# Next.js for them unconditionally and does not always get them: `config.supportsImmutableAssets` is
# ignored by 16.2, and a static export has the option turned off again by Next.js itself after the hook
# has run. Saying `1` where the answer is no makes the suite hold a deployment to expectations it cannot
# meet, and read the difference as the adapter's fault.
#
# What is asked is whether any file went out under the content-addressed path, because that is the thing
# a deployment does without: the adapter's README says of 16.2 "ignored by 16.2, so no
# `/_next/static/immutable/*`. `immutableHash` is there already, so `immutable` itself still holds" — so
# the bundle's `immutable` flag is true on a 16.2 build as well and answers a different question (may
# this file be cached forever), while the path answers this one (is it shared across deployments).
#
# `staticFiles` is the right array to look in: it is "`_next/static` from the build output, plus
# everything under `public/`" (`collectStaticFiles`). An application with no such file answers `0`,
# which is the truth about it — there are none to test.
#
# Both the flag and the path, because neither alone is the question. The flag without the path is a 16.2
# build, which marks files immutable and writes none of them under that path. The path without the flag
# is somebody's `public/` directory: a file at `public/docs/_next/static/immutable/logo.js` is served
# under a pathname that reads like the content-addressed one, and `collectStaticFiles` gives every
# `public/` file `immutable: false`, while a real one takes it from `output.immutableHash` (`collect.ts`).
immutable_assets="$(
  bundle_says "
    .staticFiles.some(
      (file) => file.immutable && file.pathname.includes('/_next/static/immutable/'),
    )
      ? 1
      : 0
  "
)"

{
  echo "BUILD_ID: ${build_id}"
  echo "DEPLOYMENT_ID: ${NEXT_DEPLOYMENT_ID}"
  # What the bundle says, not what was asked for: see above.
  echo "NEXT_SUPPORTS_IMMUTABLE_ASSETS: ${immutable_assets}"
  # The markers the harness parses come first; the build's own output follows them.
  cat .adapter-build-output.log
} >.adapter-build.log

serve
