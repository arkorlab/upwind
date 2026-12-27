#!/usr/bin/env bash
# A control run of Next.js's deploy-mode suite, as `.github/workflows/deploy-tests.yaml` runs it for an
# adapter, with the hooks of this directory in the adapter's place. What it leaves is for `../control.ts`.
#
#   ./run.sh refuse|empty <checkout> <suites> <output> [suites at once]
#
# <checkout>  a copy of the Next.js checkout, built, and readied by `prepare.ts`
# <suites>    a file with a suite a line, such as the first column of `original-suites.csv`
# AUDIT_CONTROL_BROWSER may name a Chromium, where Playwright's own cannot be downloaded.
set -euo pipefail

if [[ $# -lt 4 || ! -s "$3" ]]; then
  echo 'usage: run.sh refuse|empty <checkout> <suites> <output> [suites at once]' >&2
  exit 1
fi
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
export AUDIT_CONTROL=$1
checkout=$(cd "$2" && pwd)
mapfile -t suites <"$3"
mkdir -p "$4"
output=$(cd "$4" && pwd)

export AUDIT_CONTROL_PORT=${AUDIT_CONTROL_PORT:-4599} AUDIT_CONTROL_RECORDS=$output/records.jsonl
: >"$AUDIT_CONTROL_RECORDS"
export CI=true NEXT_TEST_JOB=1 NEXT_TEST_MODE=deploy NEXT_ENABLE_ADAPTER=1 IS_TURBOPACK_TEST=1
export NEXT_TELEMETRY_DISABLED=1 NEXT_TEST_SKIP_RESULT_CACHE=1 NEXT_E2E_TEST_TIMEOUT=1200000
export NEXT_EXTERNAL_TESTS_FILTERS=test/deploy-tests-manifest.json
export NEXT_TEST_DEPLOY_SCRIPT_PATH=$here/deploy.sh
export NEXT_TEST_DEPLOY_LOGS_SCRIPT_PATH=$here/logs.sh
export NEXT_TEST_CLEANUP_SCRIPT_PATH=$here/cleanup.sh
# The runner writes a summary of what failed there, and stops without it.
export GITHUB_STEP_SUMMARY=${GITHUB_STEP_SUMMARY:-/dev/null}

node "$here/empty-server.ts" "$AUDIT_CONTROL_PORT" &
server=$!
trap 'kill "$server"' EXIT
curl --silent --fail --output /dev/null --retry 20 --retry-delay 1 --retry-connrefused \
  "http://localhost:$AUDIT_CONTROL_PORT/requests"

cd "$checkout"
# It exits with 1 for a failed case, and nearly every case fails here.
node run-tests.js --type e2e -c "${5:-4}" --retries 0 "${suites[@]}" >"$output/run.log" 2>&1 || true
for suite in "${suites[@]}"; do
  if [[ -f "$suite.results.json" ]]; then
    mkdir -p "$output/results/$(dirname "$suite")"
    mv "$suite.results.json" "$output/results/$suite.results.json"
  else
    echo "no result: $suite" >&2
  fi
done
