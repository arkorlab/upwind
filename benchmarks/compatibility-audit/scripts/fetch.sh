#!/usr/bin/env bash
# Usage: fetch.sh /outside/git/run-data RUN_ID ...
set -euo pipefail
umask 077
mkdir -p "$1"
cd "$1"
shift
for id in "$@"; do
  [[ "$id" =~ ^[0-9]+$ ]]
  mkdir -p "$id"
  base=repos/arkorlab/upwind/actions/runs/$id
  while :; do
    gh api "$base" >"$id/run.json"
    jq -r '[.updated_at,.id,.status,.conclusion]|@tsv' "$id/run.json"
    if jq -e '.status == "completed"' "$id/run.json" >/dev/null; then break; fi
    sleep 60
  done
  gh api --paginate "$base/artifacts?per_page=100" --jq '.artifacts[]|[.id,.name,.expired,.digest]|@tsv' >"$id/files"
  gh api --paginate "$base/jobs?per_page=100" --jq '.jobs[]|@json' >"$id/jobs"
  gh api "$base/logs" >"$id/logs.zip"
  unzip -qo "$id/logs.zip" -d "$id/logs"
  if [[ ${INDEX_ONLY:-} == 1 ]]; then continue; fi
  while read -r artifact name expired digest; do
    [[ "$name" == deploy-results-*-node24-* ]] || continue
    shard=${name##*-}
    [[ "$shard" =~ ^[0-9]+$ && "$expired" == false ]]
    file="$id/$shard.zip"
    if [[ ! -s "$file" ]]; then
      gh api "repos/arkorlab/upwind/actions/artifacts/$artifact/zip" >"$file"
    fi
    echo "${digest#sha256:}  $file" | sha256sum -c --quiet
  done <"$id/files"
done
