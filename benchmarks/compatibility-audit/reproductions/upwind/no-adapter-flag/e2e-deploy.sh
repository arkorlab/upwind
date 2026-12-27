#!/usr/bin/env bash
# The harness's own deploy hook, with the build told that no Next.js adapter is in use, as upstream's CI
# tells a builder that is not one (NEXT_ENABLE_ADAPTER=0). The test process keeps its own value.
exec env NEXT_ENABLE_ADAPTER=0 "$ADAPTER_DIR/tools/deploy-tests/scripts/e2e-deploy.sh"
