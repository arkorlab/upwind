# Findings: every cause of every failure

Written by `scripts/findings.ts` from [`results/root-causes.json`](results/root-causes.json), which also
lists the cases of each. Do not edit it by hand. What the classes mean is in
[`METHODOLOGY.md`](METHODOLOGY.md). "Published" counts the original runs and "corrected" the run of
the corrected harness; the two are never added up. A case in brackets after a suite failed there in
either run.

## OpenNext

| Cause                                                       | Classification                       | Published | Corrected | Comparable | Cause is                | What                                                                                                               |
| ----------------------------------------------------------- | ------------------------------------ | --------: | --------: | ---------: | ----------------------- | ------------------------------------------------------------------------------------------------------------------ |
| [ON-EDGE-BUILD-COLLATERAL](#on-edge-build-collateral)       | DOCUMENTED_UNSUPPORTED_FEATURE       |       371 |       371 |        371 | shown                   | Suites about something else whose fixture has one Edge route: no case of the suite ran                             |
| [ON-CC-HANG](#on-cc-hang)                                   | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |       144 |       144 |        144 | shown                   | Cache Components: a prerender at run time is cut short by the order in which workerd runs tasks                    |
| [ON-EDGE-BUILD](#on-edge-build)                             | DOCUMENTED_UNSUPPORTED_FEATURE       |        78 |        78 |         78 | shown                   | Cases of the Edge runtime: OpenNext stops while bundling                                                           |
| [ON-EDGE-SERVE](#on-edge-serve)                             | DOCUMENTED_UNSUPPORTED_FEATURE       |        72 |        72 |         72 | shown                   | An Edge route in an application that OpenNext did build: 500 at run time                                           |
| [ON-CC-POSTPONED](#on-cc-postponed)                         | CONFIRMED_ADAPTER_BUG                |        31 |        31 |         31 | shown                   | Cache Components: the postponed state of a partially prerendered page is not read                                  |
| [ON-PAGES-FALLBACK](#on-pages-fallback)                     | CONFIRMED_ADAPTER_BUG                |        27 |        28 |         28 | shown                   | Pages Router getStaticPaths fallback: true answers 500 on the first visit of a path                                |
| [ON-EDGE-BUILD-BESIDE](#on-edge-build-beside)               | DOCUMENTED_UNSUPPORTED_FEATURE       |        23 |        23 |         23 | shown                   | Cases of the Node.js runtime in suites about the Edge runtime: the same build stops                                |
| [ON-OG-CACHE](#on-og-cache)                                 | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |        21 |        21 |         21 | inferred                | metadata-dynamic-routes: "Could not resolve react-server-dom-webpack/client"                                       |
| [ON-CC-HANG-AND-POSTPONED](#on-cc-hang-and-postponed)       | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |        21 |        21 |         21 | shown                   | Cache Components: the resume data is not read, and the task order matters as well                                  |
| [ON-CC-AFTER-HANG](#on-cc-after-hang)                       | UNRESOLVED                           |        16 |        16 |         16 | several, not told apart | Cache Components: fails on the hang, and fails without it too                                                      |
| [ON-RENDER-TO-STRING](#on-render-to-string)                 | CONFIRMED_ADAPTER_BUG                |        13 |        13 |         13 | shown                   | react-dom/server has no renderToString in the Worker                                                               |
| [ON-LOCALE-FALSE](#on-locale-false)                         | CONFIRMED_ADAPTER_BUG                |        12 |        12 |         12 | shown                   | `locale: false` redirects and rewrites do not match the default locale                                             |
| [ON-MIDDLEWARE-HAS](#on-middleware-has)                     | CONFIRMED_ADAPTER_BUG                |        11 |        11 |         11 | shown                   | `has` and `missing` of a middleware matcher are ignored                                                            |
| [ON-NEXT-ERROR](#on-next-error)                             | CONFIRMED_ADAPTER_BUG                |        10 |        10 |         10 | shown                   | typescript, 404-page-custom-error: the development server is bundled, with Turbopack only                          |
| [ON-ESM-EXTERNALS](#on-esm-externals)                       | NEXTJS_IMPLEMENTATION_SPECIFIC       |        10 |        10 |         10 | inferred                | esm-externals: packages with import("fail") behind Math.random() < 0                                               |
| [ON-READ-EXIF](#on-read-exif)                               | LOCAL_PREVIEW_LIMITATION             |         8 |        10 |          9 | shown                   | The local stand-in for Cloudflare Images hangs on a cyclic EXIF, and on the pictures after it                      |
| [ON-ESM-JS](#on-esm-js)                                     | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         8 |         8 |          8 | inferred                | app-esm-js: the same unresolved files, and the ones of the development server                                      |
| [ON-EVAL](#on-eval)                                         | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         8 |         8 |          8 | shown                   | next-mcp-core: ajv compiles schemas with new Function                                                              |
| [ON-HASHED-EXTERNALS](#on-hashed-externals)                 | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         8 |         8 |          8 | inferred                | Externals that Turbopack names with a hash are not resolved                                                        |
| [ON-STATIC-404-HTML](#on-static-404-html)                   | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         6 |         6 |          6 | several, not told apart | A missing static file gets the HTML 404 page                                                                       |
| [ON-TRAILING-SLASH](#on-trailing-slash)                     | CONFIRMED_ADAPTER_BUG                |         6 |         6 |          6 | shown                   | trailingSlash: what follows a second question mark is lost in the redirect                                         |
| [ON-CC-OTHER](#on-cc-other)                                 | UNRESOLVED                           |         5 |         5 |          5 | several, not told apart | Cache Components: failures left with the resume data read and the task order patched, with no server error         |
| [ON-COMPRESSION](#on-compression)                           | LOCAL_PREVIEW_LIMITATION             |         5 |         5 |          5 | shown                   | The response is not compressed by the local preview                                                                |
| [ON-NEXT-DATA-QUERY](#on-next-data-query)                   | CONFIRMED_ADAPTER_BUG                |         5 |         5 |          5 | shown                   | __nextDataReq is seen in the query of a data request (adapter-route-i18n, getserversideprops)                      |
| [ON-TREE-SHAKING](#on-tree-shaking)                         | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         4 |         4 |          4 | inferred                | turbopackModuleFragments: esbuild "Cannot assign to b because it is a constant"                                    |
| [ON-SERVICE-WORKER-IMMUTABLE](#on-service-worker-immutable) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         3 |         3 |          3 | shown                   | The service worker of Next.js 16.5 is served as immutable for a year                                               |
| [ON-READ-ONE-GLOBAL](#on-read-one-global)                   | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         3 |         3 |          3 | inferred                | Instrumentation in one global                                                                                      |
| [ON-UNDICI](#on-undici)                                     | NEXTJS_IMPLEMENTATION_SPECIFIC       |         3 |         3 |          3 | shown                   | undici-fetch: the globals are the ones of undici                                                                   |
| [ON-ORIGIN-THEN-OTHER](#on-origin-then-other)               | UNRESOLVED                           |         2 |         2 |          2 | not found               | on-demand-prerender-error-boundary: two cases that fail with PORT as well                                          |
| [ON-NATIVE-ADDON](#on-native-addon)                         | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         2 |         2 |          2 | shown                   | A native addon cannot be loaded                                                                                    |
| [ON-CC-SET-IMMEDIATE](#on-cc-set-immediate)                 | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         1 |         1 |          1 | shown                   | Cache Components: awaiting setImmediate of node:timers/promises answers 500                                        |
| [ON-DRAFT-UNLISTED](#on-draft-unlisted)                     | UNRESOLVED                           |         1 |         1 |          1 | not found               | dynamic-params-request-modes: draft preview of a path not listed                                                   |
| [ON-INTERCEPTION-REWRITE](#on-interception-rewrite)         | UNRESOLVED                           |         1 |         1 |          1 | not found               | interception-dynamic-segment-middleware: the rewrite header names the plain route                                  |
| [ON-BASEPATH-EXTERNAL](#on-basepath-external)               | UNRESOLVED                           |         1 |         1 |          1 | not found               | basePath: a rewrite with basePath: false                                                                           |
| [ON-DECODE-ERROR](#on-decode-error)                         | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         1 |         1 |          1 | inferred                | middleware-trailing-slash: a path that cannot be decoded answers 500                                               |
| [ON-REVALIDATE-REASON](#on-revalidate-reason)               | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         1 |         1 |          1 | shown                   | revalidate-reason: a stale page is revalidated with reason on-demand                                               |
| [ON-PROXY-RESPONSE-HEADERS](#on-proxy-response-headers)     | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         1 |         1 |          1 | inferred                | docs-router-contract: headers of next.config are missing from a response the middleware gives itself               |
| [ON-SERVER-ASSETS](#on-server-assets)                       | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         1 |         1 |          1 | inferred                | new URL("./file", import.meta.url) in an API route: the file is not in the Worker                                  |
| [ON-STYLED-JSX](#on-styled-jsx)                             | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         1 |         1 |          1 | inferred                | styled-jsx-dynamic: "Could not resolve styled-jsx/style.js"                                                        |
| [ON-WELL-KNOWN-SLASH](#on-well-known-slash)                 | CONFIRMED_ADAPTER_BUG                |         0 |         1 |          1 | shown                   | trailingSlash: a file below /.well-known without an extension is redirected to a path with a slash                 |
| [ON-STUB-ADAPTER](#on-stub-adapter)                         | BENCHMARK_CONFIGURATION_ERROR        |        66 |         0 |          0 | shown                   | app-dir/cache-components: the harness left NEXT_ENABLE_ADAPTER=1, so the fixture built with a stub Next.js adapter |
| [ON-READ-X-VERCEL-CACHE](#on-read-x-vercel-cache)           | VERCEL_INFRASTRUCTURE_SPECIFIC       |        34 |        34 |          0 | shown                   | The case reads x-vercel-cache                                                                                      |
| [ON-READ-RUNTIME-LOGS](#on-read-runtime-logs)               | VERCEL_INFRASTRUCTURE_SPECIFIC       |        34 |        34 |          0 | shown                   | Spans read with the CLI of Vercel                                                                                  |
| [ON-REFERENCE-FAILS](#on-reference-fails)                   | VERCEL_INFRASTRUCTURE_SPECIFIC       |        33 |        34 |          0 | shown                   | Cache Components and prerender cases that plain next start fails too                                               |
| [ON-ASSETS-FIRST](#on-assets-first)                         | BENCHMARK_CONFIGURATION_ERROR        |        30 |         0 |          0 | shown                   | Files of public/, and those under an assetPrefix, do not pass middleware, rewrites and next.config headers         |
| [ON-SERVICE-WORKER](#on-service-worker)                     | BENCHMARK_CONFIGURATION_ERROR        |         9 |         0 |          0 | shown                   | The service worker of Next.js 16.5 is served without Service-Worker-Allowed                                        |
| [ON-APP-PATH](#on-app-path)                                 | BENCHMARK_CONFIGURATION_ERROR        |         7 |         0 |          0 | shown                   | Applications below the root or with their own output directory: OpenNext run in the wrong place                    |
| [ON-TYPES](#on-types)                                       | BENCHMARK_CONFIGURATION_ERROR        |         7 |         0 |          0 | shown                   | use-params: the open-next.config.ts the harness adds fails the type check of the fixture                           |
| [ON-DIST-DIR](#on-dist-dir)                                 | MISSING_REQUIRED_SETUP               |         5 |         0 |          0 | shown                   | nx-handling, upward-distdir: the output directory is outside of the application                                    |
| [ON-OUTPUT-EXPORT](#on-output-export)                       | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         5 |         5 |          0 | shown                   | `output: 'export'` is not built                                                                                    |
| [ON-IMAGES](#on-images)                                     | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         2 |         2 |          0 | inferred                | /_next/image of a local URL served by a Route Handler answers 404                                                  |
| [ON-READ-HTML-404](#on-read-html-404)                       | VERCEL_INFRASTRUCTURE_SPECIFIC       |         2 |         2 |          0 | inferred                | An HTML 404 for a subresource                                                                                      |
| [ON-ORIGIN-ENV](#on-origin-env)                             | TEST_HARNESS_BUG                     |         2 |         0 |          0 | shown                   | on-demand-prerender-error-boundary: the fixture needs VERCEL_URL or PORT                                           |
| [ON-RUNTIME-LOGS](#on-runtime-logs)                         | VERCEL_INFRASTRUCTURE_SPECIFIC       |         2 |         2 |          0 | shown                   | Spans read from the runtime logs with the CLI of Vercel (rewrite to an external origin)                            |
| [ON-VERCEL-PARAMS](#on-vercel-params)                       | VERCEL_INFRASTRUCTURE_SPECIFIC       |         1 |         1 |          0 | shown                   | incremental-cache-path-traversal: the split parameters of an adapter deployment                                    |
| [ON-BROWSER-CONNECT](#on-browser-connect)                   | ENVIRONMENT_OR_RESOURCE_FAILURE      |         1 |         0 |          0 | shown                   | app-i18n-contract: the browser of the runner was gone                                                              |
| [ON-FAILING-TEST-PASSED](#on-failing-test-passed)           | TEST_HARNESS_BUG                     |         1 |         1 |          0 | shown                   | docs-route-selection: /_error answers 404 as documented, and is counted as failed                                  |
| [ON-GATE-BODY-FAILED](#on-gate-body-failed)                 | TEST_HARNESS_BUG                     |         0 |         0 |          0 | shown                   | Cases upstream marks as failing on such a deployment, failed as announced, counted as failed                       |

### ON-EDGE-BUILD-COLLATERAL

**Suites about something else whose fixture has one Edge route: no case of the suite ran**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: build · cause: shown · failed cases: 371 published, 371 corrected, 371 of them comparable

- **Suites:** `e2e/app-dir/app/index.test.ts` (102), `e2e/app-dir/app-static/app-static.test.ts` (89), `e2e/middleware-general/test/node-runtime.test.ts` (66), `e2e/middleware-general/test/index.test.ts` (64), `e2e/app-dir/app-middleware/app-middleware.test.ts` (20), 9 more
- **Expected:** The case is about routing, caching, middleware, streaming...
- **Actual:** The whole application is not built, so every case fails with the same build error
- **Error:** `✘ [ERROR] Could not resolve "/tmp/next-test-1798178433549-982/.open-next/server-functions/default/.next/server/edge/chunks/[root-of-the-server]__0qh30p3jm08li._.js"`
- **Root cause:** Same cause as ON-EDGE-BUILD. The behaviour the case names was never exercised with OpenNext, so these cases say nothing about it.
- **Evidence:** 371 case(s) in 14 suite(s): app-dir/app/index.test.ts (102), app-dir/app-static/app-static.test.ts (89), middleware-general/test/node-runtime.test.ts (66), middleware-general/test/index.test.ts (64), app-dir/app-middleware/app-middleware.test.ts (20), app-dir/app-middleware-proxy/app-middleware-proxy.test.ts (14), react-version/react-version.test.ts (4), streaming-ssr/index.test.ts (4), react-current-version/react-current-version.test.ts (3), app-dir/app/useReportWebVitals.test.ts (1), app-dir/rsc-basic/rsc-basic-blocking-ssr.test.ts (1), app-dir/rsc-basic/rsc-basic-external-browser-runtime.test.ts (1), app-dir/rsc-basic/rsc-basic-react-experimental.test.ts (1), instrumentation-hook/instrumentation-hook.test.ts (1); `next start` passes every one of them with the Edge routes written as Node.js ones (run 52083679298), so none of them asks for the Edge runtime
- **Sources:** @opennextjs/aws@4.3.1 packages/open-next/src/build/copyTracedFiles.ts:195-210; opennext.js.org/cloudflare (Overview: Edge runtime not supported; get-started step 9: remove any `export const runtime = "edge"`)
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/opennext/edge-route`
- **Remedy:** Report as "blocked by an Edge route in the same fixture"; a diagnostic lane that removes the Edge declarations shows what the other cases do
- **After it:** With the Edge routes written as Node.js ones (run 52083671900, results/diagnostics/opennext-edge-routes.csv) 293 of the 371 pass. 78 fail for a further reason, 66 of them in middleware-general/test/node-runtime.test.ts, where the middleware on the Node.js runtime answers 500. `next start` passes all 371 so (run 52083679298).
- **What remains uncertain:** One obstacle, met first. What is behind it was looked at for the 66, and not for the other 12.

### ON-CC-HANG

**Cache Components: a prerender at run time is cut short by the order in which workerd runs tasks**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: shown · failed cases: 144 published, 144 corrected, 144 of them comparable

- **Suites:** `e2e/app-dir/param-matching-routing/param-matching-routing.test.ts` (19), `e2e/app-dir/segment-cache/prefetch-static-shell/prefetch-static-shell.test.ts` (16), `e2e/app-dir/segment-cache/vary-params-base-dynamic/vary-params-base-dynamic.test.ts` (14), `e2e/app-dir/segment-cache/prefetch-app-shell/prefetch-app-shell.test.ts` (12), `e2e/app-dir/segment-cache/cached-navigations/cached-navigations.test.ts` (11), 24 more
- **Expected:** A dynamic path not in generateStaticParams is prerendered on its first visit and served
- **Actual:** In most suites 500: workerd "your Worker's code had hung", and later requests for the path get 500, "This promise was created by a request that has since ended". In 17 cases no server error: a prefetch or a page without the content the prerender should have made
- **Error:** `page.waitForSelector: Timeout 5000ms exceeded. | Call log: | - waiting for locator('#root-params') to be visible | 586 | || server log: The Workers runtime canceled this request because it detected that your Worker's code had hung`
- **Root cause:** A prerender of Next.js is a sequence of setTimeout(0) tasks, and the immediates React schedules in one of them have to run before the next, once the microtasks are done. Next.js arranges that with process.nextTick and with _idleStart of a timer. In workerd nextTick is a microtask among the others and a timer has no _idleStart, so the immediates run too early, the prerender is cut short and never completes. The adapter does not compensate; it warns at build that Cache Components are not fully supported. The Batcher of the response cache (one request waiting for the promise of another) only spreads the failure to later requests: with it removed the same 31 cases fail
- **Evidence:** 144 case(s); 29 suite(s): app-dir/param-matching-routing/param-matching-routing.test.ts (19), app-dir/segment-cache/prefetch-static-shell/prefetch-static-shell.test.ts (16), app-dir/segment-cache/vary-params-base-dynamic/vary-params-base-dynamic.test.ts (14), app-dir/segment-cache/prefetch-app-shell/prefetch-app-shell.test.ts (12), app-dir/segment-cache/cached-navigations/cached-navigations.test.ts (11), app-dir/segment-cache/vary-params/vary-params.test.ts (9), app-dir/param-matching-ensure-static/param-matching-ensure-static.partial-prefetching.test.ts (7), app-dir/param-matching-ensure-static/param-matching-ensure-static.test.ts (7), app-dir/fallback-shells/fallback-shells.test.ts (6), app-dir/segment-cache/prefetch-inlining/prefetch-inlining.test.ts (5), app-dir/adapter-route-navigation/adapter-route-navigation.test.ts (4), app-dir/ensure-static-navigation-runtime/ensure-static-navigation-runtime.partial-prefetching.test.ts (4); results/diagnostics/opennext-cache-components.csv has each case under each change
- **Sources:** next/src/server/app-render/app-render-scheduling.ts; next/src/server/node-environment-extensions/fast-set-immediate.external.ts:322-380; next/src/lib/batcher.ts; opennextjs-cloudflare@1.21.2 packages/cloudflare/src/cli/build/build.ts:101; opennextjs-cloudflare@1.21.2 packages/cloudflare/src/cli/build/patches/plugins/use-cache-dedupe.ts
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/opennext/cache-components-blocking, task-order`
- **Remedy:** None by configuration. A scheduler in the adapter
- **After it:** DIAGNOSIS ONLY, the built Worker patched with the task scheduler of Upwind, with maxPostponedStateSize 25mb and NEXT_ENABLE_ADAPTER=0: 140 of the 144 pass, and no log has the hang any more. With NEXT_ENABLE_ADAPTER=0 and 25mb and no patch, the 85 of them that were tried all fail
- **What remains uncertain:** 4 cases (non-ascii-cache-tags) are here by the error in their log alone: their application reads a host at build that the diagnosis could not reach. Each case was run once with the patch

### ON-EDGE-BUILD

**Cases of the Edge runtime: OpenNext stops while bundling**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: build · cause: shown · failed cases: 78 published, 78 corrected, 78 of them comparable

- **Suites:** `e2e/edge-pages-support/index.test.ts` (8), `e2e/module-layer/module-layer.test.ts` (7), `e2e/import-conditions/import-conditions.test.ts` (6), `e2e/streaming-ssr-edge/streaming-ssr-edge.test.ts` (5), `e2e/edge-compiler-can-import-blob-assets/index.test.ts` (5), 21 more
- **Expected:** An Edge runtime page or API route is built and served
- **Actual:** `opennextjs-cloudflare build` stops: "<page> cannot use the edge runtime" or "Could not resolve .next/server/edge/chunks/..."
- **Error:** `✘ [ERROR] Could not resolve "/tmp/next-test-1798177943034-279/.open-next/server-functions/default/.next/server/edge/chunks/[root-of-the-server]__06j_r1yfn6whk._.js"`
- **Root cause:** The fixture declares runtime edge/experimental-edge. OpenNext for Cloudflare supports the Node.js runtime only and says so.
- **Evidence:** 78 cases in 26 suites. 60 are in suites about the Edge runtime. 18 stand among others in the suites of ON-EDGE-BUILD-COLLATERAL, and `next start` fails them as well once the route is written for Node.js (run 52083679298), so it is the Edge runtime that they ask for; every fixture checked by grep: each has a file with runtime edge (edge-can-use-wasm-files declares it in the test file)
- **Sources:** @opennextjs/aws@4.3.1 packages/open-next/src/build/copyTracedFiles.ts:195-210; opennext.js.org/cloudflare (Overview: Edge runtime not supported; get-started step 9: remove any `export const runtime = "edge"`)
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/opennext/edge-route`
- **Remedy:** None inside a fair lane: count as unsupported by design and show it apart from defects
- **After it:** edge-runtime-pages-api-route with webpack: 2 of 2 still fail; the minimal application with webpack: build stops

### ON-EDGE-SERVE

**An Edge route in an application that OpenNext did build: 500 at run time**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: assertion · cause: shown · failed cases: 72 published, 72 corrected, 72 of them comparable

- **Suites:** `e2e/app-dir/app-routes/app-custom-routes.test.ts` (8), `e2e/app-dir/metadata-streaming-edge-bots/metadata-streaming-edge-bots.test.ts` (7), `e2e/app-dir/actions-unrecognized/actions-unrecognized.test.ts` (6), `e2e/app-dir/draft-mode/draft-mode.test.ts` (5), `e2e/app-dir/actions/app-action-node-middleware.test.ts` (5), 26 more
- **Expected:** The Edge page or route answers
- **Actual:** 500, "Cannot read properties of undefined (reading 'default')" in the server log
- **Error:** `page.waitForSelector: Timeout 5000ms exceeded. | Call log: | - waiting for locator('form#form-complex-argument button[type="submit"]') to be visible | 586 |`
- **Root cause:** The build passes over an Edge App Router entry in silence and its module is not in the Worker
- **Evidence:** 72 case(s): {'failed': 72}; 31 suite(s): app-dir/app-routes/app-custom-routes.test.ts (8), app-dir/metadata-streaming-edge-bots/metadata-streaming-edge-bots.test.ts (7), app-dir/actions-unrecognized/actions-unrecognized.test.ts (6), app-dir/actions/app-action-node-middleware.test.ts (5), app-dir/actions/app-action.test.ts (5), app-dir/draft-mode/draft-mode.test.ts (5), app-dir/next-image/next-image.test.ts (4), app-dir/next-after-app-deploy/index.test.ts (3), app-dir/next-font/next-font.test.ts (3), app-dir/edge-route-catchall/edge-route-catchall.test.ts (2), app-dir/edge-route-rewrite/edge-route-rewrite.test.ts (2), app-dir/not-found/conflict-route/index.test.ts (2)
- **Sources:** opennext.js.org/cloudflare (Overview: Edge runtime not supported; get-started step 9: remove any `export const runtime = "edge"`)
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/opennext/edge-route`
- **Remedy:** As ON-EDGE-BUILD. An adapter that refused at build time would be clearer.
- **After it:** with webpack the build stops instead: app-simple-routes went from 1 failed of 2 to 2 of 2, so the 281 cases that pass beside the 72 in these 31 suites would be lost
- **What remains uncertain:** assigned by the error in the log of the suite together with an Edge file in its fixture, not case by case

### ON-CC-POSTPONED

**Cache Components: the postponed state of a partially prerendered page is not read**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 31 published, 31 corrected, 31 of them comparable

- **Suites:** `e2e/app-dir/fallback-shells/fallback-shells.test.ts` (8), `e2e/app-dir/resume-data-cache/resume-data-cache.partial-prefetching.test.ts` (5), `e2e/app-dir/resume-data-cache/resume-data-cache.test.ts` (5), `e2e/app-dir/param-matching-root-params/param-matching-root-params.test.ts` (4), `e2e/app-dir/mpa-server-action-html/mpa-server-action-html.test.ts` (4), 3 more
- **Expected:** The dynamic part of the page is resumed
- **Actual:** "Failed to parse postponed state" (RangeError) in the log; the dynamic part never arrives
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality | Expected: "PUBLISHED" | Received: "" || server log: Failed to parse postponed state`
- **Root cause:** Next.js inflates the resume data with maxOutputLength = 5 x experimental.maxPostponedStateSize (default 100 MB, so 500 MiB); node:zlib of workerd refuses more than 128 MiB. OpenNext neither lowers the setting nor documents it. This repository sets it to 25mb for OpenNext in its build and Cache Components comparison and did not here: the two published tables use different setups
- **Evidence:** 31 case(s); 8 suite(s): app-dir/fallback-shells/fallback-shells.test.ts (8), app-dir/resume-data-cache/resume-data-cache.partial-prefetching.test.ts (5), app-dir/resume-data-cache/resume-data-cache.test.ts (5), app-dir/mpa-server-action-html/mpa-server-action-html.test.ts (4), app-dir/param-matching-root-params/param-matching-root-params.test.ts (4), app-dir/use-cache-default-profile-expire-zero/use-cache-default-profile-expire-zero.test.ts (2), app-dir/use-cache-short-stale/use-cache-short-stale.test.ts (2), app-dir/draft-mode-resume-data-cache/draft-mode-resume-data-cache.test.ts (1); results/diagnostics/opennext-cache-components.csv has each case under each change
- **Sources:** next/src/server/resume-data-cache/resume-data-cache.ts:288-299; benchmarks/build-comparison/overlays/opennext/cache-components/next.config.mjs; benchmarks/build-comparison/src/targets/opennext.ts:106-119
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/opennext/cache-components-minimal (GET /)`
- **Remedy:** experimental.maxPostponedStateSize: "25mb", one line of public Next.js configuration, stated as an addition to the documented setup
- **After it:** With maxPostponedStateSize 25mb and NEXT_ENABLE_ADAPTER=0: 21 of the 31 pass. The other 10 (resume-data-cache) could not be built where this was tried
- **What remains uncertain:** resume-data-cache (10 cases) is here by the error in its log alone: it reads a host at build that the diagnosis could not reach

### ON-PAGES-FALLBACK

**Pages Router getStaticPaths fallback: true answers 500 on the first visit of a path**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 27 published, 28 corrected, 28 of them comparable

- **Suites:** `e2e/prerender.test.ts` (6), `e2e/gssp-redirect-base-path/gssp-redirect-base-path.test.ts` (4), `e2e/gssp-redirect/gssp-redirect.test.ts` (4), `e2e/preview-fallback/preview-fallback.test.ts` (4), `e2e/dynamic-optional-routing-root-fallback/dynamic-optional-routing-root-fallback.test.ts` (3), 5 more
- **Expected:** The fallback page, then the data
- **Actual:** 500, "Invariant: received non-pages cache entry in pages handler"
- **Error:** `page.waitForSelector: Timeout 10000ms exceeded. | Call log: | - waiting for locator('#success') to be visible || server log: received non-pages cache entry`
- **Root cause:** createAssets types a cache file that has html and no json as "app"; the fallback html of a Pages Router page has no json, so it comes back as an APP_PAGE entry and the pages handler of Next.js 16.5.3 refuses it
- **Evidence:** 28 case(s): {'failed': 27, 'passed': 1}; 10 suite(s): prerender.test.ts (6), gssp-redirect-base-path/gssp-redirect-base-path.test.ts (4), gssp-redirect/gssp-redirect.test.ts (4), preview-fallback/preview-fallback.test.ts (4), dynamic-optional-routing-root-fallback/dynamic-optional-routing-root-fallback.test.ts (3), i18n-data-fetching-redirect/redirect-from-context.test.ts (2), i18n-data-fetching-redirect/redirect.test.ts (2), dynamic-optional-routing/dynamic-optional-routing.test.ts (1), fallback-route-params/fallback-route-params.test.ts (1), prerender-crawler.test.ts (1); prerender.test.ts "should not error when rewriting to fallback dynamic SSG page" asks for /some-rewrite/<a random number>. The published run drew 2, whose page is prerendered, and passed. OpenNext failed it in the four later runs, which drew 12, 19, 60 and 99; next start and vinext passed it with 7, 14, 56, 70, 88 and 90
- **Sources:** @opennextjs/aws@4.3.1 packages/open-next/src/build/createAssets.ts:233; next/src/server/route-modules/pages/pages-handler.ts:749-751
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/opennext/pages-router (GET /post/new)`
- **Remedy:** A fix in the adapter
- **After it:** none by configuration; minimal application fails the same way with Turbopack and webpack, next start passes

### ON-EDGE-BUILD-BESIDE

**Cases of the Node.js runtime in suites about the Edge runtime: the same build stops**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: build · cause: shown · failed cases: 23 published, 23 corrected, 23 of them comparable

- **Suites:** `e2e/middleware-request-header-overrides/test/index.test.ts` (6), `e2e/module-layer/module-layer.test.ts` (6), `e2e/import-conditions/import-conditions.test.ts` (6), `e2e/switchable-runtime/index.test.ts` (2), `e2e/app-dir/edge-x-middleware-set-cookie/edge-x-middleware-set-cookie.test.ts` (1), 2 more
- **Expected:** A page, a route or a middleware of the Node.js runtime does what the case asks
- **Actual:** The application has an Edge route as well, so it is not built, and the case fails with that error
- **Error:** `✘ [ERROR] Could not resolve "/tmp/next-test-1798177943034-279/.open-next/server-functions/default/.next/server/edge/chunks/[root-of-the-server]__06j_r1yfn6whk._.js"`
- **Root cause:** Same cause as ON-EDGE-BUILD. What the case names was never exercised with OpenNext.
- **Evidence:** 23 cases that name the Node.js runtime, or a backend, page or route that is no Edge one, beside others of the same suite that do name the Edge runtime: import-conditions (6), middleware-request-header-overrides (6), module-layer (6), switchable-runtime (2), edge-x-middleware-set-cookie, edge-runtime-pages-api-route and og-api (1 each)
- **Sources:** @opennextjs/aws@4.3.1 packages/open-next/src/build/copyTracedFiles.ts:195-210; opennext.js.org/cloudflare (Overview: Edge runtime not supported; get-started step 9: remove any `export const runtime = "edge"`)
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/opennext/edge-route`
- **Remedy:** None inside a fair lane: count as unsupported by design and show it apart from defects
- **After it:** not tried: `edgeRoutes=nodejs` was run on the 14 suites of ON-EDGE-BUILD-COLLATERAL

### ON-OG-CACHE

**metadata-dynamic-routes: "Could not resolve react-server-dom-webpack/client"**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: build · cause: inferred · failed cases: 21 published, 21 corrected, 21 of them comparable

- **Suites:** `e2e/app-dir/metadata-dynamic-routes/index.test.ts` (21)
- **Expected:** The application is built
- **Actual:** esbuild stops on react-server-dom-webpack required by next/dist/server/og/cache-image-response.js and app-render/react-server.node.js
- **Error:** `✘ [ERROR] Could not resolve "react-server-dom-webpack/client"`
- **Root cause:** The name exists only as an alias inside the builds of Next.js; the adapter bundles these traced files of next/dist with esbuild, which has no such alias
- **Evidence:** 21 case(s): {'failed': 21}; 1 suite(s): app-dir/metadata-dynamic-routes/index.test.ts (21)
- **Sources:** next/dist/server/og/cache-image-response.js:19
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/metadata-dynamic-routes/index.test.ts'`
- **Remedy:** A fix in the adapter
- **After it:** not run
- **What remains uncertain:** what makes the file reachable in this fixture was not reduced; the fixture has an Edge twitter-image as well

### ON-CC-HANG-AND-POSTPONED

**Cache Components: the resume data is not read, and the task order matters as well**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: shown · failed cases: 21 published, 21 corrected, 21 of them comparable

- **Suites:** `e2e/app-dir/segment-cache/prefetch-runtime/prefetch-runtime.test.ts` (7), `e2e/app-dir/sub-shell-generation/sub-shell-generation.test.ts` (6), `e2e/app-dir/prefetch-true-instant/prefetch-true-instant.test.ts` (2), `e2e/app-dir/segment-cache/cached-navigations/cached-navigations-partial-prefetching.test.ts` (2), `e2e/app-dir/metadata-streaming-cache-components/metadata-streaming-cache-components-default-bots.test.ts` (1), 3 more
- **Expected:** As ON-CC-HANG and ON-CC-POSTPONED
- **Actual:** Both errors in one server log
- **Error:** `Error: expect(received).toEqual(expected) // deep equality | - Expected - 1 | + Received + 22 | - Array [] || server log: The Workers runtime canceled this request because it detected that your Worker's code had hung || server log: created by a request that has since ended || server log: Failed to p`
- **Root cause:** As ON-CC-POSTPONED and ON-CC-HANG. maxPostponedStateSize alone does not make these pass; with the task order patched too, they do
- **Evidence:** 21 case(s); 8 suite(s): app-dir/segment-cache/prefetch-runtime/prefetch-runtime.test.ts (7), app-dir/sub-shell-generation/sub-shell-generation.test.ts (6), app-dir/prefetch-true-instant/prefetch-true-instant.test.ts (2), app-dir/segment-cache/cached-navigations/cached-navigations-partial-prefetching.test.ts (2), app-dir/metadata-streaming-cache-components/metadata-streaming-cache-components-default-bots.test.ts (1), app-dir/mpa-server-action-html/mpa-server-action-html.test.ts (1), app-dir/segment-cache/cached-navigations/cached-navigations-global-runtime.test.ts (1), app-dir/segment-cache/cached-navigations/cached-navigations-root-params.test.ts (1); results/diagnostics/opennext-cache-components.csv has each case under each change
- **Sources:** opennextjs-cloudflare@1.21.2 packages/cloudflare/src/cli/build/build.ts:101
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/opennext/cache-components-blocking, cache-components-minimal`
- **Remedy:** maxPostponedStateSize for the one, none for the other
- **After it:** With 25mb and the patch (diagnosis only) all 21 pass. With 25mb alone, 15 of them were tried and fail; the other 6 were not tried with 25mb alone
- **What remains uncertain:** Whether the task order alone would be enough was not tried

### ON-CC-AFTER-HANG

**Cache Components: fails on the hang, and fails without it too**

UNRESOLVED · fails at: assertion · cause: several, not told apart · failed cases: 16 published, 16 corrected, 16 of them comparable

- **Suites:** `e2e/app-dir/segment-cache/prefetch-fallback-static/prefetch-fallback-static.test.ts` (8), `e2e/app-dir/partial-fallback-shell-upgrade/partial-fallback-shell-upgrade.test.ts` (5), `e2e/app-dir/segment-cache/prefetch-static-shell/prefetch-static-shell.test.ts` (2), `e2e/app-dir/segment-cache/vary-params-base-dynamic/vary-params-base-dynamic.test.ts` (1)
- **Expected:** A fallback shell is upgraded in the background after its first visit; a prefetch waits for the page generated on demand and does not use a runtime prefetch instead
- **Actual:** As published, the hang of ON-CC-HANG. With it removed: the shell is not upgraded, or a runtime prefetch answers where a static one is asserted
- **Error:** `page.waitForSelector: Timeout 5000ms exceeded. | Call log: | - waiting for locator('#root-params') to be visible | 586 | || server log: The Workers runtime canceled this request because it detected that your Worker's code had hung`
- **Root cause:** The first cause is the one of ON-CC-HANG. A second one is behind it and was not established. That the background regeneration of a fallback shell does not happen under OpenNext is a candidate
- **Evidence:** 16 case(s); 4 suite(s): app-dir/segment-cache/prefetch-fallback-static/prefetch-fallback-static.test.ts (8), app-dir/partial-fallback-shell-upgrade/partial-fallback-shell-upgrade.test.ts (5), app-dir/segment-cache/prefetch-static-shell/prefetch-static-shell.test.ts (2), app-dir/segment-cache/vary-params-base-dynamic/vary-params-base-dynamic.test.ts (1); results/diagnostics/opennext-cache-components.csv has each case under each change
- **Sources:** next/src/server/app-render/app-render-scheduling.ts; next/src/server/node-environment-extensions/fast-set-immediate.external.ts:322-380; next/src/lib/batcher.ts; opennextjs-cloudflare@1.21.2 packages/cloudflare/src/cli/build/build.ts:101; opennextjs-cloudflare@1.21.2 packages/cloudflare/src/cli/build/patches/plugins/use-cache-dedupe.ts
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/opennext/cache-components-blocking`
- **Remedy:** None known
- **After it:** With 25mb and the patch (diagnosis only) all 16 still fail, and no log has the hang
- **What remains uncertain:** The second cause

### ON-RENDER-TO-STRING

**react-dom/server has no renderToString in the Worker**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 13 published, 13 corrected, 13 of them comparable

- **Suites:** `e2e/getserversideprops/test/index.test.ts` (10), `e2e/app-tree/app-tree.test.ts` (3)
- **Expected:** renderToString works in getServerSideProps / _document code
- **Actual:** 500, renderToString is not a function
- **Error:** `Error: expect(received).toMatch(expected) | Expected pattern: /saved:.*?Hello world/ | Received string: "Internal Server Error"`
- **Root cause:** The shim-react plugin replaces react-dom-server-legacy.browser.production.js with an empty module, so server.edge of react-dom has no renderToString under the default workerd condition
- **Evidence:** 17 case(s): {'failed': 17}; 2 suite(s): getserversideprops/test/index.test.ts (14), app-tree/app-tree.test.ts (3)
- **Sources:** opennextjs-cloudflare@1.21.2 packages/cloudflare/src/cli/build/patches/plugins/shim-react.ts
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/opennext/pages-router (GET /render)`
- **Remedy:** `cloudflare.useWorkerdCondition: false` in open-next.config.ts gives it back
- **After it:** minimal application: GET /render 500 before, 200 after useWorkerdCondition: false; app-tree with the same: 3 failed before, 3 passed after
- **What remains uncertain:** not the compatibility date: 2026-11-10 gives the identical 14 failures in getserversideprops The change was tried on a minimal application and on app-tree (3 of the cases). The 10 of getserversideprops answer 500 for the same reason in their log, and were not run with it.

### ON-LOCALE-FALSE

**`locale: false` redirects and rewrites do not match the default locale**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 12 published, 12 corrected, 12 of them comparable

- **Suites:** `e2e/i18n-ignore-redirect-source-locale/redirects-with-basepath.test.ts` (4), `e2e/i18n-ignore-redirect-source-locale/redirects.test.ts` (4), `e2e/i18n-ignore-rewrite-source-locale/rewrites-with-basepath.test.ts` (2), `e2e/i18n-ignore-rewrite-source-locale/rewrites.test.ts` (2)
- **Expected:** /old matches a `/:locale/old` source with `locale: false`
- **Actual:** 404
- **Error:** `page.waitForSelector: Timeout 5000ms exceeded. | Call log: | - waiting for locator('#current-locale') to be visible | 586 |`
- **Root cause:** Next.js puts the default locale before the path when it matches such a route; the adapter matches the raw path
- **Evidence:** 12 case(s): {'failed': 12}; 4 suite(s): i18n-ignore-redirect-source-locale/redirects-with-basepath.test.ts (4), i18n-ignore-redirect-source-locale/redirects.test.ts (4), i18n-ignore-rewrite-source-locale/rewrites-with-basepath.test.ts (2), i18n-ignore-rewrite-source-locale/rewrites.test.ts (2)
- **Sources:** @opennextjs/aws@4.3.1 packages/open-next/src/core/routing/matcher.ts:~340,409,427
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/opennext/i18n-locale-false`
- **Remedy:** A fix in the adapter
- **After it:** minimal application: /old answers 404 with OpenNext, 307 with next start
- **What remains uncertain:** 6 cases about public files under a locale are in ON-ASSETS-FIRST: run_worker_first fixed the 3 that were repeated; the ones of the default locale still fail with it

### ON-MIDDLEWARE-HAS

**`has` and `missing` of a middleware matcher are ignored**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 11 published, 11 corrected, 11 of them comparable

- **Suites:** `e2e/middleware-custom-matchers/test/index.test.ts` (6), `e2e/app-dir/repeated-query-matchers/repeated-query-matchers.test.ts` (5)
- **Expected:** The middleware runs only where the conditions hold
- **Actual:** It runs for every request the path matches
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality | Expected: 200 | Received: 401`
- **Root cause:** The adapter keeps only `regexp` of each matcher
- **Evidence:** 11 case(s): {'failed': 11}; 2 suite(s): middleware-custom-matchers/test/index.test.ts (6), app-dir/repeated-query-matchers/repeated-query-matchers.test.ts (5)
- **Sources:** @opennextjs/aws@4.3.1 packages/open-next/src/core/routing/util.ts:263-270
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/opennext/pages-router (GET / without the header)`
- **Remedy:** A fix in the adapter
- **After it:** minimal application: the middleware answers GET / without the header with OpenNext, not with next start

### ON-NEXT-ERROR

**typescript, 404-page-custom-error: the development server is bundled, with Turbopack only**

CONFIRMED_ADAPTER_BUG · fails at: build · cause: shown · failed cases: 10 published, 10 corrected, 10 of them comparable

- **Suites:** `e2e/typescript/typescript.test.ts` (7), `e2e/404-page-custom-error/404-page-custom-error.test.ts` (3)
- **Expected:** The application is built
- **Actual:** Could not resolve "./dev/next-dev-server", "./router-utils/setup-dev-bundler", "../../lib/upgrade/nudge"
- **Error:** `✘ [ERROR] Could not resolve "./dev/next-dev-server"`
- **Root cause:** An application whose pages/_error comes from next/error reaches next/dist/server/next.js in the traced files of a Turbopack build; the adapter bundles it, and the files of the development server it requires are not in the trace. Two pages reproduce it
- **Evidence:** 10 case(s): {'failed': 10}; 2 suite(s): typescript/typescript.test.ts (7), 404-page-custom-error/404-page-custom-error.test.ts (3)
- **Sources:** next/dist/server/next.js:220; next/dist/server/lib/router-server.js:170,180
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/opennext/custom-error`
- **Remedy:** webpack for such an application (not for the lane: it loses more than it gains); a fix in the adapter
- **After it:** with webpack: 404-page-custom-error 3 failed to 3 passed, typescript 7 failed to 8 passed; minimal application the same
- **What remains uncertain:** which import of next/error leads there was not traced

### ON-ESM-EXTERNALS

**esm-externals: packages with import("fail") behind Math.random() < 0**

NEXTJS_IMPLEMENTATION_SPECIFIC · fails at: build · cause: inferred · failed cases: 10 published, 10 corrected, 10 of them comparable

- **Suites:** `e2e/esm-externals/esm-externals.test.ts` (10)
- **Expected:** The page renders with the external packages
- **Actual:** esbuild: Could not resolve "fail"
- **Error:** `✘ [ERROR] Could not resolve "fail"`
- **Root cause:** The packages carry an import that cannot be resolved on purpose, to prove that Next.js left them external. Every adapter that makes one bundle meets it; Next.js documents no such rule
- **Evidence:** 10 case(s): {'failed': 10}; 1 suite(s): esm-externals/esm-externals.test.ts (10)
- **Sources:** test/e2e/esm-externals/node_modules/_/correct._
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/esm-externals/esm-externals.test.ts'`
- **Remedy:** Mark an unresolved import inside node_modules as external
- **After it:** not run
- **What remains uncertain:** a real package with an optional dependency would fail the same way, so an adapter can be blamed for it

### ON-READ-EXIF

**The local stand-in for Cloudflare Images hangs on a cyclic EXIF, and on the pictures after it**

LOCAL_PREVIEW_LIMITATION · fails at: assertion · cause: shown · failed cases: 8 published, 10 corrected, 9 of them comparable

- **Suites:** `e2e/app-dir/image-optimizer-sanitize-exif/image-optimizer-sanitize-exif.test.ts` (10)
- **Expected:** 200
- **Actual:** error of the simulation
- **Error:** `TimeoutError: The operation was aborted due to timeout`
- **Root cause:** Miniflare's stand-in decodes with sharp, whose libexif does not come back from an EXIF whose directories point back at one another (GHSA-9gj6-8569-mff3). Next.js's own server cleans the file first.
- **Evidence:** 8 case(s): {'read': 8}; 1 suite(s): app-dir/image-optimizer-sanitize-exif/image-optimizer-sanitize-exif.test.ts (8); Miniflare 5.20261208.1 was given the fixtures one at a time: it never answers for a file whose EXIF directories point back at one another, and answers in 0.1 s once the EXIF is cleaned the way Next.js's own server cleans it. After two such files it answers for no picture at all, so the cases behind them time out as well, and how many do depends on the order.; @opennextjs/cloudflare@1.21.2 dist/cli/templates/images.js:101 and :126 give `env.IMAGES.input` the stream as it was fetched, and no file of the package mentions EXIF.
- **Sources:** tools/deploy-tests/src/reviewed-images.ts
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/shared/images-exif`
- **Remedy:** Right to leave out of a local lane
- **After it:** not counted
- **What remains uncertain:** Whether Cloudflare Images hangs on these files too was not tried. An adapter that cleaned the EXIF first would pass here: OpenNext hands the file to the Images binding as it is. 537963bbdd3f and 4b27ba25453c each pass in 1 of the 5 repeats (results/repeats.csv).

### ON-ESM-JS

**app-esm-js: the same unresolved files, and the ones of the development server**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: build · cause: inferred · failed cases: 8 published, 8 corrected, 8 of them comparable

- **Suites:** `e2e/app-dir/app-esm-js/index.test.ts` (8)
- **Expected:** The application is built
- **Actual:** Could not resolve react-server-dom-webpack/client, ./dev/next-dev-server ...
- **Error:** `✘ [ERROR] Could not resolve "./dev/next-dev-server"`
- **Root cause:** The fixture imports next/* with the .js extension; the adapter bundles files that Next.js itself aliases or excludes
- **Evidence:** 8 case(s): {'failed': 8}; 1 suite(s): app-dir/app-esm-js/index.test.ts (8)
- **Sources:** next/dist/server/next.js:220
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/app-esm-js/index.test.ts'`
- **Remedy:** A fix in the adapter
- **After it:** not run

### ON-EVAL

**next-mcp-core: ajv compiles schemas with new Function**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: shown · failed cases: 8 published, 8 corrected, 8 of them comparable

- **Suites:** `e2e/app-dir/next-mcp-core/next-mcp-core.test.ts` (8)
- **Expected:** The MCP endpoint answers
- **Actual:** 500, code generation from strings disallowed
- **Error:** `Error: Invalid MCP response (500):`
- **Root cause:** workerd does not allow eval outside startup; a dependency of the fixture needs it
- **Evidence:** 8 case(s): {'failed': 8}; 1 suite(s): app-dir/next-mcp-core/next-mcp-core.test.ts (8)
- **Sources:** developers.cloudflare.com/workers/runtime-apis/web-standards/
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/next-mcp-core/next-mcp-core.test.ts'`
- **Remedy:** None in an adapter (a platform limit)
- **After it:** not run

### ON-HASHED-EXTERNALS

**Externals that Turbopack names with a hash are not resolved**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: build · cause: inferred · failed cases: 8 published, 8 corrected, 8 of them comparable

- **Suites:** `e2e/app-dir/turbopack-additional-roots/turbopack-additional-roots.test.ts` (6), `e2e/twoslash/index.test.ts` (2)
- **Expected:** The application is built
- **Actual:** Could not resolve "<package>-<hash>"
- **Error:** `✘ [ERROR] Could not resolve "sibling-639f6b1f4617eee0"`
- **Root cause:** Turbopack writes externals under a hashed alias in .next/node_modules; the adapter does not map it back in these fixtures
- **Evidence:** 8 case(s): {'failed': 8}; 2 suite(s): app-dir/turbopack-additional-roots/turbopack-additional-roots.test.ts (6), twoslash/index.test.ts (2)
- **Sources:** test/e2e/twoslash; test/e2e/turbopack-additional-roots
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/turbopack-additional-roots/turbopack-additional-roots.test.ts'`
- **Remedy:** A fix in the adapter
- **After it:** twoslash with webpack: 2 of 2 still fail

### ON-STATIC-404-HTML

**A missing static file gets the HTML 404 page**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: several, not told apart · failed cases: 6 published, 6 corrected, 6 of them comparable

- **Suites:** `e2e/invalid-static-asset-404-app/invalid-static-asset-404-app-asset-prefix.test.ts` (1), `e2e/invalid-static-asset-404-app/invalid-static-asset-404-app-base-path.test.ts` (1), `e2e/invalid-static-asset-404-app/invalid-static-asset-404-app.test.ts` (1), `e2e/invalid-static-asset-404-pages/invalid-static-asset-404-pages-asset-prefix.test.ts` (1), `e2e/invalid-static-asset-404-pages/invalid-static-asset-404-pages-base-path.test.ts` (1), 1 more
- **Expected:** A missing /_next/static file answers 404 "Not Found" as text
- **Actual:** The 404 page of the application
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality | Expected: 200 | Received: 404`
- **Root cause:** A request no asset matches goes to the Next.js server, which renders its 404 page; next start answers it in its router, before the server renders
- **Evidence:** 6 case(s): {'failed': 6}; 6 suite(s): invalid-static-asset-404-app (3 suites), invalid-static-asset-404-pages (3 suites); https://github.com/arkorlab/upwind/actions/runs/52083649287: fail with run_worker_first as well
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/invalid-static-asset-404-app/invalid-static-asset-404-app-asset-prefix.test.ts'`
- **Remedy:** A change in the adapter
- **After it:** with run_worker_first the 6 still fail

### ON-TRAILING-SLASH

**trailingSlash: what follows a second question mark is lost in the redirect**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 6 published, 6 corrected, 6 of them comparable

- **Suites:** `e2e/trailing-slashes/with-trailing-slash.test.ts` (6)
- **Expected:** /linker?href=/about/?hello=world is redirected to /linker/ with its whole query
- **Actual:** the query stops at the second question mark
- **Error:** `expect(received).toBe(expected) // Object.is equality | Expected: "/about/?hello=world" | Received: "/about/" | 81 | async (linkPage, expectedHref) => {`
- **Root cause:** The redirect splits the URL with split("?") and puts back the second part alone; the branch that removes a slash uses indexOf and is right
- **Evidence:** 6 case(s): {'failed': 6}; 1 suite(s): trailing-slashes/with-trailing-slash.test.ts (6)
- **Sources:** @opennextjs/aws@4.3.1 packages/open-next/src/core/routing/matcher.ts:627-633
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/trailing-slashes/with-trailing-slash.test.ts'`
- **Remedy:** A fix in the adapter
- **After it:** not run

### ON-CC-OTHER

**Cache Components: failures left with the resume data read and the task order patched, with no server error**

UNRESOLVED · fails at: assertion · cause: several, not told apart · failed cases: 5 published, 5 corrected, 5 of them comparable

- **Suites:** `e2e/app-dir/static-to-partial-rsc/static-to-partial-rsc.test.ts` (3), `e2e/app-dir/proxy-link-header-cache-revalidation/proxy-link-header-cache-revalidation.test.ts` (1), `e2e/app-dir/concurrent-navigations/mismatching-prefetch.test.ts` (1)
- **Expected:** as asserted
- **Actual:** a Link header without the preload of next/font after revalidation; a caller name empty after revalidation; one prefetch without its content
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality | Expected: true | Received: false`
- **Root cause:** Several causes, not established one by one
- **Evidence:** 5 case(s); 3 suite(s): app-dir/static-to-partial-rsc/static-to-partial-rsc.test.ts (3), app-dir/concurrent-navigations/mismatching-prefetch.test.ts (1), app-dir/proxy-link-header-cache-revalidation/proxy-link-header-cache-revalidation.test.ts (1); results/diagnostics/opennext-cache-components.csv has each case under each change
- **Sources:** opennextjs-cloudflare@1.21.2 packages/cloudflare/src/cli/build/build.ts:101
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/static-to-partial-rsc/static-to-partial-rsc.test.ts'`
- **After it:** With 25mb and the patch (diagnosis only) all 5 still fail
- **What remains uncertain:** 3 suites, so up to 3 causes. Something after a revalidation is a candidate for 4 of the 5

### ON-COMPRESSION

**The response is not compressed by the local preview**

LOCAL_PREVIEW_LIMITATION · fails at: assertion · cause: shown · failed cases: 5 published, 5 corrected, 5 of them comparable

- **Suites:** `e2e/compression/compression.test.ts` (5)
- **Expected:** content-encoding gzip/br
- **Actual:** content-encoding: identity
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality | Expected: "gzip" | Received: "identity"`
- **Root cause:** next start compresses, so the reference passes. On Cloudflare compression is done by the edge of Cloudflare, not by the Worker; Upwind and vinext are excused for the same 5 cases (read:environment:compression-at-cloudflares-edge). OpenNext is not, because it sends "identity" where the reviewed symptom expects no header
- **Evidence:** 5 case(s): {'failed': 5}; 1 suite(s): compression/compression.test.ts (5)
- **Sources:** tools/deploy-tests/src/reviewed-16-5.ts; tools/deploy-tests/src/judge.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/compression/compression.test.ts'`
- **Remedy:** Judge the three by the cause; report as not counted
- **After it:** the three products fail the same 5 cases for the same reason; whatever is decided has to hold for all

### ON-NEXT-DATA-QUERY

**\_\_nextDataReq is seen in the query of a data request (adapter-route-i18n, getserversideprops)**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 5 published, 5 corrected, 5 of them comparable

- **Suites:** `e2e/getserversideprops/test/index.test.ts` (4), `e2e/adapter-route-i18n/adapter-route-i18n.test.ts` (1)
- **Expected:** The query as sent
- **Actual:** query has __nextDataReq: "1"
- **Error:** `Error: expect(received).toEqual(expected) // deep equality | - Expected - 0 | + Received + 1 | Object {`
- **Root cause:** The adapter adds its marker to the query and does not take it out before the application reads it
- **Evidence:** 1 case(s): {'failed': 1}; 1 suite(s): adapter-route-i18n/adapter-route-i18n.test.ts (1)
- **Sources:** @opennextjs/aws@4.3.1 packages/open-next/src/core/routing/matcher.ts:772; opennextjs/opennextjs-aws packages/open-next/src/core/routing/matcher.ts:772
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/getserversideprops/test/index.test.ts'`
- **Remedy:** A fix in the adapter
- **After it:** not run

### ON-TREE-SHAKING

**turbopackModuleFragments: esbuild "Cannot assign to b because it is a constant"**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: build · cause: inferred · failed cases: 4 published, 4 corrected, 4 of them comparable

- **Suites:** `e2e/app-dir/treeshake-client/treeshake-client.test.ts` (1), `e2e/app-dir/treeshake-mw/mw.test.ts` (1), `e2e/app-dir/turbopack-tree-shaking-chunkgroup/turbopack-tree-shaking-chunkgroup.test.ts` (1), `e2e/turbopack-tree-shaking-pages/turbopack-tree-shaking-pages.test.ts` (1)
- **Expected:** The application is built
- **Actual:** esbuild stops on a chunk Turbopack wrote
- **Error:** `✘ [ERROR] Cannot assign to "e" because it is a constant`
- **Root cause:** Turbopack writes a setter for a const binding (a=>b=a) with an experimental option; Node.js loads the file, as the setter is not called, and esbuild, with which the adapter bundles it, refuses it
- **Evidence:** 4 case(s): {'failed': 4}; 4 suite(s): app-dir/treeshake-client/treeshake-client.test.ts (1), app-dir/treeshake-mw/mw.test.ts (1), app-dir/turbopack-tree-shaking-chunkgroup/turbopack-tree-shaking-chunkgroup.test.ts (1), turbopack-tree-shaking-pages/turbopack-tree-shaking-pages.test.ts (1)
- **Sources:** test/e2e/app-dir/treeshake-mw/next.config.js; the log of treeshake-mw, .open-next/middleware/.next/server/chunks/[root-of-the-server]__*.js:1:8355
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/treeshake-client/treeshake-client.test.ts'`
- **Remedy:** A fix in the adapter (or in Turbopack)
- **After it:** treeshake-mw with webpack: 1 failed to 1 passed, but the option is one of Turbopack, so that run does not test the same thing
- **What remains uncertain:** an experimental flag of Turbopack: few applications set it

### ON-SERVICE-WORKER-IMMUTABLE

**The service worker of Next.js 16.5 is served as immutable for a year**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: shown · failed cases: 3 published, 3 corrected, 3 of them comparable

- **Suites:** `e2e/service-worker-pages/service-worker-pages.test.ts` (1), `e2e/app-dir/service-worker-scopes/service-worker-scopes.test.ts` (1), `e2e/app-dir/service-worker/service-worker-register.test.ts` (1)
- **Expected:** Cache-Control with max-age=0, so that a new deployment replaces the service worker
- **Actual:** public,max-age=31536000,immutable
- **Error:** `Error: expect(received).not.toContain(expected) // indexOf | Expected substring: not "immutable" | Received string: "public,max-age=31536000,immutable"`
- **Root cause:** The rule for /_next/static/* of the public/_headers file that OpenNext documents, and that its templates and the harness write, covers /_next/static/service-worker/ too. As published these cases failed earlier, on the registration (ON-SERVICE-WORKER), which was ours
- **Evidence:** 3 case(s); 3 suite(s): app-dir/service-worker/service-worker-register.test.ts (1), service-worker-pages/service-worker-pages.test.ts (1), app-dir/service-worker-scopes/service-worker-scopes.test.ts (1); https://github.com/arkorlab/upwind/actions/runs/52083649287
- **Sources:** opennext.js.org/cloudflare/howtos/assets; tools/deploy-tests/src/account/opennext.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/service-worker-pages/service-worker-pages.test.ts'`
- **Remedy:** A rule for /_next/static/service-worker/* in the file OpenNext documents, or a header set by the adapter
- **After it:** not run
- **What remains uncertain:** An application can write the rule by itself; the documentation of OpenNext does not say to

### ON-READ-ONE-GLOBAL

**Instrumentation in one global**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: inferred · failed cases: 3 published, 3 corrected, 3 of them comparable

- **Suites:** `e2e/app-dir/inject-instrumentation/inject-instrumentation.test.ts` (3)
- **Expected:** injected runs once
- **Actual:** injected runs twice
- **Error:** `Error: expect(received).toEqual(expected) // deep equality | - Expected - 0 | + Received + 2 | Object {`
- **Root cause:** register of the injected files runs twice in the Worker. next start passes the 3 cases, so "Vercel" is not the reason to leave them out
- **Evidence:** 3 case(s): {'read': 3}; 1 suite(s): app-dir/inject-instrumentation/inject-instrumentation.test.ts (3)
- **Sources:** tools/deploy-tests/src/reviewed-16-5.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/inject-instrumentation/inject-instrumentation.test.ts'`
- **Remedy:** Count them for all three
- **After it:** 3 cases more against OpenNext if counted

### ON-UNDICI

**undici-fetch: the globals are the ones of undici**

NEXTJS_IMPLEMENTATION_SPECIFIC · fails at: assertion · cause: shown · failed cases: 3 published, 3 corrected, 3 of them comparable

- **Suites:** `e2e/undici-fetch/index.test.ts` (3)
- **Expected:** Headers, Request, Response are the classes of undici
- **Actual:** They are the ones of workerd
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality | Expected: true | Received: false`
- **Root cause:** The case reads which implementation the global is, which is a property of Node.js
- **Evidence:** 3 case(s): {'failed': 3}; 1 suite(s): undici-fetch/index.test.ts (3)
- **Sources:** test/e2e/undici-fetch
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/undici-fetch/index.test.ts'`
- **Remedy:** None
- **After it:** not run

### ON-ORIGIN-THEN-OTHER

**on-demand-prerender-error-boundary: two cases that fail with PORT as well**

UNRESOLVED · fails at: assertion · cause: not found · failed cases: 2 published, 2 corrected, 2 of them comparable

- **Suites:** `e2e/app-dir/on-demand-prerender-error-boundary/on-demand-prerender-error-boundary.test.ts` (2)
- **Expected:** 200 on recovery; the failed background prerender is reported
- **Actual:** first "requires VERCEL_URL or PORT"; with PORT 500 instead of 200, and 404 instead of 200
- **Error:** `expect(received).toBe(expected) // Object.is equality | Expected: 200 | Received: 500 | 345 | const recovered = await next.browserWithResponse(pathname)`
- **Root cause:** The first obstacle is ours (ON-ORIGIN-ENV); what remains was not reduced
- **Evidence:** 2 case(s): {'failed': 2}; 1 suite(s): app-dir/on-demand-prerender-error-boundary/on-demand-prerender-error-boundary.test.ts (2)
- **Sources:** test/e2e/app-dir/on-demand-prerender-error-boundary/on-demand-prerender-error-boundary.test.ts:347,384
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/on-demand-prerender-error-boundary/on-demand-prerender-error-boundary.test.ts'`
- **After it:** fail with PORT as well

### ON-NATIVE-ADDON

**A native addon cannot be loaded**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: shown · failed cases: 2 published, 2 corrected, 2 of them comparable

- **Suites:** `e2e/prerender-native-module.test.ts` (2)
- **Expected:** sqlite native module works at build and run time
- **Actual:** "bindings: found no package.json above file:///bundle/worker.js"
- **Error:** `page.waitForSelector: Timeout 5000ms exceeded. | Call log: | - waiting for locator('#blog') to be visible`
- **Root cause:** A limit of the platform for all three: no Worker loads a native addon. Upwind is excused for the same 2 cases (read:environment:native-addons-on-cloudflare); OpenNext is counted as failed because its message differs
- **Evidence:** 2 case(s): {'failed': 2}; 1 suite(s): prerender-native-module.test.ts (2)
- **Sources:** tools/deploy-tests/src/reviewed-16-5.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/prerender-native-module.test.ts'`
- **Remedy:** Judge by the cause
- **After it:** next start passes both, so by the reference they count for all three, Upwind included

### ON-CC-SET-IMMEDIATE

**Cache Components: awaiting setImmediate of node:timers/promises answers 500**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: shown · failed cases: 1 published, 1 corrected, 1 of them comparable

- **Suites:** `e2e/app-dir/cache-components/cache-components.routes.test.ts` (1)
- **Expected:** 200
- **Actual:** 500, "originalSetImmediatePromisify is not a function"
- **Error:** `expect(received).toBe(expected) // Object.is equality | Expected: 200 | Received: 500 | 280 | }) || server log: originalSetImmediatePromisify is not a function`
- **Root cause:** Next.js takes setImmediate[util.promisify.custom] as it loads; workerd 1.20261217.1 has none (asked it: typeof is undefined, in Node.js 24 function)
- **Evidence:** 1 case(s): {'failed': 1}; 1 suite(s): app-dir/cache-components/cache-components.routes.test.ts (1)
- **Sources:** next/src/server/node-environment-extensions/fast-set-immediate.external.ts:50,784
- **Reproduce:** `reproductions/opennext/task-order/worker.mjs on workerd: {"type":"function","custom":"undefined"}`
- **Remedy:** An adapter shim
- **After it:** not run

### ON-DRAFT-UNLISTED

**dynamic-params-request-modes: draft preview of a path not listed**

UNRESOLVED · fails at: assertion · cause: not found · failed cases: 1 published, 1 corrected, 1 of them comparable

- **Suites:** `e2e/app-dir/dynamic-params-request-modes/dynamic-params-request-modes.test.ts` (1)
- **Expected:** 200 in draft mode
- **Actual:** 404
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality | Expected: 200 | Received: 404`
- **Root cause:** Not reduced
- **Evidence:** 1 case(s): {'failed': 1}; 1 suite(s): app-dir/dynamic-params-request-modes/dynamic-params-request-modes.test.ts (1)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/dynamic-params-request-modes/dynamic-params-request-modes.test.ts'`
- **After it:** not run

### ON-INTERCEPTION-REWRITE

**interception-dynamic-segment-middleware: the rewrite header names the plain route**

UNRESOLVED · fails at: assertion · cause: not found · failed cases: 1 published, 1 corrected, 1 of them comparable

- **Suites:** `e2e/app-dir/interception-dynamic-segment-middleware/interception-dynamic-segment-middleware.test.ts` (1)
- **Expected:** "/en/(.)foo/p/1"
- **Actual:** "/en/foo/p/1"
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality | Expected: "/en/(.)foo/p/1" | Received: "/en/foo/p/1"`
- **Root cause:** The rewrite to the intercepted route is not reported
- **Evidence:** 1 case(s): {'failed': 1}; 1 suite(s): app-dir/interception-dynamic-segment-middleware/interception-dynamic-segment-middleware.test.ts (1)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/interception-dynamic-segment-middleware/interception-dynamic-segment-middleware.test.ts'`
- **After it:** not run
- **What remains uncertain:** cause not reduced

### ON-BASEPATH-EXTERNAL

**basePath: a rewrite with basePath: false**

UNRESOLVED · fails at: assertion · cause: not found · failed cases: 1 published, 1 corrected, 1 of them comparable

- **Suites:** `e2e/basepath/redirect-and-rewrite.test.ts` (1)
- **Expected:** The rewrite is applied outside the base path
- **Actual:** 404
- **Error:** `Error: expect(received).toContain(expected) // indexOf | Expected substring: "Example Domain" | Received string: "<!DOCTYPE html><html data-dpl-id=\"dpl_DsNrtoPivPBxbBXJw3ZYT\"><head><meta charSet=\"utf-8\" data-next-head=\"\"/><meta name=\"viewport\" content=\"width=device-width\" data-next-head`
- **Root cause:** Not reduced: either the assets answer first or the matcher asks for the base path
- **Evidence:** 1 case(s): {'failed': 1}; 1 suite(s): basepath/redirect-and-rewrite.test.ts (1)
- **Sources:** @opennextjs/aws@4.3.1 packages/open-next/src/core/routing/matcher.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/basepath/redirect-and-rewrite.test.ts'`
- **After it:** not run

### ON-DECODE-ERROR

**middleware-trailing-slash: a path that cannot be decoded answers 500**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: inferred · failed cases: 1 published, 1 corrected, 1 of them comparable

- **Suites:** `e2e/middleware-trailing-slash/test/index.test.ts` (1)
- **Expected:** 400
- **Actual:** 500 (DecodeError)
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality | Expected: 400 | Received: 500`
- **Root cause:** The adapter handles DecodeError for dynamic routes but not on this way
- **Evidence:** 1 case(s): {'failed': 1}; 1 suite(s): middleware-trailing-slash/test/index.test.ts (1)
- **Sources:** @opennextjs/aws@4.3.1 packages/open-next/src/core/requestHandler.ts:344
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/middleware-trailing-slash/test/index.test.ts'`
- **Remedy:** A fix in the adapter
- **After it:** not run

### ON-REVALIDATE-REASON

**revalidate-reason: a stale page is revalidated with reason on-demand**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: shown · failed cases: 1 published, 1 corrected, 1 of them comparable

- **Suites:** `e2e/revalidate-reason/revalidate-reason.test.ts` (1)
- **Expected:** "stale"
- **Actual:** "on-demand"
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality | Expected: "revalidate reason: stale" | Received: "revalidate reason: on-demand"`
- **Root cause:** The queue of the adapter revalidates by an on-demand request to itself
- **Evidence:** 1 case(s): {'failed': 1}; 1 suite(s): revalidate-reason/revalidate-reason.test.ts (1)
- **Sources:** opennextjs-cloudflare@1.21.2 packages/cloudflare/src/api/durable-objects/queue.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/revalidate-reason/revalidate-reason.test.ts'`
- **Remedy:** By design of the queue
- **After it:** not run

### ON-PROXY-RESPONSE-HEADERS

**docs-router-contract: headers of next.config are missing from a response the middleware gives itself**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: inferred · failed cases: 1 published, 1 corrected, 1 of them comparable

- **Suites:** `e2e/routing-server/router/docs-router-contract/docs-router-contract.test.ts` (1)
- **Expected:** "config-headers"
- **Actual:** null
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality | Expected: "config-headers" | Received: null`
- **Root cause:** The headers of next.config.js are not on a direct response of the middleware; next start passes the case
- **Evidence:** 1 case(s): {'failed': 1}; 1 suite(s): routing-server/router/docs-router-contract/docs-router-contract.test.ts (1)
- **Sources:** @opennextjs/aws@4.3.1 packages/open-next/src/core/routingHandler.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/routing-server/router/docs-router-contract/docs-router-contract.test.ts'`
- **Remedy:** A fix in the adapter
- **After it:** fails with run_worker_first as well

### ON-SERVER-ASSETS

**new URL("./file", import.meta.url) in an API route: the file is not in the Worker**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: inferred · failed cases: 1 published, 1 corrected, 1 of them comparable

- **Suites:** `e2e/server-asset-modules/server-asset-modules.test.ts` (1)
- **Expected:** The API route reads the file
- **Actual:** 500, "no such file or directory, readAll /server/assets/my-data.<hash>.json"
- **Error:** `Error: expect(received).toEqual(expected) // deep equality | Expected: 200 | Received: 500`
- **Root cause:** The asset of the server is not given to the file system of the Worker
- **Evidence:** 1 case(s): {'failed': 1}; 1 suite(s): server-asset-modules/server-asset-modules.test.ts (1)
- **Sources:** test/e2e/server-asset-modules
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/server-asset-modules/server-asset-modules.test.ts'`
- **Remedy:** A fix in the adapter
- **After it:** not run

### ON-STYLED-JSX

**styled-jsx-dynamic: "Could not resolve styled-jsx/style.js"**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: build · cause: inferred · failed cases: 1 published, 1 corrected, 1 of them comparable

- **Suites:** `e2e/styled-jsx-dynamic/index.test.ts` (1)
- **Expected:** The application is built and shows its dynamic styles
- **Actual:** esbuild stops on styled-jsx/style.js
- **Error:** `✘ [ERROR] Could not resolve "styled-jsx/style.js"`
- **Root cause:** With the strict node_modules of pnpm the application does not see styled-jsx, a dependency of next. Next.js warns at build and resolves the name at run time through its require hook; the adapter bundles without that alias
- **Evidence:** 1 case(s): {'failed': 1}; 1 suite(s): styled-jsx-dynamic/index.test.ts (1)
- **Sources:** next/src/server/require-hook.ts (defaultOverrides)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/styled-jsx-dynamic/index.test.ts'`
- **Remedy:** A fix in the adapter, or styled-jsx as a dependency of the application
- **After it:** with webpack: 1 of 1 still fails
- **What remains uncertain:** an application installed with npm, whose node_modules are flat, probably does not meet it: not tried

### ON-WELL-KNOWN-SLASH

**trailingSlash: a file below /.well-known without an extension is redirected to a path with a slash**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 0 published, 1 corrected, 1 of them comparable

- **Suites:** `e2e/routing-server/router/docs-url-policy/docs-url-policy.test.ts` (1)
- **Expected:** 200: Next.js leaves /.well-known out of the redirect
- **Actual:** 308 to /.well-known/acme/challenge/
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality | Expected: 200 | Received: 308`
- **Root cause:** handleTrailingSlashRedirect asks only whether the last segment looks like a file; the rule of next build that it mirrors also excepts /.well-known. As published, Workers Assets answered with the file before the Worker saw the request
- **Evidence:** 1 case(s); 1 suite(s): routing-server/router/docs-url-policy/docs-url-policy.test.ts (1); https://github.com/arkorlab/upwind/actions/runs/52083649287; https://github.com/arkorlab/upwind/actions/runs/52068652261 (the same)
- **Sources:** @opennextjs/aws@4.3.1 packages/open-next/src/core/routing/matcher.ts (handleTrailingSlashRedirect); next/src/lib/load-custom-routes.ts:797-812
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/routing-server/router/docs-url-policy/docs-url-policy.test.ts'`
- **Remedy:** A fix in the adapter
- **After it:** passes when assets answer before the Worker (the published run), and then what ON-ASSETS-FIRST lists fails

### ON-STUB-ADAPTER

**app-dir/cache-components: the harness left NEXT_ENABLE_ADAPTER=1, so the fixture built with a stub Next.js adapter**

BENCHMARK_CONFIGURATION_ERROR · fails at: assertion · cause: shown · failed cases: 66 published, 0 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/cache-components/cache-components.test.ts` (23), `e2e/app-dir/cache-components/cache-components.routes.test.ts` (10), `e2e/app-dir/cache-components/cache-components.node-crypto.test.ts` (9), `e2e/app-dir/cache-components/cache-components.date.test.ts` (5), `e2e/app-dir/cache-components/cache-components.params.test.ts` (4), 7 more
- **Expected:** The fixture is built as it is for a builder that is no Next.js adapter
- **Actual:** next build runs my-adapter.mjs of the fixture; paths hang, prerendered routes answer at run time
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality | Expected: "at buildtime" | Received: "" || server log: The Workers runtime canceled this request because it detected that your Worker's code had hung`
- **Root cause:** next.config.js of the fixture sets adapterPath to a stub unless NEXT_ENABLE_ADAPTER is 0. The harness of Next.js passes 0 to a builder that is no adapter (test/lib/next-modes/next-deploy.ts:745-749); ours left 1
- **Evidence:** 66 case(s): {'failed': 66}; 12 suite(s): app-dir/cache-components/cache-components.test.ts (23), app-dir/cache-components/cache-components.routes.test.ts (10), app-dir/cache-components/cache-components.node-crypto.test.ts (9), app-dir/cache-components/cache-components.date.test.ts (5), app-dir/cache-components/cache-components.params.test.ts (4), app-dir/cache-components/cache-components.cookies.test.ts (3), app-dir/cache-components/cache-components.search.test.ts (3), app-dir/cache-components/cache-components.server-action.test.ts (3), app-dir/cache-components/cache-components.connection.test.ts (2), app-dir/cache-components/cache-components.web-crypto.test.ts (2), app-dir/cache-components/cache-components.draft-mode.test.ts (1), app-dir/cache-components/cache-components.random.test.ts (1)
- **Sources:** test/e2e/app-dir/cache-components/next.config.js; test/lib/next-modes/next-deploy.ts:745-749; results/diagnostics/opennext-adapter-flag.json
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/cache-components/cache-components.test.ts'`
- **Remedy:** NEXT_ENABLE_ADAPTER=0 for OpenNext and vinext
- **After it:** measured by agent C: the 66 fail with 1 and pass with 0; one more case of the fixture fails with both (ON-CC-SET-IMMEDIATE)
- **What remains uncertain:** measured by agent C, not repeated by me: the fixture needs a host this sandbox did not reach for me

### ON-READ-X-VERCEL-CACHE

**The case reads x-vercel-cache**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: shown · failed cases: 34 published, 34 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts` (33), `e2e/app-dir/partial-fallback-shell-upgrade/partial-fallback-shell-upgrade.test.ts` (1)
- **Expected:** a header of Vercel
- **Actual:** missing
- **Error:** `expect(received).toBe(expected) // Object.is equality | Expected: "HIT" | Received: null | 563 | const primed = await fetchDocument(basePathname) || server log: The Workers runtime canceled this request because it detected that your Worker's code had hung`
- **Root cause:** A header of the CDN of Vercel
- **Evidence:** 34 case(s): {'read': 34}; 2 suite(s): app-dir/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts (33), app-dir/partial-fallback-shell-upgrade/partial-fallback-shell-upgrade.test.ts (1)
- **Sources:** tools/deploy-tests/src/reviewed-16-5.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts'`
- **Remedy:** Right to leave out; 19 more cases of this kind were counted as failed for OpenNext (ON-REFERENCE-FAILS)
- **After it:** not counted

### ON-READ-RUNTIME-LOGS

**Spans read with the CLI of Vercel**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: shown · failed cases: 34 published, 34 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/otel-middleware-trace/otel-middleware-trace.test.ts` (28), `e2e/app-dir/on-request-error-render-scope/on-request-error-render-scope.test.ts` (4), `e2e/app-dir/otel-span-end/otel-span-end.test.ts` (2)
- **Expected:** spans
- **Actual:** the CLI has no logs of this deployment
- **Error:** `Error: Runtime logs are only available for deployments made or inspected with the Vercel CLI (not with NEXT_TEST_DEPLOY_SCRIPT_PATH).`
- **Root cause:** The test reads the runtime logs of Vercel
- **Evidence:** 34 case(s): {'read': 34}; 3 suite(s): app-dir/otel-middleware-trace/otel-middleware-trace.test.ts (28), app-dir/on-request-error-render-scope/on-request-error-render-scope.test.ts (4), app-dir/otel-span-end/otel-span-end.test.ts (2)
- **Sources:** tools/deploy-tests/src/reviewed-16-5.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/otel-middleware-trace/otel-middleware-trace.test.ts'`
- **Remedy:** Right to leave out
- **After it:** not counted

### ON-REFERENCE-FAILS

**Cache Components and prerender cases that plain next start fails too**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: shown · failed cases: 33 published, 34 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts` (17), `e2e/app-dir/otel-span-end/otel-span-end.test.ts` (4), `e2e/prerender.test.ts` (4), `e2e/app-dir/revalidation-sync-io/revalidation-sync-io.test.ts` (2), `e2e/app-dir/partial-fallback-shell-upgrade/partial-fallback-shell-upgrade.test.ts` (2), 5 more
- **Expected:** x-vercel-cache, headers of the CDN, spans of the CLI, statuses only the routing of Vercel gives
- **Actual:** fail for OpenNext, for next start as well
- **Error:** `page.waitForSelector: Timeout 5000ms exceeded. | Call log: | - waiting for locator('#t7 .span') to be visible || server log: Failed to parse postponed state`
- **Root cause:** The assertion needs the infrastructure of Vercel or the adapter API; 33 cases of cache-components-prerender-matrix (17), otel-span-end (4), prerender (4) and others. OpenNext met another error first in most of them, which is why the symptom reviewed for Upwind did not match
- **Evidence:** 33 case(s): {'failed': 33}; 9 suite(s): app-dir/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts (17), app-dir/otel-span-end/otel-span-end.test.ts (4), prerender.test.ts (4), app-dir/partial-fallback-shell-upgrade/partial-fallback-shell-upgrade.test.ts (2), app-dir/revalidation-sync-io/revalidation-sync-io.test.ts (2), app-dir/cache-components-allow-otel-spans/cache-components-allow-otel-spans.test.ts (1), app-dir/metadata-streaming-cache-components/metadata-streaming-cache-components-custom-bots.test.ts (1), app-dir/segment-cache/cached-navigations/cached-navigations.test.ts (1), app-dir/use-cache-route-handler-only/use-cache-route-handler-only.test.ts (1)
- **Sources:** results/excluded-cases.csv
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts'`
- **Remedy:** Decide by the reference for all three
- **After it:** not counted

### ON-ASSETS-FIRST

**Files of public/, and those under an assetPrefix, do not pass middleware, rewrites and next.config headers**

BENCHMARK_CONFIGURATION_ERROR · fails at: assertion · cause: shown · failed cases: 30 published, 0 corrected, 0 of them comparable

- **Suites:** `e2e/middleware-static-files/index.test.ts` (7), `e2e/routing-server/router/rsc-contract/rsc-contract.test.ts` (4), `e2e/custom-routes-catchall/custom-routes-catchall.test.ts` (3), `e2e/i18n-ignore-rewrite-source-locale/rewrites-with-basepath.test.ts` (3), `e2e/i18n-ignore-rewrite-source-locale/rewrites.test.ts` (3), 9 more
- **Expected:** Middleware and routes see the request before the file, as in Next.js
- **Actual:** Cloudflare answers with the file (or 404 behind a rewrite) before the Worker is asked
- **Error:** `expect(received).toContain(expected) // indexOf | Expected substring: "Render next" | Received string: "· ·(·F· · ·(·n·00· ·(-· ·F·(· · ·$·]·]·$· ·`
- **Root cause:** The harness leaves `assets.run_worker_first` at its default (false), as the templates of OpenNext do; its documentation says to set it to true, with html_handling and not_found_handling none, where files must be behind middleware
- **Evidence:** 30 case(s): {'failed': 30}; 14 suite(s): middleware-static-files/index.test.ts (7), routing-server/router/rsc-contract/rsc-contract.test.ts (4), custom-routes-catchall/custom-routes-catchall.test.ts (3), i18n-ignore-rewrite-source-locale/rewrites-with-basepath.test.ts (3), i18n-ignore-rewrite-source-locale/rewrites.test.ts (3), app-dir/middleware-rewrite-dynamic/middleware-rewrite-dynamic.test.ts (1), app-dir/no-duplicate-headers-middleware/no-duplicate-headers-middleware.test.ts (1), app-dir/no-duplicate-headers-next-config/no-duplicate-headers-next-config.test.ts (1), routing-server/router/docs-router-contract/docs-router-contract.test.ts (1), app-dir/asset-prefix/asset-prefix.test.ts (2), app-dir/asset-prefix-absolute/asset-prefix-absolute.test.ts (1), app-dir/asset-prefix-with-basepath/asset-prefix-with-basepath.test.ts (1), invalid-static-asset-404-app/invalid-static-asset-404-app-asset-prefix.test.ts (1), invalid-static-asset-404-pages/invalid-static-asset-404-pages-asset-prefix.test.ts (1); https://github.com/arkorlab/upwind/actions/runs/52083649287: all 30 pass with run_worker_first
- **Sources:** opennext.js.org/cloudflare/howtos/assets; tools/deploy-tests/src/account/opennext.ts; next/src/lib/load-custom-routes.ts (next build rewrites what is under the assetPrefix)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/middleware-static-files/index.test.ts'`
- **Remedy:** `run_worker_first: true` for all fixtures or for those that need it
- **After it:** run_worker_first true with html_handling and not_found_handling none: in the 10 suites tried (this group, service-worker-register, rewrites, invalid-static-asset-404-pages) 33 cases failed before and 5 after, and no case that passed failed
- **What remains uncertain:** default of the templates, so a user meets this behaviour too: a choice to state. The documentation names a higher cost, as every asset request runs the Worker

### ON-SERVICE-WORKER

**The service worker of Next.js 16.5 is served without Service-Worker-Allowed**

BENCHMARK_CONFIGURATION_ERROR · fails at: assertion · cause: shown · failed cases: 9 published, 0 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/service-worker/service-worker-register.test.ts` (7), `e2e/service-worker-pages/service-worker-pages.test.ts` (2)
- **Expected:** Registered at scope /
- **Actual:** The browser refuses the scope; the file is also marked immutable
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality | Expected: "/" | Received: "error: Failed to register a ServiceWorker for scope ('http://localhost:44813/') with script ('http://localhost:44813/_next/static/service-worker/sw.js'): The path of the provided scope ('/') is not under the ma`
- **Root cause:** next build adds the header to the headers of routes-manifest.json; files below /_next/static are answered by Workers Assets without the Worker, and the _headers file (written by the harness, as OpenNext documents) marks them immutable
- **Evidence:** 9 case(s): {'failed': 9}; 2 suite(s): app-dir/service-worker/service-worker-register.test.ts (7), service-worker-pages/service-worker-pages.test.ts (2); https://github.com/arkorlab/upwind/actions/runs/52083649287: all 9 pass with run_worker_first
- **Sources:** next/src/build/index.ts:3191-3205; tools/deploy-tests/src/account/opennext.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/service-worker/service-worker-register.test.ts'`
- **Remedy:** run_worker_first: true
- **After it:** all 9 pass
- **What remains uncertain:** three more cases of the same suites had this in the way of another cause: ON-SERVICE-WORKER-IMMUTABLE

### ON-APP-PATH

**Applications below the root or with their own output directory: OpenNext run in the wrong place**

BENCHMARK_CONFIGURATION_ERROR · fails at: build · cause: shown · failed cases: 7 published, 0 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/non-root-project-monorepo/non-root-project-monorepo.test.ts` (4), `e2e/relay-graphql-swc-multi-project/relay-graphql-swc-multi-project.test.ts` (2), `e2e/app-dir/import-meta-glob-monorepo/import-meta-glob-monorepo.test.ts` (1)
- **Expected:** OpenNext is run in the directory of the Next.js application
- **Actual:** ENOENT .next/server/middleware-manifest.json: the harness runs it at the root of the fixture
- **Error:** `Error: ENOENT: no such file or directory, open '/tmp/next-test-1798177884839-478/.next/server/middleware-manifest.json'`
- **Root cause:** The fixtures say in vercel.json where the application and its output are; Upwind reads that file, and the harness gives OpenNext neither the directory nor appPath/buildOutputPath
- **Evidence:** 7 case(s): {'failed': 7}; 3 suite(s): app-dir/non-root-project-monorepo/non-root-project-monorepo.test.ts (4), relay-graphql-swc-multi-project/relay-graphql-swc-multi-project.test.ts (2), app-dir/import-meta-glob-monorepo/import-meta-glob-monorepo.test.ts (1)
- **Sources:** tools/deploy-tests/src/account/opennext.ts; @opennextjs/aws@4.3.1 packages/open-next/src/build/helper.ts normalizeOptions
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/non-root-project-monorepo/non-root-project-monorepo.test.ts'`
- **Remedy:** Run OpenNext in the directory of the application, or write appPath/buildOutputPath into open-next.config.ts
- **After it:** non-root-project-monorepo with appPath/buildOutputPath apps/web: 4 failed before, 4 passed after
- **What remains uncertain:** relay-graphql-swc-multi-project (2) and import-meta-glob-monorepo (1) are the same by their vercel.json, not repeated

### ON-TYPES

**use-params: the open-next.config.ts the harness adds fails the type check of the fixture**

BENCHMARK_CONFIGURATION_ERROR · fails at: build · cause: shown · failed cases: 7 published, 0 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/use-params/use-params.test.ts` (7)
- **Expected:** The application is type checked as it is
- **Actual:** error TS2304: Cannot find name 'Fetcher'
- **Error:** `##[error]node_modules/.pnpm/@opennextjs+cloudflare@1.21.2_next@16.5.3_@types+node@26.1.0_react-dom@19.3.1_react@19._e86a9ce1c1a4e154d50ac7956a2bdc62/node_modules/@opennextjs/cloudflare/dist/api/cloudflare-context.d.ts(8,18): error TS2304: Cannot find name 'Fetcher'.`
- **Root cause:** The fixture includes **/*.ts and has skipLibCheck false, so the added file drags the declarations of @opennextjs/cloudflare into its type check; they need ambient Workers types. The templates of OpenNext have skipLibCheck: true
- **Evidence:** 7 case(s): {'failed': 7}; 1 suite(s): app-dir/use-params/use-params.test.ts (7)
- **Sources:** tools/deploy-tests/src/account/opennext.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/use-params/use-params.test.ts'`
- **Remedy:** Exclude open-next.config.ts from the tsconfig of a fixture (`wrangler types`, the documented way, does not help: 7 of 7 still fail, its declarations conflict with lib dom)
- **After it:** with open-next.config.ts excluded: 7 failed before, 7 passed after

### ON-DIST-DIR

**nx-handling, upward-distdir: the output directory is outside of the application**

MISSING_REQUIRED_SETUP · fails at: build · cause: shown · failed cases: 5 published, 0 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/nx-handling/nx-handling.test.ts` (4), `e2e/app-dir/upward-distdir/upward-distdir.test.ts` (1)
- **Expected:** The build is found where distDir puts it
- **Actual:** ENOENT of .next below the root; with buildOutputPath set to dist/apps/next-nx-test: ENOENT dist/apps/next-nx-test/.open-next/.build/open-next.config.edge.mjs
- **Error:** `Error: ENOENT: no such file or directory, open '/tmp/next-test-1798178944822-769/.next/server/middleware-manifest.json'`
- **Root cause:** The harness did not set the application up as the Nx guide of OpenNext says: told where the output is, and built before OpenNext (`buildCommand`). OpenNext keeps files of its own beside the output while it has an application built, and the build of nx-handling begins by deleting that directory
- **Evidence:** 5 case(s): {'failed': 5}; 2 suite(s): app-dir/nx-handling/nx-handling.test.ts (4), app-dir/upward-distdir/upward-distdir.test.ts (1)
- **Sources:** @opennextjs/aws@4.3.1 packages/open-next/src/build/helper.ts normalizeOptions; tools/deploy-tests/src/account/opennext.ts; https://opennext.js.org/aws/config/nx
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/nx-handling/nx-handling.test.ts'`
- **Remedy:** Done: tools/deploy-tests/src/account/opennext.ts (workspaceConfig)
- **After it:** all 5 pass in https://github.com/arkorlab/upwind/actions/runs/52083649287

### ON-OUTPUT-EXPORT

**`output: 'export'` is not built**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: build · cause: shown · failed cases: 5 published, 5 corrected, 0 of them comparable

- **Suites:** `e2e/middleware-src-node/middleware-src-node.test.ts` (2), `e2e/middleware-src/middleware-src.test.ts` (2), `e2e/app-dir/use-cache-output-export/use-cache-output-export.test.ts` (1)
- **Expected:** The static export is built and served
- **Actual:** ENOENT .next/standalone/.next/server/pages-manifest.json
- **Error:** `Error: ENOENT: no such file or directory, open '/tmp/next-test-1798179002651-548/.next/standalone/.next/server/pages-manifest.json'`
- **Root cause:** The adapter needs the standalone output, which an export does not have
- **Evidence:** 5 case(s): {'failed': 5}; 3 suite(s): middleware-src-node/middleware-src-node.test.ts (2), middleware-src/middleware-src.test.ts (2), app-dir/use-cache-output-export/use-cache-output-export.test.ts (1)
- **Sources:** opennextjs-cloudflare@1.21.2 packages/cloudflare/src/cli/build
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/middleware-src-node/middleware-src-node.test.ts'`
- **Remedy:** An export needs no adapter: it can be served as static assets. An early message would help
- **After it:** not run
- **What remains uncertain:** next start fails the 5 as well (it does not serve an export), so none counts; 4 of the 5 cases read only the text "Statically exporting" of next build

### ON-IMAGES

**/\_next/image of a local URL served by a Route Handler answers 404**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: inferred · failed cases: 2 published, 2 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts` (2)
- **Expected:** 200 or 400 according to the content
- **Actual:** 404
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality | Expected: 200 | Received: 404`
- **Root cause:** The image handler of the adapter reads a local image from the static assets only
- **Evidence:** 2 case(s): {'failed': 2}; 1 suite(s): app-dir/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts (2)
- **Sources:** opennextjs-cloudflare@1.21.2 packages/cloudflare/src/cli/templates/images.ts:51,228
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts'`
- **Remedy:** A fix in the adapter
- **After it:** not run
- **What remains uncertain:** next start fails both cases too, with other values (400), so neither counts; for the plain SVG case Upwind is excused as read:vercel:svg-rejection-by-the-image-optimizer

### ON-READ-HTML-404

**An HTML 404 for a subresource**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: inferred · failed cases: 2 published, 2 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/not-found-non-document/not-found-non-document.test.ts` (2)
- **Expected:** an HTML page
- **Actual:** a plain answer
- **Error:** `Error: expect(received).toContain(expected) // indexOf | Expected substring: "text/html" | Received string: "text/plain; charset=utf-8"`
- **Root cause:** The answer of the CDN of Vercel
- **Evidence:** 2 case(s): {'read': 2}; 1 suite(s): app-dir/not-found-non-document/not-found-non-document.test.ts (2)
- **Sources:** tools/deploy-tests/src/reviewed-16-5.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/not-found-non-document/not-found-non-document.test.ts'`
- **Remedy:** Same reading for all three
- **After it:** not counted

### ON-ORIGIN-ENV

**on-demand-prerender-error-boundary: the fixture needs VERCEL_URL or PORT**

TEST_HARNESS_BUG · fails at: assertion · cause: shown · failed cases: 2 published, 0 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/on-demand-prerender-error-boundary/on-demand-prerender-error-boundary.test.ts` (2)
- **Expected:** The fixture finds its own origin
- **Actual:** 500, "The fixture requires VERCEL_URL or PORT"
- **Error:** `` expect(received).toBe(expected) // Object.is equality | Expected: 200 | Received: 404 | 414 | `/test-data?key=${encodeURIComponent(`started-${pathname}`)}` ``
- **Root cause:** `next start` and Vercel give one of the two; Upwind publishes PORT to its Functions itself; the harness gives neither to OpenNext (nor to vinext)
- **Evidence:** 2 case(s): {'failed': 2}; 1 suite(s): app-dir/on-demand-prerender-error-boundary/on-demand-prerender-error-boundary.test.ts (2)
- **Sources:** test/e2e/app-dir/on-demand-prerender-error-boundary/origin.ts; packages/local/src/runtime-port.ts; tools/deploy-tests/src/account/opennext.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/on-demand-prerender-error-boundary/on-demand-prerender-error-boundary.test.ts'`
- **Remedy:** Give every adapter PORT in the preview
- **After it:** with PORT: these 2 pass; the 2 of ON-ORIGIN-THEN-OTHER go on to fail

### ON-RUNTIME-LOGS

**Spans read from the runtime logs with the CLI of Vercel (rewrite to an external origin)**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: shown · failed cases: 2 published, 2 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/otel-middleware-trace/otel-middleware-trace.test.ts` (2)
- **Expected:** Spans captured
- **Actual:** "Runtime logs are only available for deployments made with the Vercel CLI"
- **Error:** `The spans of trace(s) were captured, but no later poll confirmed that no more were added within 360000ms. | Missing expected spans: [] | Spans that haven't ended: [] | Captured so far:`
- **Root cause:** The same cause as the 34 read cases; the message has one more line, so the reviewed symptom does not match
- **Evidence:** 2 case(s): {'failed': 2}; 1 suite(s): app-dir/otel-middleware-trace/otel-middleware-trace.test.ts (2)
- **Sources:** tools/deploy-tests/src/reviewed-16-5.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/app-dir/otel-middleware-trace/otel-middleware-trace.test.ts'`
- **Remedy:** Judge by the cause
- **After it:** next start fails both as well: not counted

### ON-VERCEL-PARAMS

**incremental-cache-path-traversal: the split parameters of an adapter deployment**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: shown · failed cases: 1 published, 1 corrected, 0 of them comparable

- **Suites:** `e2e/incremental-cache-path-traversal/index.test.ts` (1)
- **Expected:** The parameters as the routing of Vercel gives them
- **Actual:** The answer `next start` gives
- **Error:** `Error: expect(received).toEqual(expected) // deep equality | - Expected - 3 | + Received + 1 | Object {`
- **Root cause:** The expectation is switched by NEXT_ENABLE_ADAPTER=1 in deploy mode, which the harness sets for every adapter though only Upwind is a Next.js adapter
- **Evidence:** 1 case(s): {'failed': 1}; 1 suite(s): incremental-cache-path-traversal/index.test.ts (1)
- **Sources:** scripts/e2e-deploy.sh; test/e2e/**/incremental-cache-path-traversal
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/incremental-cache-path-traversal/index.test.ts'`
- **Remedy:** Set NEXT_ENABLE_ADAPTER=1 only for an adapter that uses the adapter API
- **After it:** next start gives the same answer as OpenNext and fails: not counted

### ON-BROWSER-CONNECT

**app-i18n-contract: the browser of the runner was gone**

ENVIRONMENT_OR_RESOURCE_FAILURE · fails at: hook · cause: shown · failed cases: 1 published, 0 corrected, 0 of them comparable

- **Suites:** `e2e/routing-server/router/app-i18n-contract/app-i18n-contract.test.ts` (1)
- **Expected:** a browser
- **Actual:** browserType.connect: ECONNREFUSED ::1
- **Error:** `browserType.connect: WebSocket error: connect ECONNREFUSED ::1:39683 | Call log: | - <ws connecting> ws://[::1]:39683/1585392d7bc50e198779418a97d25b04 | - <ws error> ws://[::1]:39683/1585392d7bc50e198779418a97d25b04 error connect ECONNREFUSED ::1:39683`
- **Root cause:** The Playwright server of the CI machine did not answer: nothing of OpenNext
- **Evidence:** 1 case(s): {'failed': 1}; 1 suite(s): routing-server/router/app-i18n-contract/app-i18n-contract.test.ts (1)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/routing-server/router/app-i18n-contract/app-i18n-contract.test.ts'`
- **Remedy:** Repeat the case
- **After it:** passes in https://github.com/arkorlab/upwind/actions/runs/52083649287

### ON-FAILING-TEST-PASSED

**docs-route-selection: /\_error answers 404 as documented, and is counted as failed**

TEST_HARNESS_BUG · fails at: assertion · cause: shown · failed cases: 1 published, 1 corrected, 0 of them comparable

- **Suites:** `e2e/routing-server/router/docs-route-selection/docs-route-selection.test.ts` (1)
- **Expected:** `// @gate !(deploy && adapter)`: upstream expects this body to fail here
- **Actual:** The body passes (404), so Jest fails the `.failing` case
- **Error:** ``Error: Failing test passed even though it was supposed to fail. Remove `.failing` to remove error.``
- **Root cause:** OpenNext and vinext answer as `next start` does and are counted as failed; Upwind does not, and is counted as passed
- **Evidence:** 1 case(s): {'failed': 1}; 1 suite(s): routing-server/router/docs-route-selection/docs-route-selection.test.ts (1)
- **Sources:** tools/deploy-tests/src/reviewed.ts; test/e2e/**/docs-route-selection
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/routing-server/router/docs-route-selection/docs-route-selection.test.ts'`
- **Remedy:** Treat as the other gates: not counted, for all three
- **After it:** the reference gives "Failing test passed" too: OpenNext behaves as next start; not counted for anybody, and the pass of Upwind goes as well

### ON-GATE-BODY-FAILED

**Cases upstream marks as failing on such a deployment, failed as announced, counted as failed**

TEST_HARNESS_BUG · fails at: assertion · cause: shown · failed cases: 0 published, 0 corrected, 0 of them comparable

- **Suites:** `e2e/routing-server/router/rsc-contract/rsc-contract.test.ts` (2), `e2e/routing-server/router/proxy-normalization-config/proxy-normalization-config.test.ts` (2)
- **Expected:** Upstream expects the body to fail; Jest reports the case as passed
- **Actual:** The harness turns it into a failure: "its body failed, which upstream expects of Vercel alone"
- **Root cause:** The list of gates was written from the results of Upwind, whose bodies complete
- **Evidence:** 4 case(s): {'failed': 4}; 2 suite(s): routing-server/router/proxy-normalization-config/proxy-normalization-config.test.ts (2), routing-server/router/rsc-contract/rsc-contract.test.ts (2)
- **Sources:** tools/deploy-tests/src/judge.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=opennext -f tests='test/e2e/routing-server/router/rsc-contract/rsc-contract.test.ts'`
- **Remedy:** Take all gate cases out of the count for everybody, or accept the result of Jest
- **After it:** next start fails the 4 as well: not counted for anybody

## vinext

| Cause           | Classification                       | Published | Corrected | Comparable | Cause is                | What                                                                                                       |
| --------------- | ------------------------------------ | --------: | --------: | ---------: | ----------------------- | ---------------------------------------------------------------------------------------------------------- |
| [V-E1](#v-e1)   | DOCUMENTED_UNSUPPORTED_FEATURE       |       116 |       116 |        115 | shown                   | Cache Components: nothing is prerendered at build time, no static shell                                    |
| [V-E11](#v-e11) | DOCUMENTED_UNSUPPORTED_FEATURE       |        91 |        91 |         91 | shown                   | The missing exports stop the build, and behind them the tested prefetching is missing too                  |
| [V-E2](#v-e2)   | DOCUMENTED_UNSUPPORTED_FEATURE       |        75 |        75 |         74 | shown                   | Segment cache: per-segment prefetching, app shells, vary params, optimistic routing, cached navigations    |
| [V-A3](#v-a3)   | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |        73 |        73 |         73 | shown                   | Module code runs in the Worker's global scope: a top-level await on a timer or on IO stops the Worker      |
| [V-B2](#v-b2)   | NEXTJS_IMPLEMENTATION_SPECIFIC       |        63 |        63 |         61 | shown                   | The assertion is on Next.js's internal wire format or client internals                                     |
| [V-E3](#v-e3)   | DOCUMENTED_UNSUPPORTED_FEATURE       |        50 |        50 |         50 | shown                   | webpack and Turbopack loaders, custom image loaderFile and other bundler configuration                     |
| [V-E4](#v-e4)   | DOCUMENTED_UNSUPPORTED_FEATURE       |        50 |        50 |         50 | shown                   | Undocumented experimental features of Next.js                                                              |
| [V-E8](#v-e8)   | DOCUMENTED_UNSUPPORTED_FEATURE       |        39 |        39 |         39 | shown                   | `unstable_paramMatching`: an undocumented export that closes parameters                                    |
| [V-A27](#v-a27) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |        37 |        37 |         37 | several, not told apart | Resolution and compilation of modules                                                                      |
| [V-A6](#v-a6)   | CONFIRMED_ADAPTER_BUG                |        27 |        27 |         27 | shown                   | Redirects and HTTP errors inside Suspense answer 200 where Next.js has prerendered the status              |
| [V-A23](#v-a23) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |        26 |        26 |         26 | shown                   | A build that Next.js refuses succeeds: documented errors of the application                                |
| [V-E6](#v-e6)   | DOCUMENTED_UNSUPPORTED_FEATURE       |        25 |        25 |         25 | shown                   | The edge runtime is not a runtime of its own                                                               |
| [V-F7](#v-f7)   | NEXTJS_IMPLEMENTATION_SPECIFIC       |        24 |        24 |         24 | shown                   | The case is left out of vinext's own run as one a custom adapter cannot answer                             |
| [V-A2](#v-a2)   | CONFIRMED_ADAPTER_BUG                |        22 |        22 |         22 | shown                   | fetch() with cache: 'force-cache' or 'default' throws on workerd                                           |
| [V-A4](#v-a4)   | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |        21 |        21 |         21 | shown                   | Files read from the project with fs are not in the Worker                                                  |
| [V-A17](#v-a17) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |        21 |        21 |         21 | several, not told apart | next/legacy/image: the shim renders other markup (wrapper, noscript copy, blur placeholder, srcset)        |
| [V-A20](#v-a20) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |        19 |        19 |         19 | several, not told apart | Client navigation or refresh shows stale or missing state                                                  |
| [V-A8](#v-a8)   | CONFIRMED_ADAPTER_BUG                |        18 |        18 |         18 | shown                   | Documented metadata options are missing or joined                                                          |
| [V-C1](#v-c1)   | NEXTJS_IMPLEMENTATION_SPECIFIC       |        22 |        22 |         17 | shown                   | The assertion reads the text of next build or of the Next.js server                                        |
| [V-E10](#v-e10) | DOCUMENTED_UNSUPPORTED_FEATURE       |        17 |        17 |         17 | shown                   | Cache Components: the build does not refuse what next build refuses                                        |
| [V-A30](#v-a30) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |        18 |        18 |         16 | several, not told apart | Caching and revalidation at runtime                                                                        |
| [V-A1](#v-a1)   | CONFIRMED_ADAPTER_BUG                |        16 |        16 |         16 | shown                   | `navigation` and `prefetch` are missing from the next/cache shim                                           |
| [V-E5](#v-e5)   | DOCUMENTED_UNSUPPORTED_FEATURE       |        16 |        16 |         16 | shown                   | Local fonts of next/font: names, CSS and preloads are made otherwise                                       |
| [V-A9](#v-a9)   | CONFIRMED_ADAPTER_BUG                |        15 |        15 |         15 | shown                   | Unrecognized Server Action ids answer 404 instead of 400 or 409                                            |
| [V-A22](#v-a22) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |        13 |        13 |         13 | inferred                | CSS order and duplicated chunk requests                                                                    |
| [V-A11](#v-a11) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |        12 |        12 |         12 | shown                   | navigator.serviceWorker.register(new URL(...)) does not bundle a service worker                            |
| [V-A21](#v-a21) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |        12 |        12 |         12 | several, not told apart | Parallel routes: slot matching and defaults differ                                                         |
| [V-A26](#v-a26) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |        12 |        12 |         12 | several, not told apart | Pages Router: data requests, preview mode, i18n and head details                                           |
| [V-B3](#v-b3)   | NEXTJS_IMPLEMENTATION_SPECIFIC       |        12 |        12 |         12 | shown                   | The test pins what Next.js itself cannot do yet                                                            |
| [V-A10](#v-a10) | NEXTJS_IMPLEMENTATION_SPECIFIC       |        11 |        11 |         11 | shown                   | The redirect of a Server Action works, with 303 instead of 200 on the router's own request                 |
| [V-A7](#v-a7)   | NEXTJS_IMPLEMENTATION_SPECIFIC       |        10 |        10 |         10 | shown                   | A redirect answers with the right status and location, without a content-type                              |
| [V-A31](#v-a31) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |        10 |        10 |         10 | several, not told apart | Other single differences of behaviour                                                                      |
| [V-A16](#v-a16) | CONFIRMED_ADAPTER_BUG                |         9 |        10 |         10 | shown                   | Scroll and focus after a navigation                                                                        |
| [V-R3](#v-r3)   | LOCAL_PREVIEW_LIMITATION             |        10 |        10 |          9 | shown                   | The local stand-in for Cloudflare Images hangs on a cyclic EXIF, and on the pictures after it              |
| [V-A12](#v-a12) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         9 |         9 |          9 | shown                   | onRouterTransitionStart receives no context (fromRoutes, prefetchIntent)                                   |
| [V-A28](#v-a28) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         9 |         9 |          9 | several, not told apart | Rewrites, proxy and headers                                                                                |
| [V-A29](#v-a29) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         8 |         8 |          8 | inferred                | Metadata is streamed into the body where Next.js puts it in the head of a static page                      |
| [V-B1](#v-b1)   | NEXTJS_IMPLEMENTATION_SPECIFIC       |         8 |         8 |          8 | shown                   | worker: the test requires ?dpl= on every script URL                                                        |
| [V-E12](#v-e12) | DOCUMENTED_UNSUPPORTED_FEATURE       |         8 |         8 |          8 | shown                   | Proxy and rewrites are not run for the build output under /_next/static                                    |
| [V-A14](#v-a14) | CONFIRMED_ADAPTER_BUG                |         7 |         7 |          7 | shown                   | Missing files under /_next/static answer with an HTML page instead of a plain 404                          |
| [V-A24](#v-a24) | NEXTJS_IMPLEMENTATION_SPECIFIC       |         7 |         7 |          7 | shown                   | The build stops as it should; the test wants next build's wording                                          |
| [V-A25](#v-a25) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         6 |         6 |          6 | shown                   | The build does not check the types of next.config.ts                                                       |
| [V-R4](#v-r4)   | LOCAL_PREVIEW_LIMITATION             |         5 |         5 |          5 | inferred                | Compression is applied by Cloudflare's edge, not by the local preview                                      |
| [V-F6](#v-f6)   | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         5 |         5 |          5 | shown                   | `instrumentationInject` is not implemented                                                                 |
| [V-A18](#v-a18) | CONFIRMED_ADAPTER_BUG                |         5 |         5 |          5 | shown                   | next/image from node_modules: error 500 and config not applied                                             |
| [V-A19](#v-a19) | CONFIRMED_ADAPTER_BUG                |         5 |         5 |          5 | shown                   | The image optimizer turns PNG into JPEG when the client names neither AVIF nor WebP                        |
| [V-A32](#v-a32) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         5 |         5 |          5 | shown                   | Without --prerender a static page is rendered when it is first asked for                                   |
| [V-F8](#v-f8)   | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         4 |         4 |          4 | shown                   | Native Node.js addon: no Worker can load one                                                               |
| [V-A33](#v-a33) | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         4 |         4 |          4 | inferred                | With both routers, the Pages Router's 404 page is shown where Next.js shows the App Router's not-found     |
| [V-A5](#v-a5)   | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         3 |         3 |          3 | shown                   | fetch(new URL('./asset', import.meta.url)) does not load a bundled asset                                   |
| [V-A13](#v-a13) | CONFIRMED_ADAPTER_BUG                |         3 |         3 |          3 | shown                   | A middleware matcher `has` on a repeated query parameter reads one value only                              |
| [V-A15](#v-a15) | CONFIRMED_ADAPTER_BUG                |         3 |         3 |          3 | shown                   | styled-jsx styles are missing from the server HTML of Pages Router pages                                   |
| [V-E7](#v-e7)   | DOCUMENTED_UNSUPPORTED_FEATURE       |         3 |         3 |          3 | shown                   | useOffline: the retry is documented as deferred                                                            |
| [V-E9](#v-e9)   | DOCUMENTED_UNSUPPORTED_FEATURE       |         1 |         1 |          1 | shown                   | dynamicParams = false: the route-tree prefetch of an unlisted value answers 200                            |
| [V-R1](#v-r1)   | VERCEL_INFRASTRUCTURE_SPECIFIC       |        40 |        40 |          0 | shown                   | Runtime logs are read with the Vercel CLI                                                                  |
| [V-R2](#v-r2)   | VERCEL_INFRASTRUCTURE_SPECIFIC       |        28 |        28 |          0 | shown                   | The test requires Vercel's x-vercel-cache response header                                                  |
| [V-F5](#v-f5)   | VERCEL_INFRASTRUCTURE_SPECIFIC       |        24 |        24 |          0 | shown                   | Cases that need x-vercel-cache or its cache keys, failed at an earlier assertion                           |
| [V-F2](#v-f2)   | TEST_HARNESS_BUG                     |        10 |         0 |          0 | shown                   | Workspace fixtures: the application is in a package, the harness builds the workspace root                 |
| [V-F10](#v-f10) | MISSING_REQUIRED_SETUP               |         2 |         0 |          0 | shown                   | The application has to know its own address, and the preview's Worker is given neither PORT nor VERCEL_URL |
| [V-R5](#v-r5)   | VERCEL_INFRASTRUCTURE_SPECIFIC       |         1 |         1 |          0 | shown                   | The test requires the error code of Vercel's image optimizer                                               |
| [V-F1](#v-f1)   | TEST_HARNESS_BUG                     |         1 |         0 |          0 | shown                   | deployment-skew: the preview process was not given the application environment                             |
| [V-F3](#v-f3)   | TEST_HARNESS_BUG                     |         1 |         1 |          0 | shown                   | /_error answers 404 as documented, and the inverted gate counts that as a failure                          |
| [V-F9](#v-f9)   | VERCEL_INFRASTRUCTURE_SPECIFIC       |         1 |         1 |          0 | shown                   | The image optimizer's refusal has to carry Vercel's error code                                             |
| [V-F4](#v-f4)   | VERCEL_INFRASTRUCTURE_SPECIFIC       |         0 |         0 |          0 | shown                   | Deploy gates: only a deployment on Vercel is expected to answer so                                         |

### V-E1

**Cache Components: nothing is prerendered at build time, no static shell**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: assertion · cause: shown · failed cases: 116 published, 116 corrected, 115 of them comparable

- **Suites:** `e2e/app-dir/cache-components/cache-components.test.ts` (21), `e2e/app-dir/partial-fallback-shell-upgrade/partial-fallback-shell-upgrade.test.ts` (12), `e2e/app-dir/cache-components/cache-components.node-crypto.test.ts` (9), `e2e/app-dir/cache-components/cache-components.routes.test.ts` (9), `e2e/app-dir/fallback-shells/fallback-shells.test.ts` (8), 23 more
- **Expected:** at buildtime
- **Actual:** at runtime
- **Error:** `Error: expect(received).toEqual(expected) // deep equality Expected: 0 Received: 6537819`
- **Root cause:** The test compares a value of build time with one of request time. This setup has no build-time prerender (`--prerender` is off by default on Cloudflare), and vinext documents partial shells and resuming as incomplete.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 50); the log of test/e2e/app-dir/cache-components-allow-otel-spans/cache-components-allow-otel-spans.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 README.md:26-33 ("Known gaps"); cloudflare/vinext@1.4.9 packages/vinext/src/check.ts (cacheComponents: partial, "behavior is incomplete"); cloudflare/vinext@1.4.9 docs/deploying/cloudflare.mdx:59-72 (--no-prerender)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/cache-components-allow-otel-spans/cache-components-allow-otel-spans.test.ts'`
- **Remedy:** None on our side: count it as unsupported, with the document that says so.
- **After it:** measured (suites that need the refused host left out): base: 0 of 19 pass, node: 5 of 22 pass, prerender: 0 of 19 pass

### V-E11

**The missing exports stop the build, and behind them the tested prefetching is missing too**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: build · cause: shown · failed cases: 91 published, 91 corrected, 91 of them comparable

- **Suites:** `e2e/app-dir/segment-cache/prefetch-static-shell/prefetch-static-shell.test.ts` (39), `e2e/app-dir/segment-cache/prefetch-app-shell/prefetch-app-shell.test.ts` (23), `e2e/app-dir/segment-cache/prefetch-runtime/prefetch-runtime.test.ts` (9), `e2e/app-dir/segment-cache/prefetch-fallback-static/prefetch-fallback-static.test.ts` (8), `e2e/app-dir/static-to-partial-rsc/static-to-partial-rsc.test.ts` (3), 4 more
- **Expected:** static, runtime and shell prefetches of a segment
- **Actual:** build error; behind it one whole-page RSC response
- **Error:** `Custom deploy script failed: Node.js v24.24.0 builds and serves the application build command: pnpm --config.enable-pre-post-scripts=true run build Progress: resolved 0, reused 1, downloaded 0, added 0 Packages are hard linked from the content-addressable store to the virtual store. Content-addressa`
- **Root cause:** The build stops on `navigation` and `prefetch` as in V-A1. With both added as empty functions (a diagnosis, never a result) these cases fail on what they test: App Shells, runtime prefetches, static prefetches of prerendered params, resume.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 31); the log of test/e2e/app-dir/cached-navigations-sync-io/cached-navigations-sync-io.partial-prefetching.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 README.md:26-33 ("Known gaps") ("prefetching ... do not yet match"); cloudflare/vinext@1.4.9 packages/vinext/src/check.ts (appShells, varyParams); cloudflare/vinext main after 1.4.9: de1d8c5b8 (#5458) for the exports
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/cached-navigations-sync-io/cached-navigations-sync-io.partial-prefetching.test.ts'`
- **Remedy:** None on our side: count it as unsupported, with the document that says so.
- **After it:** base-shim: 91 of 91 still fail; measured (suites that need the refused host left out): base-shim: 0 of 91 pass, node: 0 of 5 pass
- **What remains uncertain:** The empty functions stand for no real implementation, so a few of the 91 might pass with a real one.

### V-E2

**Segment cache: per-segment prefetching, app shells, vary params, optimistic routing, cached navigations**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: assertion · cause: shown · failed cases: 75 published, 75 corrected, 74 of them comparable

- **Suites:** `e2e/app-dir/segment-cache/cached-navigations/cached-navigations.test.ts` (18), `e2e/app-dir/segment-cache/prefetch-inlining/prefetch-inlining.test.ts` (13), `e2e/app-dir/segment-cache/vary-params/vary-params.test.ts` (9), `e2e/app-dir/segment-cache/prefetch-scheduling/prefetch-scheduling.test.ts` (4), `e2e/app-dir/segment-cache/basic/segment-cache-basic.test.ts` (4), 19 more
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: true
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: false
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: true Received: false`
- **Root cause:** The tests count and order the router's own prefetch requests. check.ts says of each flag that vinext "does not implement" it.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 30); the log of test/e2e/app-dir/cached-navigations-cache-warming/cached-navigations-cache-warming.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 packages/vinext/src/check.ts (experimental.prefetchInlining, appShells, varyParams, optimisticRouting, cachedNavigations); cloudflare/vinext@1.4.9 README.md:26-33 ("Known gaps")
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/cached-navigations-cache-warming/cached-navigations-cache-warming.test.ts'`
- **Remedy:** None on our side: count it as unsupported, with the document that says so.
- **After it:** measured (suites that need the refused host left out): node: 0 of 2 pass
- **What remains uncertain:** What the user sees is the same page, later or with another number of requests; prefetching itself is documented.

### V-A3

**Module code runs in the Worker's global scope: a top-level await on a timer or on IO stops the Worker**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: startup · cause: shown · failed cases: 73 published, 73 corrected, 73 of them comparable

- **Suites:** `e2e/middleware-general/test/node-runtime.test.ts` (68), `e2e/app-dir/cache-components-dynamic-imports/cache-components-dynamic-imports.test.ts` (4), `e2e/app-dir/use-cache-og-image-top-level-await/use-cache-og-image-top-level-await.test.ts` (1)
- **Expected:** 200
- **Actual:** 500; "Disallowed operation called within global scope"
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: "hello" Received: ""`
- **Root cause:** vinext bundles middleware, pages and packages as modules that workerd evaluates before any request. workerd forbids timers, random values and IO there, so the Worker does not start and every request answers 500. OpenNext fails the 68 middleware cases too; Upwind evaluates modules within a request.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 54); the log of test/e2e/app-dir/cache-components-dynamic-imports/cache-components-dynamic-imports.test.ts in run 51748103096
- **Sources:** vercel/next.js@16.5.3 test/e2e/middleware-general/app/middleware-node.js; https://developers.cloudflare.com/workers/runtime-apis/handlers/ (global scope)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/cache-components-dynamic-imports/cache-components-dynamic-imports.test.ts'`
- **Remedy:** None in the harness. The harness should report a Worker that does not start as one root cause.
- **After it:** measured (suites that need the refused host left out): node: 71 of 73 pass

### V-B2

**The assertion is on Next.js's internal wire format or client internals**

NEXTJS_IMPLEMENTATION_SPECIFIC · fails at: assertion · cause: shown · failed cases: 63 published, 63 corrected, 61 of them comparable

- **Suites:** `e2e/app-dir/segment-cache/vary-params-base-dynamic/vary-params-base-dynamic.test.ts` (15), `e2e/app-dir/segment-cache-dynamic-params/segment-cache-dynamic-params.test.ts` (6), `e2e/app-dir/pages-prefetch-as-app-route/pages-prefetch-as-app-route.test.ts` (5), `e2e/app-dir/full-segment-emission/full-segment-emission.test.ts` (5), `e2e/app-dir/next-dynamic-behind-async-import/next-dynamic-behind-async-import.test.ts` (4), 14 more
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: 200
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: 307
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: 200 Received: 307`
- **Root cause:** Private router state, Flight payload fields, window.next components, internal headers, HTML comment markers, chunk file contents.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 29); the log of test/e2e/app-dir/app-validation/validation.test.ts in run 51748103096; vary-params-base-dynamic (15 cases): every one stops at vary-params-base-dynamic.test.ts:325, which asks that no response of the router holds the text `[teamSlug]`. vinext names the route pattern in its payload. What the suite is about, prefetching by segment, is a gap of vinext's README and may fail behind it.
- **Sources:** cloudflare/vinext@1.4.9 README.md:907 ("What's NOT supported") ("undocumented behavior")
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/app-validation/validation.test.ts'`
- **Remedy:** Report beside the result, not as a missing feature: the test pins an internal of next build or its router.
- **After it:** measured (suites that need the refused host left out): node: 0 of 7 pass

### V-E3

**webpack and Turbopack loaders, custom image loaderFile and other bundler configuration**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: assertion · cause: shown · failed cases: 50 published, 50 corrected, 50 of them comparable

- **Suites:** `e2e/next-image-new/loader-config-default-loader-with-file/loader-config-default-loader-with-file.test.ts` (4), `e2e/next-image-new/loader-config-edge-runtime/loader-config-edge-runtime.test.ts` (4), `e2e/next-image-new/loader-config/loader-config.test.ts` (4), `e2e/persistent-caching-migration/persistent-caching-migration.test.ts` (3), `e2e/app-dir/turbopack-loader-content-type/turbopack-loader-content-type.test.ts` (3), 21 more
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: Error: TIMED OUT: rgb(0, 0, 255)
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: Error: TIMED OUT: rgb(0, 0, 255)
- **Error:** `Error: TIMED OUT: rgb(0, 0, 255) rgb(0, 0, 0) undefined`
- **Root cause:** vinext runs on Vite and ignores loaders and plugins of next.config.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 29); the log of test/e2e/app-dir/emotion-js/index.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 README.md:907 ("What's NOT supported"); cloudflare/vinext@1.4.9 packages/vinext/src/check.ts (turbopack.rules, webpack, images.loaderFile, swcPlugins, relay, emotion)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/emotion-js/index.test.ts'`
- **Remedy:** None on our side: count it as unsupported, with the document that says so.
- **After it:** measured (suites that need the refused host left out): node: 0 of 1 pass

### V-E4

**Undocumented experimental features of Next.js**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: assertion · cause: shown · failed cases: 50 published, 50 corrected, 50 of them comparable

- **Suites:** `e2e/app-dir/prepare-navigation/prepare-navigation.test.ts` (20), `e2e/app-dir/external-browser-runtime/external-browser-runtime.test.ts` (12), `e2e/app-dir/turbopack-additional-roots/turbopack-additional-roots.test.ts` (6), `e2e/app-dir/metadata-streaming-parallel-routes/metadata-streaming-parallel-routes.test.ts` (5), `e2e/app-dir/parallel-route-not-found/parallel-route-not-found.test.ts` (2), 5 more
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: page.waitForSelector: Timeout 5000ms exceeded.
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: page.waitForSelector: Timeout 5000ms exceeded.
- **Error:** `page.waitForSelector: Timeout 5000ms exceeded. Call log: - waiting for locator('#nested-sidebar') to be visible`
- **Root cause:** The suite turns on an export or a flag that is nowhere in the Next.js documentation (unstable_paramMatching, experimental_prepare, externalBrowserRuntime, explicitParallelRouteChildren, parallelRouteMetadata, react@experimental channels).
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 43); the log of test/e2e/app-dir/explicit-parallel-route-children-detection/explicit-parallel-route-children-detection.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 README.md:907 ("What's NOT supported") ("bug-for-bug parity with undocumented behavior"); no match for these names in vercel/next.js@16.5.3 docs/
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/explicit-parallel-route-children-detection/explicit-parallel-route-children-detection.test.ts'`
- **Remedy:** Name as experimental in the comparison, or leave out for every adapter.
- **After it:** measured (suites that need the refused host left out): node: 0 of 14 pass

### V-E8

**`unstable_paramMatching`: an undocumented export that closes parameters**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: assertion · cause: shown · failed cases: 39 published, 39 corrected, 39 of them comparable

- **Suites:** `e2e/app-dir/param-matching-routing/param-matching-routing.test.ts` (20), `e2e/app-dir/param-matching-generators/param-matching-generators.test.ts` (8), `e2e/app-dir/param-matching-ensure-static/param-matching-ensure-static.partial-prefetching.test.ts` (4), `e2e/app-dir/param-matching-ensure-static/param-matching-ensure-static.test.ts` (4), `e2e/app-dir/segment-cache-closed-params/segment-cache-closed-params.test.ts` (3)
- **Expected:** 404 for a value that is not generated
- **Actual:** 200
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: 404 Received: 200`
- **Root cause:** The pages export unstable_paramMatching, which is in no page of the Next.js documentation and in no file of vinext 1.4.9, so vinext admits every value.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 41); the log of test/e2e/app-dir/param-matching-ensure-static/param-matching-ensure-static.partial-prefetching.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 README.md:907 ("What's NOT supported") ("bug-for-bug parity with undocumented behavior"); vercel/next.js@16.5.3 test/e2e/app-dir/param-matching-routing/app/[lang]/closed/[slug]/page.tsx:1
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/param-matching-ensure-static/param-matching-ensure-static.partial-prefetching.test.ts'`
- **Remedy:** Name as experimental in the comparison, or leave out for every adapter.
- **What remains uncertain:** 7 of the 39 cases read the private router state in addition.

### V-A27

**Resolution and compilation of modules**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: several, not told apart · failed cases: 37 published, 37 corrected, 37 of them comparable

- **Suites:** `e2e/esm-externals/esm-externals.test.ts` (10), `e2e/app-dir/turbopack-resolve-alias-false/turbopack-resolve-alias-false.test.ts` (5), `e2e/app-dir/app-esm-js/index.test.ts` (5), `e2e/app-dir/import-meta-glob-text-type/import-meta-glob-text-type.test.ts` (3), `e2e/app-dir/turbopack-postcss-multiple-configs/turbopack-postcss-multiple-configs.test.ts` (2), 9 more
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: ""
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: "useRouter,usePathname,useSearchParams,useParams,useSelectedLayoutSegment"
- **Error:** ``expect(received).toBe(expected) // Object.is equality Expected: "" Received: "useRouter,usePathname,useSearchParams,useParams,useSelectedLayoutSegment" 53 | // `next/navigation` must resolve to `navigation.react-server` here, which 54 | // omits the client hooks entirely. > 55 | expect(leaked.attr('``
- **Root cause:** ESM and CommonJS interop, dynamic requires of missing packages, import attributes, require.context, Flow, tilde imports in Sass, import.meta.env, aliases to false, PostCSS configs in CommonJS.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 62); the log of test/e2e/app-dir/app-esm-js/index.test.ts in run 51748103096
- **Sources:** cloudflare/vinext main after 1.4.9: 7974c667a (#5445); 3f65a8ff6 (#5287); 22c6e1abb (#5316); 1d1c18369 (#5464)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/app-esm-js/index.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.
- **After it:** measured (suites that need the refused host left out): node: 0 of 9 pass
- **What remains uncertain:** Separate causes under one heading; the build-stopping ones are named in the suites list.

### V-A6

**Redirects and HTTP errors inside Suspense answer 200 where Next.js has prerendered the status**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 27 published, 27 corrected, 27 of them comparable

- **Suites:** `e2e/prerendered-http-status-codes/index.test.ts` (27)
- **Expected:** 307 / 308 / 401 / 403 / 404
- **Actual:** 200
- **Error:** `expect(received).toBe(expected) // Object.is equality Expected: 403 Received: 200 41 | ) 42 | > 43 | expect(response.status).toBe(status) | ^ 44 | expect(response.headers.get('location')).toBe(location) 45 | expect(response.headers.get('content-type')).toContain('text/html') 46 | if (boundary === 's`
- **Root cause:** Next.js renders these static pages at build time and stores the status. This setup renders them on request, where the shell is sent with 200 before the error is known.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 22); the log of test/e2e/prerendered-http-status-codes/index.test.ts in run 51748103096
- **Sources:** vercel/next.js@16.5.3 test/e2e/prerendered-http-status-codes/index.test.ts:4-6; cloudflare/vinext main after 1.4.9: 9621f17de (#5486)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/prerendered-http-status-codes/index.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.
- **After it:** measured (suites that need the refused host left out): base: 0 of 27 pass, node: 27 of 27 pass, prerender: 0 of 27 pass
- **What remains uncertain:** --prerender does not change it on Cloudflare (0 of 27) and does on Node.js (27 of 27), where vinext start serves the stored pages.

### V-A23

**A build that Next.js refuses succeeds: documented errors of the application**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: build · cause: shown · failed cases: 26 published, 26 corrected, 26 of them comparable

- **Suites:** `e2e/app-dir/app-invalid-revalidate/app-invalid-revalidate.test.ts` (4), `e2e/app-dir/loader-file-named-export-custom-loader-error/loader-file-named-export-custom-loader-error.test.ts` (1), `e2e/app-dir/next-after-app-static/build-time-error/build-time-error.test.ts` (1), `e2e/app-dir/next-after-app-static/generate-static-params-error/index.test.ts` (1), `e2e/next-image-legacy-src-with-query-without-local-patterns/next-image-legacy-src-with-query-without-local-patterns.test.ts` (1), 18 more
- **Expected:** the build fails
- **Actual:** the build succeeds
- **Error:** `Error: expect(received).rejects.toThrow() Received promise resolved instead of rejected Resolved to value: undefined`
- **Root cause:** The test expects next build to stop with an error of nextjs.org/docs/messages (missing Suspense around useSearchParams, invalid route segment config, invalid global CSS, unknown cache kind, query strings of local images, and so on). vinext builds the application.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 60); the log of test/e2e/app-dir/app-edge/app-edge-invalid-reexport.test.ts in run 51748103096
- **Sources:** vercel/next.js@16.5.3 errors/; cloudflare/vinext main after 1.4.9: 509316f9c (#5473); 23f55c0e6 (#5325); f55a0a294 (#5336); b1088c3c4 (#5452); 43ad0ec4c (#5471)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/app-edge/app-edge-invalid-reexport.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.
- **After it:** measured (suites that need the refused host left out): base: 0 of 4 pass, node: 1 of 25 pass, prerender: 0 of 4 pass
- **What remains uncertain:** Only an application Next.js refuses is affected; no correct application behaves differently because of it.

### V-E6

**The edge runtime is not a runtime of its own**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: assertion · cause: shown · failed cases: 25 published, 25 corrected, 25 of them comparable

- **Suites:** `e2e/import-conditions/import-conditions.test.ts` (12), `e2e/instrumentation-hook/instrumentation-hook.test.ts` (4), `e2e/app-dir/next-after-app-deploy/index.test.ts` (3), `e2e/edge-runtime-uses-edge-light-import-specifier-for-packages/edge-runtime-uses-edge-light-import-specifier-for-packages.test.ts` (3), `e2e/switchable-runtime/index.test.ts` (2), 1 more
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: > 1798186553448
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: 1798186553448
- **Error:** `Error: expect(received).toBeGreaterThan(expected) Expected: > 1798186553448 Received: 1798186553448`
- **Root cause:** The test tells `runtime = 'edge'` from Node.js by package conditions, globals or which handler ran. vinext runs both in one Worker.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 8); the log of test/e2e/app-dir/next-after-app-deploy/index.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 README.md:26-33 ("Known gaps") ("`runtime` doesn't choose where a route runs"); cloudflare/vinext@1.4.9 packages/vinext/src/check.ts (cacheHandlers: unsupported)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/next-after-app-deploy/index.test.ts'`
- **Remedy:** None on our side: count it as unsupported, with the document that says so.

### V-F7

**The case is left out of vinext's own run as one a custom adapter cannot answer**

NEXTJS_IMPLEMENTATION_SPECIFIC · fails at: assertion · cause: shown · failed cases: 24 published, 24 corrected, 24 of them comparable

- **Suites:** `e2e/app-dir/instant-navigation-testing-api/instant-navigation-testing-api.test.ts` (22), `e2e/app-dir/segment-cache/memory-pressure/segment-cache-memory-pressure.test.ts` (1), `e2e/repeated-forward-slashes-error/repeated-forward-slashes-error.test.ts` (1)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: locator.waitFor: Timeout 20000ms exceeded.
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: locator.waitFor: Timeout 20000ms exceeded.
- **Error:** `locator.waitFor: Timeout 20000ms exceeded. Call log: - waiting for locator('[data-testid="route-loading"], [data-testid="params-fallback"]').first() to be visible 1286 | '[data-testid="route-loading"], [data-testid="params-fallback"]' 1287 | ) > 1288 | await shell.first().waitFor({ state: 'visible' `
- **Root cause:** instant-navigation-testing-api needs next build's testing API in the client router (`exposeTestingApiInProductionBuild`), segment-cache-memory-pressure needs its cache limits, repeated-forward-slashes-error a log line of its server.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 27); the log of test/e2e/app-dir/instant-navigation-testing-api/instant-navigation-testing-api.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 scripts/nextjs-deploy-manifest.mjs; vercel/next.js@16.5.3 docs/01-app/02-guides/instant-navigation.mdx
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/instant-navigation-testing-api/instant-navigation-testing-api.test.ts'`
- **Remedy:** Name the exclusion; keep the cases in a separate line.
- **After it:** measured (suites that need the refused host left out): node: 0 of 22 pass
- **What remains uncertain:** `instant()` of @next/playwright is a documented API of 16.4+, so a reader can also call the 21 waits a missing feature.

### V-A2

**fetch() with cache: 'force-cache' or 'default' throws on workerd**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 22 published, 22 corrected, 22 of them comparable

- **Suites:** `e2e/app-dir/app-static/app-static.test.ts` (11), `e2e/app-dir/cache-components/cache-components.routes.test.ts` (2), `e2e/app-dir/resume-data-cache/resume-data-cache.partial-prefetching.test.ts` (2), `e2e/app-dir/resume-data-cache/resume-data-cache.test.ts` (2), `e2e/app-dir/revalidate-path-with-rewrites/revalidate-path-with-rewrites.test.ts` (2), 3 more
- **Expected:** 200
- **Actual:** 500: TypeError: Unsupported cache mode: force-cache
- **Error:** `page.waitForSelector: Timeout 10000ms exceeded. Call log: - waiting for locator('#fetched-data') to be visible 586 | 587 | return this.startChain(async () => { > 588 | const el = await page.waitForSelector(selector, { | ^ 589 | timeout, 590 | state, 591 | }) Test Suites: 1 failed, 1 total Tests: 5 f`
- **Root cause:** vinext's patched fetch passes the `cache` option on to workerd's fetch, which refuses every mode but no-store and no-cache: "Unsupported cache mode". Production Workers do the same.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 37); the log of test/e2e/app-dir/actions/app-action-node-middleware.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 packages/vinext/src/shims/fetch-cache.ts (stripNextFromInit); cloudflare/vinext main after 1.4.9: fbd872837 (#5271)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/actions/app-action-node-middleware.test.ts'`
- **Remedy:** A vinext release with #5271.

### V-A4

**Files read from the project with fs are not in the Worker**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: shown · failed cases: 21 published, 21 corrected, 21 of them comparable

- **Suites:** `e2e/app-dir/use-cache-metadata-route-handler/use-cache-metadata-route-handler.test.ts` (12), `e2e/app-dir/app/index.test.ts` (2), `e2e/twoslash/index.test.ts` (2), `e2e/server-asset-modules/server-asset-modules.test.ts` (1), `e2e/app-dir/metadata-font/metadata-font.test.ts` (1), 3 more
- **Expected:** 200
- **Actual:** Error: no such file or directory, readAll '/bundle/...'
- **Error:** `expect(received).toBe(expected) // Object.is equality Expected: "hello from app/dashboard/deployments/[id]. ID is: 123" Received: "Reload to try again, or go back." 560 | const $ = await next.render$('/dashboard/deployments/123') 561 | // Should include the page text with the parameter > 562 | expec`
- **Root cause:** The application reads a file of its project (`path.join(process.cwd(), ...)`). next build traces such files into the deployment; vinext's Worker bundle does not hold them.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 31); the log of test/e2e/app-dir/app/index.test.ts in run 51748103096
- **Sources:** the log of test/e2e/server-asset-modules/server-asset-modules.test.ts in run 51748103096
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/app/index.test.ts'`
- **Remedy:** None in the harness.
- **After it:** measured (suites that need the refused host left out): node: 3 of 3 pass

### V-A17

**next/legacy/image: the shim renders other markup (wrapper, noscript copy, blur placeholder, srcset)**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: several, not told apart · failed cases: 21 published, 21 corrected, 21 of them comparable

- **Suites:** `e2e/next-image-legacy/default/default.test.ts` (12), `e2e/next-image-legacy/default/default-static.test.ts` (4), `e2e/next-image-legacy/unicode/unicode.test.ts` (2), `e2e/next-image-legacy/asset-prefix/asset-prefix.test.ts` (1), `e2e/next-image-legacy/unoptimized/unoptimized.test.ts` (1), 1 more
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: Error: expect(received).toMatch(expected)
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: null
- **Error:** `Error: expect(received).toMatch(expected) Matcher error: received value must be a string Received has value: null`
- **Root cause:** The legacy component renders one <img> without the noscript copy and other placeholders.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 16); the log of test/e2e/next-image-legacy/asset-prefix/asset-prefix.test.ts in run 51748103096
- **Sources:** cloudflare/vinext main after 1.4.9: e7cf8633b (#5300); 1ee782d87 (#5294)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/next-image-legacy/asset-prefix/asset-prefix.test.ts'`
- **Remedy:** A vinext release with both.
- **What remains uncertain:** The two cases of an external image (016a7972124d, 544eb33f7302) fail alone in a file whose other images load, so they have a cause of their own, which was not found. 85f1d18f34d2 is about the ratio of a rotated picture (1.33 where 0.56 is expected) and not about markup.

### V-A20

**Client navigation or refresh shows stale or missing state**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: several, not told apart · failed cases: 19 published, 19 corrected, 19 of them comparable

- **Suites:** `e2e/app-dir/actions-discarded-navigation-revert/actions-discarded-navigation-revert.test.ts` (5), `e2e/app-dir/client-params-shallow-routing/client-params-shallow-routing.test.ts` (4), `e2e/app-dir/back-before-hydration/back-before-hydration.test.ts` (4), `e2e/app-dir/shallow-routing/shallow-routing.test.ts` (2), `e2e/app-dir/app-prefetch/prefetching.stale-times.test.ts` (1), 3 more
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: Expected no network requests to be initiated.
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: Expected no network requests to be initiated.
- **Error:** `Expected no network requests to be initiated. URL: http://localhost:42355/adr Headers: {"access-control-allow-origin":"http://localhost:42355","vary":"RSC, Next-Router-State-Tree, Next-Router-Prefetch, Next-Router-Segment-Prefetch, Next-Url, X-Vinext-Interception-Context, X-Vinext-Interception-Id, X`
- **Root cause:** Back before hydration, shallow pushState with useSearchParams, discarded actions, retained parallel slots and similar.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 28); the log of test/e2e/app-dir/actions-discarded-navigation-revert/actions-discarded-navigation-revert.test.ts in run 51748103096
- **Sources:** cloudflare/vinext main after 1.4.9: f0dda7715 (#5360); 09dd428e8 (#5468)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/actions-discarded-navigation-revert/actions-discarded-navigation-revert.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.
- **After it:** measured (suites that need the refused host left out): node: 0 of 13 pass
- **What remains uncertain:** Several causes; each suite was read only by its assertion.

### V-A8

**Documented metadata options are missing or joined**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 18 published, 18 corrected, 18 of them comparable

- **Suites:** `e2e/app-dir/metadata-options/metadata-options.test.ts` (18)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: "Canonical title"
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: undefined
- **Error:** `expect(received).toBe(expected) // Object.is equality Expected: "Canonical title" Received: undefined 37 | expect({ [selector]: link.length }).toEqual({ [selector]: 1 }) 38 | for (const [key, value] of Object.entries(attributes)) > 39 | expect(link.attr(key)).toBe(value) | ^ 40 | } 41 | } 42 |`
- **Root cause:** og:determiner, article:expiration_time, book:isbn, music:*, video:actor, profile:first_name and others are not written; several verification values are joined into one tag.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 19); the log of test/e2e/app-dir/metadata-options/metadata-options.test.ts in run 51748103096
- **Sources:** vercel/next.js@16.5.3 docs/01-app/03-api-reference/04-functions/generate-metadata.mdx; vercel/next.js@16.5.3 test/e2e/app-dir/metadata-options
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/metadata-options/metadata-options.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.
- **After it:** measured (suites that need the refused host left out): node: 0 of 18 pass

### V-C1

**The assertion reads the text of next build or of the Next.js server**

NEXTJS_IMPLEMENTATION_SPECIFIC · fails at: build-output-assertion · cause: shown · failed cases: 22 published, 22 corrected, 17 of them comparable

- **Suites:** `e2e/app-dir/app-custom-cache-handler/index.test.ts` (4), `e2e/app-dir/cache-components-errors/unstable-deprecations.test.ts` (2), `e2e/app-dir/metadata-warnings/metadata-warnings-with-metadatabase.test.ts` (2), `e2e/edge-runtime-deprecated/edge-runtime-deprecated.test.ts` (2), `e2e/middleware-src-node/middleware-src-node.test.ts` (2), 8 more
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: "cache handler - cjs module exports"
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: "BUILD_ID: 1b25c9fa-af70-49b6-93a5-12c4a55799d0
- **Error:** `TIMED OUT: success undefined Error: expect(received).toContain(expected) // indexOf Expected substring: "cache handler - cjs module exports" Received string: "BUILD_ID: 1b25c9fa-af70-49b6-93a5-12c4a55799d0 DEPLOYMENT_ID: dpl_NBjWv7xMwdKmzzGgDniXp NEXT_SUPPORTS_IMMUTABLE_ASSETS: 0 Progress: resolved `
- **Root cause:** The test looks for a sentence of next build's or the server's log: deprecation notes, 'Compiled successfully', export warnings, page-size warnings, cache handler logs.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 58); the log of test/e2e/app-dir/app-custom-cache-handler/index.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 scripts/e2e-deploy.sh (writes the page-size warnings itself); cloudflare/vinext main after 1.4.9: 1fbc95e96 (#5456); 8c51f67fd (#5455)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/app-custom-cache-handler/index.test.ts'`
- **Remedy:** Report beside the result: the test reads the log of next build.
- **After it:** measured (suites that need the refused host left out): base: 0 of 2 pass, node: 0 of 1 pass, prerender: 1 of 2 pass

### V-E10

**Cache Components: the build does not refuse what next build refuses**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: build · cause: shown · failed cases: 17 published, 17 corrected, 17 of them comparable

- **Suites:** `e2e/app-dir/ppr-missing-root-params/ppr-missing-root-params.test.ts` (3), `e2e/app-dir/cache-components-segment-configs/cache-components-segment-configs.test.ts` (2), `e2e/app-dir/use-cache-without-experimental-flag/use-cache-without-experimental-flag.test.ts` (1), `e2e/app-dir/cache-components-request-apis/cache-components-request-apis.test.ts` (1), `e2e/app-dir/cache-components-route-handler-errors/cache-components-route-handler-errors.test.ts` (1), 9 more
- **Expected:** the build fails
- **Actual:** the build succeeds
- **Error:** `expect(received).rejects.toThrow() Received promise resolved instead of rejected Resolved to value: undefined 87 | 88 | it('should reject request APIs after the prerender is interrupted with synchronously dynamic APIs', async () => { > 89 | await expect(next.start()).rejects.toThrow() | ^ 90 | const`
- **Root cause:** The test expects the build to stop for an application that breaks a rule of Cache Components (unsupported segment config, unknown cache kind, a cache that hangs, missing root params, instant validation). vinext builds it.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 13); the log of test/e2e/app-dir/cache-components-request-apis/cache-components-request-apis.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 README.md:26-33 ("Known gaps") ("some dev/build cache semantics"); cloudflare/vinext@1.4.9 packages/vinext/src/check.ts (cacheComponents: partial); cloudflare/vinext main after 1.4.9: 5dd9a9ff7 (#5477); 02ad33486 (#5529)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/cache-components-request-apis/cache-components-request-apis.test.ts'`
- **Remedy:** None on our side: count it as unsupported, with the document that says so.
- **After it:** measured (suites that need the refused host left out): base: 0 of 1 pass, node: 0 of 10 pass, prerender: 0 of 1 pass
- **What remains uncertain:** Only an application Next.js refuses is affected.

### V-A30

**Caching and revalidation at runtime**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: several, not told apart · failed cases: 18 published, 18 corrected, 16 of them comparable

- **Suites:** `e2e/app-dir/on-demand-prerender-error-boundary/on-demand-prerender-error-boundary.test.ts` (8), `e2e/app-dir/prerender-methods/prerender-methods.test.ts` (3), `e2e/app-dir/revalidation-sync-io/revalidation-sync-io.test.ts` (2), `e2e/app-dir/app-static/app-static.test.ts` (1), `e2e/app-dir/use-cache-default-profile-expire-zero/use-cache-default-profile-expire-zero.test.ts` (1), 3 more
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: < 10000
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: 10032
- **Error:** `Error: expect(received).toBeLessThan(expected) Expected: < 10000 Received: 10032`
- **Root cause:** use cache keys and lifetimes, sync IO in revalidation, error recovery of on-demand prerenders, POST to a prerendered page, after().
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 17); the log of test/e2e/app-dir/app-rendering/rendering.test.ts in run 51748103096
- **Sources:** cloudflare/vinext main after 1.4.9: 5dd9a9ff7 (#5477); 243d2447f (#5448); def413eec (#5351); 8eca8687a (#5362)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/app-rendering/rendering.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.
- **After it:** measured (suites that need the refused host left out): base: 0 of 8 pass, base-port: 0 of 8 pass, node: 0 of 1 pass, prerender: 0 of 8 pass
- **What remains uncertain:** Separate causes.

### V-A1

**`navigation` and `prefetch` are missing from the next/cache shim**

CONFIRMED_ADAPTER_BUG · fails at: build · cause: shown · failed cases: 16 published, 16 corrected, 16 of them comparable

- **Suites:** `e2e/app-dir/segment-cache/prefetch-static-shell/prefetch-static-shell.test.ts` (9), `e2e/app-dir/cached-navigations-sync-io/cached-navigations-sync-io.test.ts` (3), `e2e/app-dir/cached-navigations-sync-io/cached-navigations-sync-io.partial-prefetching.test.ts` (2), `e2e/app-dir/segment-cache/prefetch-app-shell/prefetch-app-shell.test.ts` (1), `e2e/app-dir/segment-cache/prefetch-runtime/prefetch-runtime.test.ts` (1)
- **Expected:** the application builds
- **Actual:** [MISSING_EXPORT] "navigation" is not exported by ".../vinext/dist/shims/cache.js"
- **Error:** `Custom deploy script failed: Node.js v24.24.0 builds and serves the application build command: pnpm --config.enable-pre-post-scripts=true run build Progress: resolved 0, reused 1, downloaded 0, added 0 Packages are hard linked from the content-addressable store to the virtual store. Content-addressa`
- **Root cause:** Next.js 16.4.0 added both functions to next/cache. vinext 1.4.9's shim does not export them, so Rolldown stops the build with MISSING_EXPORT and every case of the suite fails.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 31); the log of test/e2e/app-dir/cached-navigations-sync-io/cached-navigations-sync-io.partial-prefetching.test.ts in run 51748103096
- **Sources:** vercel/next.js@16.5.3 docs/01-app/03-api-reference/04-functions/navigation.mdx (v16.4.0); vercel/next.js@16.5.3 docs/01-app/03-api-reference/04-functions/prefetch.mdx (v16.4.0); cloudflare/vinext@1.4.9 packages/vinext/src/shims/cache.ts; cloudflare/vinext main after 1.4.9: de1d8c5b8 (#5458) exports both
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/cached-navigations-sync-io/cached-navigations-sync-io.partial-prefetching.test.ts'`
- **Remedy:** A vinext release with #5458. Nothing in the harness can fix it.
- **After it:** base-shim (both exports added as empty functions, a diagnosis only): 16 of 16 pass; measured (suites that need the refused host left out): base-shim: 16 of 16 pass, node: 0 of 5 pass
- **What remains uncertain:** 91 further cases stop on the same build error and are in V-E11.

### V-E5

**Local fonts of next/font: names, CSS and preloads are made otherwise**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: assertion · cause: shown · failed cases: 16 published, 16 corrected, 16 of them comparable

- **Suites:** `e2e/app-dir/next-font/next-font.test.ts` (16)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: Custom deploy script failed: Node.js v24.24.0 builds and serves the application
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: Custom deploy script failed: Node.js v24.24.0 builds and serves the application
- **Error:** `Custom deploy script failed: Node.js v24.24.0 builds and serves the application build command: pnpm --config.enable-pre-post-scripts=true run build Progress: resolved 0, reused 1, downloaded 0, added 0 Packages are hard linked from the content-addressable store to the virtual store. Content-addressa`
- **Root cause:** vinext injects local font CSS at runtime; a source without `./` stops the build.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 23); the log of test/e2e/app-dir/next-font/next-font.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 README.md:26-33 ("Known gaps") (build-time font optimization); cloudflare/vinext@1.4.9 packages/vinext/src/check.ts (next/font/local)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/next-font/next-font.test.ts'`
- **Remedy:** None on our side: count it as unsupported, with the document that says so.
- **What remains uncertain:** The build error is one missing resolution rule; the 16 cases then never ran.

### V-A9

**Unrecognized Server Action ids answer 404 instead of 400 or 409**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 15 published, 15 corrected, 15 of them comparable

- **Suites:** `e2e/app-dir/actions-unrecognized/actions-unrecognized.test.ts` (12), `e2e/app-dir/no-server-actions/no-server-actions.test.ts` (3)
- **Expected:** 409 (unknown), 400 (malformed)
- **Actual:** 404
- **Error:** `page.waitForSelector: Timeout 10000ms exceeded. Call log: - waiting for locator('#action-not-found-error') to be visible`
- **Root cause:** vinext answered every unknown or malformed id with 404.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 22); the log of test/e2e/app-dir/action-forward-loop/action-forward-loop.test.ts in run 51748103096
- **Sources:** cloudflare/vinext main after 1.4.9: 07bc1e9b6 (#5368); 68c4e68dc (#5449)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/action-forward-loop/action-forward-loop.test.ts'`
- **Remedy:** A vinext release with both.
- **After it:** measured (suites that need the refused host left out): node: 0 of 16 pass

### V-A22

**CSS order and duplicated chunk requests**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: inferred · failed cases: 13 published, 13 corrected, 13 of them comparable

- **Suites:** `e2e/app-dir/next-dynamic-css/next-dynamic-css.test.ts` (4), `e2e/app-dir/app-inline-css/index.test.ts` (3), `e2e/app-dir/dynamic-chunk-dedupe/dynamic-chunk-dedupe.test.ts` (3), `e2e/css-features/css-modules-ordering.test.ts` (2), `e2e/app-dir/dynamic-css/index.test.ts` (1)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: 0
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: 1
- **Error:** `expect(received).toHaveLength(expected) Expected length: 0 Received length: 1 Received array: [{"_guid": "handle@65a2888eed306b31ef4e3dfaf3b6f49a", "_type": "ElementHandle"}] 51 | 52 | expect(styleTags).toHaveLength(1) > 53 | expect(linkTags).toHaveLength(0) | ^ 54 | }) 55 | 56 | it('should apply fo`
- **Root cause:** Global CSS, CSS modules and next/dynamic CSS are ordered or requested otherwise.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 3); the log of test/e2e/app-dir/app-inline-css/index.test.ts in run 51748103096
- **Sources:** cloudflare/vinext main after 1.4.9: 74f3a6da0 (#5052); 1df5641cc (#4739)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/app-inline-css/index.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.
- **After it:** measured (suites that need the refused host left out): node: 3 of 7 pass

### V-A11

**navigator.serviceWorker.register(new URL(...)) does not bundle a service worker**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: shown · failed cases: 12 published, 12 corrected, 12 of them comparable

- **Suites:** `e2e/app-dir/service-worker/service-worker-register.test.ts` (8), `e2e/service-worker-pages/service-worker-pages.test.ts` (3), `e2e/app-dir/service-worker-scopes/service-worker-scopes.test.ts` (1)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: "/"
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: "error: Failed to register a ServiceWorker for scope ('http://localhost:42267/_next/static/media/') with script ('http://localhost:42267/_next/static/
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: "/" Received: "error: Failed to register a ServiceWorker for scope ('http://localhost:42267/_next/static/media/') with script ('http://localhost:42267/_next/static/media/pwa-root.CJOHPuwx.ts'): The script has an unsupported MIME `
- **Root cause:** Next.js bundles the worker and serves it at /_next/static/service-worker with a scope; vinext leaves a media asset whose scope the browser refuses.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 52); the log of test/e2e/app-dir/service-worker-scopes/service-worker-scopes.test.ts in run 51748103096
- **Sources:** vercel/next.js@16.5.3 docs/01-app/02-guides/progressive-web-apps.mdx
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/service-worker-scopes/service-worker-scopes.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.

### V-A21

**Parallel routes: slot matching and defaults differ**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: several, not told apart · failed cases: 12 published, 12 corrected, 12 of them comparable

- **Suites:** `e2e/app-dir/parallel-routes-and-interception/parallel-routes-and-interception.test.ts` (5), `e2e/app-dir/parallel-routes-pruned-matchers/parallel-routes-pruned-matchers.test.ts` (5), `e2e/app-dir/parallel-routes-leaf-segments/parallel-routes-leaf-segments.build-error.test.ts` (2)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: "rgb(255, 0, 0)"
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: null
- **Error:** ``expect(received).toBe(expected) // Object.is equality Expected: "rgb(255, 0, 0)" Received: null 448 | `window.getComputedStyle(document.getElementById("red-text")).color` 449 | ) > 450 | ).toBe('rgb(255, 0, 0)') | ^ 451 | 452 | // the more page will now be using the page's `default.tsx` file, which``
- **Root cause:** Pruned matchers, split and named-only slots, slot CSS and metadata order.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 17); the log of test/e2e/app-dir/parallel-routes-and-interception/parallel-routes-and-interception.test.ts in run 51748103096
- **Sources:** vercel/next.js@16.5.3 docs/01-app/03-api-reference/03-file-conventions/parallel-routes.mdx
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/parallel-routes-and-interception/parallel-routes-and-interception.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.
- **What remains uncertain:** explicitParallelRouteChildren and parallelRouteMetadata are undocumented flags; those cases are in V-E4.

### V-A26

**Pages Router: data requests, preview mode, i18n and head details**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: several, not told apart · failed cases: 12 published, 12 corrected, 12 of them comparable

- **Suites:** `e2e/script-loader/script-loader.test.ts` (4), `e2e/react-current-version/react-current-version.test.ts` (3), `e2e/prerender-preview/prerender-preview.test.ts` (1), `e2e/i18n-data-fetching-redirect/redirect-from-context.test.ts` (1), `e2e/app-document-import-order/app-document-import-order.test.ts` (1), 2 more
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: "_document"
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: "page"
- **Error:** `Error: expect(received).toEqual(expected) // deep equality Expected: "_document" Received: "page"`
- **Root cause:** isPreview and previewData in getStaticProps and API routes, locale of a redirect, AppTree, script order.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 28); the log of test/e2e/app-document-import-order/app-document-import-order.test.ts in run 51748103096
- **Sources:** cloudflare/vinext main after 1.4.9: 6c46bdacb (#5467)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-document-import-order/app-document-import-order.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.
- **What remains uncertain:** Each case has its own cause; two of the five preview cases also parse the internal preview cookie.

### V-B3

**The test pins what Next.js itself cannot do yet**

NEXTJS_IMPLEMENTATION_SPECIFIC · fails at: assertion · cause: shown · failed cases: 12 published, 12 corrected, 12 of them comparable

- **Suites:** `e2e/app-dir/explicit-parallel-route-children-known-limitations/explicit-parallel-route-children-known-limitations.test.ts` (9), `e2e/app-dir/concurrent-router-queue/concurrent-router-queue.test.ts` (2), `e2e/app-dir/explicit-parallel-route-children-viewport-known-limitation/explicit-parallel-route-children-viewport-known-limitation.test.ts` (1)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: > 0
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: 0
- **Error:** `Error: expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0`
- **Root cause:** The suite documents a known limitation or an unimplemented stub of Next.js; vinext renders the boundary, or navigates, instead.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 45); the log of test/e2e/app-dir/concurrent-router-queue/concurrent-router-queue.test.ts in run 51748103096
- **Sources:** vercel/next.js@16.5.3 test/e2e/app-dir/explicit-parallel-route-children-known-limitations; vercel/next.js@16.5.3 test/e2e/app-dir/concurrent-router-queue
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/concurrent-router-queue/concurrent-router-queue.test.ts'`
- **Remedy:** Report beside the result, not as a missing feature: the test pins an internal of next build or its router.
- **After it:** measured (suites that need the refused host left out): node: 0 of 12 pass

### V-A10

**The redirect of a Server Action works, with 303 instead of 200 on the router's own request**

NEXTJS_IMPLEMENTATION_SPECIFIC · fails at: assertion · cause: shown · failed cases: 11 published, 11 corrected, 11 of them comparable

- **Suites:** `e2e/app-dir/actions/app-action-node-middleware.test.ts` (4), `e2e/app-dir/actions/app-action.test.ts` (4), `e2e/app-dir/app-basepath/index.test.ts` (3)
- **Expected:** 200 with x-action-redirect
- **Actual:** 303 with x-action-redirect
- **Error:** ``expect(received).toEqual(expected) // deep equality Expected: 200 Received: 303 1194 | expect(request.url()).toEqual(`${next.url}${initialPagePath}`) 1195 | expect(request.method()).toEqual('POST') > 1196 | expect(response.status()).toEqual(200) | ^ 1197 | 1198 | const headers = await response.allHe``
- **Root cause:** The assertion is on the internal response between the client router and the server. The browser reaches the target in both.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 37); the log of test/e2e/app-dir/actions/app-action-node-middleware.test.ts in run 51748103096
- **Sources:** cloudflare/vinext main after 1.4.9: 46e599133 (#5136) changes it to 200; vercel/next.js@16.5.3 test/e2e/app-dir/actions/app-action.test.ts:1190-1200
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/actions/app-action-node-middleware.test.ts'`
- **Remedy:** Report beside the result, not as a missing feature: the test pins an internal of next build or its router.
- **After it:** measured (suites that need the refused host left out): node: 0 of 3 pass

### V-A7

**A redirect answers with the right status and location, without a content-type**

NEXTJS_IMPLEMENTATION_SPECIFIC · fails at: assertion · cause: shown · failed cases: 10 published, 10 corrected, 10 of them comparable

- **Suites:** `e2e/prerendered-http-status-codes/index.test.ts` (10)
- **Expected:** text/html
- **Actual:** no content-type
- **Root cause:** The test also wants `content-type: text/html` on the redirect; vinext sends a redirect without a body.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 22); the log of test/e2e/prerendered-http-status-codes/index.test.ts in run 51748103096
- **Sources:** vercel/next.js@16.5.3 test/e2e/prerendered-http-status-codes/index.test.ts:45
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/prerendered-http-status-codes/index.test.ts'`
- **Remedy:** Report beside the result, not as a missing feature: the test pins an internal of next build or its router.
- **After it:** measured (suites that need the refused host left out): base: 0 of 10 pass, node: 10 of 10 pass, prerender: 0 of 10 pass

### V-A31

**Other single differences of behaviour**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: several, not told apart · failed cases: 10 published, 10 corrected, 10 of them comparable

- **Suites:** `e2e/app-dir/instant-testing-api-exposure/instant-testing-api-exposure.test.ts` (2), `e2e/app-dir/taint/process-taint.test.ts` (1), `e2e/next-form/default/app-dir.test.ts` (1), `e2e/app-dir/app-rendering/rendering.test.ts` (1), `e2e/app-dir/next-dynamic-csp-nonce/next-dynamic-csp-nonce.test.ts` (1), 4 more
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: ArrayContaining [ObjectContaining {"navigationURL": StringMatching /\/report-web-vitals$/}]
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: [{"delta": "76", "entries": "[object PerformancePaintTiming]", "id": "v4-1798185349142-4691094488388", "name": "FCP", "navigationType": "navigate", "r
- **Error:** `Error: expect(received).toEqual(expected) // deep equality Expected: ArrayContaining [ObjectContaining {"navigationURL": StringMatching /\/report-web-vitals$/}] Received: [{"delta": "76", "entries": "[object PerformancePaintTiming]", "id": "v4-1798185349142-4691094488388", "name": "FCP", "navigation`
- **Root cause:** One suite each; see the suites list. Among them: an action POST rewritten to a route without the action answers 200 (72c5da2d9038), and the data of a layout and of its page are fetched one after the other (7533bbce5c73).
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 34); the log of test/e2e/app-dir/app/useReportWebVitals.test.ts in run 51748103096
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/app/useReportWebVitals.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.
- **After it:** measured (suites that need the refused host left out): node: 0 of 2 pass
- **What remains uncertain:** Read by assertion only.

### V-A16

**Scroll and focus after a navigation**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 9 published, 10 corrected, 10 of them comparable

- **Suites:** `e2e/app-dir/router-autoscroll/router-autoscroll.test.ts` (3), `e2e/app-dir/navigation-focus/navigation-focus.test.ts` (2), `e2e/app-dir/parallel-routes-and-interception/parallel-routes-and-interception.test.ts` (2), `e2e/app-dir/parallel-routes-scroll-owner/parallel-routes-scroll-owner.test.ts` (2), `e2e/router-hash-navigation/router-hash-navigation.test.ts` (1)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: "/scrollable-segment"
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: null
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: "/scrollable-segment" Received: null`
- **Root cause:** Fragment refs, scroll-padding and focus of the new segment were not handled.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 2); the log of test/e2e/app-dir/navigation-focus/navigation-focus.test.ts in run 51748103096; navigation-focus "navigation to an interactive segment" passed in the published run and fails in https://github.com/arkorlab/upwind/actions/runs/52083649287: vinext moves the focus to the new page some 10 ms after the click, each time, and the test passes when it looks before that
- **Sources:** cloudflare/vinext main after 1.4.9: 2d63a4557 (#5358); 3ec36dee2 (#5344)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/navigation-focus/navigation-focus.test.ts' ; benchmarks/compatibility-audit/reproductions/vinext/focus`
- **Remedy:** A vinext release with both.
- **What remains uncertain:** router-hash-navigation and the parallel route scroll cases were put here by their symptom. ab8c9232ee56 passes in 4 of the 5 repeats, and 809435292d16 in 1 (results/repeats.csv).

### V-R3

**The local stand-in for Cloudflare Images hangs on a cyclic EXIF, and on the pictures after it**

LOCAL_PREVIEW_LIMITATION · fails at: assertion · cause: shown · failed cases: 10 published, 10 corrected, 9 of them comparable

- **Suites:** `e2e/app-dir/image-optimizer-sanitize-exif/image-optimizer-sanitize-exif.test.ts` (10)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: TimeoutError: The operation was aborted due to timeout
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: TimeoutError: The operation was aborted due to timeout
- **Error:** `TimeoutError: The operation was aborted due to timeout`
- **Root cause:** Miniflare's stand-in decodes with sharp, whose libexif does not come back from an EXIF whose directories point back at one another (GHSA-9gj6-8569-mff3). Next.js's own server cleans the file first.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 19); the log of test/e2e/app-dir/image-optimizer-sanitize-exif/image-optimizer-sanitize-exif.test.ts in run 51748103096; Miniflare 5.20261208.1 was given the fixtures one at a time: it never answers for a file whose EXIF directories point back at one another, and answers in 0.1 s once the EXIF is cleaned the way Next.js's own server cleans it. After two such files it answers for no picture at all, so the cases behind them time out as well, and how many do depends on the order.; @vinext/cloudflare@1.5.1 dist/images/images-optimizer.runtime.js:9 gives `images.input` the body as it came, and neither package cleans EXIF.
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/shared/images-exif`
- **Remedy:** Leave uncounted for every adapter.
- **After it:** measured (suites that need the refused host left out): node: 2 of 10 pass
- **What remains uncertain:** Whether Cloudflare Images hangs on these files too was not tried. An adapter that cleaned the EXIF first would pass here: vinext hands the file to the Images binding as it is. 537963bbdd3f passes in 4 of the 5 repeats (results/repeats.csv).

### V-A12

**onRouterTransitionStart receives no context (fromRoutes, prefetchIntent)**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: shown · failed cases: 9 published, 9 corrected, 9 of them comparable

- **Suites:** `e2e/instrumentation-client-hook/instrumentation-client-hook.test.ts` (9)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: page.waitForSelector: Timeout 5000ms exceeded.
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: page.waitForSelector: Timeout 5000ms exceeded.
- **Error:** `page.waitForSelector: Timeout 5000ms exceeded. Call log: - waiting for locator('#some-page') to be visible 586 | 587 | return this.startChain(async () => { > 588 | const el = await page.waitForSelector(selector, { | ^ 589 | timeout, 590 | state, 591 | })`
- **Root cause:** The third argument documented for instrumentation-client is missing, and injected modules are not isolated from one another.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 6); the log of test/e2e/instrumentation-client-hook/instrumentation-client-hook.test.ts in run 51748103096
- **Sources:** vercel/next.js@16.5.3 docs/01-app/03-api-reference/03-file-conventions/instrumentation-client.mdx; cloudflare/vinext@1.4.9 packages/vinext/src/check.ts (instrumentationClientInject: supported)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/instrumentation-client-hook/instrumentation-client-hook.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.

### V-A28

**Rewrites, proxy and headers**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: several, not told apart · failed cases: 9 published, 9 corrected, 9 of them comparable

- **Suites:** `e2e/app-dir/dynamic-params-request-modes/dynamic-params-request-modes.test.ts` (1), `e2e/app-dir/proxy-headers-live-view/proxy-headers-live-view.test.ts` (1), `e2e/app-dir/proxy-link-header-cache-revalidation/proxy-link-header-cache-revalidation.test.ts` (1), `e2e/app-dir/proxy-prefix-rewrite-prefetch-loop/proxy-prefix-rewrite-prefetch-loop.test.ts` (1), `e2e/app-dir/asset-prefix-absolute/asset-prefix-absolute.test.ts` (1), 4 more
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: 200
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: 404
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: 200 Received: 404`
- **Root cause:** Header and URL details between proxy, rewrites and the router.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 36); the log of test/e2e/app-dir/asset-prefix-absolute/asset-prefix-absolute.test.ts in run 51748103096
- **Sources:** cloudflare/vinext main after 1.4.9: db5fc249f (#5357); 2d174979a (#4736); b82041369 (#5470)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/asset-prefix-absolute/asset-prefix-absolute.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.
- **After it:** measured (suites that need the refused host left out): node: 1 of 2 pass
- **What remains uncertain:** Separate causes.

### V-A29

**Metadata is streamed into the body where Next.js puts it in the head of a static page**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: inferred · failed cases: 8 published, 8 corrected, 8 of them comparable

- **Suites:** `e2e/app-dir/metadata-streaming-static-generation/metadata-streaming-static-generation.test.ts` (3), `e2e/app-dir/metadata-static-generation/metadata-static-generation.test.ts` (2), `e2e/app-dir/metadata-streaming-cache-components/metadata-streaming-cache-components-default-bots.test.ts` (1), `e2e/app-dir/metadata-streaming-cache-components/metadata-streaming-cache-components-wildcard-bots.test.ts` (1), `e2e/app-dir/metadata-streaming/metadata-streaming.test.ts` (1)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: "index page"
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: ""
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: "index page" Received: ""`
- **Root cause:** A static page is rendered on request with streamed metadata.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 29); the log of test/e2e/app-dir/metadata-static-generation/metadata-static-generation.test.ts in run 51748103096
- **Sources:** cloudflare/vinext main after 1.4.9: 7adc925cb (#5459); 3afdd69a1 (#5527); 890e585c0 (#5484)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/metadata-static-generation/metadata-static-generation.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.
- **After it:** measured (suites that need the refused host left out): base: 0 of 5 pass, prerender: 0 of 5 pass

### V-B1

**worker: the test requires ?dpl= on every script URL**

NEXTJS_IMPLEMENTATION_SPECIFIC · fails at: hook · cause: shown · failed cases: 8 published, 8 corrected, 8 of them comparable

- **Suites:** `e2e/app-dir/worker/worker.test.ts` (8)
- **Expected:** ?dpl= on every /_next/ URL
- **Actual:** hashed .js URLs without it
- **Error:** `browserContext.newPage: tracing.start: page.close: browserContext.newPage: tracing.start: page.close: browserContext.newPage: tracing.start: page.close: browserContext.newPage: tracing.start: page.close: browserContext.newPage: tracing.start: page.close: browserContext.newPage: tracing.start: page.c`
- **Root cause:** `page.on('request')` throws for the first /_next/ script without `?dpl=`, which fails all eight cases at once. vinext leaves the deployment id off content-hashed scripts on purpose; the harness prints NEXT_SUPPORTS_IMMUTABLE_ASSETS: 0, which makes the test expect it.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 26); the log of test/e2e/app-dir/worker/worker.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 packages/vinext/src/server/pages-asset-tags.ts:276; vercel/next.js@16.5.3 test/e2e/app-dir/worker/worker.test.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/worker/worker.test.ts'`
- **Remedy:** Report beside the result, not as a missing feature: the test pins an internal of next build or its router.
- **After it:** base-immutable (marker 1): 8 of 8 still fail, now because other /_next/ URLs do carry ?dpl=. Neither value of the marker fits.; measured (suites that need the refused host left out): base: 0 of 8 pass, base-immutable: 0 of 8 pass
- **What remains uncertain:** Unaffected by the fix of the preview environment (still 8 of 8 in run 51758237948). Whether the workers themselves run was not tested apart.

### V-E12

**Proxy and rewrites are not run for the build output under /\_next/static**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: assertion · cause: shown · failed cases: 8 published, 8 corrected, 8 of them comparable

- **Suites:** `e2e/middleware-general/test/index.test.ts` (4), `e2e/routing-server/router/rsc-contract/rsc-contract.test.ts` (2), `e2e/custom-routes-catchall/custom-routes-catchall.test.ts` (1), `e2e/middleware-trailing-slash/test/index.test.ts` (1)
- **Expected:** Proxy without a matcher runs for a chunk under /_next/static, and a rewrite to or from such a path is applied, as the Next.js documentation of `matcher` says
- **Actual:** The file is served, or missed, ahead of the Worker: no header of the Proxy, no rewrite
- **Error:** `Expected: "/_next/static/chunks/D1LBcbs1.js" Received: null`
- **Root cause:** `vinext init` writes `runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"]`, and vinext serves the build output from Workers Static Assets alone. Its guide says so, and says that it differs from Next.js.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 2); the log of test/e2e/routing-server/router/rsc-contract/rsc-contract.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 docs/deploying/cloudflare.mdx:238; vercel/next.js@v16.5.3 docs/01-app/03-api-reference/03-file-conventions/proxy.mdx:77
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/routing-server/router/rsc-contract/rsc-contract.test.ts'`
- **Remedy:** None in the harness: its guide says to keep both exclusions.

### V-A14

**Missing files under /\_next/static answer with an HTML page instead of a plain 404**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 7 published, 7 corrected, 7 of them comparable

- **Suites:** `e2e/invalid-static-asset-404-app/invalid-static-asset-404-app-asset-prefix.test.ts` (1), `e2e/invalid-static-asset-404-app/invalid-static-asset-404-app-base-path.test.ts` (1), `e2e/invalid-static-asset-404-app/invalid-static-asset-404-app.test.ts` (1), `e2e/invalid-static-asset-404-pages/invalid-static-asset-404-pages-asset-prefix.test.ts` (1), `e2e/invalid-static-asset-404-pages/invalid-static-asset-404-pages-base-path.test.ts` (1), 2 more
- **Expected:** Not Found (text/plain)
- **Actual:** an empty or HTML body, status 404
- **Error:** `Error: expect(received).toContain(expected) // indexOf Expected substring: "text/plain" Received string: "text/html; charset=utf-8"`
- **Root cause:** Next.js answers `Not Found` as text for subresources.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 42); the log of test/e2e/app-dir/not-found-non-document-dynamic/not-found-non-document-dynamic.test.ts in run 51748103096
- **Sources:** cloudflare/vinext main after 1.4.9: a54bca883 (#5135); f5325c88a (#5262)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/not-found-non-document-dynamic/not-found-non-document-dynamic.test.ts'`
- **Remedy:** A vinext release with both.
- **After it:** measured (suites that need the refused host left out): node: 5 of 6 pass

### V-A24

**The build stops as it should; the test wants next build's wording**

NEXTJS_IMPLEMENTATION_SPECIFIC · fails at: build-output-assertion · cause: shown · failed cases: 7 published, 7 corrected, 7 of them comparable

- **Suites:** `e2e/app-dir/proxy-missing-export/proxy-missing-export.test.ts` (2), `e2e/script-loader/partytown-missing.test.ts` (1), `e2e/app-dir/metadata-invalid-image-file/metadata-invalid-image-file.test.ts` (1), `e2e/app-dir/scss/npm-import-bad/npm-import-bad.test.ts` (1), `e2e/app-dir/conflicting-page-segments/conflicting-page-segments.test.ts` (1), 1 more
- **Expected:** the text of next build
- **Actual:** vinext's or Vite's text for the same error
- **Error:** `Error: expect(received).toMatch(expected) Expected pattern: /You cannot have two parallel pages that resolve to the same path\. Please check \/\(group-a\)(\/page)? and \/\(group-b\)(\/page)?\./i Received string: "Node.js v24.24.0 builds and serves the application build command: pnpm --config.enable-`
- **Root cause:** vinext stops with its own message for the same mistake (two routes with one path, a proxy without its export, an unreadable favicon, a missing package).
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 46); the log of test/e2e/app-dir/conflicting-page-segments/conflicting-page-segments.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 packages/vinext/src/routing/route-validation.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/conflicting-page-segments/conflicting-page-segments.test.ts'`
- **Remedy:** Report beside the result: the test reads the log of next build.
- **After it:** measured (suites that need the refused host left out): node: 0 of 1 pass
- **What remains uncertain:** proxy-missing-export prints Next.js's text, indented by Vite's error formatting; in vinext's own run it is indented the same way.

### V-A25

**The build does not check the types of next.config.ts**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: build · cause: shown · failed cases: 6 published, 6 corrected, 6 of them comparable

- **Suites:** `e2e/app-dir/next-config-ts/type-error/next-config-ts-type-error-cjs.test.ts` (1), `e2e/app-dir/next-config-ts/type-error/next-config-ts-type-error-esm.test.ts` (1), `e2e/app-dir/next-config-ts-native-mts/type-error/next-config-ts-type-error-cjs.test.ts` (1), `e2e/app-dir/next-config-ts-native-mts/type-error/next-config-ts-type-error-esm.test.ts` (1), `e2e/app-dir/next-config-ts-native-ts/type-error/next-config-ts-type-error-cjs.test.ts` (1), 1 more
- **Expected:** the build fails with "Type error"
- **Actual:** the build succeeds
- **Error:** `Error: expect(received).rejects.toThrow() Received promise resolved instead of rejected Resolved to value: undefined`
- **Root cause:** vinext does not run the TypeScript checker as next build does.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 35); the log of test/e2e/app-dir/next-config-ts-native-mts/type-error/next-config-ts-type-error-cjs.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 docs/reference/differences.mdx (Toolchain: "Next.js compiler toolchain" replaced; the type check is not named)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/next-config-ts-native-mts/type-error/next-config-ts-type-error-cjs.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.
- **What remains uncertain:** Only an application with type errors is affected. vinext 1.4.9 documents the other toolchain in general and nowhere says that types go unchecked.

### V-R4

**Compression is applied by Cloudflare's edge, not by the local preview**

LOCAL_PREVIEW_LIMITATION · fails at: assertion · cause: inferred · failed cases: 5 published, 5 corrected, 5 of them comparable

- **Suites:** `e2e/compression/compression.test.ts` (5)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: "gzip"
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: null
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: "gzip" Received: null`
- **Root cause:** A Worker's response is compressed by the CDN in front of it, which the preview does not have.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 59); the log of test/e2e/compression/compression.test.ts in run 51748103096
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/compression/compression.test.ts'`
- **Remedy:** Leave uncounted for every adapter.
- **What remains uncertain:** Not verified on a deployment.

### V-F6

**`instrumentationInject` is not implemented**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: shown · failed cases: 5 published, 5 corrected, 5 of them comparable

- **Suites:** `e2e/app-dir/inject-instrumentation/inject-instrumentation.test.ts` (5)
- **Expected:** injected: first, second
- **Actual:** injected: none
- **Error:** `Error: expect(received).toEqual(expected) // deep equality - Expected - 4 + Received + 1 Object { - "injected": Array [ - "first", - "second", - ], + "injected": Array [], "instrumentation": "user", }`
- **Root cause:** Next.js 16.5.0 added the option; vinext 1.4.9 does not know it, so no injected module runs. For Upwind 3 of the 5 cases are read as `instrumentation-in-one-global` and not counted.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 26); the log of test/e2e/app-dir/inject-instrumentation/inject-instrumentation.test.ts in run 51748103096
- **Sources:** vercel/next.js@16.5.3 docs/01-app/03-api-reference/05-config/01-next-config-js/instrumentationInject.mdx (v16.5.0); no match for the name in cloudflare/vinext@1.4.9 packages/vinext/src; tools/deploy-tests/src/reviewed.ts (instrumentation-in-one-global)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/inject-instrumentation/inject-instrumentation.test.ts'`
- **Remedy:** Count the 3 cases for both adapters, or for neither.
- **After it:** measured (suites that need the refused host left out): node: 0 of 5 pass

### V-A18

**next/image from node_modules: error 500 and config not applied**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 5 published, 5 corrected, 5 of them comparable

- **Suites:** `e2e/next-image-new/image-from-node-modules/image-from-node-modules.test.ts` (3), `e2e/next-image-legacy/image-from-node-modules/image-from-node-modules.test.ts` (1), `e2e/next-image-new/app-dir-image-from-node-modules/app-dir-image-from-node-modules.test.ts` (1)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: page.waitForSelector: Timeout 5000ms exceeded.
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: page.waitForSelector: Timeout 5000ms exceeded.
- **Error:** `page.waitForSelector: Timeout 5000ms exceeded. Call log: - waiting for locator('#image-from-node-modules') to be visible`
- **Root cause:** The package is CommonJS with __esModule: its default import is the module object, and React stops with "Element type is invalid ... got: object".
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 21); the log of test/e2e/next-image-legacy/image-from-node-modules/image-from-node-modules.test.ts in run 51748103096
- **Sources:** cloudflare/vinext main after 1.4.9: 3f65a8ff6 (#5287); 22c6e1abb (#5316); the log of test/e2e/next-image-new/image-from-node-modules/image-from-node-modules.test.ts in run 51748103096
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/next-image-legacy/image-from-node-modules/image-from-node-modules.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.

### V-A19

**The image optimizer turns PNG into JPEG when the client names neither AVIF nor WebP**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 5 published, 5 corrected, 5 of them comparable

- **Suites:** `e2e/app-dir/next-image/next-image.test.ts` (5)
- **Expected:** image/png
- **Actual:** image/jpeg
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: "image/png" Received: "image/jpeg"`
- **Root cause:** negotiateImageFormat() returns image/jpeg for every other Accept header, whatever the source; Next.js keeps the type of the source.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 28); the log of test/e2e/app-dir/next-image/next-image.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 packages/vinext/src/server/image-optimization.ts:395-400; vercel/next.js@16.5.3 packages/next/src/server/image-optimizer.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/next-image/next-image.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.
- **What remains uncertain:** Shown in the source and in the preview; not requested from a deployment.

### V-A32

**Without --prerender a static page is rendered when it is first asked for**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: shown · failed cases: 5 published, 5 corrected, 5 of them comparable

- **Suites:** `e2e/app-dir/next-after-app-static/generate-static-params/index.test.ts` (1), `e2e/app-dir/dynamic-data/dynamic-data.test.ts` (1), `e2e/app-dir/app-rendering/rendering.test.ts` (1), `e2e/app-dir/app-root-params-getters/generate-static-params.test.ts` (1), `e2e/app-dir/revalidation-sync-io/revalidation-sync-io.test.ts` (1)
- **Expected:** content made at build time, or x-nextjs-cache PRERENDER or HIT
- **Actual:** the first request's content, MISS
- **Error:** `Error: expect(received).not.toBe(expected) // Object.is equality Expected: not "1798185934339"`
- **Root cause:** vinext init renders nothing at build time unless --prerender is given, and vinext's documented commands for Cloudflare give --no-prerender. A test that wants a page made at build time (content or cache header) then sees the first request's.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 17); the log of test/e2e/app-dir/app-rendering/rendering.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 docs/deploying/cloudflare.mdx:59-72 (--no-prerender); cloudflare/vinext@1.4.9 docs/caching.mdx
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/app-rendering/rendering.test.ts'`
- **Remedy:** None in the harness: vinext serves build-time pages on Cloudflare only through its read-only Static Assets cache.
- **After it:** measured (suites that need the refused host left out): base: 0 of 2 pass, node: 2 of 2 pass, prerender: 1 of 2 pass
- **What remains uncertain:** vinext init says it itself: 'Pre-rendered routes are built, but Cloudflare deploys do not serve them' (packages/vinext/src/init-cloudflare.ts:340-345).

### V-F8

**Native Node.js addon: no Worker can load one**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: startup · cause: shown · failed cases: 4 published, 4 corrected, 4 of them comparable

- **Suites:** `e2e/prerender-native-module.test.ts` (3), `e2e/app-dir/turbopack-reports/turbopack-reports.test.ts` (1)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: "Hello World"
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: ""
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: "Hello World" Received: ""`
- **Root cause:** The application loads a .node binding. workerd has no native addons, on Cloudflare as well as locally; Upwind's failures are read as `native-addons-on-cloudflare`.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 20); the log of test/e2e/app-dir/turbopack-reports/turbopack-reports.test.ts in run 51748103096
- **Sources:** tools/deploy-tests/src/reviewed.ts (native-addons-on-cloudflare); cloudflare/vinext@1.4.9 README.md:26-33 ("Known gaps")
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/turbopack-reports/turbopack-reports.test.ts'`
- **Remedy:** Leave out for every adapter measured on workerd.
- **What remains uncertain:** The runtime loads no native addon, so vinext cannot make one work. An adapter can still have the application serve the rest of itself, as OpenNext does in two of these four cases, and that is why the case counts.

### V-A33

**With both routers, the Pages Router's 404 page is shown where Next.js shows the App Router's not-found**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: inferred · failed cases: 4 published, 4 corrected, 4 of them comparable

- **Suites:** `e2e/app-dir/not-found-with-pages-i18n/not-found-with-pages.test.ts` (3), `e2e/app-dir/pages-router-app-not-found/pages-router-app-not-found.test.ts` (1)
- **Expected:** An unknown path is answered with app/not-found where the application has both routers
- **Actual:** pages/404 is shown
- **Error:** `Expected: "APP ROUTER - 404 PAGE" Received: "PAGES ROUTER - 404 PAGE"`
- **Root cause:** vinext prefers the Pages Router's 404 where an application has both. Read from the answer; the line that decides was not looked for.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096; the logs of test/e2e/app-dir/not-found-with-pages and test/e2e/app-dir/pages-router-app-not-found in run 51748103096
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/not-found-with-pages/not-found-with-pages.test.ts'`
- **Remedy:** None in the harness.

### V-A5

**fetch(new URL('./asset', import.meta.url)) does not load a bundled asset**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: shown · failed cases: 3 published, 3 corrected, 3 of them comparable

- **Suites:** `e2e/edge-compiler-can-import-blob-assets/index.test.ts` (3)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: SyntaxError: Unexpected token 'I', "Internal S"... is not valid JSON
- **Actual:** Fetch API cannot load: file:///bundle/...
- **Error:** `SyntaxError: Unexpected token 'I', "Internal S"... is not valid JSON`
- **Root cause:** The URL stays a file: URL in the Worker, and workerd's fetch has no file scheme.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 40); the log of test/e2e/edge-compiler-can-import-blob-assets/index.test.ts in run 51748103096
- **Sources:** the log of test/e2e/edge-compiler-can-import-blob-assets/index.test.ts in run 51748103096
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/edge-compiler-can-import-blob-assets/index.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.
- **After it:** measured (suites that need the refused host left out): node: 0 of 3 pass

### V-A13

**A middleware matcher `has` on a repeated query parameter reads one value only**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 3 published, 3 corrected, 3 of them comparable

- **Suites:** `e2e/app-dir/repeated-query-matchers/repeated-query-matchers.test.ts` (3)
- **Expected:** 401
- **Actual:** 200
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: 401 Received: 200`
- **Root cause:** With `?x=private&x=public` the guard does not run for one order of the values and the protected route answers 200.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 38); the log of test/e2e/app-dir/repeated-query-matchers/repeated-query-matchers.test.ts in run 51748103096
- **Sources:** vercel/next.js@16.5.3 test/e2e/app-dir/repeated-query-matchers
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/repeated-query-matchers/repeated-query-matchers.test.ts'`
- **Remedy:** None on our side: count it. A change of vinext would be needed.
- **After it:** measured (suites that need the refused host left out): node: 0 of 3 pass
- **What remains uncertain:** Affects who is let in, so worth telling the vinext project through its own channels.

### V-A15

**styled-jsx styles are missing from the server HTML of Pages Router pages**

CONFIRMED_ADAPTER_BUG · fails at: assertion · cause: shown · failed cases: 3 published, 3 corrected, 3 of them comparable

- **Suites:** `e2e/streaming-ssr/index.test.ts` (1), `e2e/styled-jsx-dynamic/index.test.ts` (1), `e2e/styled-jsx/index.test.ts` (1)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: /color:(?:blue|#00f)/
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: "<!DOCTYPE html>
- **Error:** `Error: expect(received).toMatch(expected) Expected pattern: /color:(?:blue|#00f)/ Received string: "<!DOCTYPE html> <html> <head> <meta charset=\"utf-8\" data-next-head=\"\" /><meta name=\"viewport\" content=\"width=device-width\" data-next-head=\"\" /> <link rel=\"modulepreload\" href=\"/_next/stat`
- **Root cause:** The styles only appear in the browser.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 16); the log of test/e2e/streaming-ssr/index.test.ts in run 51748103096
- **Sources:** cloudflare/vinext main after 1.4.9: f769c9b4f (#5309)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/streaming-ssr/index.test.ts'`
- **Remedy:** A vinext release with #5309.

### V-E7

**useOffline: the retry is documented as deferred**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: assertion · cause: shown · failed cases: 3 published, 3 corrected, 3 of them comparable

- **Suites:** `e2e/app-dir/use-offline/use-offline.test.ts` (3)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: page.waitForSelector: Timeout 5000ms exceeded.
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: page.waitForSelector: Timeout 5000ms exceeded.
- **Error:** `page.waitForSelector: Timeout 5000ms exceeded. Call log: - waiting for locator('#destination-content') to be visible`
- **Root cause:** The hook exists, the retry of a navigation does not.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 4); the log of test/e2e/app-dir/use-offline/use-offline.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 packages/vinext/src/check.ts (next/offline: "offline retry behavior deferred")
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/use-offline/use-offline.test.ts'`
- **Remedy:** None on our side: count it as unsupported, with the document that says so.

### V-E9

**dynamicParams = false: the route-tree prefetch of an unlisted value answers 200**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: assertion · cause: shown · failed cases: 1 published, 1 corrected, 1 of them comparable

- **Suites:** `e2e/app-dir/segment-cache-dynamic-params/segment-cache-dynamic-params.test.ts` (1)
- **Expected:** 404
- **Actual:** 200
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: 404 Received: 200`
- **Root cause:** The document of an unlisted value is a 404; the prefetch of its route tree is answered with the tree of its segments.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 52); the log of test/e2e/app-dir/segment-cache-dynamic-params/segment-cache-dynamic-params.test.ts in run 51748103096
- **Sources:** cloudflare/vinext@1.4.9 docs/reference/differences.mdx:103 ("gets the route's tree ... where Next.js answers 404")
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/segment-cache-dynamic-params/segment-cache-dynamic-params.test.ts'`
- **Remedy:** None on our side: count it as unsupported, with the document that says so.

### V-R1

**Runtime logs are read with the Vercel CLI**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: shown · failed cases: 40 published, 40 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/otel-middleware-trace/otel-middleware-trace.test.ts` (30), `e2e/app-dir/otel-span-end/otel-span-end.test.ts` (6), `e2e/app-dir/on-request-error-render-scope/on-request-error-render-scope.test.ts` (4)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: Error: Runtime logs are only available for deployments made or inspected with the Vercel CLI (not with NEXT_TEST_DEPLOY_SCRIPT_PATH).
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: Error: Runtime logs are only available for deployments made or inspected with the Vercel CLI (not with NEXT_TEST_DEPLOY_SCRIPT_PATH).
- **Error:** `Error: Runtime logs are only available for deployments made or inspected with the Vercel CLI (not with NEXT_TEST_DEPLOY_SCRIPT_PATH).`
- **Root cause:** The test helper reads a deployment's runtime logs through the Vercel CLI and refuses any deployment made with NEXT_TEST_DEPLOY_SCRIPT_PATH.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 58); the log of test/e2e/app-dir/on-request-error-render-scope/on-request-error-render-scope.test.ts in run 51748103096
- **Sources:** vercel/next.js@16.5.3 test/lib/vercel-runtime-logs.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/on-request-error-render-scope/on-request-error-render-scope.test.ts'`
- **Remedy:** None: leave out for every adapter.

### V-R2

**The test requires Vercel's x-vercel-cache response header**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: shown · failed cases: 28 published, 28 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts` (26), `e2e/app-dir/partial-fallback-shell-upgrade/partial-fallback-shell-upgrade.test.ts` (2)
- **Expected:** x-vercel-cache HIT / MISS / PRERENDER
- **Actual:** no such header
- **Error:** `expect(received).toBe(expected) // Object.is equality Expected: "HIT" Received: null 563 | const primed = await fetchDocument(basePathname) 564 | if (isNextDeploy) { > 565 | expect(primed.response.headers.get('x-vercel-cache')).toBe('HIT') | ^ 566 | } 567 | 568 | // A fresh mutated value on every at`
- **Root cause:** Only Vercel's CDN sends x-vercel-cache.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 12); the log of test/e2e/app-dir/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts in run 51748103096
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts'`
- **Remedy:** None: leave out for every adapter.
- **After it:** measured (suites that need the refused host left out): node: 0 of 26 pass

### V-F5

**Cases that need x-vercel-cache or its cache keys, failed at an earlier assertion**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: shown · failed cases: 24 published, 24 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts` (24)
- **Expected:** fresh content for a parameter in the cache key, then x-vercel-cache
- **Actual:** the shell of another parameter value, or no prerendered shell
- **Error:** ``expect(received).not.toBe(expected) // Object.is equality Expected: not "root layout (en): 1798184677434.000" 499 | } 500 | if (mustBeFresh) { > 501 | expect(`${name}: ${secondBadges[name]}`).not.toBe( | ^ 502 | `${name}: ${firstBadges[name]}` 503 | ) 504 | } else {``
- **Root cause:** Every one of these cases requires Vercel's x-vercel-cache header further down, so no adapter can pass it; the harness does not count them for Upwind. For vinext they are counted as failed because an earlier assertion about which values a cached shell holds failed first.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 12); the log of test/e2e/app-dir/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts in run 51748103096
- **Sources:** tools/deploy-tests/src/reviewed.ts (x-vercel-cache); cloudflare/vinext@1.4.9 README.md:26-33 ("Known gaps")
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts'`
- **Remedy:** Exclude a case that cannot be passed outside Vercel for every adapter, whatever its first failing assertion.
- **After it:** measured (suites that need the refused host left out): node: 0 of 24 pass
- **What remains uncertain:** The earlier assertion does show a difference of vinext (Cache Components are documented as incomplete).

### V-F2

**Workspace fixtures: the application is in a package, the harness builds the workspace root**

TEST_HARNESS_BUG · fails at: build · cause: shown · failed cases: 10 published, 0 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/non-root-project-monorepo/non-root-project-monorepo.test.ts` (4), `e2e/app-dir/nx-handling/nx-handling.test.ts` (4), `e2e/app-dir/import-meta-glob-monorepo/import-meta-glob-monorepo.test.ts` (1), `e2e/app-dir/upward-distdir/upward-distdir.test.ts` (1)
- **Expected:** the page of apps/web
- **Actual:** 404 for every request, or an empty text
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: "FROM-PROJECT-DIR" Received: ""`
- **Root cause:** The fixture's build script builds one of its packages (`pnpm run --dir apps/web build`). For Upwind the harness runs that script and finds the bundle in the package; for vinext and OpenNext it runs the adapter at the workspace root, where there is no application.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 20); the log of test/e2e/app-dir/import-meta-glob-monorepo/import-meta-glob-monorepo.test.ts in run 51748103096
- **Sources:** tools/deploy-tests/scripts/e2e-deploy.sh (~315); tools/deploy-tests/src/account/vinext.ts (`appDir`)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/import-meta-glob-monorepo/import-meta-glob-monorepo.test.ts'`
- **Remedy:** Find the package the build script names for every adapter and run init, build and preview there.
- **After it:** base-subdir: 9 of 10 pass; upward-distdir has no manifest in its package and was not decided; measured (suites that need the refused host left out): base-subdir: 9 of 10 pass, node: 0 of 1 pass
- **What remains uncertain:** vinext's own script has the same limit, so its own runs fail these cases too.

### V-F10

**The application has to know its own address, and the preview's Worker is given neither PORT nor VERCEL_URL**

MISSING_REQUIRED_SETUP · fails at: assertion · cause: shown · failed cases: 2 published, 0 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/on-demand-prerender-error-boundary/on-demand-prerender-error-boundary.test.ts` (2)
- **Expected:** 200
- **Actual:** 500 or 404: Error: The fixture requires VERCEL_URL or PORT
- **Error:** ``expect(received).toBe(expected) // Object.is equality Expected: 200 Received: 404 414 | `/test-data?key=${encodeURIComponent(`started-${pathname}`)}` 415 | ) > 416 | expect(started.status).toBe(200) | ^ 417 | expect(await started.text()).toBe('started') 418 | }, 30_000) 419 | } finally {``
- **Root cause:** The fixture fetches from itself and throws "The fixture requires VERCEL_URL or PORT". `next start` sets PORT, Vercel VERCEL_URL, vinext's own test script exports PORT, and Upwind's local server gives its Function PORT. The harness gives nothing to the Workers of vinext and OpenNext.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 57); the log of test/e2e/app-dir/on-demand-prerender-error-boundary/on-demand-prerender-error-boundary.test.ts in run 51748103096
- **Sources:** vercel/next.js@16.5.3 test/e2e/app-dir/on-demand-prerender-error-boundary/origin.ts; packages/local/src/runtime-port.ts (Upwind); tools/deploy-tests/src/local-server.ts (serveLocally: no port in `entries`); cloudflare/vinext@1.4.9 scripts/e2e-deploy.sh (export PORT)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/on-demand-prerender-error-boundary/on-demand-prerender-error-boundary.test.ts'`
- **Remedy:** Choose the port first and pass it as a text binding PORT to every adapter.
- **After it:** base-port: 2 of 2 pass; measured (suites that need the refused host left out): base: 0 of 2 pass, base-port: 2 of 2 pass, prerender: 0 of 2 pass
- **What remains uncertain:** Two further cases of the suite (recovers at the same URL, reports a failed background prerender) stopped on the same error, and still fail with PORT given: they are in V-A30.

### V-R5

**The test requires the error code of Vercel's image optimizer**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: shown · failed cases: 1 published, 1 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts` (1)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: 200
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case: 400
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: 200 Received: 400`
- **Root cause:** The body of the refusal is Vercel's own text.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 41); the log of test/e2e/app-dir/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts in run 51748103096
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts'`
- **Remedy:** Leave uncounted for every adapter.
- **After it:** measured (suites that need the refused host left out): node: 0 of 1 pass

### V-F1

**deployment-skew: the preview process was not given the application environment**

TEST_HARNESS_BUG · fails at: startup · cause: shown · failed cases: 1 published, 0 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/segment-cache/deployment-skew/deployment-skew.test.ts` (1)
- **Expected:** the application is served
- **Actual:** Error: Neither NEXT_PUBLIC_BUILD_ID nor NEXT_DEPLOYMENT_ID is set
- **Error:** `Custom deploy script failed: Node.js v24.24.0 builds and serves the application build command: pnpm --config.enable-pre-post-scripts=true run build Progress: resolved 0, reused 1, downloaded 0, added 0 Packages are hard linked from the content-addressable store to the virtual store. Content-addressa`
- **Root cause:** The harness gave the preview only its own variables, so next.config.js, which Vite's preview evaluates again, threw before the server started.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 61); the log of test/e2e/app-dir/segment-cache/deployment-skew/deployment-skew.test.ts in run 51748103096
- **Sources:** tools/deploy-tests/src/local-server.ts (fixed in 655cb8e); https://github.com/arkorlab/upwind/actions/runs/51758237948
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/segment-cache/deployment-skew/deployment-skew.test.ts'`
- **Remedy:** Done: the preview gets the environment of the test and NEXT_DEPLOYMENT_ID. The OpenNext preview still does not.
- **After it:** 1 of 1 passes in run 51758237948

### V-F3

**/\_error answers 404 as documented, and the inverted gate counts that as a failure**

TEST_HARNESS_BUG · fails at: assertion · cause: shown · failed cases: 1 published, 1 corrected, 0 of them comparable

- **Suites:** `e2e/routing-server/router/docs-route-selection/docs-route-selection.test.ts` (1)
- **Expected:** the documented 404 (the test's own comment cites the docs)
- **Actual:** 404, reported as "Failing test passed even though it was supposed to fail"
- **Error:** ``Error: Failing test passed even though it was supposed to fail. Remove `.failing` to remove error.``
- **Root cause:** The case is marked `@gate !(deploy && adapter)`: with NEXT_ENABLE_ADAPTER=1 it passes only when its body fails, because Vercel's adapter deployments wrongly answer /_error with 200. vinext answers the documented 404. The harness has a reading for this (`deploy-gate`), but the case is not listed since Upwind answers as Vercel does.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 58); the log of test/e2e/routing-server/router/docs-route-selection/docs-route-selection.test.ts in run 51748103096
- **Sources:** vercel/next.js@16.5.3 test/e2e/routing-server/router/docs-route-selection/docs-route-selection.test.ts:70-79; tools/deploy-tests/src/reviewed.ts
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/routing-server/router/docs-route-selection/docs-route-selection.test.ts'`
- **Remedy:** Read every "Failing test passed" of a deploy gate the same way for every adapter.
- **After it:** Passes

### V-F9

**The image optimizer's refusal has to carry Vercel's error code**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: shown · failed cases: 1 published, 1 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts` (1)
- **Expected:** INVALID_IMAGE_OPTIMIZE_REQUEST
- **Actual:** The requested resource isn't a valid image.
- **Error:** `Error: expect(received).toContain(expected) // indexOf Expected substring: "INVALID_IMAGE_OPTIMIZE_REQUEST" Received string: "The requested resource isn't a valid image."`
- **Root cause:** The request is refused as it should be; the body is not the text of Vercel.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 41); the log of test/e2e/app-dir/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts in run 51748103096
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts'`
- **Remedy:** Leave uncounted for every adapter.
- **After it:** measured (suites that need the refused host left out): node: 0 of 1 pass

### V-F4

**Deploy gates: only a deployment on Vercel is expected to answer so**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: shown · failed cases: 0 published, 0 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/metadata-streaming-parallel-routes/metadata-streaming-parallel-routes.test.ts` (2), `e2e/app-dir/segment-cache/metadata/segment-cache-metadata.test.ts` (1)
- **Expected:** differs by case (results/diagnostics/vinext-symptoms.csv); first case:
- **Actual:** differs by case (results/diagnostics/vinext-symptoms.csv); first case:
- **Root cause:** Upstream registers the case as failing when deployed, for what Vercel does not do. vinext's body fails too, which Jest reports as passed and the harness turns into a failure.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51748103096 (shard 34); the log of test/e2e/app-dir/metadata-streaming-parallel-routes/metadata-streaming-parallel-routes.test.ts in run 51748103096
- **Sources:** tools/deploy-tests/src/judge.ts (passedCase)
- **Reproduce:** `gh workflow run deploy-tests.yaml -f target=vinext -f tests='test/e2e/app-dir/metadata-streaming-parallel-routes/metadata-streaming-parallel-routes.test.ts'`
- **Remedy:** Leave the case out for every adapter, or accept both outcomes.

## Upwind

| Cause                                                                       | Classification                       | Published | Corrected | Comparable | Cause is | What                                                                                             |
| --------------------------------------------------------------------------- | ------------------------------------ | --------: | --------: | ---------: | -------- | ------------------------------------------------------------------------------------------------ |
| [UPW-05-exif-local-images](#upw-05-exif-local-images)                       | LOCAL_PREVIEW_LIMITATION             |         9 |         8 |          7 | shown    | The local stand-in for Cloudflare Images hangs on a cyclic EXIF, and on the pictures after it    |
| [UPW-06-edge-compression](#upw-06-edge-compression)                         | LOCAL_PREVIEW_LIMITATION             |         5 |         5 |          5 | shown    | Compression is done by Cloudflare's edge, not by the Worker                                      |
| [UPW-07-native-addons](#upw-07-native-addons)                               | DOCUMENTED_UNSUPPORTED_FEATURE       |         4 |         4 |          4 | shown    | An application with a native addon is built, and refused by `upwind preview` and `upwind deploy` |
| [UPW-08-edge-instrumentation-twice](#upw-08-edge-instrumentation-twice)     | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         3 |         3 |          3 | shown    | Injected instrumentation is registered twice on an Edge route                                    |
| [UPW-11-wildcard-bot-prefetch](#upw-11-wildcard-bot-prefetch)               | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         1 |         1 |          1 | inferred | With htmlLimitedBots: /.*/ a prefetched navigation asks the server again                         |
| [UPW-01-x-vercel-cache-matrix](#upw-01-x-vercel-cache-matrix)               | VERCEL_INFRASTRUCTURE_SPECIFIC       |        50 |        50 |          0 | shown    | Prerender matrix: deploy mode asserts x-vercel-cache                                             |
| [UPW-03-vercel-logs-otel-middleware](#upw-03-vercel-logs-otel-middleware)   | VERCEL_INFRASTRUCTURE_SPECIFIC       |        30 |        30 |          0 | shown    | Middleware traces are read back with `vercel logs`                                               |
| [UPW-04-vercel-logs-spans-and-errors](#upw-04-vercel-logs-spans-and-errors) | VERCEL_INFRASTRUCTURE_SPECIFIC       |        10 |        10 |          0 | shown    | Span-end metrics and onRequestError are read back with `vercel logs`                             |
| [UPW-02-x-vercel-cache-shell-upgrade](#upw-02-x-vercel-cache-shell-upgrade) | VERCEL_INFRASTRUCTURE_SPECIFIC       |         3 |         3 |          0 | shown    | Fallback shell upgrade: deploy mode asserts x-vercel-cache                                       |
| [UPW-09-html-404-subresource](#upw-09-html-404-subresource)                 | VERCEL_INFRASTRUCTURE_SPECIFIC       |         2 |         2 |          0 | shown    | A missing subresource is answered with an HTML 404 on Vercel alone                               |
| [UPW-10-svg-disguised-as-image](#upw-10-svg-disguised-as-image)             | VERCEL_INFRASTRUCTURE_SPECIFIC       |         2 |         2 |          0 | shown    | What Vercel's image CDN does with an SVG that passes for another image                           |
| [UPW-12-pages-error-route](#upw-12-pages-error-route)                       | CONFIRMED_BEHAVIORAL_INCOMPATIBILITY |         0 |         0 |          0 | shown    | NOT one of the 119: published as PASSED. A direct request for /_error is not answered with 404   |

### UPW-05-exif-local-images

**The local stand-in for Cloudflare Images hangs on a cyclic EXIF, and on the pictures after it**

LOCAL_PREVIEW_LIMITATION · fails at: assertion · cause: shown · failed cases: 9 published, 8 corrected, 7 of them comparable

- **Suites:** `e2e/app-dir/image-optimizer-sanitize-exif/image-optimizer-sanitize-exif.test.ts` (9)
- **Expected:** an optimized image within 5 s
- **Actual:** AbortSignal.timeout(5000)
- **Error:** `TimeoutError: The operation was aborted due to timeout`
- **Root cause:** Miniflare's stand-in decodes with sharp, whose libexif does not come back from an EXIF whose directories point back at one another (GHSA-9gj6-8569-mff3). Next.js's own server cleans the file first.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51968340983; https://github.com/arkorlab/upwind/actions/runs/51758240320; The control (`next start`, sharp) passes 9 of the suite's 10 cases here and fails `optimizes avif with cyclic EXIF` on the content type.; https://github.com/arkorlab/upwind/actions/runs/52062062269 (next build && next start, no adapter): 8 of the 9 pass; the ninth (avif) fails there on the content type; https://developers.cloudflare.com/images/optimization/transformations/bindings/ calls the local simulator "a low-fidelity offline version that supports only a subset of features"; all three adapters time out on it alike; Miniflare 5.20261208.1 was given the fixtures one at a time: it never answers for a file whose EXIF directories point back at one another, and answers in 0.1 s once the EXIF is cleaned the way Next.js's own server cleans it. After two such files it answers for no picture at all, so the cases behind them time out as well, and how many do depends on the order.
- **Sources:** next.js@v16.5.3:test/e2e/app-dir/image-optimizer-sanitize-exif/image-optimizer-sanitize-exif.test.ts; tools/deploy-tests/src/reviewed-images.ts
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/shared/images-exif`
- **Remedy:** Clean the EXIF before the Images binding, as the Node.js target does, and try the suite against Cloudflare Images.
- **After it:** The control (`next start`, sharp) passes 9 of the suite's 10 cases here and fails `optimizes avif with cyclic EXIF` on the content type.
- **What remains uncertain:** Whether Cloudflare Images hangs on these files too was not tried. An adapter that cleaned the EXIF first would pass here: Upwind does so on its Node.js target (packages/runtime/src/native/image-exif.ts), and on Workers hands the file to Images as it is. For 929e73db0c01 Next.js serves the AVIF without optimizing it, and Upwind would still ask Images for a WebP, so that case may fail on Cloudflare too. 537963bbdd3f and 4b27ba25453c passed in the corrected run, and pass in 2 and 1 of its 5 repeats (results/repeats.csv). So a run of Upwind has 20 to 22 failures, and the corrected one has the fewest.

### UPW-06-edge-compression

**Compression is done by Cloudflare's edge, not by the Worker**

LOCAL_PREVIEW_LIMITATION · fails at: assertion · cause: shown · failed cases: 5 published, 5 corrected, 5 of them comparable

- **Suites:** `e2e/compression/compression.test.ts` (5)
- **Expected:** content-encoding: gzip
- **Actual:** no content-encoding (OpenNext's preview says identity)
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: "gzip" Received: null at Object.toBe (test/e2e/compression/compression.test.ts:65:54) at processTicksAndRejections (node:internal/process/task_queues:104:5)`
- **Root cause:** N3. Cloudflare compresses in front of a Worker; workerd on this machine does not.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51968340983; https://github.com/arkorlab/upwind/actions/runs/51728524661 (the same suite on a real Cloudflare account, Upwind 0.8.1 at af294403): all 5 pass for Upwind and for OpenNext, 4 of 5 for vinext; https://github.com/arkorlab/upwind/actions/runs/52062062269 (next build && next start, no adapter): all 5 pass; https://developers.cloudflare.com/speed/optimization/content/compression/ : Cloudflare returns Gzip, Brotli or Zstandard to the visitor for these content types from 48/50 bytes up
- **Sources:** next.js@v16.5.3:test/e2e/compression/compression.test.ts; tools/deploy-tests/src/reviewed-16-5.ts:135-141
- **Reproduce:** `the account run`
- **Remedy:** Leave the 5 cases out for every adapter whatever the header says. Today OpenNext's 5 are published as failures because its preview answers `identity` where the symptom wants `null`.
- **After it:** Passes deployed (Upwind 5/5, OpenNext 5/5, vinext 4/5).

### UPW-07-native-addons

**An application with a native addon is built, and refused by `upwind preview` and `upwind deploy`**

DOCUMENTED_UNSUPPORTED_FEATURE · fails at: startup · cause: shown · failed cases: 4 published, 4 corrected, 4 of them comparable

- **Suites:** `e2e/prerender-native-module.test.ts` (3), `e2e/app-dir/turbopack-reports/turbopack-reports.test.ts` (1)
- **Expected:** the pages, two of them prerendered
- **Actual:** the whole application is refused: "requires a native Node Container"
- **Error:** `Custom deploy script failed: Node.js v24.24.0 builds and serves the application Progress: resolved 0, reused 1, downloaded 0, added 0 Packages are hard linked from the content-addressable store to the virtual store. Content-addressable store is at: ~/pnpm/store/v11 Virtual store is at: node_modules/`
- **Root cause:** Upwind splits a route that loads an addon into a Node Container Function, which neither its local stack nor `upwind deploy` runs. workerd loads no addon, but only 2 of the 4 cases execute one at request time.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51968340983; packages/upwind/src/deploy/preflight.ts:42-49 refuses the deploy; web-site/src/content/docs/develop/runtimes.md:151-167 documents it; OpenNext passes 2 of the 4, locally and on the account; https://github.com/arkorlab/upwind/actions/runs/51728524661 (the same suite on a real Cloudflare account, Upwind 0.8.1 at af294403): all 4 fail for Upwind; https://github.com/arkorlab/upwind/actions/runs/52062062269 (next build && next start, no adapter): all 4 pass; The released adapter knows the `bindings` loader of these two fixtures by its Git blob (packages/adapter/src/native-loaders.ts, FIXTURE_BINDINGS): a file that exists nowhere else. It changes no number here. On workerd the 4 cases fail with it. On the Node.js target all 4 pass with the two hashes taken out (adapter of v0.9.0 rebuilt, both suites run here on 2026-12-27; with an adapter broken on purpose all 4 fail, so it was the one that ran).
- **Sources:** packages/upwind/src/deploy/preflight.ts; packages/local/src/functions.ts; next.js@v16.5.3:test/e2e/prerender-native-module.test.ts; next.js@v16.5.3:test/e2e/app-dir/turbopack-reports/turbopack-reports.test.ts
- **Reproduce:** `run both suites with ADAPTER_TEST_TARGET=cloudflare and =opennext`
- **Remedy:** Count the 4 as failures of Upwind. The record's reading "environment" is wrong: the limit is Upwind's.
- **After it:** still fails
- **What remains uncertain:** OpenNext passes two of the four (ee27cb9638fb, bb39738543b8), so not all of this is the runtime.

### UPW-08-edge-instrumentation-twice

**Injected instrumentation is registered twice on an Edge route**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: shown · failed cases: 3 published, 3 corrected, 3 of them comparable

- **Suites:** `e2e/app-dir/inject-instrumentation/inject-instrumentation.test.ts` (3)
- **Expected:** injected: ['first', 'second']
- **Actual:** injected: ['first', 'second', 'first', 'second']
- **Error:** `Error: expect(received).toEqual(expected) // deep equality - Expected - 0 + Received + 2 Object { "injected": Array [ "first", "second", + "first", + "second", ], "instrumentation": "user", } at Object.toEqual (test/e2e/app-dir/inject-instrumentation/inject-instrumentation.test.ts:146:67) at process`
- **Root cause:** Node.js and Edge code share one global in one isolate, so both runtimes' register calls are seen. The test expects the same in every mode; nothing in it is Vercel's.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51968340983; The control (`next build && next start` through the same hooks, deploy mode) passes all 6 cases of the suite, these 3 included.; https://github.com/arkorlab/upwind/actions/runs/51728524661 (the same suite on a real Cloudflare account, Upwind 0.8.1 at af294403): all 3 fail for Upwind, OpenNext and vinext; https://github.com/arkorlab/upwind/actions/runs/52062062269 (next build && next start, no adapter): all 3 pass
- **Sources:** next.js@v16.5.3:test/e2e/app-dir/inject-instrumentation/inject-instrumentation.test.ts:117,146,177; tools/deploy-tests/src/reviewed-16-5.ts:123-134
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/upwind/reference/ (next start) against ADAPTER_TEST_TARGET=cloudflare`
- **Remedy:** Count the 3 as failures of Upwind and of OpenNext, as they already are of vinext. The reading "vercel" is wrong.
- **After it:** still fails
- **What remains uncertain:** Whether an application notices depends on whether its register() tolerates a second call.

### UPW-11-wildcard-bot-prefetch

**With htmlLimitedBots: /.\*/ a prefetched navigation asks the server again**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: inferred · failed cases: 1 published, 1 corrected, 1 of them comparable

- **Suites:** `e2e/app-dir/metadata-streaming-cache-components/metadata-streaming-cache-components-wildcard-bots.test.ts` (1)
- **Expected:** no request on the click, the prefetch being complete
- **Actual:** one RSC request on the click (x-arkor-edge: passthrough;reason=rsc-payload)
- **Error:** `Error: Expected no network requests to be initiated. URL: http://localhost:43055/dynamic-metadata/partial?_rsc=_9yj8xTOzWgbpm4Z Headers: {"content-type":"text/x-component","cache-control":"private, no-cache, no-store, max-age=0, must-revalidate","vary":"rsc, next-router-state-tree, next-router-prefe`
- **Root cause:** What Upwind answers to the segment prefetches does not satisfy the client, which asks again. Recorded as "upstream", a defect of Next.js, but Next.js itself passes.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51968340983; The control (`next build && next start` through the same hooks, deploy mode) passes all 3 cases of the suite, this one included.; OpenNext passes it, locally and on the account; https://github.com/arkorlab/upwind/actions/runs/51728524661 (the same suite on a real Cloudflare account, Upwind 0.8.1 at af294403): fails for Upwind; https://github.com/arkorlab/upwind/actions/runs/52062062269 (next build && next start, no adapter): it passes
- **Sources:** next.js@v16.5.3:test/e2e/app-dir/metadata-streaming-cache-components/metadata-streaming-cache-components-wildcard-bots.test.ts:80; tools/deploy-tests/src/reviewed-16-5.ts:142-159
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/upwind/reference/ against ADAPTER_TEST_TARGET=cloudflare`
- **Remedy:** Count it as a failure of Upwind and take the "upstream" reading out.
- **After it:** still fails
- **What remains uncertain:** Where in Upwind's edge the answer goes wrong was not traced.

### UPW-01-x-vercel-cache-matrix

**Prerender matrix: deploy mode asserts x-vercel-cache**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: shown · failed cases: 50 published, 50 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts` (50)
- **Expected:** x-vercel-cache HIT, PRERENDER or MISS
- **Actual:** no such header (Received: null)
- **Error:** `expect(received).toBe(expected) // Object.is equality Expected: "HIT" Received: null 563 | const primed = await fetchDocument(basePathname) 564 | if (isNextDeploy) { > 565 | expect(primed.response.headers.get('x-vercel-cache')).toBe('HIT') | ^ 566 | } 567 | 568 | // A fresh mutated value on every at`
- **Root cause:** The isNextDeploy branch reads a header only Vercel's CDN sends. N1. The body stops there, so the published run says nothing of what these cases check after it.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51968340983; cache-components-prerender-matrix.test.ts:564-579,640,694 (v16.5.3); Local run of main (613f720) with only the x-vercel-cache assertions dropped: 60 of 60 cases of the suite pass, the 50 included. The control (`next build && next start` through the same hooks) fails the same 50 on the header.; https://github.com/arkorlab/upwind/actions/runs/52062062269 (next build && next start, no adapter): every case of the group fails there too
- **Sources:** next.js@v16.5.3:test/e2e/app-dir/cache-components-prerender-matrix/cache-components-prerender-matrix.test.ts; tools/deploy-tests/src/reviewed.ts
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/upwind/patch-tests.mjs vercel-cache`
- **Remedy:** Leave the 50 cases out for every adapter by the test's source, or run them for all with that assertion dropped.
- **After it:** Local run of main (613f720) with only the x-vercel-cache assertions dropped: 60 of 60 cases of the suite pass, the 50 included. The control (`next build && next start` through the same hooks) fails the same 50 on the header.
- **What remains uncertain:** The runs with the assertion dropped are of main (613f720), not of 0.9.0, and local.

### UPW-03-vercel-logs-otel-middleware

**Middleware traces are read back with `vercel logs`**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: hook · cause: shown · failed cases: 30 published, 30 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/otel-middleware-trace/otel-middleware-trace.test.ts` (30)
- **Expected:** the spans of each request
- **Actual:** getRuntimeLogs throws for every custom deploy script
- **Error:** `The spans of trace(s) 1f1b953d975cc07986b1ac993465d920, 7fa6d576057847ee3fef4d2dbabbfb5c weren't completely captured within 360000ms. Missing expected spans: [Middleware.execute, Next.request, BaseServer.handleRequest] Spans that haven't ended: [] Captured so far: (none) Polls: poll 1: reading faile`
- **Root cause:** test/lib/next-modes/next-deploy.ts:1304 throws unless the deployment was made with the Vercel CLI. N1 as shipped, but the harness keeps the server's log and could give it.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51968340983; next-deploy.ts:1295-1308; Local run of main (613f720) with getRuntimeLogs reading the server's log: 25 of the 30 pass. 2 fail for a host this machine may not reach (example.vercel.sh, 502); 3 differ from the Vercel snapshot in where instrumentation is first loaded, which depends on which Function is cold.; https://github.com/arkorlab/upwind/actions/runs/52062062269 (next build && next start, no adapter): every case of the group fails there too
- **Sources:** next.js@v16.5.3:test/e2e/app-dir/otel-middleware-trace/otel-middleware-trace.test.ts; next.js@v16.5.3:test/e2e/../lib/next-modes/next-deploy.ts
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/upwind/patch-tests.mjs runtime-logs`
- **Remedy:** Give getRuntimeLogs the local server's log for every adapter, and count the outcome.
- **After it:** Local run of main (613f720) with getRuntimeLogs reading the server's log: 25 of the 30 pass. 2 fail for a host this machine may not reach (example.vercel.sh, 502); 3 differ from the Vercel snapshot in where instrumentation is first loaded, which depends on which Function is cold.
- **What remains uncertain:** The snapshots the suite compares with in deploy mode were taken on Vercel with its adapter, so a difference there is not a defect by itself.

### UPW-04-vercel-logs-spans-and-errors

**Span-end metrics and onRequestError are read back with `vercel logs`**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: shown · failed cases: 10 published, 10 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/otel-span-end/otel-span-end.test.ts` (6), `e2e/app-dir/on-request-error-render-scope/on-request-error-render-scope.test.ts` (4)
- **Expected:** the expected lines in the runtime logs
- **Actual:** getRuntimeLogs throws
- **Error:** `Error: Runtime logs are only available for deployments made or inspected with the Vercel CLI (not with NEXT_TEST_DEPLOY_SCRIPT_PATH). at NextDeployInstance.getRuntimeLogs (test/lib/next-modes/next-deploy.ts:1305:13) at getRuntimeLogs (test/e2e/app-dir/on-request-error-render-scope/on-request-error-r`
- **Root cause:** As UPW-03.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51968340983; Local run of main (613f720) with getRuntimeLogs reading the server's log: all 10 pass (otel-span-end 8 of 8, on-request-error-render-scope 4 of 4). Without it the control (`next start`) fails the same 10.; https://github.com/arkorlab/upwind/actions/runs/52062062269 (next build && next start, no adapter): every case of the group fails there too
- **Sources:** next.js@v16.5.3:test/e2e/app-dir/otel-span-end/otel-span-end.test.ts; next.js@v16.5.3:test/e2e/app-dir/on-request-error-render-scope/on-request-error-render-scope.test.ts
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/upwind/patch-tests.mjs runtime-logs`
- **Remedy:** As UPW-03.
- **After it:** Local run of main (613f720) with getRuntimeLogs reading the server's log: all 10 pass (otel-span-end 8 of 8, on-request-error-render-scope 4 of 4). Without it the control (`next start`) fails the same 10.
- **What remains uncertain:** Local runs of main (613f720).

### UPW-02-x-vercel-cache-shell-upgrade

**Fallback shell upgrade: deploy mode asserts x-vercel-cache**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: shown · failed cases: 3 published, 3 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/partial-fallback-shell-upgrade/partial-fallback-shell-upgrade.test.ts` (3)
- **Expected:** x-vercel-cache: HIT
- **Actual:** no such header
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: "HIT" Received: null at toBe (test/e2e/app-dir/partial-fallback-shell-upgrade/partial-fallback-shell-upgrade.test.ts:329:69) at processTicksAndRejections (node:internal/process/task_queues:104:5) at retry (test/lib/next-test-util`
- **Root cause:** As UPW-01. N1.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51968340983; Local run of main (613f720) with only the x-vercel-cache assertions dropped: the suite passes, the 3 cases included. The control (`next start`) fails the same 3 on the header.; https://github.com/arkorlab/upwind/actions/runs/52062062269 (next build && next start, no adapter): every case of the group fails there too
- **Sources:** next.js@v16.5.3:test/e2e/app-dir/partial-fallback-shell-upgrade/partial-fallback-shell-upgrade.test.ts
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/upwind/patch-tests.mjs vercel-cache`
- **Remedy:** As UPW-01.
- **After it:** Local run of main (613f720) with only the x-vercel-cache assertions dropped: the suite passes, the 3 cases included. The control (`next start`) fails the same 3 on the header.
- **What remains uncertain:** As UPW-01.

### UPW-09-html-404-subresource

**A missing subresource is answered with an HTML 404 on Vercel alone**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: shown · failed cases: 2 published, 2 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/not-found-non-document/not-found-non-document.test.ts` (2)
- **Expected:** text/html in deploy mode
- **Actual:** text/plain, as self-hosted Next.js
- **Error:** `Error: expect(received).toContain(expected) // indexOf Expected substring: "text/html" Received string: "text/plain; charset=utf-8" at Object.toContain (test/e2e/app-dir/not-found-non-document/not-found-non-document.test.ts:53:49) at processTicksAndRejections (node:internal/process/task_queues:104:5`
- **Root cause:** N2. The isNextDeploy branch asserts what Vercel's CDN does and the other branch what Next.js does.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51968340983; The control (`next start`) fails the same 2 cases.; https://github.com/arkorlab/upwind/actions/runs/52062062269 (next build && next start, no adapter): every case of the group fails there too
- **Sources:** next.js@v16.5.3:test/e2e/app-dir/not-found-non-document/not-found-non-document.test.ts
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/upwind/reference/`
- **Remedy:** Leave the 2 cases out for every adapter. vinext passes them, for answering HTML everywhere.
- **After it:** not applicable

### UPW-10-svg-disguised-as-image

**What Vercel's image CDN does with an SVG that passes for another image**

VERCEL_INFRASTRUCTURE_SPECIFIC · fails at: assertion · cause: shown · failed cases: 2 published, 2 corrected, 0 of them comparable

- **Suites:** `e2e/app-dir/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts` (2)
- **Expected:** deploy mode: 200, or 400 with INVALID_IMAGE_OPTIMIZE_REQUEST
- **Actual:** 400 "image type is not allowed", as self-hosted Next.js
- **Error:** `Error: expect(received).toBe(expected) // Object.is equality Expected: 200 Received: 400 at Object.toBe (test/e2e/app-dir/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts:34:26) at processTicksAndRejections (node:internal/process/task_queues:104:5)`
- **Root cause:** N2. The isNextDeploy branches name Vercel's image CDN and assert its answer; the other branch asserts the 400 Upwind gives.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51968340983; The control (`next start`) fails the same 2 cases.; https://github.com/arkorlab/upwind/actions/runs/52062062269 (next build && next start, no adapter): every case of the group fails there too
- **Sources:** next.js@v16.5.3:test/e2e/app-dir/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts:12-44
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/upwind/reference/`
- **Remedy:** Leave the 2 cases out for every adapter. OpenNext's 2 (404) and one of vinext's are published as failures for answering otherwise than Upwind.
- **After it:** not applicable

### UPW-12-pages-error-route

**NOT one of the 119: published as PASSED. A direct request for /\_error is not answered with 404**

CONFIRMED_BEHAVIORAL_INCOMPATIBILITY · fails at: assertion · cause: shown · failed cases: 0 published, 0 corrected, 0 of them comparable

- **Expected:** 404, which the test takes from the Next.js documentation
- **Actual:** 200, with a page titled '200: An unexpected error has occurred'
- **Error:** `(none: Jest reports the case as passed, test.failing)`
- **Root cause:** The case is a deploy gate (`@gate !(deploy && adapter)`, Jest test.failing): Jest says "passed" when the body FAILS. For the 10 gates listed as deploy-gate, a failing body counts as a failure; this one is not listed, so Upwind's failing body counts as a pass, while OpenNext and vinext, whose body passes, are published as failed.
- **Evidence:** https://github.com/arkorlab/upwind/actions/runs/51968340983 : the case is `passed`, that is, its body failed; https://github.com/arkorlab/upwind/actions/runs/52062062269 (next build && next start, no adapter): body passes; OpenNext and vinext: "Failing test passed even though it was supposed to fail"; A local run with the gate taken off was still waiting for the machine when this was written.; reproductions/upwind/error-route: next start 404, Upwind 0.9.0 200 (2026-12-27)
- **Sources:** next.js@v16.5.3:test/e2e/routing-server/router/docs-route-selection/docs-route-selection.test.ts:72-79; tools/deploy-tests/src/judge.ts:127-140
- **Reproduce:** `benchmarks/compatibility-audit/reproductions/upwind/error-route`
- **Remedy:** Leave every gate out for everyone, or judge all 11 by the body. By the body this case is 1 failure for Upwind and a pass for OpenNext and vinext.
- **After it:** not fixed
- **What remains uncertain:** Vercel with the adapter answers 200 as well, by a comment upstream; Next.js documents 404
