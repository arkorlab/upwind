#!/usr/bin/env bash
#
# The two users of a job that deploys to a Cloudflare account, and what runs as each.
#
#   account-job.sh setup                 make both, and the suite's directory
#   account-job.sh give <dir> <name>     copy a directory of the job's to the suite's user
#   account-job.sh relay [--api <url>]   start the relay with the settings in the environment
#   account-job.sh probe                 as the suite's user, try to reach what the relay holds
#   account-job.sh suite <name> <cmd…>   run a command as the suite's user, in what it was given
#   account-job.sh stop <file>           end both, and keep the relay's report
#
# A token that can deploy one Worker of an account can write every one of them, and a run installs,
# builds and serves some six hundred applications. So the token is held by one process, the relay
# (`src/account/relay.ts`), as a user that runs nothing else; and all the code that came from
# somewhere else — Next.js, the applications, the adapters' own commands — runs as another. That user
# may not become root, see another user's processes or files, or write outside its own directory, so it
# can neither read the token nor change what the relay or the job's later steps run.
#
# The job's own user runs neither: it can become root, and GitHub's runner, which holds the job's
# secrets, runs as it.
#
# Both are services of systemd rather than a `sudo -u`: a service starts with no environment but what
# it is given, sees the file system as it is told, and ends with every process it started.
set -euo pipefail

readonly RELAY='dt-relay'
readonly SUITE='dt-suite'
# Everything of the suite's: its copies, its home, and what it leaves for the job to read.
readonly ROOT='/srv/deploy-tests'
readonly RELAY_CODE="/usr/local/lib/${RELAY}"
readonly RELAY_STATE="/var/lib/${RELAY}"
tool_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly tool_dir

# What the suite's user is told of the job's environment. Named one by one: a job's environment is
# where a secret would be.
readonly FORWARDED=(
  ADAPTER_DIR
  ADAPTER_TEST_ADAPTER
  ADAPTER_TEST_EMPTY_CACHE
  ADAPTER_TEST_RECORDS_DIR
  ADAPTER_TEST_RELAY_URL
  ADAPTER_TEST_TARGET
  ADAPTER_TEST_UPWIND_DIR
  CI
  CONCURRENCY
  DEPLOY_TESTS_FAKE_DOMAIN
  DEPLOY_TESTS_FAKE_ORIGIN
  GITHUB_STEP_SUMMARY
  IS_TURBOPACK_TEST
  NEXT_E2E_TEST_TIMEOUT
  NEXT_ENABLE_ADAPTER
  NEXT_EXTERNAL_TESTS_FILTERS
  NEXT_TELEMETRY_DISABLED
  NEXT_TEST_CLEANUP_SCRIPT_PATH
  NEXT_TEST_DEPLOY_LOGS_SCRIPT_PATH
  NEXT_TEST_DEPLOY_SCRIPT_PATH
  NEXT_TEST_JOB
  NEXT_TEST_MODE
  NEXT_TEST_SKIP_RESULT_CACHE
  NODE_OPTIONS
  PATH
  RELAY_PID
  SHARD
  TESTS
  TOTAL
  UPWIND_TELEMETRY_DISABLED
)

usage() {
  sed -n '3,10s/^# \{0,1\}//p' "${BASH_SOURCE[0]}" >&2
  exit 1
}

setup() {
  sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin "$RELAY"
  sudo useradd --system --user-group --home-dir "${ROOT}/home" --shell /usr/sbin/nologin "$SUITE"
  sudo install -d -o "$SUITE" -g "$SUITE" -m 0755 "$ROOT" "${ROOT}/home"
}

give() {
  local from="$1" name="$2"
  sudo cp -a -- "$from" "${ROOT}/${name}"
  sudo chown -R "${SUITE}:${SUITE}" "${ROOT}/${name}"
}

