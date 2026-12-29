# Reviewed failures

The runs on this machine (`cloudflare` and `node`) judge their results against this record
(`src/reviewed.ts`, `src/judge.ts`). A case read here does not fail its shard; any other failure
does, and so does a suite that left no result. Each reading holds for one release of Next.js, its
version and its commit, and for the failure it was read from: the judge checks a reviewed case's
failure messages against what was recorded, so a case that fails in another way fails its shard. A
run of another release reads nothing here until its failures are read again. A run of what Next.js
skips in deploy mode (`population: skipped`, [README](README.md#what-nextjs-skips-in-deploy-mode)) is
judged against the same readings: a copied case is a suite of its own path, and is read under it.

A reading is one of four:

- **Deploy gate.** Upstream registers the case `test.failing` when deployed, for something Vercel's
  deployment does not do. Where the body completes here, Jest fails the case with its refusal,
  "Failing test passed even though it was supposed to fail", and nothing else; the judge counts that
  as the case passing. Where the body fails, the case has failed.
- **Vercel's infrastructure.** The case asserts what Vercel's own deployment does: a header its CDN
  adds, the form of its build log, the directory it builds in. No adapter is asked to do the same.
- **Upstream.** A defect of Next.js or of the test, reproduced without this adapter. Whether the case
  passes or fails, it says nothing about the adapter.
- **The environment.** The target's runtime cannot run the application, or no deployment can run it
  as it is written.

## Next.js 16.5.3

A patch release on 16.5.2 (commit `975316f40fa35190800c810527eeeeba42f09310`) that carries no security
fix, and the supported release (`NIGHTLY_NEXTJS_REF`, and a dispatch's default) from here. Of `next` it
changes the version alone; the rest is `@next/mcp`, published again, a line of the upgrade codemod and a
guide.

It holds the readings of [16.5.2](#nextjs-1652): no suite read here differs between the two, nor does the
harness (`test/lib`). Two suites change, each under `test/e2e/app-dir`:

- `next-mcp-core` no longer skips a deployed run, so its ten cases run here for the first time.
- `repeated-query-matchers` drops two `@gate !vercel`, which no run here was held by.

The copies of what Next.js skips in deploy mode are taken from 16.5.3 (`src/population.ts`): all twelve
suites' directories are as 16.5.2 had them.

## Next.js 16.5.2

The security release of 2026-12-15 (commit `48b4194cf6864e85853d656e8f0a12ad090726bc`), 16.5.1 with
eight advisories' fixes, and the supported release until [16.5.3](#nextjs-1653). Read over the whole manifest under Node.js 24, on `cloudflare` (run
[49805473284](https://github.com/arkorlab/upwind/actions/runs/49805473284)) and on `node`
([49792639553](https://github.com/arkorlab/upwind/actions/runs/49792639553)), and over the suites it adds
or changes under Node.js 26, on both
([49805483333](https://github.com/arkorlab/upwind/actions/runs/49805483333) and
[49805490860](https://github.com/arkorlab/upwind/actions/runs/49805490860)), at adapter commit
`cae9d6f1`, which carries upwind's own fixes for the same advisories.

It holds the readings of [16.5.1 and 16.5.0](#nextjs-1651-and-1650) for the suites it leaves byte for
byte; the harness they run under (`test/lib`) is 16.5.1's too. Every failure in those runs answered to one
of them, but for one suite, read below, and the two of
[native addons on Cloudflare](#native-addons-at-1652).

Of the suites read, 16.5.2 rewrites two, and [Google's tag manager](#googles-tag-manager) is not carried
to it: `third-parties/basic` and `third-parties/index` now answer Google's scripts with a stub of their
own (vercel/next.js#103153), so what Google answers no longer reaches them, and "renders GTM" is to
pass. `metadata-streaming-cache-components-wildcard-bots`, which is read
([below](#prefetches-under-a-wildcard-bot-list)), is as it was: its directory changes by another suite
alone.

Of the suites 16.5.2 adds or changes, one has a reading,
[`image-optimizer-sanitize-exif`](#an-avif-passed-on-by-the-image-cdn); every case the others ran passed.
All of them are in the deploy manifest but `third-parties/index`, which it excludes:

- New, for the advisories and what came with them: `distdir-private-artifacts`, `head-stream-cancel`,
  `image-optimizer-sanitize-exif`, `og-nested-svg`, `og-renderer`, `prefetch-cross-origin`,
  `repeated-query-matchers` and `server-action-redirect-header-leak`, each under `test/e2e/app-dir`.
  The first and the last have no case a deployed run takes: each is gated `!deploy`, or `vercel`.
- Changed: `test/e2e/app-dir/metadata-streaming-cache-components`' custom-bots suite (a longer bot
  pattern), `test/e2e/app-dir/native-go-config` (a repeated query key), `test/e2e/app-dir/native-proxy-go`
  (its fixture's `go.mod`), `test/e2e/app-dir/non-root-project-monorepo` (how a deployed run checks a
  path), both `third-parties` suites, and the suites of `test/e2e/image-optimizer` that share its
  `util.ts` (a TIFF is now served as it is).

The copies of what Next.js skips in deploy mode were taken from 16.5.2 until 16.5.3. Eleven of
the twelve suites' directories are as 16.5.1 had them; `non-root-project-monorepo`'s cases now hand the
URL they read to a function of the suite that asserts on it, and the copy does the same. They have not been
run at 16.5.2.

### An AVIF passed on by the image CDN

`image-optimizer-sanitize-exif` (1 of 10, "optimizes avif with cyclic EXIF and preserves orientation"), on
`node` under either Node.js. Deployed, the case expects an AVIF source to come back as `image/avif`, as
Vercel's image CDN passes one on (the test's own comment says so). The server answers the `image/webp` the
request asks for, as `next start` does, and as the same case expects where it is not deployed. The judge
reads only that assertion, at line 27.

The suite's images have an EXIF whose directories lead back to one another, which held upwind's own
optimizer for longer than the 5 s each request is given until #695: 8 of the 10 cases failed without it
(run [49741263936](https://github.com/arkorlab/upwind/actions/runs/49741263936)), and the other nine pass
with it.

### Cyclic EXIF in Miniflare's Images

`image-optimizer-sanitize-exif`, on `cloudflare` under either Node.js: the request gave up on the server
after the suite's 5 s, in all 10 cases under Node.js 24 and in 8 under 26. This target transforms an image
with Miniflare's stand-in for Cloudflare Images, which hands `sharp` the source as it came. Its first call
alone, `sharp(source).metadata()`, took 8.7 s for the suite's first image, a JPEG of 2.7 KB, on its own and
with nothing of upwind's around it. What is asked meanwhile waits with it, so which cases fail is a matter
of time, and the judge reads any case of the suite that fails with that error alone. The suite measures
nothing of the adapter on this target, and says nothing of Cloudflare Images itself.

### Native addons at 16.5.2

`prerender-native-module` (3 of 3) and `turbopack-reports` (1 of 1), on `cloudflare`. The whole run above
came before #691, and the build refused both suites' Function, as at [16.5.0](#native-addons-at-165). #691
qualifies 16.5.2 on the native Node path, and both suites now fail under either Node.js as
[recorded at 16.4.3](#native-addons-on-cloudflare): built, and refused by the local stack, which runs no
Container (run [49887163650](https://github.com/arkorlab/upwind/actions/runs/49887163650)). On `node` both
pass.

## Next.js 16.5.1 and 16.5.0

One record holds both releases. 16.5.1 (commit `22ab07987c4de8e903097dd651c3a8ee99816a2a`) is a
patch release on 16.5.0 and carries no security fix. Its test changes are the native Go suites alone
(`test/e2e/app-dir/native-go-config`, `native-go-sdk-dev`, `native-proxy-go`,
`native-proxy-go-security` and `native-route-go`, and `test/unit/native-proxy-go`), and of what Next.js
serves it changes only its native Go routes. No suite read here differs between the two.

Read at 16.5.1 from both targets: the whole manifest under Node.js 24 at adapter commit `0a0832ad`,
runs [48827780527](https://github.com/arkorlab/upwind/actions/runs/48827780527) on `node` and
[48827785317](https://github.com/arkorlab/upwind/actions/runs/48827785317) on `cloudflare`; the whole
manifest under Node.js 26 at `9db9adb8`, runs
[48840616511](https://github.com/arkorlab/upwind/actions/runs/48840616511) and
[48840642097](https://github.com/arkorlab/upwind/actions/runs/48840642097); and what Next.js skips in
deploy mode, under both, at `9db9adb8`, runs
[48840629773](https://github.com/arkorlab/upwind/actions/runs/48840629773) and
[48840651811](https://github.com/arkorlab/upwind/actions/runs/48840651811). Read at 16.5.0 (commit
`62f94d4a9a8fc30e79a6295413cfeba462ab75ac`) from the whole manifest under Node.js 24 at `9c822900`:
runs [48249978161](https://github.com/arkorlab/upwind/actions/runs/48249978161) and
[48249982945](https://github.com/arkorlab/upwind/actions/runs/48249982945). What was read under Node.js
26 and in what Next.js skips is held for 16.5.0 from the sources. Every failure of those six runs is a
case read here, save one: [`rsc-basic`](#not-read-at-1651).

16.5.0 is the minor after 16.4, cut from the canary line rather than from 16.4.6. Its test tree differs
from 16.4.6's in 352 `test/e2e` test files, 81 of them new. The harness changed with it: fixtures
install with `pnpm i`, and upstream adds a `vercel` gate condition beside `deploy`.

Read again as they are written, with the targets and Node.js versions each names, from 16.4.5:

- The deploy gates of [`prerender-encoding`](#prerender-encoding) (2 cases),
  [`metadata-streaming-parallel-routes`](#metadata-streaming-parallel-routes) (2),
  [`segment-cache-metadata`](#segment-cache-metadata) (1) and [`expire-time`](#expire-time) (1).
- [`x-vercel-cache`](#x-vercel-cache) (50 and 3 cases, at the lines recorded),
  [an HTML 404 for a subresource](#an-html-404-for-a-subresource) (2) and
  [`SlowBuffer` on Node.js 26](#slowbuffer-on-nodejs-26) (2). Their suites are 16.4.5's byte for byte.
- [Native addons on `cloudflare`](#native-addons-on-cloudflare) (3 and 1), now under both Node.js
  versions: see [below](#native-addons-at-165).
- What Next.js skips in deploy mode: [a manifest's `crossOrigin`](#a-manifests-crossorigin) (2),
  [the `_rsc` redirect outside minimal mode](#the-_rsc-redirect-outside-minimal-mode) (1) and
  [a disconnect on `cloudflare`](#a-disconnect-on-cloudflare) (10). Where 16.5 changes these suites,
  it changes other cases, or how they import `isNextDeploy`, and not the cases read; each failed at
  the assertion recorded.
- [A fetch keyed by its tags](#a-fetch-keyed-by-its-tags) (2) and
  [a cache handler of the application's own](#a-cache-handler-of-the-applications-own) (1), at lines
  169 and 191 of `app-static.test.ts`, where 16.5 moves the same assertions.
- [Google's tag manager](#googles-tag-manager) (1 in each of two suites).

[SVG rejection by the image optimizer](#svg-rejection-by-the-image-optimizer) failed at the same
assertions and positions on both targets under both Node.js versions, and is read so at 16.5.

Not read again:

- [Build-log indentation](#build-log-indentation) and [Vercel's build directory](#vercels-build-directory):
  16.5 puts their cases under `@force-gate !deploy || vercel`, and every run skipped them.
- [Instrumentation registered per Function](#instrumentation-registered-per-function):
  `otel-middleware-trace` now reads its spans from the runtime logs, and fails as
  [below](#runtime-logs-read-with-vercels-cli).
- [`next-dist-client-esm-import`](#next-dist-client-esm-import), [`app-client-cache`](#app-client-cache),
  [`router-autoscroll`](#router-autoscroll) and [`vary-params-base-dynamic`](#vary-params-base-dynamic):
  every case passed everywhere.
- [Native addons on Node.js 26](#native-addons-on-nodejs-26): the fixture's addon calls
  `v8::Isolate::GetCurrent` from 16.5 and builds under Node.js 26.

Read once as Next.js's, and read no more, at any release: App Router pages under `i18n`, which are
`i18n-hybrid` (4 of 10: "does not resolve /<locale>/blog/first-post") and the App Router half of
`skip-trailing-slash-redirect` (5 of its 6 "app dir" cases). The routing Next.js writes for an adapter
puts a locale in front of every path, and an App Router page has none in its own. `next start` finds it
all the same, and so do the runtime and the edge now, which judge such a path as its router does. A
case of either suite that fails is a defect of this adapter, and fails its shard.

The readings new at 16.5, below, name no Node.js: none of their causes depends on it, and each held
under both.

The supported release (`NIGHTLY_NEXTJS_REF`, and a dispatch's default) was 16.5.1 from here until
[16.5.2](#nextjs-1652). The copies of what Next.js skips in deploy mode were taken from it: six of their
suites' directories are as 16.4.5 had them, and of the other six only two change what is copied.

### `proxy-normalization-config`

A deploy gate: "shows Proxy the data URL as sent", with `skipProxyUrlNormalize` and with its
deprecated alias `skipMiddlewareUrlNormalize` (2 cases, gated at line 27). With either set, Proxy sees
`/_next/data/<build id>/inspection.json` as the request sent it, as under `next start` and as the
documentation says; upstream records that on Vercel Proxy sees the normalized `/inspection` instead.

### `rsc-contract`

A deploy gate: "runs Proxy without a matcher on image optimization", with `validateRSCRequestHeaders`
on and off (2 cases, gated at line 122). Proxy, which has no matcher, runs for the `/_next/image`
request itself, as the documentation says it runs for every request; upstream records that on Vercel
it runs only for the image service's fetch of the source.

### `docs-route-selection`

A deploy gate: "keeps the reserved Pages error route inaccessible" (1 case, gated at line 75).
`/_error`, asked for by its own path, answers 404, as under `next start` and as
[the documentation says](https://nextjs.org/docs/pages/building-your-application/routing/custom-error#caveats);
upstream records that a Vercel deployment built with the adapter answers it with 200, and so did this
adapter up to 0.11.0, whose runs had the case fail as upstream expects. Its suite is the same file in
every 16.5 release. Read at 16.5.3 under Node.js 24, on `node` (run
[52524364840](https://github.com/arkorlab/upwind/actions/runs/52524364840)) and on `cloudflare`
([52524361472](https://github.com/arkorlab/upwind/actions/runs/52524361472)).

### Runtime logs read with Vercel's CLI

`otel-middleware-trace` (each of its cases that runs: 30, with 6 skipped), `otel-span-end` (6 of 8)
and `on-request-error-render-scope` (4 of 4). When deployed, each reads what the application wrote
to its console from the deployment's runtime logs, which the harness reads with `vercel logs`
([`getRuntimeLogs`](https://github.com/vercel/next.js/blob/62f94d4a9a8fc30e79a6295413cfeba462ab75ac/test/lib/next-modes/next-deploy.ts#L1295-L1307)).
For a deployment made by a deploy script, as both targets' are, it throws instead: "Runtime logs are
only available for deployments made or inspected with the Vercel CLI (not with
NEXT_TEST_DEPLOY_SCRIPT_PATH)." So the spans, metrics and error reports the cases check never reach
them, and the cases say nothing of what the application wrote.

`otel-span-end` and `on-request-error-render-scope` fail with that error, thrown first at line 1305
of `next-deploy.ts`, and the judge reads nothing else. `otel-middleware-trace` reads its spans through
[`otel-span-capture.ts`](https://github.com/vercel/next.js/blob/62f94d4a9a8fc30e79a6295413cfeba462ab75ac/test/lib/otel-span-capture.ts),
which polls the logs for six minutes and keeps each failed read: the judge reads only a capture that
caught nothing, every poll of which failed with that error. `otel-span-end`'s other 2 cases, the
clock's without Partial Prefetching, read no logs, and pass.

### Instrumentation in one global

`inject-instrumentation` (3 of its cases), on both targets: the Edge probe, its middleware, receives
the injected registrations twice, the Node.js runtime's ahead of its own. One server answers
middleware and routes in one global, so both runtimes' hooks add up; `next start` and Vercel give
Edge a global of its own (as with
[Instrumentation registered per Function](#instrumentation-registered-per-function)). The judge reads
only that diff, thrown at lines 117, 146 and 177.

### Compression at Cloudflare's edge

`compression` (5 of 5), on `cloudflare`. Each case asks for `accept-encoding: gzip` over raw HTTP and
expects the response gzipped. In production Cloudflare compresses at its edge, in front of the
Worker; the local stack serves the Worker with no such edge, and `content-encoding` is missing at
each case's first assertion of it (lines 27, 37, 51, 65 and 76). The judge reads only that header
missing at those lines. Read so by a decision of 2026-12-09, for `cloudflare` alone: on `node`,
`upwind start` compresses as `next start` does (#616), and the cases pass.

### Prefetches under a wildcard bot list

`metadata-streaming-cache-components-wildcard-bots` (1 of its cases), on both targets: "reuses cached
segment prefetches when every user agent requires blocking metadata". With `htmlLimitedBots: /.*/`,
`next start` takes every agent for a bot (`shouldForceDynamicPPRRender`, `app-page-runtime.ts`) and
answers each segment prefetch with a whole dynamic render, kept by no cache, so the click that follows
needs no request. A deployment here answers the prefetch from the segments the build wrote, with
`x-nextjs-postponed: 2`, as the case requires of Vercel, and the click fetches the dynamic part, which
the case allows on Vercel alone. Measured on `next start` 16.5.0: a browser's prefetch got 3916 bytes,
`no-store`, with the dynamic content in it; a request with no agent got the 234-byte static segment.
The judge reads only that request, a payload of `/dynamic-metadata/partial` holding the suspended
component, refused at line 80.

### Google's tag manager

"renders GTM" of `third-parties/basic` (App Router) and of `third-parties/index` (Pages Router, which
the deploy manifest excludes), 1 each. The case renders `GoogleTagManager` for the container `GTM-XYZ`,
loads Google's own `https://www.googletagmanager.com/gtm.js?id=GTM-XYZ`, and waits for it to register
`window.google_tag_manager["GTM-XYZ"]`. Google now answers that URL with a 404 HTML page, which the
browser does not run as a script, so the wait runs out (`basic.test.ts` line 44, `index.test.ts` line
41). Upstream's own CI failed the same way, and stubs Google's scripts in its tests since
vercel/next.js#103124 (`847bdddef3`, 2026-12-09); `gtag/js?id=GA-XYZ`, which "renders GA" loads, still
answers 200. The judge reads only that wait, and only where the same suite's "renders GA" passed: it
renders its scripts the same way and waits for Google's other script, so a page whose scripts were
never rendered or loaded fails it too.

The suites are the same at 16.4.5 and 16.4.6, where the reading holds too: a pull request's run at
16.4.5 failed the App Router case the same way (run
[48826538743](https://github.com/arkorlab/upwind/actions/runs/48826538743), `node` under Node.js 24).

### Native addons at 16.5

`prerender-native-module` (3 of 3) and `turbopack-reports` (1 of 1), on `cloudflare`. At 16.5.0 the
build refused both suites' Function, before the stack was asked for a Container. #582 and #622 qualify
16.5.0 and 16.5.1 on the native Node path, and both suites now fail under either Node.js as
[recorded at 16.4.3](#native-addons-on-cloudflare): built, and refused by the local stack, which runs no
Container. On `node` both pass, under either Node.js.

### Not read at 16.5.1

`rsc-basic` (1 case, "should render server components correctly"), in what Next.js skips in deploy
mode, on both targets under both Node.js versions. A failure of it fails its shard. The page renders
the request header `x-next-test-client`, which the case sends, and the page received none
(`header:null`). The adapter takes every request header that begins `x-next-` off a client's request
before the application sees it (`INTERNAL_REQUEST_HEADER_PREFIXES`, `packages/core/src/request/constants.ts`,
since #496), so an application's own header of that prefix never reaches it. `next start` takes off only
the names Next.js reads itself (`INTERNAL_HEADERS`, `server/lib/server-ipc/utils.ts`), and passes this
one on. A defect of this adapter, the same in kind as the `x-prerender-` prefix fixed for 16.5.0's
`prerender-methods`.

## Next.js 16.4.6

Read again at commit `54b876b6b161b0ecda19562eb264bec637e60d6d`: every reading of 16.4.5 holds at
16.4.6 as it is written. 16.4.6 changes none of the suites read. Its test changes are
create-next-app's prompts, `no-double-tailwind-execution`, and the compression suite, which moves from
`test/development` to `test/e2e` with new route handler cases, so deploy mode runs it for the first
time. None of them has a reading. These readings are read from the sources alone, and the supported
release (`NIGHTLY_NEXTJS_REF`) stayed at 16.4.5 then: the compression suite asks every deployment
for gzip, which the runner's targets leave to the edge they do not have, so a run at 16.4.6 is to be
read before a night's run is held to it.

## Next.js 16.4.5

Read again at commit `4e5335a00314be7fbb2aace5e9be56a88e64e5a8`: every reading of 16.4.4 holds at
16.4.5 as it is written. Of the suites read, 16.4.5 changes only
`partial-fallback-shell-upgrade`'s, by one case added after the lines its reading records
([x-vercel-cache](#x-vercel-cache)), and the judge holds every case to the failure recorded. These
readings are read from the sources alone: a night's run at 16.4.5 is the first to judge against them. [Google's
tag manager](#googles-tag-manager), read at 16.5.1, holds at 16.4.5 and 16.4.6 as well.

### SVG rejection by the image optimizer

`avif-svg-signature-confusion` (2 cases, `node` under Node.js 24 only), read from
[run 41812368398](https://github.com/arkorlab/upwind/actions/runs/41812368398/job/126514552592)
at adapter commit `2c0c94d8`, Next.js 16.4.5 at `4e5335a00314be7fbb2aace5e9be56a88e64e5a8`.
Its [deployed branches](https://github.com/vercel/next.js/blob/4e5335a00314be7fbb2aace5e9be56a88e64e5a8/test/e2e/app-dir/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts)
assert Vercel's image CDN behavior: its error token for an ordinary SVG, and a 200 response for an
SVG prefixed with `<!--ftypavif-->`, labeled AVIF while its SVG bytes pass through unchanged.
The non-deployed branches require both inputs to be rejected with 400 when SVG support is disabled.

This adapter rejects both inputs with 400. The ordinary case failed only because its response body
said `"url" parameter is valid but image type is not allowed` rather than
`INVALID_IMAGE_OPTIMIZE_REQUEST` (line 17, column 32). The prefixed case failed its status assertion,
expected 200 and received 400 (line 34, column 26); its later header and body assertions did not run.
The judge reads only those complete assertions at their first stack frames, for the exact case
names, release, commit and observed lane. Other failures remain unexplained.

These readings account for CDN expectations; they do not assert that accepting the SVG is safe.
The [SVG rejection bypass advisory](https://github.com/vercel/next.js/security/advisories/GHSA-7qx7-33qx-rqx2)
explains why parser access with SVG disabled must remain blocked. Existing image-classifier
regressions identify these bytes as SVG; separate native image-response tests require 400 when SVG
support is disabled. The runtime's 400 guard is unchanged by these readings.

## Next.js 16.4.4

Read again at commit `b175f52b05a5f6c6c39ca72565ea178542be323b`: every reading of 16.4.3 below holds
at 16.4.4 as it is written, but [Preview mode on Node.js 26](#preview-mode-on-nodejs-26). Of the
suites read, 16.4.4 changed only that reading's three, and the judge holds every other case to the
failure recorded at 16.4.3. On `node` under Node.js 24, every failure of the whole manifest at 16.4.4
(run 41466624903, before these readings) was a case read below, for that lane.

Preview mode on Node.js 26 is not read at 16.4.4: it signs preview data with `fast-jwt`
([#100885](https://github.com/vercel/next.js/pull/100885)), which needs no `SlowBuffer`, and its
three suites changed with it.

## Next.js 16.4.3

Read at commit `29bbeab09981148ade186e8599ecdede15abc281`, from the night's run of 2026-10-26 (run
40369598264) and from both targets run again at `d2df8807` (runs 40453829649 and 40453835497). Each
reading holds on both targets unless it says otherwise, and under both Node.js versions a night's run
builds and serves the applications under (24 and 26) unless it names one. A reading for the lane's
own Node.js is tried before one for every Node.js: under Node.js 26 a suite can fail before it gets as
far as the failure its other reading records. The readings for Node.js 26 were read from the whole
manifest run under it on both targets on 2026-10-30 (runs 41023438620 and 41023442374).

The readings of what Next.js skips in deploy mode (`population: skipped`) were read from both targets
under Node.js 24 at `d5f58869` (runs 41421581410 and 41421588189), after #424, #426, #427, #428 and
#429 had fixed this adapter's own failures there. They name no Node.js: none of their causes depends
on it.

### Deploy gates

The open catch-all and metadata-only readings below were confirmed on the local workerd stack on
2026-11-01 at adapter commit `db9e232`. In the standard deploy-mode run, both test bodies completed
and each case failed only with Jest's refusal. The same outcomes were confirmed on the `node` target
under Node.js 24 in CI: [open catch-all](https://github.com/arkorlab/upwind/actions/runs/41261718209/job/124716183522)
and [metadata-only](https://github.com/arkorlab/upwind/actions/runs/41261718209/job/124716183487).
On `node` under Node.js 26, the night's run of 2026-11-01 (run 41331517273, Next.js 16.4.3 at
`29bbeab09981148ade186e8599ecdede15abc281`, this adapter at `9eded178`) showed the same: both
bodies completed, and each case failed only with Jest's refusal ([open catch-all](https://github.com/arkorlab/upwind/actions/runs/41331517273/job/124922492633)
and [metadata-only](https://github.com/arkorlab/upwind/actions/runs/41331517273/job/124922492419)). These two
readings apply to `cloudflare`, and to `node` under both Node.js 24 and 26.

#### `prerender-encoding`

"should preserve an encoded slash in an exact closed catch-all path" (1 case, gated at line 35). The
exact closed catch-all path keeps its encoded slash and answers `200`, as under `next start`; upstream
expects Vercel's filesystem lookup to miss it.

"should preserve an encoded slash in an open catch-all fallback" (1 case, `cloudflare` and `node`
under Node.js 24 and 26, gated at line 50). Its `!deploy || !adapter` gate expects Vercel's adapter path to decode the captured
slash before splitting catch-all values. Here the encoded slash stays within one parameter on both
the cold request and the repeated request, as the body requires.

#### `metadata-streaming-parallel-routes`

"should only bundle the selected metadata resolution implementation", with `parallelRouteMetadata`
off and on (2 cases, gated at line 42). The server bundle the build emits is readable and holds only
the selected metadata implementation, as under `next start`; upstream assumes a deployment does not
expose it.

#### `segment-cache-metadata`

"requests only the head when the page segments are cached" (1 case, `cloudflare` and `node` under
Node.js 24 and 26, gated at line 150). The source expects a deployed cold ISR path to send its complete static payload, ignoring
the client's metadata-only request tree. Here that request receives the new tenant's title without
the already-cached page body; the navigation keeps the cached locale content under the new title.

#### `expire-time`

"should do a blocking revalidation when the cache entry has expired" (1 case). The test selects
`it.failing` when deployed (lines 9–21): Vercel's proxy treats a route's `expire` as a year, so past
`expireTime` it answers stale and revalidates in the background, where the case asks for a blocking
render (vercel/next.js#93211 made Next.js itself honor `expire` that way). Here the request after
`expireTime` waits for a render of its own, and its value is new.

### Vercel's infrastructure

#### `x-vercel-cache`

`cache-components-prerender-matrix` (50 of 60 cases) and `partial-fallback-shell-upgrade` (3 of 13)
assert, when deployed, the `x-vercel-cache` header Vercel's CDN adds (`HIT`, `MISS` or `PRERENDER`).
Neither target sends it. The judge reads only a missing header, at those assertions: lines 565, 578,
641 and 697 of the matrix, and 300, 316, 329, 371 and 428 of the other.

What follows those assertions passes. With them taken out and nothing else changed, both suites pass
whole on both targets (runs 40457857360 and 40459722476). Where a shell is empty, the header is a
case's only proof that the entry was shared, and that proof alone goes unmeasured.

#### Build-log indentation

`empty-generate-static-params` (2 of 2) and `use-cache-segment-configs` (1 of 1) compare a build
error, read from the deployment's output, with a snapshot of Vercel's build log, which drops each
line's leading whitespace (the tests' own comments say so). The error is Next.js's own, line for
line. The judge takes only a snapshot that differs in leading whitespace and in nothing else.
Upstream runs these suites against Vercel alone from v16.5.0-canary.7 (vercel/next.js#99837).

#### Vercel's build directory

`non-root-project-monorepo` (4 of 10): when deployed, its `import.meta.url` cases expect
`file:///vercel/path0/apps/web/…`, the directory Vercel builds in. What they receive is the same
file, encoded as it should be, in the directory the fixture was built in here. The judge takes only
a received URL that ends with what follows `file:///vercel/path0/` in the expected one, encoding and
all. Upstream runs this suite against Vercel alone from v16.5.0-canary.7 (vercel/next.js#99837).

#### An HTML 404 for a subresource

`not-found-non-document` (2 of 6): when deployed, it expects a `text/html` 404 for font, manifest and
other subresource requests to unknown paths, which is how Vercel's CDN answers them. Both targets
answer `text/plain`, as `next start` does; the cases' own names call it a plain text 404.

#### Instrumentation registered per Function

`otel-middleware-trace` (3 of its 24 deployed cases) snapshots which request `instrumentation.ts` is
registered in, as Vercel deploys the application: its middleware, its pages and its route handlers
each a Function of its own, each registering in the first request it serves. Here one server answers
them all and registers once, in the first request it serves. The judge takes each case's snapshot
only where its changed lines are the ones recorded: the registration spans missing from the page's
request, or the registration found under the page's request rather than the route handler's. The
other 21 cases pass.

#### A manifest's `crossOrigin`

`metadata` (2: "should support other basic tags" and its edge variant). When deployed, the test
expects the manifest's `<link>` to carry `crossOrigin="use-credentials"`. Next.js 16.4.3 sets it only
where `VERCEL_ENV` is `preview` (`lib/metadata/metadata-elements.js`), which is how Vercel marks a
preview deployment; anywhere else it leaves the attribute out, and both targets render it so. The
deploy manifest excludes the suite.

#### A fetch keyed by its tags

`app-static` and `app-static-custom-handler` (1 each: "new tags have been specified on subsequent
fetch should not fetch from memory cache"). The case runs only when deployed. Two pages fetch the same
URL with different tags, and the case expects two values, as the remote fetch cache Next.js used on
Vercel fetched again where the tags differed (`fetch-cache.js`, which 16.4.3 no longer ships).
Next.js's own fetch cache leaves the tags out of the key: `FileSystemCache` returns the stored entry
and adds the new tags to it, and the two pages show the same value under `next start` 16.4.3 with no
adapter. This adapter's fetch cache reads the same key. The deploy manifest lists the case as failing
on Vercel too. The judge reads only the assertion at line 167.

#### The `_rsc` redirect outside minimal mode

`searchparams-reuse-loading` (1: "With Middleware should correctly return different RSC data for full
prefetches with different searchParam values"). The fixture's middleware redirects a prefetch and
drops its `_rsc` query. Outside minimal mode, Next.js answers the redirected request with one more
redirect that puts `_rsc` back (`server/base-server.js`), which the browser follows without the test's
`page.route` seeing it. This adapter runs Next.js in minimal mode, as Vercel does, so that request is
answered 200, and the client router asks again with `_rsc`. The test counts that as the same request
("Duplicate request", line 239), and the page it then waits for never shows (`#params`, line 287). The
deploy manifest lists the case as failing on Vercel, and the test says it is skipped in deploy tests
when middleware is present.

### Upstream

#### `app-client-cache`

"should refetch the full page after 5 mins" of `client-cache.original`, read at 16.4.3
(`29bbeab09981`) from the night's run of 2026-11-02 (run 41491299214), where it failed once on
`cloudflare` under Node.js 26. The test moves the page's clock five minutes on, goes back to `/`,
and waits for the links' new prefetches with `waitForIdleNetwork()` before it clicks one. That is the
document's own network idle, which it reached when it first loaded, so the wait returns at once. A
click while the link's prefetch is still out finds its route pending, and the router navigates with
one dynamic request and no loading state, so `#loading` never shows. vercel/next.js#87412 names the
race and added the waits. The test's own steps on `next start` 16.4.3 with no adapter failed 3 of 20
runs. The race is the test's and the client router's, so the reading holds on both targets and under
both Node.js versions.

The judge reads only the second wait for `#loading` (line 386), after the clock moves on: the first
follows a wait the document's load answers, and fails where the link's prefetch does. A failed
prefetch of the link would skip the loading state as well, so the judge reads a failure only where
the suite's cases that prefetch again after five minutes, and that prefetch a dynamic page in part,
passed in the same run.

#### `next-dist-client-esm-import`

(1 of 1.) When deployed, the test rewrites the fixture's `link:` dependency to `file:`, for npm.
Installed by pnpm, a `file:` directory is a copy under `node_modules/.pnpm`, which Turbopack does
not compile as the application's own, and `next build` fails on its JSX (`Expected ';', got
'ident'`), with no adapter as well. vercel/next.js#95360 removes the rewrite, from
v16.5.0-canary.6. Installed by npm 11.19.1, as the rewrite assumes, the case passes on both targets
(runs 40458960844 and 40458965758).

#### `router-autoscroll`

"Should apply scroll when loading.js is used" (1 of 21, once on `cloudflare`): a race in the client
router that vercel/next.js#100066 records as a flake of Next.js's own CI, fixed by
vercel/next.js#99706 from v16.5.0-canary.16. Its `#loading-component` never shows.

#### `vary-params-base-dynamic`

Any of its cases (3 of 15 failed once on `cloudflare`). The test reveals an accordion's link inside
`act`, which waits 500 ms for at least one request to start. The home page it starts from also shows
links to the same routes, which can prefetch them when they enter the viewport, before `act` starts;
where those prefetches finish first, the revealed link is served from the cache and starts nothing.
Started at once after hydration, `act` never timed out. Started 50 ms after, it timed out in 4 of 10
runs on `next start` 16.4.3 with no adapter, and in 14 of 20 on each target; started 400 ms after, in
every run. vercel/next.js#100776 starts the test from a page whose only links are the accordions'.
The judge reads only `act`'s own timeout ("Timed out waiting for a request to be initiated").

#### Preview mode on Node.js 26

Under Node.js 26, on `node` (12 cases of `prerender-preview`, `preview-fallback` and `prerender`).
`res.setPreviewData` signs its cookie with the `jsonwebtoken` Next.js 16.4.3 compiles in
(`next/dist/compiled/jsonwebtoken`). Its `buffer-equal-constant-time` reads
`require('buffer').SlowBuffer.prototype` as it loads, and Node.js 26 has no `SlowBuffer`.
`require('next/dist/compiled/jsonwebtoken')` throws on Node.js 26.13.0 with no adapter ("Cannot read
properties of undefined (reading 'prototype')"). So the route answers 500 and sets no preview cookie,
and the pages read without one render as no preview. v16.5.0-canary.30 and 16.4.4 sign with
`fast-jwt` instead. On `cloudflare`, workerd's `buffer` still has `SlowBuffer`, and the cases pass.

### The environment

#### Native addons on Node.js 26

Under Node.js 26, on both targets: `prerender-native-module` (3 of 3) and `turbopack-reports` (1 of
1). Their fixture's addon is built from source at install (`node-gyp rebuild`), and its `addon.cc`
calls `v8::Context::GetIsolate`, which the V8 of Node.js 26 no longer has. The install fails ("has no
member named 'GetIsolate'"), and with it the deploy hook, before anything of the adapter's runs.

#### `SlowBuffer` on Node.js 26

Under Node.js 26, on `node`: `edge-runtime-node-compatibility`'s two `node:buffer` cases expect
`SlowBuffer` among `node:buffer`'s keys. Node.js 26 removed it, and on `node` the edge runtime's
`node:buffer` is the Function's own. On `cloudflare` it is workerd's, which keeps it.

#### Native addons on `cloudflare`

`prerender-native-module` (3 of 3) and `turbopack-reports` (1 of 1) load a native Node.js addon from
server code, which Cloudflare's runtime cannot load. Since #332 the adapter builds such a Function to
run in a native Node Container instead, and the local stack runs no Container. So on this target both
build, and the stack refuses to start their Container ("requires a native Node Container, which this
local stack does not run"): `prerender-native-module`'s whole app is one Function, `upwind-app`;
`turbopack-reports` keeps `/` on a Worker and its native page in `upwind-app-2`.

On `node`, both pass. Read again after #388, on 2026-10-28 (run 40693197755, its branch). Before it,
the adapter refused `turbopack-reports` at build ("Unproved Next.js Turbopack consumer graph uncertified
duplicate module registration"): #332's proof covers only the Pages Router, and #388 packages an App
Router Function with the whole server output instead. Before #332, the audit refused both Functions
at build ("the app Function would not run").

#### A disconnect on `cloudflare`

`stream-cancel` (10 of 15, on `cloudflare`): "cancels stalled stream" and "cancels stream that never
sent data", on each of its five routes. Each case first makes a request it abandons, then asks the
route whether the stream it started was cancelled. In "cancels stalled stream", the test aborts the
connection after the first byte of the body, and the route writes nothing more. In "cancels stream
that never sent data", it aborts 100 ms after the request, before any response headers, and the route
has written nothing. workerd notices a client's disconnect only when it writes to the response, so
neither stream is cancelled, and what the second request waits for never comes. A Worker with no
adapter behaves the same, and Next.js excludes the suite from deploy mode because a hosting proxy
changes how a cancellation reaches it. On `node`, all 15 pass.

How the second request ends depends on workerd's version. At 1.20261110 it waits, on every route,
until the case times out (2,500 ms). At 1.20261208, which #677 brought, workerd ends the abandoned
request as hung, and refuses the promise it made to any other ("This promise was created by a request
that has since ended, so it can never settle"). So the middleware and the two edge routes answer 500
at once, and the case fails on the body it reads, at lines 67 and 76. The two Node.js routes still
time out. A Worker with no adapter fails in the first way on the one version and in the second on the
other. Read again on 2026-12-25, from run 51687362033, under both Node.js versions.

Neither a timeout nor a 500 says which request failed. So the judge reads these two cases only where
the same route's "cancels stream making progress" passed in the same run: that case makes the same
requests and aborts the same way, but its stream keeps writing, so workerd notices the disconnect.
Where that case fails as well, the route's requests themselves failed, and nothing is read.

#### A cache handler of the application's own

`app-static-custom-handler` (1: "new tags have been specified on subsequent fetch should not fetch from
memory cache after revalidateTag is used", line 189). The fixture's `cacheHandler` keeps its entries
in a `Map` in its own process, and has no `revalidateTag`. `next start` passes the case only because
its default `use cache` handler records the expired tags in the same process, where `IncrementalCache`
checks them before it serves the `Map`'s entry. This adapter keeps tags in its cache host instead,
which the application's handler never asks, so the entry is served after its tag expired. Next.js
excludes the suite from deploy mode: a handler that holds its entries in one process does not work
across instances. Checking each hit of such a handler against the adapter's tags would add a lookup to
every fetch-cache read of an application with a `cacheHandler`, on the request path, and was decided
against on 2026-11-01. In `app-static`, with no handler of the application's own, the case passes.

### Not read here

These also failed on 2026-10-26, and a failure of any of them fails its shard:

- `adapter-rsc-query-leak` (`node`, 8 of 32). The hook handed the suite `127.0.0.1`, which Next.js
  spells `localhost` in the redirects it builds, so the draft-mode cookie stayed behind. Fixed by
  #366.
- `metadata-dynamic-routes` (4) and `prerender` (4) (`node`). They were answered with the runtime's
  `private, no-store` rather than by the edge's rules. Fixed by #354.
- `segment-cache/memory-pressure` (`cloudflare`, 2 of 2). Its prerendered pages put the Function over
  its size limit. Since #364 the adapter leaves bodies of 1 to 32 MiB to the cache host when that
  happens, and the suite passes (run 40459797273).
- `non-ascii-cache-item-name` (1 of 1). Unless `VERCEL` is set at build, its fixture configures a
  cache handler that keeps nothing. The hook sets it for that build (#368).
- `next-form` (`node`, once): "should soft-navigate on submit and show the prefetched loading
  state". Its `#loading` never showed. This may be the router race `router-autoscroll` records, but
  it has not been reproduced.
