# vinext investigation

## Evidence and interpretation

The original [run](https://github.com/arkorlab/upwind/actions/runs/51748103096) was at `96e79f1c`.
Its report job (downloaded `0_report.txt`, lines 548–587) flags **39 suites** with at least
one unsuccessful deployment attempt, including 37 marked “not built” and two marked “not served”.
The website's 38 is consistent with subtracting the one preview configuration mistake. It is
not the count in the archived report. The official count of 1,147 failed verdicts retains that
case. The [partial run](https://github.com/arkorlab/upwind/actions/runs/51758237948)
was a separate experiment at `655cb8e3` with two suites on one shard, one pass and eight
failures. It cannot substitute for a complete measurement.

| Historical flagged suites                              | Files | Failed verdicts | Evidence                                                 |
| ------------------------------------------------------ | ----: | --------------: | -------------------------------------------------------- |
| Build prevented a running app                          |    27 |             171 | Includes two empty callbacks affected by setup failure   |
| Preview stopped                                        |     2 |               4 | Loader context 3, deployment ID 1                        |
| Correctly rejected invalid input, different diagnostic |     6 |               7 | E.g. favicon, two proxy messages, missing Sass           |
| Expected rejection, all cases passed                   |     3 |               0 | Public file collision and two proxy/middleware conflicts |
| Several builds, expected rejection actually succeeded  |     1 |               1 | Dynamic optional routing, 28 other passes                |
| Total                                                  |    39 |             183 | 964 failed verdicts outside flagged files                |

[groups.tsv](groups.tsv) records the specific signal for each of these suites. The row labels
apply to the failed verdicts alone. A fixture that checks build validation has already reached its
assertion when it catches the expected exception. For example,
[dynamic-optional-routing](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/dynamic-optional-routing/dynamic-optional-routing.test.ts#L255-L274)
successfully exercised invalid inputs before the unexpected successful start. A suite status
cannot be assigned blindly to all its tests.

[cases.tsv](cases.tsv) adds 280 identified cases from the other suites. Recreate with
`python3 cases.py /absolute/path/to/evidence` after the archive and log download. Remaining
unexplained cases stay unresolved in the shared matrix. Group IDs describe diagnostics and
hypotheses. Different names need not imply independent defects.

## What failed before a browser could exercise the application

- **107 failed verdicts across nine suites** share missing `navigation` or `prefetch` exports from
  [vinext's cache shim](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/packages/vinext/src/shims/cache.ts).
  Counts in shard order are 3, 24, 8, 10, 48, 5, 5, 2 and 2. Next.js 16.5.3 exports
  [both](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/packages/next/cache.d.ts)
  and documents them for [partial prefetching](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/docs/01-app/03-api-reference/04-functions/navigation.mdx).
  Removing these calls would change the application. A minimal page with both APIs built
  and returned HTTP 200 with Next.js. vinext failed in the RSC build with two MISSING_EXPORT
  errors. [Issue 5437](https://github.com/cloudflare/vinext/issues/5437) independently
  reproduces the build problem. [PR 5458](https://github.com/cloudflare/vinext/pull/5458)
  was merged on 2026-12-22, after the 1.4.9 release but before the comparison.
  Retest the next published version separately. Exporting a symbol alone cannot establish stage behavior.
- **16 failed verdicts** in `app-dir/next-font` share the unresolved bare filename in
  [fonts/index.js](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/next-font/fonts/index.js#L7).
  The tagged [plugin](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/packages/vinext/src/plugins/fonts.ts#L1270-L1286)
  emits an import of the exact path, so Vite treats it like a package. Next.js accepted the
  adjacent file and served HTTP 200. vinext reproduced the same resolution error as shard 23.
  Adding only `./` to the diagnostic page's font path restored build and HTTP 200. Neither this
  change nor [PR 5303](https://github.com/cloudflare/vinext/pull/5303) was applied to the official
  fixtures. The experiment does not establish the results of the 16 downstream assertions.
- Loader rules and aliases are a separate deployment constraint.
  [The tagged README](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/README.md#L914)
  explicitly directs users to Vite plugins. Shard 16 shows the unsupported asynchronous loader
  failing at `test-file-loader.js:5` when vinext invokes the loader without `resourceQuery`.
  This is unrelated to the deployment ID. See [loader work](https://github.com/cloudflare/vinext/pull/5065),
  [false aliases](https://github.com/cloudflare/vinext/pull/5476) and
  [Babel support](https://github.com/cloudflare/vinext/pull/5327). These proposed changes
  were open at inspection. A matching future release would require a fresh run.
- `nx-handling` pins React and React DOM 19.0.0 and uses an Nx executor in a nested application.
  Shard 54 fails importing `renderToReadableStream`. The installed React is outside
  [vinext's peer range](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/packages/vinext/package.json#L265-L267).
  Both harnesses detect App Router in `app/` or `src/app/`, missing the nested app. The comparison
  does not run the Nx executor. These four cases need a supported Nx setup retaining the app
  requirements and a separate migration experiment. A forced React upgrade would change the input.
- `turbopack-additional-roots` logged an early missing symlink before prebuild, then the fatal
  failure to resolve the private `next/dist/shared/lib/router/utils/format-url` from an external
  package. For `turbopack-postcss-multiple-configs`, CommonJS `module` is undefined after init
  changes the package type. The feature itself is explicitly Turbopack-only upstream. The
  extensionless JSON fixtures both fail to parse `data:2:8`. These observations do not isolate
  a single product defect. Keep the unresolved entries in the matrix.

## Failures after the preview announced its URL

Five additional suites have Miniflare `ERR_RUNTIME_FAILURE` despite the TCP check passing.
Assertions ran against a listener whose Worker failed to load. Their 85 failed verdicts are
classified separately as runtime observations. The logs alone do not map every request to a
particular isolate, so no individual feature should be declared broken from that count.

| Shard | Suite                                | Failed | First signal in shard log                       |
| ----: | ------------------------------------ | -----: | ----------------------------------------------- |
|    44 | middleware-general/test/node-runtime |     68 | L6722 global timer, L6733 runtime startup error |
|    53 | use-cache-og-image-top-level-await   |      1 | L3048 global timer inside opengraph-image       |
|    52 | use-cache-metadata-route-handler     |     12 | L3943 missing /bundle/assets/typewr__.ttf       |
|    19 | prerender-native-module              |      3 | L7056 bindings cannot find package.json         |
|    29 | relay-graphql-swc-single-project     |      1 | L3412 minified exception during initialization  |

The two timer fixtures use module-level `await` around `setTimeout`
([middleware](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/middleware-general/app/middleware-node.js#L13-L16),
[OG image](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/use-cache-og-image-top-level-await/og/generate-image.tsx#L7-L11)).
The direct workerd control reproduced the rejection at global scope (exit 1, internal_timers)
and passed with identical work in the handler (exit 0). An adapter could transform module evaluation.
Testing the timer by itself does not establish that all those assertions would then pass.
No production Worker was used.

## Diagnostics, gates and architecture

- Both `nullish-config` cases reached the successful “Hello World” assertion, then failed
  [a literal build-message match](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/nullish-config/nullish-config.test.ts#L16-L24).
  Other cases look for route glyphs or compiler warnings. Present these as checks of tooling.
  In the React SSR render-count case the upstream custom logs hook takes a snapshot before the
  render. A zero marker count cannot prove no render happened.
- Two metadata cases read `.next/server` for a compiler marker.
  [Upstream explicitly says deployments lack the bundle](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/metadata-streaming-parallel-routes/metadata-streaming-parallel-routes.test.ts#L41-L54).
  The original judge counts the successful inverted bodies for Upwind and failed bodies for
  vinext. This does not measure browser-visible metadata. Keep the other tests of the same
  fixture distinct.
- [empty-tests.tsv](empty-tests.tsv) links 50 callbacks per product, 23 from
  [the shared skip helper](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/lib/e2e-utils/index.ts#L382-L389)
  and 27 from individual tests. All 50 were raw passes on Upwind and OpenNext. On vinext 48
  passed and two `module-ids` placeholders failed in setup. The [AST scan](empty-tests.mjs)
  finds empty literal-title callbacks, requiring every direct registration of a matching title
  to be empty. It is a lower bound and cannot detect every runtime early return.
- In 60 cases the first reported difference was the literal `at buildtime` versus `at runtime`
  measured by a [NEXT_PHASE sentinel](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/cache-components/app/getSentinelValue.tsx).
  It measures what an API reported while rendering. It does not measure first-byte delivery.
  [Independent output and request probes](PHASE.md) separate phase labels from served
  snapshots, streaming and repeated cache use. They do not change the scored verdicts.
- The eight `app-dir/worker` failures survived the partial rerun. The shared
  [request listener](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/worker/worker.test.ts#L26-L37)
  asserts a deployment token on every URL containing `/_next/` under the Turbopack flag.
  A missing value can surface as a browser error before the worker-specific assertion.
  Static asset `?dpl` is [documented](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/docs/01-app/03-api-reference/05-config/01-next-config-js/deploymentId.mdx#L23-L36).
  Keep this unresolved until the offending URL and effect on the page have been identified.

## A configuration decision changes 37 HTTP observations

The [upstream test](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/prerendered-http-status-codes/index.test.ts#L4-L6)
explicitly requires production prerendering. Its static routes require no mutation or ISR.
On the same copied application, changing just the CLI choice from `--cdn-cache=data-cache`
to `--cdn-cache=static-assets` adds `cdn: staticAssetsAdapter()` and
`prerender: { routes: "*" }` to the generated Vite config. KV stays configured as the data cache.
[The versioned documentation](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/docs/caching.mdx#L309-L329)
specifically covers immutable HTML, RSC, redirects and error responses.

| 54 distinct GETs per build          | Matched status, Location and required HTML | Wrong status only | Wrong status and Location | Missing HTML content type only |
| ----------------------------------- | -----------------------------------------: | ----------------: | ------------------------: | -----------------------------: |
| Next.js 16.5.3, next start          |                                         54 |                 0 |                         0 |                              0 |
| vinext 1.4.9, KV data cache         |                                         17 |                 9 |                        18 |                             10 |
| vinext 1.4.9, Static Assets plus KV |                                         54 |                 0 |                         0 |                              0 |

[Recorded requests](status.csv) use manual redirect handling and `Accept: text/html`.
The 27 status differences were HTTP 200 responses at a Suspense boundary. The other ten
redirects had the expected 307/308 and destination but no HTML content type. This distinction
matters because a redirect can still navigate correctly. The status, Location, HTML flag
and three fallback element flags matched the Next.js control on all paths in Static Assets mode.
These are one observation per URL. They omit browser assertions, client navigation, hydration
and the dynamic `connection()` route. They cannot replace a Jest verdict.
The Static Assets build reported “Prerendered 61 routes (1 skipped)” and warned that the
Cloudflare image optimizer lacked an IMAGES binding during local Node prerendering.
The generated Worker config included that binding. These status URLs exercise no image
optimization, so this probe establishes nothing about image parity.

The 37 matching failed verdicts in original shard 22 have direct log evidence, including
an interleaved title at lines 4357–4359. We assign one configuration cause to these observed
differences. The benchmark used a writable, runtime cache for an immutable prerendering test.
This is a valid vinext deployment profile but it omits the setup needed for this fixture.
There is no evidence that all 60 other NEXT_PHASE failures share this cause.
Preserve the default KV run and separately declare an immutable prerendering profile before
running the suite. **Do not enable Static Assets globally.** It does not refresh snapshots on
revalidateTag, revalidatePath or finite ISR intervals. Testing the two features together requires
a writable response cache that can be seeded. The [warm-cache deployment flow](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/docs/caching.mdx#L358-L378)
uses a staged Worker. No remote deployment was attempted.

## What the two harnesses actually do

We checked [vinext 1.4.9](https://github.com/cloudflare/vinext/tree/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1).
At inspection, npm's latest stable tags were 1.4.9 for vinext and 1.5.1 for @vinext/cloudflare.
Changes merged later on main are separate from these published packages.

- The [official workflow](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/.github/workflows/nextjs-deploy-suite-run.yml#L397-L440)
  uses Node 24, the e2e and Turbopack test flags, filters, zero retries and a 240-second timeout.
  The [suite script](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/scripts/run-nextjs-deploy-suite.sh#L96)
  adapts upstream setup. The [deployment script](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/scripts/e2e-deploy.sh#L556-L775)
  aligns React for App Router, supplements missing dependencies, handles symlinked dependencies,
  relaxes peer checks, sets VINEXT_NEXT_DEPLOY_CACHE_CONTROL and uses the Node platform with
  prerendering and vinext start. It also writes a synthetic 256 kB CLI warning for particular
  fixtures. Do not copy the synthetic warning or transfer its CI totals to workerd.
- [The Upwind hook](https://github.com/arkorlab/upwind/blob/96e79f1cb3f75361ffb1d42488d5fca17c69abf6/tools/deploy-tests/src/account/vinext.ts)
  rewrites the manifest, adjusts old Sass, adds jiti for TS configs and aligns App Router React.
  It invokes vinext init with the Cloudflare platform, KV, Images locally, no further install,
  skipped compatibility and CSS conversion checks, then runs prebuild and any recognized prefix
  before vite build. Arbitrary postbuild steps are not reproduced. It writes an empty .next/trace
  for cleanup. Init switches to ESM, then the hook restores a previously absent package type
  and renames vite.config.ts to .mts for preview. Verify any CommonJS assumptions during build
  separately. The Cloudflare plugin runs RSC with an SSR child and the generated Worker uses
  vinext/server/fetch-handler, ASSETS, IMAGES and VINEXT_KV_CACHE. The inspector is disabled
  to prevent shared-port collisions. [Compatibility date generation](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/packages/vinext/src/init-cloudflare.ts#L467-L493)
  follows the clock. Our generated date was 2026-12-27. The original runs used different days.
- For deployment-skew the [fixture](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/segment-cache/deployment-skew/next.config.js)
  reads the ID at config load. With identical build output and no ID on preview, startup failed.
  Adding NEXT_DEPLOYMENT_ID only on preview gave HTTP 200 on both document and flight requests
  to /dynamic-page and /static-page. Flight responses had text/x-component and the expected
  x-nextjs-deployment-id. The historical harness mistake is already corrected on the audit branch.
  A source scan for NEXT_PUBLIC_BUILD_ID and NEXT_DEPLOYMENT_ID in e2e config files also found
  dynamic-chunk-dedupe. It provides a fallback. Its failures are not explained by this test.
  No blanket inference is made for inlined NEXT_PUBLIC_* values or the worker request listener.

## Reproduce the controls

Run from the Upwind checkout on Linux with Node 24.24.0, pnpm 12.9.1 and a clean Next.js
checkout at 975316f40fa35190800c810527eeeeba42f09310. Set NEXT and EVIDENCE to absolute
paths. The probe installs the pinned adapter manifest plus npm Next.js 16.5.3 in an empty
external directory, makes hard-linked dependency trees, and creates separate builds with
no production credentials. Keep the generated pnpm-lock.yaml and logs outside git.
Transitive dependencies are resolved on install and can differ from CI. For example
@types/node resolved to 26.6.12 in the small control versus 26.1.0 in the original run.

```sh
V="$PWD/benchmarks/compatibility-audit/reproductions/vinext"
SMALL=$(mktemp -d)
HTTP=$(mktemp -d)
(cd "$SMALL" && node "$V/probe.mjs" "$NEXT" >all.log)
(cd "$SMALL" && python3 "$V/timer.py" node_modules/.pnpm/@cloudflare+workerd-linux-64@*/node_modules/@cloudflare/workerd-linux-64/bin/workerd)
(cd "$HTTP" && node "$V/probe.mjs" "$NEXT" --http >all.log)
python3 "$V/compare.py" "$HTTP/all.log" >"$HTTP/status.csv"
diff -u "$V/status.csv" "$HTTP/status.csv"
```

[Small probe observations](probes.json) include the first readiness timeouts on skew and
the relative font control. The initial probe missed ANSI-colored output. An immediate
font retry hit a Vite lock while the previous process exited. With colors stripped and
shutdown awaited, both existing builds served successfully. The preview-only reruns
used `node "$V/probe.mjs" "$NEXT" --preview-only font-relative` or `skew` in SMALL.
The separate workerd timer test used 1.20261217.1, no bundle, and no network requests.
These controls are independent diagnostics. They do not modify the published fixture inputs.

To rescan empty callbacks, extract the verified per-shard archives downloaded by
[fetch.sh](../../scripts/fetch.sh) and use the repository TypeScript dependency.

```sh
for run in 51968340983 51734164043 51748103096; do
  for shard in $(seq 1 64); do
    unzip -oq "$EVIDENCE/$run/$shard.zip" 'results/*' -d "$EVIDENCE/$run/$shard"
  done
done
node "$V/empty-tests.mjs" "$NEXT" "$EVIDENCE" >"$HTTP/empty-tests.tsv"
diff -u "$V/empty-tests.tsv" "$HTTP/empty-tests.tsv"
python3 -B "$V/recheck.py" "$EVIDENCE/51748103096" "$NEXT" "$HTTP/vinext"
```

[recheck.py](recheck.py) consumes 64 fresh archives, run metadata and logs. It verifies
the Next revision, checks stopped suites against their own diagnostics, and matches failed
case evidence separately. Unknown signals stay unclassified for the shared script to retain
as unresolved. The HTTP configuration label is restricted to the two inspected KV-only
harness revisions. On the original archives this reproduces all 39 group rows and all 280
case rows, disregarding sort order. Do not substitute a targeted run for those archives.

## Browser trace of the shared Form test

[Upstream](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/next-form/default/shared-tests.util.ts#L19-L44)
expects a soft navigation, the transient loading state and the submitted value. The
[historical patch](https://github.com/arkorlab/upwind/blob/96e79f1cb3f75361ffb1d42488d5fca17c69abf6/tools/deploy-tests/src/prepare-upstream.ts)
added a pre-submit wait for a specific request header. For case `267895a74ca1aef81c3b5f98`
the [Actions log](https://github.com/arkorlab/upwind/actions/runs/51748103096/job/159974810388)
shows a timeout without a trace identifying its precise location.

[trace-form.mjs](trace-form.mjs) exercises the original `app` and `pages` sources and the
TypeScript config supplied by upstream, built once on the local KV profile. It opens a new
Chromium context per observation and rotates the wait order. A passive response listener
records the query, RSC, prefetch and render-mode headers only. Nothing intercepts requests.
Times in [form.json](form.json) are milliseconds since each trial began.

| Pre-submit condition                                    | Trials | Observations                                                      |
| ------------------------------------------------------- | -----: | ----------------------------------------------------------------- |
| No prefetch wait                                        |      5 | 5 showed #loading, submitted query and no document replacement    |
| Historical next-router-prefetch predicate               |      5 | 5 response waits expired before submit, after 60,074 to 60,162 ms |
| Either format, then check ok, finished and network idle |      5 | 5 showed #loading, submitted query and no document replacement    |

All 15 trials observed a successful HTTP 200 prefetch of `/search` with `rsc: 1`,
`x-vinext-rsc-render-mode: prefetch-loading-shell` and no `next-router-prefetch`.
This agrees with [Form's request construction](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/packages/vinext/src/shims/form.tsx#L334-L380).
The historical predicate cannot accept these responses. These are independent browser controls,
with the same input, click, query text and window marker as the upstream test. The probe checks
visibility for up to five seconds after click, then records any eventual result. The separate
[upstream interception test](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/next-form/default/next-form-prefetch.test.ts)
covers whether the loading state is displayed while navigation itself is blocked.
The trace does not prove the exact timeout site in the earlier CI attempt.

Use Playwright 1.61.0 outside the app tree. The default browser download was interrupted
during this audit. The recorded run used an already installed Chromium headless shell
151.0.7922.34, revision 1234. The probe selects this revision if present and otherwise
uses the browser installed with Playwright. The output records its version.

```sh
PW=$(mktemp -d)
FORM=$(mktemp -d)
npm install --no-fund --no-audit --ignore-scripts --prefix "$PW" playwright@1.61.0
node "$PW/node_modules/playwright/cli.js" install chromium --only-shell
export NEXT_FORM_PLAYWRIGHT="$PW/node_modules/playwright/index.mjs"
(cd "$FORM" && node "$V/probe.mjs" "$NEXT" --form form-vite >form.log)
tail -1 "$FORM/form.log"
```

## Attribution after the TCP check

The following controls use the pinned package versions and local workerd. The generated
workerd bundle uses the Vite plugin's build output v1 format. Each variant gets its own
build unless the experiment only adds missing files to the already built bundle.
These diagnostics change neither the submitted fixtures nor the scored outcomes.

### Relay is explicitly unsupported in the measured release

The original [Relay fixture](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/relay-graphql-swc-single-project/queries/pagesQuery.js)
uses a tagged template. Its config enables compiler.relay. Shard 29 lines 3412–3416 show a
minified exception in `graphql`. The [vinext release checker](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/packages/vinext/src/check.ts#L344-L347)
lists compiler.relay as unsupported. Running `node_modules/.bin/vinext check` on the copied
project printed “Relay graphql tag transform is not applied”. The harness skipped the check
but the missing transform is independent of that warning.

Both Vite builds succeeded. With the original source, GET / returned 500 and the stack again
showed `in graphql`. The only source change in the control imports the fixture's already
generated query at the same module boundary. The POST to /api/query then returned 200 and
GET / returned 200 with “Hello, World!”. One runtime failure is therefore classified as 10.
The change bypasses the need for a compiler transform in the diagnostic copy, so the
transformed copy is not eligible to receive a passing verdict.

### Module-level timers

The two middleware configurations have independent error records at shard 44 lines 6722
and 10592, both in internal_timers at setTimeout and the same location in bundle/index.js.
The suite had 35 failed cases with i18n and 33 without it. The extra Open Graph failure in
shard 53 points to opengraph-image at lines 3048–3053. The upstream sources use 100 ms
and 5,000 ms waits respectively. The tagged [vinext Worker test](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/tests/e2e/cloudflare-workers/fixture/app/top-level-await/panel.tsx#L5-L8)
explicitly distinguishes these waits from an already settled promise.

| Standalone workerd 2026-12-17                                     | Exit | Outcome                     |
| ----------------------------------------------------------------- | ---: | --------------------------- |
| Top-level setTimeout in entry module                              |    1 | Disallowed global operation |
| Same timer inside test handler                                    |    0 | PASS                        |
| Top-level timer in a module dynamically imported from the handler |    1 | Disallowed global operation |
| Same import, top-level await Promise.resolve()                    |    0 | PASS                        |

The [workerd probe](timer.py) serves two modules through a local Cap'n Proto test config.
Delaying the import by itself did not move a timer out of module scope.
A bundler may instead transform module evaluation, or an adapter may choose a different
execution environment. This evidence does not justify classifying the application's
features as unsupported by vinext. Code 14 is retained.

The application control exercises the non-i18n Node middleware variant. It copies the
upstream pages, middleware, support code and shared package, reuses the original redirects
and rewrites and sets the fixture's three environment variables. All three requests got 500
before moving the same 100 ms wait into the middleware function. That diagnostic copy
returned 307 to /somewhere and 200 on /ssr-page. The third request /test-node-fs still
returned 500 due to a missing /bundle/package.json. The original 68 failures cannot be
converted to successes by attributing their first visible failure to the timer alone.

### Packaging data in the Worker

Cloudflare's [file system documentation](https://developers.cloudflare.com/workers/runtime-apis/nodejs/fs/)
describes /bundle as read-only files for modules included in the Worker. This is a
current reference. For this experiment the installed Cloudflare Vite plugin 2.2.3
reads the Worker build output, including its manifest of additional modules. In the
middleware diagnostic above, adding only the generated app's package.json to that
manifest as a text module and copying the file into the bundle changed /test-node-fs
from 500 to 200 application/json. The redirect and SSR responses were unchanged.
We did not inspect the returned dependency keys in that probe.

The original Open Graph app also failed at the Worker’s global timer, returning 500 on
/first-post and /first-post/opengraph-image. Moving only the 5 s timer into generateImage
removed the startup error but both requests still returned 500. The page logged
ENOENT for /bundle/posts/first-post.txt. Supplying both text files from the fixture as
additional Worker modules in the same build changed the page to 200 with “First Post”
and the image to 200 image/png with a PNG signature. The original code deliberately
waits during module evaluation. A diagnostic that moves the wait cannot demonstrate
support for that original requirement.

The [native fixture](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/prerender-native-module/bindings/index.js)
performs a different lookup. It walks up from its caller's file to find package.json,
then attempts to load a compiled .node file. In original shard 19 the install log shows
node-gyp succeeded. Worker startup failed in the first lookup above a bundled worker-entry
URL. A successful build of a native binary on the runner does not establish its availability
in the Worker. All three results remain unresolved. The native fixture also needs fallback
rendering at /blog/second. Prepackaging just the statically generated index or first blog
page would not meet those requirements.

The metadata fixture has two module-level reads of the same
[font](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/use-cache-metadata-route-handler/app/custom-font/opengraph-image.tsx#L8-L12).
With the original build, all 13 URLs for the 12 cases returned 500. Adding only that
font as a data module restored Worker startup and yielded nine HTTP 200 responses with
the same application code. Adding both post files as text modules yielded eleven. The
two remaining 500 responses were /apple-icon and /twitter-image. The [records](runtime.json)
include MIME types and PNG signatures where applicable. The test suite also checks
specific contents and dimensions. These interventions do not establish which assertions
would pass. Neither a mandatory missing setup step nor a product bug has been established
from this file packaging difference, so the twelve cases remain code 14.

### Nx peer constraint and nested application

[nx-control.mjs](nx-control.mjs) copies the workspace and repeats the root build
selection on Node 24.24.0. [Recorded outcomes](runtime.json) include the exit codes
for the standalone named import and vite build. The fixture's 19.0.0 pair fails both.
The release imports [renderToReadableStream](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/packages/vinext/src/server/dev-server.ts#L50).
A separate migration trial changes the React packages using the harness's supported
React trio, 19.3.1. Both commands exited zero. But the successful root build printed
no route table. The three strings “Welcome @nx-next/next-nx-test”, “Hello, from API!”
and “Hello, from pages API!” occur in the nested sources and are absent from the generated
Worker output. Neither build ran the [required Nx executor](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/nx-handling/apps/next-nx-test/project.json#L6-L14).
The second trial did not run HTTP checks. Code 03 describes the missing supported peers
at the initial failure only. A zero build exit cannot resolve these four cases.

### Reproduction and limits

The following commands start from the shell variables defined above. The runtime probes use
a shared dependency manifest with the Relay fixture's three pinned additions to reduce
installation work. Each build gets a fresh application directory with hard-linked dependency
files. The checkout's APIs and assets stay unchanged. The optional variants that move a
delay, substitute a generated query or add VFS files are marked in the outputs. Do not
publish those outcomes as original test passes. VFS changes are deliberately confined to
the local generated build output. The sample files do not justify copying arbitrary files
from other applications into a distributed Worker.

```sh
WORKERS=$(mktemp -d)
NX=$(mktemp -d)
(cd "$WORKERS" && node "$V/probe.mjs" "$NEXT" --runtime >all.log)
(cd "$WORKERS/relay-vite" && node_modules/.bin/vinext check)
(cd "$NX" && node "$V/nx-control.mjs" "$NEXT" >all.log)
```

The optional `--runtime-node` and `--native` modes run in separate fresh directories.
The first is a Node control on npm Next.js. The second starts with the fixture's local
file packages, pnpm allowBuilds, node-gyp and Node headers. During the audit these
additional controls were stopped before the Node build and the native compilation
finished, respectively, to limit load on the shared machine. Neither contributed a
runtime result. An earlier Nx install without the environment's package proxy had
network retries and was stopped. The separately initialized control forwards the
package proxy to pnpm only.