# A command as the suite's user, its output the caller's and its exit code this one's.
suite() {
  local dir="${ROOT}/$1" name
  shift
  local -a environment=()
  for name in "${FORWARDED[@]}"; do
    if [ -n "${!name+set}" ]; then
      environment+=("--setenv=${name}=${!name}")
    fi
  done
  # By `env`, which looks the command up on the `PATH` it is given; systemd would use its own.
  # The limits are what a login has: a service's default ends the whole of it where one process ran
  # out of memory, and lets it open a thousand files.
  sudo systemd-run --quiet --collect --wait --pipe --service-type=exec --expand-environment=no \
    --unit="${SUITE}-$$" --uid="$SUITE" --gid="$SUITE" --working-directory="$dir" \
    --property=NoNewPrivileges=yes \
    --property=ProtectSystem=strict \
    --property="ReadWritePaths=${ROOT}" \
    --property=PrivateTmp=yes \
    --property=ProtectProc=invisible \
    --property="InaccessiblePaths=-/home/runner -/run/docker.sock -/run/credentials" \
    --property=OOMPolicy=continue \
    --property=TasksMax=infinity \
    --property=LimitNOFILE=65536 \
    --setenv="HOME=${ROOT}/home" \
    "${environment[@]}" \
    -- /usr/bin/env "$@" </dev/null
}

relay() {
  local settings="/run/${RELAY}.json" until
  # The relay's code as this checkout has it, where nobody but root writes.
  sudo install -d -m 0755 "$RELAY_CODE"
  sudo cp -r -- "${tool_dir}/package.json" "${tool_dir}/src" "$RELAY_CODE"
  sudo chmod -R a+rX "$RELAY_CODE"
  # The settings go from this environment to a file only root reads, for as long as it takes systemd
  # to hand the relay a copy of its own.
  trap 'sudo rm -f -- "/run/${RELAY}.json"' EXIT
  jq --null-input 'env | {CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, DEPLOY_TESTS_DOMAIN, RUN_ID, API_BUDGET}' \
    | sudo install -m 0400 /dev/stdin "$settings"
  # Ended with time to delete what is still on the account, a wait for the API's budget included.
  sudo systemd-run --quiet --service-type=exec --expand-environment=no \
    --unit="$RELAY" --uid="$RELAY" --gid="$RELAY" \
    --property="LoadCredential=settings:${settings}" \
    --property="StateDirectory=${RELAY}" \
    --property=NoNewPrivileges=yes \
    --property=ProtectSystem=strict \
    --property=ProtectHome=yes \
    --property=PrivateTmp=yes \
    --property=TimeoutStopSec=900 \
    -- "$(command -v node)" "${RELAY_CODE}/src/account/job.ts" relay \
    --credential settings --state "$RELAY_STATE" "$@"
  sudo rm -f -- "$settings"
  until=$((SECONDS + 60))
  while [ ! -f "${RELAY_STATE}/ready.json" ]; do
    if [ "$SECONDS" -ge "$until" ] || ! systemctl is-active --quiet "$RELAY"; then
      echo 'the relay did not start:' >&2
      sudo journalctl --unit="$RELAY" --output=cat --no-pager >&2
      exit 1
    fi
    sleep 1
  done
  jq --raw-output '"http://127.0.0.1:\(.port)"' "${RELAY_STATE}/ready.json"
}

probe() {
  RELAY_PID="$(systemctl show --property=MainPID --value "$RELAY")" \
    suite adapter node tools/deploy-tests/src/account/probe.ts
}

stop() {
  local report="$1"
  # What the suite left running first: it could still be deploying.
  sudo systemctl stop "${SUITE}-*.service"
  sudo systemctl stop "$RELAY"
  sudo journalctl --unit="$RELAY" --output=cat --no-pager
  cp -- "${RELAY_STATE}/report.json" "$report"
}

command="${1:-}"
if [ -n "$command" ]; then shift; fi
case "$command" in
  setup) [ "$#" -eq 0 ] || usage; setup ;;
  give) [ "$#" -eq 2 ] || usage; give "$@" ;;
  relay) relay "$@" ;;
  probe) [ "$#" -eq 0 ] || usage; probe ;;
  suite) [ "$#" -ge 2 ] || usage; suite "$@" ;;
  stop) [ "$#" -eq 1 ] || usage; stop "$@" ;;
  *) usage ;;
esac
