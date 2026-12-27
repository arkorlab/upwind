#!/usr/bin/env bash
#
# What the suite's user does in a job that deploys to a Cloudflare account, a step at a time
# (`account-job.sh suite`), in the directories it was given: this repository as `adapter`, and
# Next.js's as `nextjs`.
#
#   account-suite.sh adapter    install this repository, and the `upwind` a run of upwind deploys with
#   account-suite.sh nextjs     build Next.js, and make its suite ready to run
#   account-suite.sh list       print the suites this shard is to run, and keep the list
#   account-suite.sh browser    install Chromium, and the pnpm the applications are pinned to
#   account-suite.sh run        run them
#
# The steps, the versions and what the suite is told are those of `deploy-tests.yaml`, which says why
# of each; what is not the same here is said below.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
adapter="${root}/adapter"
nextjs="${root}/nextjs"
hooks="${adapter}/tools/deploy-tests/scripts"
source_dir="${adapter}/tools/deploy-tests/src"
kept="${root}/results"

export ADAPTER_DIR="$adapter"
export ADAPTER_TEST_TARGET='account'
export ADAPTER_TEST_UPWIND_DIR="${root}/upwind"
export ADAPTER_TEST_RECORDS_DIR="${root}/records"
export NEXT_TELEMETRY_DISABLED=1
export UPWIND_TELEMETRY_DISABLED=1

suite_environment() {
  export NEXT_TEST_MODE='deploy'
  export NEXT_E2E_TEST_TIMEOUT=1200000
  export NEXT_ENABLE_ADAPTER=1
  export NEXT_EXTERNAL_TESTS_FILTERS='test/deploy-tests-manifest.json'
  export IS_TURBOPACK_TEST=1
  export NEXT_TEST_JOB=1
  export NEXT_TEST_SKIP_RESULT_CACHE=1
  export NEXT_TEST_DEPLOY_SCRIPT_PATH="${hooks}/e2e-deploy.sh"
  export NEXT_TEST_DEPLOY_LOGS_SCRIPT_PATH="${hooks}/e2e-logs.sh"
  export NEXT_TEST_CLEANUP_SCRIPT_PATH="${hooks}/e2e-cleanup.sh"
  # The harness writes its own report of what failed there, messages and hostnames and all: into a
  # file of this user's that nothing reads, since the job's summary is not this user's to write.
  export GITHUB_STEP_SUMMARY="${root}/harness-summary.md"
}

# What this shard runs, as arguments: its piece of the whole manifest, or the suites that were named.
selection=()
select_suites() {
  if [ "$TESTS" = 'all' ]; then
    if [ "$TOTAL" -gt 1 ]; then
      selection=(-g "${SHARD}/${TOTAL}")
    fi
  else
    read -r -a selection <<<"$TESTS"
  fi
}

case "${1:-}" in
  adapter)
    cd "$adapter"
    pnpm install --frozen-lockfile
    if [ "$ADAPTER_TEST_ADAPTER" = 'upwind' ]; then
      # By its path: the workspace's root is named `upwind` too, and its `build` is every package's, so
      # the adapter was built twice at once, and one build emptied the `dist/` the other was writing.
      pnpm --filter @stayingupwind/core --filter @stayingupwind/runtime \
        --filter @stayingupwind/adapter --filter ./packages/upwind build
      node "${source_dir}/account/install-upwind.ts" --out "$ADAPTER_TEST_UPWIND_DIR"
    fi
    ;;
  nextjs)
    cd "$nextjs"
    pnpm install
    pnpm build
    pnpm install
    node "${source_dir}/prepare-upstream.ts" "$nextjs"
    ;;
  list)
    cd "$nextjs"
    suite_environment
    select_suites
    mkdir -p "$kept"
    node run-tests.js --type e2e "${selection[@]}" --print-tests | tee "${kept}/expected-tests.txt"
    ;;
  browser)
    cd "$nextjs"
    corepack install -g "$(node -p "require('./package.json').packageManager")"
    for attempt in 1 2 3; do
      if timeout --kill-after=15s 6m pnpm playwright install --only-shell chromium; then exit 0; fi
      echo "Chromium's install did not finish (attempt ${attempt} of 3)" >&2
    done
    exit 1
    ;;
  run)
    cd "$nextjs"
    suite_environment
    select_suites
    touch "$GITHUB_STEP_SUMMARY"
    mkdir -p "$ADAPTER_TEST_RECORDS_DIR"
    # No retries: one would deploy the application again, and say nothing of why the first failed.
    exec node "${source_dir}/runner-watchdog.ts" --next-dir . --results "$kept" -- \
      node run-tests.js --type e2e -c "$CONCURRENCY" --retries 0 "${selection[@]}"
    ;;
  *)
    echo 'usage: account-suite.sh <adapter|nextjs|list|browser|run>' >&2
    exit 1
    ;;
esac
