#!/usr/bin/env bash
# Deploy hook (`NEXT_TEST_DEPLOY_SCRIPT_PATH`) of an adapter that does nothing, for Next.js's deploy-mode
# suite: what passes with it says nothing about any adapter, and is in every adapter's count of passes.
#
# AUDIT_CONTROL=refuse   builds nothing and fails, as a build that stopped at once does.
# AUDIT_CONTROL=empty    builds nothing and names a server that answers every request 404 and no body, of
#                        `empty-server.ts`, already listening on AUDIT_CONTROL_PORT.
set -euo pipefail

case "${AUDIT_CONTROL:-}" in
  refuse)
    echo 'control: no application is built' >&2
    exit 1
    ;;
  empty)
    curl --fail --silent --show-error --get --data-urlencode "suite=${JEST_SUITE_NAME:?}" \
      "http://localhost:${AUDIT_CONTROL_PORT:?}/deployments"
    ;;
  *)
    echo 'AUDIT_CONTROL must be refuse or empty' >&2
    exit 1
    ;;
esac
