#!/usr/bin/env bash
# From the audit directory, after fetching the three full runs. Both arguments absolute.
set -euo pipefail
data=$1
next=$2
test "$(git -C "$next" rev-parse HEAD)" = 975316f40fa35190800c810527eeeeba42f09310
out=results/corrected
read -r upwind opennext vinext < scripts/final-runs.txt
python3 scripts/recount.py "$data" "$out" --runs "$upwind" "$opennext" "$vinext"
python3 scripts/environment.py "$data" "$out"
python3 reproductions/opennext/recheck.py "$data/$opennext" "$next" "$out/opennext"
python3 reproductions/vinext/recheck.py "$data/$vinext" "$next" "$out/vinext"
python3 scripts/classify.py "$data" --corrected
python3 reproductions/assertions/inspect_failures.py "$data" "$next" "$out/case-matrix.csv" "$out/locations.csv"
python3 scripts/verify.py
python3 scripts/metrics.py
python3 scripts/transition.py
