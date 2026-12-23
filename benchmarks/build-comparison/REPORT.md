# What the build comparison says, and what it does not

**English** · [日本語](REPORT.ja.md)

Measured on 2026-12-22. Two complete runs of the benchmark, each five rounds, on one machine:
Ubuntu 24.04, x64, 4 logical CPUs (a virtual machine), 15.7 GiB of memory, Node.js 24.22.3.

- [`results/2026-12-22-linux-x64-node24-run2`](results/2026-12-22-linux-x64-node24-run2/summary.md) —
  the run this report quotes, made with the harness as it is now.
- [`results/2026-12-22-linux-x64-node24-run1`](results/2026-12-22-linux-x64-node24-run1/summary.md) —
  an earlier run of the same builds, kept to show how far two runs differ.
- [`results/2026-12-23-linux-x64-node24-run3`](results/2026-12-23-linux-x64-node24-run3/summary.md) —
  a third run, made a day later with Upwind packed from this repository after the findings below
  were acted on. It is quoted only in [its own section](#a-third-run-upwind-from-this-repository);
  everything else here is about the published release.

Every number below is a median of five builds, with the two runs given as _run 1 / run 2_ where
both are shown. Each of the 180 timed builds was served locally and probed after it was built; all
180 passed every stage, so none had to be left out of a median.

| Target   | What was built                                                                              |
| -------- | ------------------------------------------------------------------------------------------- |
| Next.js  | `next@16.5.3`, `next build` (Turbopack), served by `next start`. The baseline.              |
| Upwind   | The same `next build` with `upwind@0.7.0` and `@stayingupwind/adapter@0.7.0`, as published. |
| OpenNext | The same `next build` with `@opennextjs/cloudflare@1.21.2` and `wrangler@4.176.1`.          |
| vinext   | `vinext@1.4.9` with `@vinext/cloudflare@1.5.1` and `vite@8.4.5`. Next.js is not installed.  |

## Summary

This section is written to be quoted. Each statement holds for the two fixtures, the versions and
the machine above, and for nothing wider; the [last section](#what-cannot-be-claimed) says what
that leaves out.

**Function.** On a fixture with a static page, a cookie-dependent page and a dynamic Open Graph
image, all four targets passed every check. Upwind needed no change beyond its two packages and its
build command; OpenNext needed its generated configuration files; vinext passed only with
prerendering and its Static Assets cache switched on, because by default it renders a static page
on the first request rather than at build. No target needed a change to application code.

On a fixture that turns on Cache Components — a prerendered shell holding a `"use cache"` entry,
dynamic parts streamed behind it, and revalidation by tag — Next.js and Upwind passed all four
checks. OpenNext 1.21.2 failed all four with its documented setup (the dynamic parts never reach
the document); with one undocumented Next.js setting it passed three and still failed to revalidate
the prerendered shell by tag. vinext 1.4.9 passed three and failed the fourth: it has no partial
prerendering, so the shell is rendered for each request rather than by the build. Both projects say
as much themselves — OpenNext in a build warning, vinext in its README.

**Build time.** On the first fixture a clean build took 2.6–3.2 s with plain Next.js, 5.4–5.9 s
with vinext, 10.1–11.1 s with Upwind and 12.4–12.7 s with OpenNext (medians of the two runs).
For Upwind and OpenNext most of that is adapter work after Next.js has finished — about 7–8 s and
9–10 s respectively — and neither adapter caches any of it: a rebuild with nothing changed, or with
one file changed, took about 1 s with Next.js alone and still 8–9 s with Upwind and 10–11 s with
OpenNext. vinext rebuilt in 4.3–5.0 s; it keeps no compile cache between builds.

Upwind finished ahead of OpenNext in all six scenario medians, by 0.9–2.5 s. That gap is about the
size of one step — Wrangler's bundling of OpenNext's output, about 1.7 s, which is counted here
because without it there is no Worker to upload — and about the size of the difference between two
runs of the same target. It is a consistent direction, not a robust margin.

On the Cache Components fixture, where only Next.js and Upwind are timed, a clean build took
3.2–3.4 s against 6.2–6.3 s, and a rebuild about 1.0–1.2 s against 4.2–5.5 s. Upwind's adapter
work there is 2.8–3.7 s, less than half what it is on the first fixture. A follow-up
experiment outside the timed runs traced most of that difference to one audit, which Next.js's
optional `sharp` dependency sets off; without it the first fixture's adapter work is about 3 s too.

**Memory.** Peak resident memory over the whole build's process tree was about 530–555 MiB for
Next.js, 965–1050 MiB for vinext, 1230 MiB for OpenNext and 1320–1365 MiB for Upwind on a clean
build of the first fixture. Unlike time, these moved by under 10% between runs.

**What would be uploaded.** For the first fixture: vinext 3.28 MiB of Worker modules in 137 files
(1.20 MiB gzipped), OpenNext 6.24 MiB in 4 files (1.61 MiB), and Upwind 6.79 MiB in 51 files
(2.07 MiB). Upwind's figure is two things added together: the application's own Function, 4.17 MiB
(1.34 MiB gzipped), and five Workers that ship inside the `upwind` package and are uploaded once per
project, 2.62 MiB (0.74 MiB). The largest single file is 4.74 MiB for OpenNext (its one bundled
`worker.js`), 2.02 MiB for Upwind and 1.31 MiB for vinext (a Wasm module). Static assets are within
483–614 KiB for all four.

## Does each build work?

One clean build of each fixture on each target, served locally and probed, before anything was
timed. The checks are defined in the [README](README.md#what-counts-as-working).

| Fixture `core`        | Next.js | Upwind | OpenNext | vinext |
| --------------------- | ------- | ------ | -------- | ------ |
| Static page           | pass    | pass   | pass     | pass   |
| Cookie-dependent page | pass    | pass   | pass     | pass   |
| Dynamic OG image      | pass    | pass   | pass     | pass   |

| Fixture `cache-components` | Next.js | Upwind | OpenNext | vinext   |
| -------------------------- | ------- | ------ | -------- | -------- |
| Static shell arrives first | pass    | pass   | pass ¹   | **fail** |
| Dynamic content streams    | pass    | pass   | pass ¹   | pass     |
| Cache Components           | pass    | pass   | pass ¹   | pass     |
| Revalidation by tag        | pass    | pass   | **fail** | pass     |

¹ Only with `experimental.maxPostponedStateSize: '25mb'` in `next.config.mjs`, which is not part of
OpenNext's documented setup. Without it all four fail.

The three harness checks — client assets load, the build reflects the source, the page hydrates in
Chromium — passed for all eight applications.

**OpenNext, the documented setup.** Next.js 16.5.3 inflates a partially prerendered page's resume
data with a 500 MiB output limit; `workerd`'s `node:zlib` refuses any limit above 128 MiB; Next.js
catches the error and falls back to a resume that sends no dynamic HTML. The page answers 200 with
its shell and its fallbacks, and the fallbacks are never replaced. Lowering Next.js's own limit to
25 MB brings the inflation limit under what `workerd` accepts.

**OpenNext, revalidating the shell.** With that setting, revalidating the tag of the runtime
`"use cache"` entry replaces it. Revalidating the tag of the entry inside the prerendered shell
does not: the shell was still the old one after 74 requests over 20 s. The request that would
regenerate it is cancelled by `workerd` as hung. The build prints "Cache Components are not fully
supported on Cloudflare yet".

**vinext.** The shell does reach the client first — at 21 ms, with the delayed parts at 414 ms and
1615 ms. What fails is the other half of the check: the shell's cache entry was created about a
second after the server started, not by the build. vinext 1.4.9 records `/` as skipped ("dynamic")
when asked to prerender it, and its README lists partial shells among its known gaps.

Because of these two failures, **neither OpenNext nor vinext is timed on the `cache-components`
fixture**. A build that does not prerender the shell, or that produces a deployment which cannot
revalidate it, is doing less than the builds it would be compared with.

## Build time

Total wall time of the build, median of five, _run 1 / run 2_:

| Fixture `core` | Clean             | Rebuild, nothing changed | Rebuild, one file changed |
| -------------- | ----------------- | ------------------------ | ------------------------- |
| Next.js        | 2.62 s / 3.24 s   | 0.90 s / 1.05 s          | 0.93 s / 0.89 s           |
| Upwind         | 10.10 s / 11.11 s | 8.99 s / 9.07 s          | 9.21 s / 8.13 s           |
| OpenNext       | 12.35 s / 12.66 s | 9.89 s / 10.86 s         | 10.17 s / 10.64 s         |
| vinext         | 5.91 s / 5.40 s   | 4.83 s / 4.32 s          | 4.88 s / 5.00 s           |

| Fixture `cache-components` | Clean           | Rebuild, nothing changed | Rebuild, one file changed |
| -------------------------- | --------------- | ------------------------ | ------------------------- |
| Next.js                    | 3.19 s / 3.35 s | 0.97 s / 1.15 s          | 1.03 s / 1.09 s           |
| Upwind                     | 6.15 s / 6.31 s | 4.22 s / 5.18 s          | 4.98 s / 5.52 s           |

Where the time goes, run 2, fixture `core`, median with the range over five builds:

| Clean build | Framework build    | Adapter work        | Outside both       | Total                 |
| ----------- | ------------------ | ------------------- | ------------------ | --------------------- |
| Next.js     | 2.91 s (2.46–3.15) | none                | 0.30 s (0.24–0.33) | 3.24 s (2.72–3.42)    |
| Upwind      | 2.48 s (2.19–3.03) | 7.84 s (6.34–8.80)  | 0.71 s (0.60–0.88) | 11.11 s (9.42–12.71)  |
| OpenNext    | 2.96 s (2.68–3.24) | 9.70 s (8.83–10.60) | not separable      | 12.66 s (11.51–13.83) |
| vinext      | 5.40 s (5.29–6.55) | none                | not separable      | 5.40 s (5.29–6.55)    |

| Rebuild, nothing changed | Framework build    | Adapter work        | Outside both       | Total                 |
| ------------------------ | ------------------ | ------------------- | ------------------ | --------------------- |
| Next.js                  | 0.78 s (0.59–0.87) | none                | 0.28 s (0.25–0.36) | 1.05 s (0.84–1.23)    |
| Upwind                   | 0.78 s (0.68–0.87) | 7.55 s (6.94–7.74)  | 0.74 s (0.62–0.88) | 9.07 s (8.33–9.48)    |
| OpenNext                 | 0.98 s (0.86–1.13) | 9.78 s (9.57–10.82) | not separable      | 10.86 s (10.43–11.92) |
| vinext                   | 4.32 s (3.95–5.13) | none                | not separable      | 4.32 s (3.95–5.13)    |

How the phases are told apart is in the [README](README.md#what-is-measured). In short: the
framework build is Next.js's own `next-build` trace span; Upwind's adapter work is the span in
which Next.js calls the adapter; OpenNext's is everything else in its build command plus Wrangler's
bundling; vinext is one command with nothing to tell apart.

What these tables support:

1. **Turbopack's cache makes `next build` itself three to four times faster on a rebuild** (2.9 s
   to 0.8 s here), and that saving reaches every target that runs `next build`: the framework phase
   under Upwind and OpenNext drops to the same 0.8–1.0 s.
2. **Neither adapter caches its own work.** Upwind's adapter phase is 7.84 s clean, 7.55 s with
   nothing changed and 6.82 s with one file changed; OpenNext's is 9.70 s, 9.78 s and 9.67 s. So a
   rebuild that costs Next.js about a second costs about nine with either adapter.
3. **More than half of Upwind's adapter work on `core` is one audit, set off by a package the
   application never runs.** The phase is 7–8 s on `core` and 2.8–3.7 s on `cache-components`. The
   difference is `sharp`: an optional dependency of Next.js, with a native addon, that Next.js's
   own trace of the `/og` route lists. A native addon in any route's trace switches on the
   adapter's analysis of native capabilities, for nearly every module and then again for the
   bundled chunk. [The section after the tables](#where-upwinds-adapter-time-goes) has the
   experiment.
4. **OpenNext's adapter work includes a step the others do not have.** `opennextjs-cloudflare build`
   alone took 10.87 s clean and 9.14 s on a rebuild; `wrangler deploy --dry-run`, which bundles what
   it wrote into the Worker a deploy uploads, took about another 1.7 s. Without that step OpenNext's
   and Upwind's totals are not distinguishable in these runs.
5. **vinext's build is one phase and has no warm path beyond skipping a type generation.** Its
   clean build is the fastest of the three Worker targets by about a factor of two, and its rebuild
   is four to six times slower than Next.js's own, because every build transforms every module
   again.
6. **The command wrapper is visible.** Outside Next.js's own span, `next build` spends about 0.3 s
   and `upwind build` about 0.6–0.7 s.

### Where Upwind's adapter time goes

Looked into after the runs, on the same machine and the same installs; none of it is in the timed
results.

A CPU profile of one build of `core` attributes about 4.4 s of the build process's main thread to
the adapter's own JavaScript and 1.3 s to parsing on Rolldown's JavaScript side. The largest entry
is `assertRetainedNativeWorkerCapability` at 2.5 s, with the per-module native analysis
(`transform`, 1.4 s) and its parse (1.1 s) behind it.

That analysis runs only when some route's trace names a `.node` file
(`nativeLoadsPlugin` in `packages/adapter/src/native-loads.ts`). `core` uses no native addon. But
Next.js's trace of the `/og` route lists `sharp` — an optional dependency of Next.js, installed
beside it by default — and with it `sharp-linux-x64.node`. From then on every module that contains
the word `process` is parsed and walked, and the bundled chunk is parsed and audited again.

With `sharp` and `@img` moved out of `node_modules`, and nothing else changed:

|                                   | Adapter phase, three builds | Function size |
| --------------------------------- | --------------------------- | ------------- |
| `core` as measured                | 7.66–8.01 s                 | 4,375,341 B   |
| `core` with `sharp` not installed | 3.10–3.26 s                 | 4,194,485 B   |

That build passed every probe, the OG image included, with a clean build at 5.9 s in total and a
peak of 1155 MiB. So about 4.6 s of Upwind's 7–8 s on this fixture is spent establishing that a
package the Worker never loads is not loaded. The 180,856 bytes are two of `sharp`'s TypeScript
declaration files (`index.d.cts`, `index.d.mts`), which the trace lists and the adapter ships in
the Function as data.

This is one build per configuration times three, not a benchmark, and removing an optional
dependency is a way to see the cost, not a recommendation.

## Memory

Peak resident set size, median of five, _run 1 / run 2_. "Tree" is the largest sum over every
process of the build seen in one 25 ms sample; "largest" is the kernel's high-water mark for the
biggest single process.

| Fixture `core`, clean | Tree            | Largest process |
| --------------------- | --------------- | --------------- |
| Next.js               | 555 / 528 MiB   | 509 / 513 MiB   |
| Upwind                | 1320 / 1364 MiB | 1187 / 1233 MiB |
| OpenNext              | 1228 / 1235 MiB | 1085 / 1085 MiB |
| vinext                | 965 / 1047 MiB  | 934 / 944 MiB   |

On a rebuild Next.js peaks at about 345 MiB and vinext at about 820 MiB; Upwind and OpenNext stay
near 1.2 GiB, because their peak is in the adapter phase, which a rebuild repeats in full. On
`cache-components` Upwind's clean build peaks at 1277 / 1249 MiB against Next.js's 564 / 540 MiB.

Upwind's adapter runs inside the `next build` process, so its peak is one large process. Every
build inherited `NODE_OPTIONS=--max-old-space-size=8192` from the machine, which lets a Node.js
heap grow further before it is collected than the default would.

## What a deploy would upload

Fixture `core`; sizes did not differ between runs by more than a few hundred bytes.

| Target   | Worker, all modules                                   | of which JavaScript | gzip     | Largest single file      | Static assets       |
| -------- | ----------------------------------------------------- | ------------------- | -------- | ------------------------ | ------------------- |
| Next.js  | none                                                  | —                   | —        | 224 KiB (a client chunk) | 560 KiB in 10 files |
| Upwind   | 6.79 MiB in 51 files = 4.17 MiB own + 2.62 MiB shared | 5.04 MiB            | 2.07 MiB | 2.02 MiB `app.cjs`       | 596 KiB in 19 files |
| OpenNext | 6.24 MiB in 4 files                                   | 4.74 MiB            | 1.61 MiB | 4.74 MiB `worker.js`     | 614 KiB in 14 files |
| vinext   | 3.28 MiB in 137 files                                 | 1.53 MiB            | 1.20 MiB | 1.31 MiB `resvg.wasm`    | 483 KiB in 15 files |

- All three Worker targets carry Wasm for `next/og` — resvg alone is 1.31 MiB in each — and that
  is most of the difference between "all modules" and "JavaScript".
- Upwind's "own" part is the application's Function, built by the build that was timed: 4.17 MiB,
  of which 2.42 MiB is JavaScript, 1.34 MiB gzipped. The "shared" part is the edge, cache,
  cache-read, prefetch and agent Workers that `upwind deploy` uploads from its own package the first
  time a project is deployed. They are the same for every application and do not come out of the
  build. They are counted because a deployment does not serve without them, and because OpenNext's
  one Worker and vinext's one Worker contain their routing and caching.
- "Static assets" is everything uploaded that is not Worker code, which for Upwind and OpenNext
  includes the prerendered pages (bucket blobs; the R2 cache seed) and for vinext the prerendered
  responses of its Static Assets cache.
- On `cache-components` Upwind's Worker code is 5.09 MiB (2.47 MiB own, 1.44 MiB gzipped in all).
  The other two built that fixture too, and what they wrote is in `summary.md` for reference
  (OpenNext 4.88 MiB, vinext 1.04 MiB), but those builds failed a functional check and are compared
  with nothing.

## How far two runs differ

The same harness, the same installs, the same machine, about an hour apart
(`node src/compare.ts results/…-run1 results/…-run2`):

| Fixture, scenario, target           | Total, run 1 | Total, run 2 | Change | Peak RSS, run 1 | Peak RSS, run 2 | Change |
| ----------------------------------- | ------------ | ------------ | ------ | --------------- | --------------- | ------ |
| `core`, clean, Next.js              | 2.62 s       | 3.24 s       | +23.8% | 555 MiB         | 528 MiB         | −4.9%  |
| `core`, clean, Upwind               | 10.10 s      | 11.11 s      | +10.0% | 1320 MiB        | 1364 MiB        | +3.4%  |
| `core`, clean, OpenNext             | 12.35 s      | 12.66 s      | +2.5%  | 1228 MiB        | 1235 MiB        | +0.6%  |
| `core`, clean, vinext               | 5.91 s       | 5.40 s       | −8.6%  | 965 MiB         | 1047 MiB        | +8.5%  |
| `core`, cached, Next.js             | 0.90 s       | 1.05 s       | +16.8% | 344 MiB         | 346 MiB         | +0.7%  |
| `core`, cached, Upwind              | 8.99 s       | 9.07 s       | +0.9%  | 1210 MiB        | 1157 MiB        | −4.4%  |
| `core`, cached, OpenNext            | 9.89 s       | 10.86 s      | +9.9%  | 1229 MiB        | 1228 MiB        | −0.0%  |
| `core`, cached, vinext              | 4.83 s       | 4.32 s       | −10.6% | 827 MiB         | 817 MiB         | −1.2%  |
| `core`, edit, Next.js               | 0.93 s       | 0.89 s       | −3.6%  | 363 MiB         | 365 MiB         | +0.6%  |
| `core`, edit, Upwind                | 9.21 s       | 8.13 s       | −11.7% | 1217 MiB        | 1203 MiB        | −1.1%  |
| `core`, edit, OpenNext              | 10.17 s      | 10.64 s      | +4.6%  | 1238 MiB        | 1252 MiB        | +1.2%  |
| `core`, edit, vinext                | 4.88 s       | 5.00 s       | +2.6%  | 827 MiB         | 825 MiB         | −0.3%  |
| `cache-components`, clean, Next.js  | 3.19 s       | 3.35 s       | +4.7%  | 564 MiB         | 540 MiB         | −4.2%  |
| `cache-components`, clean, Upwind   | 6.15 s       | 6.31 s       | +2.7%  | 1277 MiB        | 1249 MiB        | −2.2%  |
| `cache-components`, cached, Next.js | 0.97 s       | 1.15 s       | +19.1% | 355 MiB         | 374 MiB         | +5.1%  |
| `cache-components`, cached, Upwind  | 4.22 s       | 5.18 s       | +22.6% | 1150 MiB        | 1187 MiB        | +3.2%  |
| `cache-components`, edit, Next.js   | 1.03 s       | 1.09 s       | +5.7%  | 373 MiB         | 372 MiB         | −0.1%  |
| `cache-components`, edit, Upwind    | 4.98 s       | 5.52 s       | +10.8% | 1192 MiB        | 1223 MiB        | +2.6%  |

A median of five moved by up to 24% between two runs, on a virtual machine whose host is shared.
Peak memory moved by under 9%. So a difference in build time between two targets that is smaller
than roughly a quarter should not be read as a difference at all. The orderings this report states
— Next.js, then vinext, then the two adapters — are far outside that; the order of the two adapters
is not.

## A third run: Upwind from this repository

The first two runs measured `upwind@0.7.0` as published. Four of their findings were then acted on
in this repository: the native audit that `sharp` sets off, the work the adapter repeats on every
rebuild, the five shared Workers shipped as written, and the three seconds a revalidated shell took
to show. A third run, on 2026-12-23, measured the result. Its Upwind is not a release: it is the
four packages packed from commit `e90819d` (`node src/pack-workspace.ts`, then
`node src/prepare.ts --upwind-tarballs`). The other three targets are the same installs as before,
rerun as they were, so that the day's drift can be read off them.

All 90 timed builds passed every stage, and Upwind passed the same checks on both fixtures as it
did before.

**Build time.** Medians of five; adapter work is the `adapter-handle-build-complete` span.

| Fixture, scenario          | Adapter, 0.7.0 | Adapter, this repository | Total, 0.7.0 | Total, this repository | Next.js alone, run 2 / run 3 |
| -------------------------- | -------------- | ------------------------ | ------------ | ---------------------- | ---------------------------- |
| `core`, clean              | 7.84 s         | 1.91 s                   | 11.11 s      | 5.21 s                 | 3.24 s / 3.03 s              |
| `core`, cached             | 7.55 s         | 1.61 s                   | 9.07 s       | 3.21 s                 | 1.05 s / 1.06 s              |
| `core`, edit               | 6.82 s         | 1.77 s                   | 8.13 s       | 3.29 s                 | 0.89 s / 1.17 s              |
| `cache-components`, clean  | 3.26 s         | 2.16 s                   | 6.31 s       | 6.12 s                 | 3.35 s / 3.69 s              |
| `cache-components`, cached | 3.44 s         | 1.86 s                   | 5.18 s       | 3.58 s                 | 1.15 s / 1.29 s              |
| `cache-components`, edit   | 3.68 s         | 1.87 s                   | 5.52 s       | 3.79 s                 | 1.09 s / 1.22 s              |

On `core` the adapter's work fell to about a quarter and the whole build to less than half. On
`cache-components` the adapter's work fell by a third to a half. The clean total there barely moved
(6.31 s to 6.12 s) although its adapter span fell by 1.1 s: the framework part of that build
measured 3.18 s in this run against 2.76 s in the last, on a day when plain Next.js measured 10%
slower on the same fixture. That row is inside the noise; the others are far outside it.

In this run a clean build of `core` took 3.03 s with plain Next.js, 5.21 s with Upwind, 5.92 s with
vinext and 13.75 s with OpenNext, and a rebuild with one file changed 1.17 s, 3.29 s, 5.04 s and
11.81 s. On the clean build Upwind and vinext are closer than the quarter this report asks for
before it reads a difference; on the rebuilds they are not.

**Memory.** Peak resident memory of a clean build of `core` went from 1364 MiB to 1012 MiB, and of
`cache-components` from 1249 MiB to 1020 MiB. Parsing fewer megabytes is the likely reason; it was
not measured on its own.

**What would be uploaded.** The application's Function is unchanged, byte for byte in its code:
4.17 MiB (1.34 MiB gzipped) for `core`. The five shared Workers went from 2.62 MiB (743.3 KiB
gzipped) to 1.44 MiB (376.4 KiB), minified with every name kept. Together, `core` would upload
5.61 MiB (1.71 MiB gzipped) where it uploaded 6.79 MiB (2.07 MiB).

**Revalidation by tag.** After `revalidateTag(tag, 'max')` in a route handler, the probe asks for
the page every 250 ms and records when the `"use cache"` entry in the prerendered shell is new.
Fifteen measurements per run:

|                         | Shell entry new after | On request |
| ----------------------- | --------------------- | ---------- |
| Next.js, all three runs | 0.27–0.30 s           | 2nd        |
| Upwind 0.7.0, run 2     | 3.16–3.44 s           | 13th–14th  |
| Upwind, this repository | 1.33–1.40 s           | 6th        |

The edge is now told of a windowed invalidation on the response of the request that made it,
where it used to hear of it from its own poll two seconds later. What is left is the 0.8 s the
edge waits before it first reads what a regeneration published, which was left as it is: read
sooner, it would read for nothing on every regeneration of a deployed page.

**What was changed** is in the commits this run was packed from:

1. A module is parsed for native loads only where its text carries a mark of one, the bundled
   chunk only where its text does not already answer, and a chunk with no native binary in any
   trace not at all. This is the audit described [above](#where-upwinds-adapter-time-goes).
2. A module is parsed for uses of the loader the bundler could not follow only where its text
   holds a `require` or an `import(` that is not one of the plain shapes.
3. The two answers that depend on nothing but the text they are given (how a module of Next.js's
   or React's is renamed, and whether the pinned mangler can be trusted with the runtime's bundle)
   are kept under `.next/cache/upwind` from one build to the next.
4. The five shared Workers are shipped minified.
5. A Function's response names the tags its request invalidated with a window.
6. `upwind preview` holds a request that arrives before the build is deployed to the stack,
   instead of answering `404` and then remembering that answer for ten seconds.

**What was looked at and not done.**

- The Function's bundle itself is not cached between builds. It is the largest part of what is
  left (2.1 s of the adapter's 2.5 s in one instrumented build, on a busy machine), and with
  nothing changed it comes out byte for byte the same, so a cache would hit. But the bundle is
  built from files read by more than a dozen plugins and the patches they apply, and an answer
  kept from the build before is right only if every one of those files is known and unchanged.
  The adapter cannot say today which they are, and a cache that guessed would sooner or later ship
  an old Function as a new one.
- `sharp`'s two declaration files (180,856 bytes) are still shipped in the `core` Function. The
  adapter ships a traced declaration on purpose, for an application that runs TypeScript in its
  Function, and nothing in a trace tells a declaration listed because a package's directory was
  traced from one the application reads.

**What this run does not show.** Everything in the next section applies to it as well. Beyond
that: it measures a commit, not a release; it was made on another day than the run it is set
against, and the unchanged targets moved by between −7% and +31% between the two (`core`, edit,
Next.js: 0.89 s to 1.17 s), so a difference of that size here is not the change; and the builds
where the kept answers apply are the ones that keep `.next/cache`, which a clean build, as this
benchmark defines it, does not.

## What cannot be claimed

From these results, nobody can honestly say any of the following.

**About what was not measured at all**

1. Anything about a deployment. Nothing was deployed. Cold starts, request latency, time to first
   byte, behaviour across regions or isolates, and the consistency of real KV, R2, D1 or Durable
   Objects are all outside this. Every server was local, and every Worker ran in one local
   `workerd`.
2. Anything about how fast a deployed application answers. The probes check that a feature works.
   The times they record (a shell at 23 ms, a part at 427 ms) are evidence that streaming happened
   on this machine, not a measurement of speed.
3. Anything about install time, dependency weight, cost, or how pleasant a tool is to use.
4. That any of these builds fits, or does not fit, a Cloudflare size limit. The limits apply to
   each Worker as Cloudflare measures it; these are sums of files gzipped one at a time, and
   Upwind's is a sum over six Workers.

**About how far the numbers reach**

5. That the build times hold for a real application. The fixtures have three and two routes. Most
   of what was timed is fixed cost. How any target scales with routes, modules or dependencies was
   not measured. The one large difference between the two fixtures — Upwind's adapter work — came
   from a single optional dependency rather than from size, which shows how little two fixtures can
   say about a third.
6. That "Upwind is N% faster than OpenNext", for any N. Upwind's median was lower in six of six
   scenarios, by a margin the size of the run-to-run variation and of one Wrangler step. With that
   step left out the two cannot be told apart.
7. That a difference in build time under about 25% between any two targets is real. See
   [above](#how-far-two-runs-differ). There are five builds per case, medians and ranges, and no
   test of significance.
8. That the results hold on another machine, operating system, CPU count or Node.js version, or
   with Webpack instead of Turbopack. One machine was used: a 4-CPU virtual machine.
9. That the results hold for other versions. All four projects are moving. OpenNext's build points
   at an open pull request for Cache Components; vinext lists them as work in progress; Upwind is
   before 1.0.

**About the Cache Components fixture**

10. That OpenNext or vinext is faster or slower than anything on that fixture. They were not timed
    there.
11. That OpenNext or vinext "does not support Cache Components". Each passes three of the four
    checks (OpenNext with an undocumented setting). What failed is specific: OpenNext could not
    revalidate a prerendered shell by tag; vinext did not prerender the shell.
12. That vinext's and OpenNext's passing checks would hold in production. vinext's in-memory data
    cache passes locally because local `workerd` is a single isolate; the KV adapter was used
    instead for that reason, but real KV is eventually consistent and was not exercised.
13. That Upwind's Cache Components support is complete. Four behaviours were checked on one page.
    Partial prefetching, `updateTag`, `revalidatePath`, time-based revalidation, nested caches and
    cache behaviour across isolates were not.

**About fairness between the targets**

14. That the four did identical work. vinext's `core` build is a non-default configuration; its
    default builds less and fails the static-page check. OpenNext forces Next.js's standalone
    output, and naming an adapter changes which files Next.js writes, so "framework build" is not
    byte-for-byte the same work under each target. Plain JavaScript fixtures keep `tsc` out of all
    four; a TypeScript project would add type checking to the three that run `next build` and not
    to vinext.
15. That the baseline is an alternative to the other three. Next.js here builds a Node.js server;
    the others build for Workers. "Total vs Next.js" is what a Workers build costs on top of
    `next build`, not a ranking of hosts.
16. That the other tools were configured as their authors would configure them. This benchmark
    lives in Upwind's repository and was written by reading each project's shipped documentation
    and source. OpenNext's and vinext's setups follow what their own generators write; a
    maintainer of either may know a better one.
17. That the Upwind measured is what `upwind deploy` uploads. It is the bundle `upwind build`
    writes and `upwind preview` serves. The build inside `upwind deploy` leaves prefetch segments
    out of the Function and is slightly smaller; it was not timed or weighed.

**About the measurements themselves**

18. That the adapter phase is measured through a stable interface. It is read from
    `.next/trace-build`, an internal of Next.js 16. The adapter's import and its `modifyConfig`
    (about 0.1 s) fall in the framework phase; Next.js's own bookkeeping around the adapter call
    (a few tens of milliseconds) falls in the adapter phase.
19. That OpenNext's adapter work is purely OpenNext's. It includes `npm` and Next.js's CLI
    starting up, which cannot be separated, and Wrangler's bundling, which is another project's
    code.
20. That peak RSS is what a build needs. It is a sum of resident set sizes sampled every 25 ms,
    which counts shared pages once per process, on builds given an 8 GiB heap ceiling. It is not a
    minimum memory requirement and not what a memory-limited container would report.
21. That deploy-time work is included. Filling OpenNext's R2 and D1, staging Upwind's blobs, and
    uploading anything are not in any total.

## Observed along the way

Not measurements, and not part of any number above.

- **`upwind preview` answers 404 for about ten seconds if it is asked too early.** Its port opens
  roughly 0.3 s before it prints that it is serving. A request in that window gets a 404 ("answered
  with no deployment"), and so does every request for about ten seconds afterwards, although the
  deployment is in place by then. Waiting for the line gives a 200 at 1.6 s. The harness now waits
  for it; run 1 predates that and spent those ten seconds in every Upwind verification, which
  affected no build time. The cause, from reading the code: the preview starts listening
  (`packages/local/src/stack.ts`) before it publishes its deployment's pointer, and the edge
  remembers that a pointer was absent for ten seconds (`POINTER_TTL_SECONDS` in
  `packages/edge/src/memory/caches.ts`). `upwind deploy` gives the edge its pointer as a binding
  and does not take this path.
- **After `revalidateTag`, Upwind's prerendered shell took longer to change than its runtime entry.**
  Polling every 250 ms, the runtime entry was new on the 2nd request (about 0.3 s) for both Next.js
  and Upwind. The shell was new on the 2nd request for Next.js and on the 13th or 14th (3.2–3.5 s)
  for Upwind, in every one of 30 runs. Locally, on one instance; it says nothing about a
  deployment. Reading the code suggests two waits in series rather than a slow regeneration: the
  edge asks the cache's authority about invalidations only when its copy is two seconds old
  (`POLLED_FRESH_MS` in `packages/edge/src/cache/scope-signal.ts`), and a `revalidateTag` with a
  profile is not reported to it on the response the way an immediate expiry is; then it first
  looks for the regenerated shell 0.8 s after asking for it (`FOLLOW_FIRST_MS` in
  `generation-current.ts`). That reading was not confirmed by instrumenting the edge.
- **Upwind's five shared Workers ship unminified.** `edge.mjs`, `cache.mjs` and the rest are
  2.62 MiB as published, comments included. Run through esbuild's minifier they are 0.96 MiB
  (0.30 MiB gzipped instead of 0.74 MiB). The application's own Function is already minified.
- **`opennextjs-cloudflare build` and `wrangler deploy --dry-run` each left processes running when
  they exited**, in every run. The harness ends whatever a build leaves behind before it starts the
  next thing.
- **Tools reach for the network when not asked to.** `next build` checks the npm registry for a
  newer Next.js; Wrangler checks for a newer Wrangler; Miniflare asks `workers.cloudflare.com` for
  a `request.cf` object unless told not to; `upwind` reports anonymous telemetry unless told not
  to. The harness turns off what has a switch. All four targets build and serve with no network.
