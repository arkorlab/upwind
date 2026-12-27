# Next.js deployment comparison audit

Read [English findings](REPORT.md), [日本語](REPORT.ja.md), [method and limitations](METHODOLOGY.md), [claims](FINDINGS.md) and the controls for [Upwind](reproductions/upwind/README.md), [OpenNext](reproductions/opennext/README.md) and [vinext](reproductions/vinext/README.md). Start with `python3 scripts/verify.py` for a consistency check using only the tables. This check does not authenticate the observations.

## Reproduce from GitHub

Use Bash, a full git checkout with the measurement commits, Python 3.11 or newer, gh with Actions read access, jq, unzip and sha256sum. To regenerate the optional source screen, also install the repository dependencies using the pinned pnpm version and use Node 26. The three source scans use the unmodified Next checkout. Fetch the audit branches from arkorlab/upwind before running. Confirm that git can resolve the commit field in each summary and targeted table. Run inside this directory. Keep raw logs and intermediate CSVs **outside Git**. They contain test data, paths and URLs. The original workflow retains artifacts for 30 days. Expiry prevents an independent reconstruction from GitHub alone.

```sh
D="$(mktemp -d)"
N="$D/nextjs"
git clone --depth 1 --branch v16.5.3 https://github.com/vercel/next.js.git "$N"
test "$(git -C "$N" rev-parse HEAD)" = 975316f40fa35190800c810527eeeeba42f09310
bash scripts/fetch.sh "$D" 51968340983 51734164043 51748103096 51758237948 51758240320
python3 scripts/recount.py "$D" results
python3 scripts/environment.py "$D" results
python3 scripts/check-reader.py "$D"
# Also repeat the optional static screen from the tracked case matrix.
python3 scripts/screen.py "$N"
python3 scripts/classify.py "$D"
python3 reproductions/assertions/inspect_failures.py "$D" "$N" results/case-matrix.csv reproductions/assertions/locations.csv
python3 scripts/metrics.py
bash scripts/fetch.sh "$D" 52054735622 52054715992 52054707038 52055515912 52055525033 52055533423 52055540853 52055547400 52055572662 52060014227 52062085872
python3 scripts/probes.py "$D"
bash scripts/fetch.sh "$D" 52056088517 52056093602 52056102054
bash scripts/intermediate.sh "$D"
bash scripts/fetch.sh "$D" 52057311361 52057340497
python3 scripts/sensitivity.py "$D"
bash scripts/fetch.sh "$D" 52058461798 52058466818 52058471816 52058475406 52058479414 52058858631 52058864417 52058870702
python3 scripts/form.py "$D"
bash scripts/fetch.sh "$D" $(cat scripts/port-runs.txt)
python3 scripts/port.py "$D"
python3 scripts/controls.py "$D"
bash scripts/fetch.sh "$D" $(cat scripts/final-runs.txt)
bash scripts/corrected.sh "$D" "$N"
python3 scripts/verify.py
```

If a network proxy denies the blob redirect, use `INDEX_ONLY=1` with fetch.sh and download the ZIP for each artifact ID through the GitHub Actions UI or connector. Save each as `$D/<run>/<shard>.zip`, using the last component of its artifact name. Recount verifies GitHub's SHA-256 digests before processing the ZIPs. Extract numbered ZIPs into numbered directories as well to repeat the specialist source scans. A log reference is the Actions job ID plus the one-based line in the full job text of the logs ZIP. A pipe separates multiple candidate diagnostics. Empty means the title could not be linked unambiguously or Jest did not print a failure. GitHub job URLs follow `https://github.com/arkorlab/upwind/actions/runs/RUN/job/JOB`.

## Rerun in CI

Only for a fresh, explicitly budgeted experiment. Use the release-based comparison ref. The reporting branch includes newer application code. Check the comparison SHA and verify that it changes only the harness and workflow relative to v0.9.0. The workflow accepts a Next.js tag, so verify the resolved SHA in every artifact. A full pass creates 192 shard jobs plus planning and reporting. None of these targets uses production resources.

```sh
REF=audit/v0.9.0-controls
git fetch origin "$REF"
test "$(git rev-parse FETCH_HEAD)" = 17267acfeb73877ad9fbe8416f14d63c8ca59eaa || exit 1
git diff --name-only v0.9.0 FETCH_HEAD
for t in cloudflare opennext vinext; do
  gh workflow run deploy-tests.yaml -R arkorlab/upwind --ref "$REF" \
    -f target="$t" -f nextjsRef=v16.5.3 -f node=24 -f tests=all -f shards=64 -f concurrency=2
done
```

Monitor each run through report completion. Use the new run IDs with `scripts/recount.py DATA NEW_DIRECTORY --runs UPWIND OPENNEXT VINEXT`. Keep new runs distinct. Source-specific findings are version-bound. Re-evaluate them using new job diagnostics before classifying another run. The scripts never dispatch a run.

## Which evidence to read

- [Original](results/TABLES.md) and [release rerun](results/corrected/TABLES.md) use the same [registration list](results/registrations.csv). The reader reconstructs expanded invocations, including 6,161 pending IDs. Use `id` and `adapter` to join the two case matrices. For the [change list](results/corrected/changes.csv) each changed pair appears once. [Transitions](results/corrected/transitions.json) preserve the intermediate run as a separate measurement.
- [The method](METHODOLOGY.md) explains test phases, diagnostic scope and why there is no single compatibility score. [Independent reader](reproductions/stats/README.md) and [adversarial review](COUNTERREVIEW.md) cover likely overclaims. Rechecking historical rows uses the reviewed specialist tables in this checkout. It does not independently prove the root cause annotations.
- [Build and Cache Components](reproductions/build/ci/README.md) use a different workflow and Node control. [Source controls](reproductions/build/local/README.md) include failed attempts, cold response timing and longer tag polling. Those measurements do not supply any deployment case verdicts.
