#!/usr/bin/env bash
# Usage: fetch.sh /outside/git/run-data RUN_ID ...
set -euo pipefail
umask 077
mkdir -p "$1"
cd "$1"
shift
# Keep completed evidence intact through a transient Actions API failure.
read_actions_api() {
  local output=$1 delay
  shift
  for delay in 0 10 30 60 120; do
    if (( delay )); then sleep "$delay"; fi
    if gh api "$@" >"$output.part"; then
      mv -- "$output.part" "$output"
      return 0
    fi
  done
  return 1
}
for id in "$@"; do
  [[ "$id" =~ ^[0-9]+$ ]]
  mkdir -p "$id"
  base=repos/arkorlab/upwind/actions/runs/$id
  while :; do
    read_actions_api "$id/run.json" "$base"
    jq -r '[.updated_at,.id,.status,.conclusion]|@tsv' "$id/run.json"
    if jq -e '.status == "completed"' "$id/run.json" >/dev/null; then break; fi
    sleep 60
  done
  read_actions_api "$id/files" --paginate "$base/artifacts?per_page=100" --jq '.artifacts[]|[.id,.name,.expired,.digest]|@tsv'
  read_actions_api "$id/jobs" --paginate "$base/jobs?per_page=100" --jq '.jobs[]|@json'
  read_actions_api "$id/logs.zip" "$base/logs"
  unzip -qo "$id/logs.zip" -d "$id/logs"
  if [[ ${INDEX_ONLY:-} == 1 ]]; then continue; fi
  while read -r artifact name expired digest; do
    [[ "$name" == deploy-results-*-node24-* ]] || continue
    shard=${name##*-}
    [[ "$shard" =~ ^[0-9]+$ && "$expired" == false ]]
    file="$id/$shard.zip"
    if [[ ! -s "$file" ]]; then
      read_actions_api "$file" "repos/arkorlab/upwind/actions/artifacts/$artifact/zip"
    fi
    echo "${digest#sha256:}  $file" | sha256sum -c --quiet
  done <"$id/files"
done
