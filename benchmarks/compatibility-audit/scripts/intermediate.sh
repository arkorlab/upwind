#!/usr/bin/env bash
set -euo pipefail
python3 scripts/recount.py "$1" results/intermediate --intermediate --runs 52056088517 52056093602 52056102054
python3 scripts/environment.py "$1" results/intermediate
