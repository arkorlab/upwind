# Cache and build comparison audit

This directory separates the [published input](../../../build-comparison/results/2026-12-26-linux-x64-node24-0.9.0/results.json), a fresh run, and diagnostic controls. See [dedicated runner results](ci/) for the corrected comparison and [shared-host controls](local/) for the independent replays and local state observations. A successful probe concerns the fixture and the tested local runtime only.

## Historical input

[Recount](published/) reads individual runs and checks unique IDs and sequence, requested round counts, step sums, phase sums, statuses, served edit tokens and the preflight gate. No summary file or benchmark code enters the calculation. `attempts.csv` retains unsuccessful attempts. `stages.csv` uses only eligible timed builds. All 90 recorded timed builds passed. There are no timed OpenNext or vinext Cache Components builds in this input. Its embedded environment says `44e76f32` with local changes. The checked-in [snapshot](https://github.com/arkorlab/upwind/tree/3706b458/benchmarks/build-comparison) supplies the public reproduction inputs but the base SHA alone cannot reproduce a dirty tree.

**Historical core**, milliseconds. Five clean builds per target, sample standard deviation. Each column has its own median. Adding medians can produce a different answer from taking the median of totals.

| Stage                                |   Next.js |    Upwind |  OpenNext |    vinext |
| ------------------------------------ | --------: | --------: | --------: | --------: |
| Next trace excluding adapter         |      1841 |      1689 |      2055 |         — |
| Adapter, including internal bundling |         — |       932 |     5784* |         — |
| CLI overhead measured apart          |       203 |       277 |         — |         — |
| Build command                        |      2038 |      2872 |      7837 |      4355 |
| Additional Wrangler CLI and bundling |         — |         — |      1206 |         — |
| Total wall time                      |      2038 |      2872 |      9048 |      4355 |
| Minimum–maximum                      | 2008–2176 | 2857–2953 | 9016–9180 | 4242–4362 |
| Sample SD                            |        67 |        41 |        69 |        50 |
| No source edit, total                |       791 |      1727 |      7706 |      3185 |
| One file changed, total              |       720 |      1739 |      7662 |      3114 |

\* OpenNext residual includes startup, configuration, `pnpm`, transformation and bundling. vinext has one Vite command covering rendering and three environments, with no Next trace. Blanks mean inseparable or absent. The OpenNext total of 9048.057 ms rounds to 9.05 s at two decimals and **9.0 s** at one decimal. The previously displayed 9.1 s is consistent with rounding twice.

[Footprint medians](published/footprint.csv) are byte counts. The clean builds produced the reported module and sampled process-tree RSS values. Sampling every 25 ms can miss short peaks and count shared pages more than once. Upwind used its preview path. The module totals omit assets and do not measure network transfers.

### Scope mismatch

- Upwind 0.9.0 `upwind build` makes a preview bundle. [The CLI rejects it for prebuilt deployment](https://github.com/arkorlab/upwind/blob/cc079f54/packages/upwind/src/deploy/command.ts#L57-L84). [The offline build-only path](https://github.com/arkorlab/upwind/blob/cc079f54/packages/upwind/src/deploy/build.ts#L111-L151) sets a deployment ID, omits prefetch segments from Functions, and emits a sidecar. Confirmed against the installed 0.9.0 package and the generated artifacts. The new target uses that path, checks matching IDs and still probes `upwind preview`. No account is consulted. Five shared Workers ship with the package, so their generation is outside this timer.
- OpenNext writes an entry, then Wrangler bundles it. Including that extra work is reasonable for local Worker generation. Comparing only CLI builds also matters, hence both metrics. The dry run excludes deployment and R2/D1 population. The subsequent local preview rebuilds from the entry. Byte-for-byte identity of its bundle with the dry run was not verified. No minify flag is added. Source maps are omitted from upload size accounting.
- vinext writes prebuilt Workers output. The test does not time a second uploading CLI. No target times account checks, uploads, binding creation, propagation, or production traffic. All toolchains retain their own bundling defaults. Next.js and Vite have different compiler pipelines. The fixtures are JavaScript with no separate lint or type-check command. The core checks cover a static page, a cookie-sensitive route and an OG image. They cannot validate arbitrary output equivalence.
- Each target uses its own lockfile with telemetry disabled. The installed workerd is 1.20261208.1 for Upwind and 1.20261217.1 for both other targets. OpenNext uses compatibility date 2026-12-17 and vinext 2026-12-21. `clean` resets application outputs, temporary build caches and local runtime state. It does not reset OS page cache, package store, explicit Wrangler update check or network conditions. Cached and edited runs retain the last build. Edits use one random token per case and the observed page must contain that token. The first target rotates by round. Five rounds over four targets cannot balance every order effect.

### Historical HTTP observations

[Cache measurements](published/cache.csv) include the actual marker timings. Only one preflight observation per adapter exists in the old comparison. Warm request on `/`, milliseconds.

| Observation                                            | Next.js | Upwind |   OpenNext | vinext |
| ------------------------------------------------------ | ------: | -----: | ---------: | -----: |
| First body byte                                        |     4.6 |    9.7 |       10.1 |   12.1 |
| Shell markers complete                                 |     4.7 |    9.7 |       10.2 |   12.2 |
| Fast dynamic marker                                    |   410.3 |  414.0 |      413.6 |  408.8 |
| Slow dynamic marker                                    |  1611.1 | 1614.5 |     1615.1 | 1609.9 |
| Shell precedes both delayed parts by the required gaps |     Yes |    Yes |        Yes |    Yes |
| Cached shell value predates startup                    |     Yes |    Yes |        Yes |     No |
| Two dynamic responses differ and stream                |     Yes |    Yes |        Yes |    Yes |
| Reuse of both cached values                            |     Yes |    Yes |        Yes |    Yes |
| Runtime tag changed its value                          |     Yes |    Yes |        Yes |    Yes |
| Shell tag changed its value within polling             |     Yes |    Yes | Unobserved |    Yes |

The [old shell check](https://github.com/arkorlab/upwind/blob/3706b458/benchmarks/build-comparison/src/probes/cache-components.ts#L100-L152) combined wire arrival and the age of a cached data value. vinext passed the timing checks. Its value was created 946 ms after server startup. These measurements do not date the HTML. The [vinext 1.4.9 documentation](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/README.md) calls partial shells incomplete. The original Cache Components overlay did not request prerendering. `vinext.sh` changes only the prerender option, retaining KV and all application requirements.

The [old reader](https://github.com/arkorlab/upwind/blob/3706b458/benchmarks/build-comparison/src/probes/cache-components.ts#L223-L242) closed the connection as soon as both cache markers appeared. Thus the old OpenNext result means no new shell ID was seen in 75 polls over 20,120 ms. It does not establish that 75 bodies completed, or that every poll succeeded. The revised reader waits through EOF and checks complete HTML. It records poll failures even if a later request succeeds. We retain the benchmark's 20-second observation window for new requests. A final response can complete later. This changes polling frequency. No causal inference about cancellation follows from this change alone.

- [Next.js 16.5.3 `revalidateTag`](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/docs/01-app/03-api-reference/04-functions/revalidateTag.mdx) with `'max'` marks stale, permits a year-long stale window and triggers background refresh upon a subsequent visit. It promises no 20-second deadline. `{expire: 0}` blocks instead. [`updateTag`](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/docs/01-app/03-api-reference/04-functions/updateTag.mdx) requires a Server Action, so it cannot replace this Route Handler.
- The [December 16 OpenNext small-site configuration](https://github.com/opennextjs/docs/blob/f179e0db507e39965763ad31c24786bf15e928c0/pages/cloudflare/caching.mdx#L34-L120) matches the fixture's R2 incremental cache, D1 Next-mode tag cache, Durable Object queue and self binding. Cache interception stays off for PPR. The fixture additionally sets `experimental.maxPostponedStateSize: '25mb'`. The [Next.js decoder](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/packages/next/src/server/resume-data-cache/resume-data-cache.ts#L284-L306) otherwise requests a 500 MiB output limit. This is a non-default setup.
- [OpenNext preview](https://github.com/opennextjs/opennextjs-cloudflare/blob/9b00e2ce96c1d02fa52b6ed7346995bd48a8f71f/packages/cloudflare/src/cli/commands/preview.ts) first reads platform variables, then populates local storage, then starts Wrangler. The proxy stage warns about internal DO bindings. The actual `.open-next/worker.js` exports `DOQueueHandler`. The warning alone does not prove the Worker is missing the queue. [Queue revalidation](https://github.com/opennextjs/opennextjs-cloudflare/blob/9b00e2ce96c1d02fa52b6ed7346995bd48a8f71f/packages/cloudflare/src/api/durable-objects/queue.ts#L145-L310) uses `waitUntil`, a self-service HEAD request and retries. A successful POST cannot prove background completion. The [build warning](https://github.com/opennextjs/opennextjs-cloudflare/blob/9b00e2ce96c1d02fa52b6ed7346995bd48a8f71f/packages/cloudflare/src/cli/build/build.ts#L98-L104) names incomplete Cache Components support.

## Reproduction

Use Linux, Node 24.24.0 and pnpm 12.18.0 first on PATH. Install Playwright 1.62.1 with Chromium headless shell, resolvable through NODE_PATH. Run from this directory. Keep WORK outside every workspace. Inspect raw `results.json` whenever preflight or any timed run fails.

```bash
python3 recount.py ../../../build-comparison/results/2026-12-26-linux-x64-node24-0.9.0/results.json /tmp/recount
python3 footprint.py ../../../build-comparison/results/2026-12-26-linux-x64-node24-0.9.0/results.json
export NODE_OPTIONS='--use-openssl-ca --max-old-space-size=8192'
work="$(mktemp -d)"
here="$PWD"
cd ../../../build-comparison
node --test 'test/*.test.ts'
node src/prepare.ts --work-dir "$work/apps"
for f in core cache-components; do
  scenarios=clean,cached,edit
  if [ "$f" = cache-components ]; then scenarios=clean; fi
  node src/bench.ts --work-dir "$work/apps" --out "$work/$f" --fixtures "$f" --rounds 5 --scenarios "$scenarios" --include-mismatched
  python3 "$here/recount.py" "$work/$f/results.json" "$work/$f/audit"
done
python3 "$here/inspect.py" "$work/apps"
bash "$here/vinext.sh" "$work/prerender-enabled"
```

For an independent observation on the same OpenNext build, copy its files except local state and issue one shell tag POST. The control records the complete response IDs and checks for an HTML seed match. It omits the other POSTs, and must stay separate from the scored runs.

```bash
for host in 127.0.0.1 localhost; do
  dest="$work/control-$host"
  mkdir "$dest"
  src="$work/apps/cache-components/opennext"
  cp -a "$src"/{.open-next,.next,app,public,open-next.config.ts,next.config.mjs,wrangler.jsonc,package.json,pnpm-workspace.yaml,pnpm-lock.yaml} "$dest/"
  ln -s "$src/node_modules" "$dest/node_modules"
  (cd "$dest" && node "$here/follow.mjs" "$host" 120 600 180 > "$work/$host.ndjson")
done
```

Only the Host header changes between these controls. Requests use IPv4 loopback. The last three arguments set the post-invalidation polling window, startup budget and initial document timeout in seconds. `inspect.py` checks known artifact locations, so missing files in that scan alone cannot exclude another encoding or storage location. Inspect artifacts before startup where possible. A mutable cache can change while serving.

### Runtime limit control

Run `node inflate.mjs "$work/apps/cache-components/opennext"` from this directory. [Observed values](inflate.json) from the locked Miniflare and workerd on a tiny deflated string show Node 24.24.0 accepts all four output ceilings. workerd accepts 125 MiB and 128 MiB but rejects 129 MiB and 500 MiB with `ERR_OUT_OF_RANGE`. This isolates the reason to test with 25 MiB configured (five times 25 is 125). It does not prove which other individual failures that adjustment would fix. Do not generalize to other Workers releases.
