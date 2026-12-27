# Next.js deployment comparison audit

Read [English findings](REPORT.md), [日本語](REPORT.ja.md), [method and limitations](METHODOLOGY.md), [claims](FINDINGS.md) and the controls for [Upwind](reproductions/upwind/README.md), [OpenNext](reproductions/opennext/README.md) and [vinext](reproductions/vinext/README.md). Start with `python3 scripts/verify.py` for a consistency check using only the tables. This check does not authenticate the observations.

## Reproduce from GitHub

Use Bash, git with historical refs, Python 3.11 or newer, gh with Actions read access, unzip and sha256sum. Run inside this directory. Keep raw logs and intermediate CSVs **outside Git**. They contain test data, paths and URLs. The original workflow retains artifacts for 30 days. Expiry prevents an independent reconstruction from GitHub alone.

```sh
D="$(mktemp -d)"
N="$D/nextjs"
git clone --depth 1 --branch v16.5.3 https://github.com/vercel/next.js.git "$N"
test "$(git -C "$N" rev-parse HEAD)" = 975316f40fa35190800c810527eeeeba42f09310
bash scripts/fetch.sh "$D" 51968340983 51734164043 51748103096 51758237948 51758240320
python3 scripts/recount.py "$D" results
python3 scripts/environment.py "$D" results
python3 scripts/classify.py "$D"
bash scripts/fetch.sh "$D" 52054735622 52054715992 52054707038 52055515912 52055525033 52055533423 52055540853 52055547400 52055572662
python3 scripts/probes.py "$D"
bash scripts/fetch.sh "$D" 52056088517 52056093602 52056102054
bash scripts/corrected.sh "$D" "$N"
python3 scripts/verify.py
```

If a network proxy denies the blob redirect, use `INDEX_ONLY=1` with fetch.sh and download the ZIP for each artifact ID through the GitHub Actions UI or connector. Save each as `$D/<run>/<shard>.zip`, using the last component of its artifact name. Recount verifies GitHub's SHA-256 digests before processing the ZIPs. Extract numbered ZIPs into numbered directories as well to repeat the specialist source scans. A log reference is the Actions job ID plus the one-based line in the full job text of the logs ZIP. A pipe separates multiple candidate diagnostics. Empty means the title could not be linked unambiguously or Jest did not print a failure. GitHub job URLs follow `https://github.com/arkorlab/upwind/actions/runs/RUN/job/JOB`.

## Rerun in CI

Only for a fresh, explicitly budgeted experiment. Use an audit branch pointing to 950af84456c6670c9c12d315ab5466d297ddb0c3. The audit branch tip moves as reports are added. Check the SHA before dispatch. The workflow accepts a Next.js tag, so verify the resolved SHA in every artifact. A full pass creates 192 shard jobs plus planning and reporting. None of these targets uses production resources.

```sh
for t in cloudflare opennext vinext; do
  gh workflow run deploy-tests.yaml -R arkorlab/upwind --ref "$REF" \
    -f target="$t" -f nextjsRef=v16.5.3 -f node=24 -f tests=all -f shards=64 -f concurrency=2
done
```

Monitor each run through report completion. Use the new run IDs with `scripts/recount.py DATA NEW_DIRECTORY --runs UPWIND OPENNEXT VINEXT`. Keep new runs distinct. Source-specific findings are version-bound. Re-evaluate them using new job diagnostics before classifying another run. The scripts never dispatch a run.
