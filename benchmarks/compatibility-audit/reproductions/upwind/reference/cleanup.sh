#!/usr/bin/env bash
if [ -f .ref-pid ]; then kill -- -"$(cat .ref-pid)" 2>/dev/null || kill "$(cat .ref-pid)" 2>/dev/null || true; fi
exit 0
