#!/usr/bin/env bash
cat .adapter-build.log; echo; echo '=== the server ==='; cat .adapter-runtime.log 2>/dev/null || true
