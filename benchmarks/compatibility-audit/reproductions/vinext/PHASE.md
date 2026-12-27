# What the vinext build-phase failures measure

[Historical run 51748103096](https://github.com/arkorlab/upwind/actions/runs/51748103096)
has 60 cases where the first reported difference is “at runtime” instead of “at buildtime”.
The [source map](phase-cases.csv) gives each case ID, the first failing line of the upstream
test and its corresponding route, with query strings omitted. 56 share the Cache Components
application. The other four concern dynamic data and IO.

The [fixture's marker](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/cache-components/app/getSentinelValue.tsx)
reads `process.env.NEXT_PHASE` when that part of the tree renders. vinext 1.4.9
[redirects the read](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/packages/vinext/src/index.ts#L9203-L9208)
to [a getter that also covers discovery and probing](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/packages/vinext/src/server/server-globals.ts#L58-L71).
We left the variable unset and separately checked output files, delivered HTML, repeated data
and browser behavior.

## Three local builds

We copied matching upstream route subtrees plus the original layout, middleware, config and
adapter into three isolated projects. We selected local GET paths with no external data service.
40 correspond directly to the first failed marker (37 pages and three GET handlers) and seven
provide controls. The remaining 20 historical cases have an empty `probe_field` and no inference
from this experiment. This reduced application and these probes do not reproduce all assertions
in any scored suite. No historical verdict changes.

| Observation on the 40 mapped paths                           | Next build + start | vinext KV | vinext Static Assets + KV |
| ------------------------------------------------------------ | -----------------: | --------: | ------------------------: |
| First tested marker said build on all five visits            |                 40 |         0 |                        27 |
| Found HTML or body snapshot before preview                   |                 40 |         0 |                        27 |
| All five responses identical to the stored file              |                 28 |         0 |                        27 |
| All five responses identical to a packaged Worker HTML asset |                N/A |         0 |                        27 |

The KV profile uses `--cdn-cache=data-cache --data-cache=kv`. Changing the first flag to
`--cdn-cache=static-assets` adds a CDN adapter and prerenders all eligible routes. Ten pages
and three handlers still reported runtime. The [versioned deployment guide](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/docs/deploying/cloudflare.mdx#L42-L51)
explains the difference between serving snapshots and warming a writable cache. No deploy or
cache warming was run. The [read-only asset cache](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/docs/caching.mdx#L309-L329)
retains packaged responses across tag invalidation and finite revalidation intervals. These 27
matches cannot be used as 27 restored passes or as evidence of working ISR.

## Where the phase marker gives an incomplete answer

- On [the one-second IO route](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/cache-components/app/cases/task/page.tsx)
  the [upstream test](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/cache-components/cache-components.test.ts#L112-L124)
  checks layout, page and inner markers. All three read build in Next and Static Assets. Next's
  stored shell lacked `<p>hello IO</p>`. Static Assets already contained it. The measured gap
  from the first body chunk containing `id="layout"` to the first containing the IO markup
  was **1022, 1025, 1045, 1061, 1019 ms** for Next and **0 ms** all five times for Static Assets.
  KV reported runtime in all three markers and delivered the IO markup **981, 986, 961, 1102,
  988 ms** later. KV preserved delayed delivery even with the opposite phase. These are local
  chunk observations, distinct from time to first byte and browser paint. Next also classified
  `/cases/io_mixed` and `/cases/use_cache_mixed` as partially prerendered. For both, Next
  delivered a body different from the stored shell while Static Assets sent the full saved body.
- Each profile returned one distinct value across five requests for `/date/now/cached` and
  `/random/cached`. The saved clock value predates preview for Next and Static Assets.
  KV created it after server launch. The two messages on both `/routes/io-cached` and
  `/routes/use_cache-cached` each had one distinct value. On `/routes/io-mixed` and
  `/routes/use_cache-mixed` the first had one distinct value, the second five, on every profile.
  This supports short-term reuse and dynamic evaluation. Expiry, persistence across restarts
  and background revalidation remain untested here.
- All five changing query strings were reflected by `/search/server/await`, `/search/server/use`,
  `/cases/dynamic_api_search_params_server` and `/routes/dynamic-url` on all three profiles.
  On `/search/client/use`, the [upstream test](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/cache-components/cache-components.search.test.ts#L38-L56)
  expects `#value` to be absent in initial HTML. Next omitted it and both vinext modes supplied
  the query in HTML. All **15/15** fresh browser contexts showed the requested value.
- All 705 GETs returned HTTP 200. On KV the [random-int page](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/cache-components/app/node-crypto/random-int/between/cached/page.tsx)
  lacked the page marker and both values on **5/5** requests. Next and Static Assets prerendered
  both. The KV render log and [original shard 22, lines 2299–2301](https://github.com/arkorlab/upwind/actions/runs/51748103096/job/159974810449)
  show `ERR_OUT_OF_RANGE`. Case `a6d218543e887a2bc451b21a` first failed the layout marker
  at `cache-components.node-crypto.test.ts:85`. A [standalone API check](phase-api.py) reproduced
  the additional error without vinext. Node returned a number for both calls. Local workerd
  accepted the two arguments but threw when the fixture's third argument was explicitly
  `undefined`. Compare the printed results since the diagnostic catches both exceptions.

## Evidence and rerun

[HTTP results](phase-http.csv) give one row per path and profile, five sequential requests
each. `phase` is the layout or JSON value. One case instead checks `inner`. B and R mean
build and runtime, a dash means absent. `sameBody` counts full UTF-8 text matches to the
route's stored HTML or body. `servedAsset` counts exact matches to any HTML in the generated
Worker static cache. The distinct columns count observed values for `#first` or `#value`
and `#second`, or the two JSON messages. Zero means no value was observed.
[Additional data](phase-extra.json) retains all task timings and browser results.

Linux x64, Node 24.24.0, pnpm 12.9.1, Next 16.5.3, vinext 1.4.9,
`@vinext/cloudflare` 1.5.1, `@cloudflare/vite-plugin` 2.2.3, Vite 8.4.5,
workerd 1.20261217.1, Playwright 1.61.0 and Chromium 151.0.7922.34. We reused the pinned
direct dependencies of the status probe. A fresh install may resolve different transitives.
The host was shared, with these commands limited to two CPUs. Vite warned about the optional
Images optimizer binding during Node prerender. These routes require no image optimization.

From the repository root with `NEXT` pointing to a clean upstream checkout at
`975316f40fa35190800c810527eeeeba42f09310`, and the browser installed as in the
[Form probe](README.md), set `NEXT_FORM_PLAYWRIGHT` to its absolute Playwright module path.
Choose available CPU numbers and free local ports 36784, 36785 and 36795.

```sh
set -eu
V="$PWD/benchmarks/compatibility-audit/reproductions/vinext"
RUN=$(mktemp -d)
cd "$RUN"
taskset -c 1,2 bash "$V/phase-control.sh" "$NEXT"
for mode in next data-cache static-assets; do
  taskset -c 1,2 node "$V/phase-read.mjs" "$mode" >"$mode.ndjson"
  taskset -c 1,2 node "$V/phase-browser.mjs" "$mode" >"$mode-browser.ndjson"
done
python3 "$V/phase-table.py" "$RUN" "$RUN/results"
python3 "$V/phase-api.py" node_modules/.pnpm/@cloudflare+workerd-linux-64@*/node_modules/@cloudflare/workerd-linux-64/bin/workerd
```

The first reduced pilot (`PHASE_REDUCED=1`) omitted all dynamic segments. Next's original
adapter rejected the build with “Expected segment routes in routing.dynamicRoutes when app
pages exist”. The Vite pilots built, then the shell encountered a trailing read error after
the script was edited during execution. No requests were scored from that pilot. We restored
the upstream `microtask_next_tick_immediate/[slug]` page across all profiles and built afresh.
All three builds succeeded. The first Next reader looked under the legacy `.next/server/app`
path. We repeated the requests on that same build using `.next/server/route-cache`.
The additional data retains both timing series and lists the response fields checked for
agreement across the two reads. A clean rerun only needs the corrected reader once.
