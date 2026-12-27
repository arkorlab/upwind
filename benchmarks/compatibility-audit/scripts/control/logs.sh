#!/usr/bin/env bash
# Logs hook (`NEXT_TEST_DEPLOY_LOGS_SCRIPT_PATH`) beside `deploy.sh`: the three markers the harness will
# not start a suite without, and no other word of a build.
set -euo pipefail
echo 'BUILD_ID: control'
echo 'DEPLOYMENT_ID: dpl_control'
echo 'NEXT_SUPPORTS_IMMUTABLE_ASSETS: 1'
