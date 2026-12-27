# Corrected build and Cache Components measurements

On December 27, 2026, [run 52055850500](https://github.com/arkorlab/upwind/actions/runs/52055850500), attempt 1, completed on one Ubuntu 24.04.5 runner with four logical CPUs, Node.js 24.24.0 and pnpm 12.18.0. The [exact workflow](https://github.com/arkorlab/upwind/blob/54b1e816f438cf60eaad904b1f817e131a3fe963/.github/workflows/build-comparison.yaml) ran on an isolated audit branch. The [manual workflow](../../../../../.github/workflows/build-comparison.yaml) includes regression tests and selects standard or extended workloads. No credentials or traffic to a deployed app are needed.

[Artifact 17955009229](https://github.com/arkorlab/upwind/actions/runs/52055850500/artifacts/17955009229) was created at 04:43:45 UTC and scheduled to expire January 26, 2027. The downloaded ZIP matched the API digest `sha256:3363b5537f8a8519ce4ea45d65778ac01fc9d0fe90eb9a63e42a1401261feae6`. Running [recount.py](../recount.py) on each extracted results file reproduced every exported table in the artifact byte for byte before repository JSON formatting. [core](core/source.json) and [Cache Components](cache-components/source.json) identify the raw hashes, pinned packages, exact timestamps and environment. The application lockfiles use workerd 1.20261208.1 for Upwind and 1.20261217.1 for OpenNext and vinext. These are local previews. We did not verify equivalence to Cloudflare production.

## Core

Four preflights with browser checks and all 60 timed attempts succeeded. Each timed build served the required static page, cookie-sensitive page, dynamic OG image, assets and edit token. [All attempts](core/attempts.csv) and [stage summaries](core/stages.csv) record milliseconds. These are medians of five per cell, rounded once to whole milliseconds. The stage medians need not sum to the median total.

| Core, ms                                    |     Next.js |      Upwind |    OpenNext |      vinext |
| ------------------------------------------- | ----------: | ----------: | ----------: | ----------: |
| Clean, Next framework trace                 |       2,107 |       1,771 |       2,329 |           — |
| Clean, adapter and internal bundling        |           — |         904 |      5,201* |           — |
| Clean, separately identifiable CLI overhead |         200 |         370 |           — |           — |
| Clean, first command                        |       2,307 |       3,068 |       7,528 |       4,252 |
| Clean, additional Wrangler dry run          |           — |           — |       1,177 |           — |
| Clean, total                                |       2,307 |       3,068 |       8,706 |       4,252 |
| Clean, total range                          | 2,182–2,984 | 3,014–3,198 | 8,406–9,062 | 4,171–4,328 |
| Clean, sample SD                            |         320 |          73 |         316 |          65 |
| Cached, no change                           |         696 |       1,845 |       7,301 |       3,077 |
| Cached, one source file changed             |         682 |       1,836 |       7,410 |       3,077 |

\* OpenNext's residual includes unseparated process, CLI and configuration costs. The vinext build uses one command with no Next.js trace. Empty cells represent absent or inseparable stages. [Footprint](core/footprint.csv) gives the sampled peak RSS and module and asset counts in bytes, each a median. [Scope and measurement caveats](../README.md#scope-mismatch) apply. The old and new jobs differ in machine, point in time and Upwind build command, so timing deltas cannot be attributed to just the command.

## Cache Components

[Six observations per target](cache-components/cache.csv) are one preflight and five clean repetitions on fresh local state. Every preflight passed browser hydration. Timed builds ran the HTTP checks only. In every observation the warm shell met the required lead of at least 200 ms over the fast marker and 800 ms over the slow one. Each delayed part also produced distinct values across two requests.

| Observed count out of six                       | Next.js | Upwind | OpenNext | vinext |
| ----------------------------------------------- | ------: | -----: | -------: | -----: |
| Warm shell meets both lead thresholds           |       6 |      6 |        6 |      6 |
| Cached shell value predates server start        |       6 |      6 |        6 |      0 |
| Dynamic parts stream and change                 |       6 |      6 |        6 |      6 |
| Both cached values reused across three requests |       6 |      6 |        6 |      6 |
| Runtime tag refresh seen                        |       6 |      6 |        6 |      6 |
| Shell tag refresh seen during polling           |       6 |      6 |        0 |      6 |

The [arrival medians](cache-components/timing.csv) below are milliseconds since the start of the respective HTTP request, across the five timed repetitions. Initial means the **first complete readiness response with HTTP 200**. Connection attempts can precede it. Header and first body byte timings are separate, since TTFB can refer to either. The completed shell time is the latest of five HTML markers, including both fallbacks. These timings do not measure browser paint.

| Navigation | Target   | Headers | First body byte | Shell |    Fast |    Slow |
| ---------- | -------- | ------: | --------------: | ----: | ------: | ------: |
| Initial    | Next.js  |    97.8 |           102.8 | 102.8 |   516.4 | 1,717.3 |
| Initial    | Upwind   |    88.6 |            88.7 |  88.7 |   523.0 | 1,722.3 |
| Initial    | OpenNext |   721.6 |           721.6 | 721.7 | 1,131.6 | 2,332.1 |
| Initial    | vinext   |   299.9 |           299.9 | 300.0 |   673.6 | 1,873.8 |
| Warm       | Next.js  |     3.3 |             3.7 |   3.7 |   408.2 | 1,608.9 |
| Warm       | Upwind   |     8.1 |             8.1 |   8.1 |   412.0 | 1,612.3 |
| Warm       | OpenNext |     8.3 |             8.4 |   8.4 |   412.3 | 1,612.2 |
| Warm       | vinext   |    11.0 |            11.0 |  11.0 |   408.6 | 1,609.1 |

- **vinext** served the shell early even though its cached value was created 849–920 ms after startup. In the [final artifact scan](cache-components/rendered.json), the original HTTP shell ID appeared alongside a fallback in the Next.js, Upwind and OpenNext outputs. No matching HTML appeared in the scanned vinext files. The [explicit prerender control](../local/README.md) skipped the dynamic root. This evidence concerns the fixture only. It cannot assign an HTML creation time from a cache timestamp.
- **OpenNext** used the 25 MiB workaround, R2, D1, Durable Object queue and service binding described in the [configuration review](../README.md#historical-http-observations). Each run completed 11 shell polls with no recorded HTTP failure over 20,545–20,598 ms. The original shell ID remained. Each of the six preview logs contained a Workers runtime cancellation, a cross-request promise error and a `Wrapper.executeRevalidation` stack frame. [Independent controls](../local/README.md#additional-opennext-controls) with one tag POST confirmed D1 writes, stale recognition and queue retries, and still no new shell in a two-minute observation. Neither the 20-second threshold nor the two-minute threshold comes from a Next.js delivery guarantee.
- [Attempts](cache-components/attempts.csv) retain all 20 timed builds. Only Next.js and Upwind met every preflight condition. The [eligible clean medians](cache-components/stages.csv) were 2,585 ms and 3,352 ms respectively. The configurations whose probes failed are excluded from that **timing comparison** only. Their build and HTTP observations remain visible. No single fixture can demonstrate complete Cache Components support.

## Recount from the artifact

From the parent directory of this README, use an extracted ZIP as `INPUT`. The workflow's package install and exact CLI are available at the commit linked above. The separate [local guide](../README.md#reproduction) reproduces the test without an artifact.

```bash
out="$(mktemp -d)"
for f in core cache-components; do
  python3 recount.py "$INPUT/measured/$f/results.json" "$out/$f"
done
python3 footprint.py "$INPUT/measured/core/results.json" > "$out/core/footprint.csv"
python3 cache-observations.py "$INPUT/measured/cache-components" "$out/cache-components"
```

[Additional observations](cache-components/observations.csv) link log indicators, readiness retries and shell IDs by run. The [cross-check](../cache-observations.py) reads the served IDs across reuse and tag responses, the final artifact scan, dynamic IDs, response timings and log evidence. A blank start offset means that a successful timed assertion was compacted. Run status alone does not establish a passed comparison. The workflow succeeds when data collection finishes, including measurements with failed checks.

### Version and preflight audit

A live `npm view <package> dist-tags.latest` check on December 27, 2026 returned 1.21.2 for `@opennextjs/cloudflare`, 1.4.9 for `vinext` and 1.5.1 for `@vinext/cloudflare`. There was no newer stable adapter version under those tags to test. Dist-tags can move. The timing run used the existing lockfiles.

A missing Playwright installation originally returned a hydration record with both `skipped` and `ok: true`. This could admit unverified builds to the preflight comparison. All eight December 26 preflights and all eight core and Cache Components preflights in this run actually performed hydration. The correction has no numerical effect on these results. The harness now marks the requested but missing browser probe as skipped with `ok: false`. The independent recount also rejects a nominally successful browserless preflight. A deliberate `--no-browser` run is useful only for diagnostics.
