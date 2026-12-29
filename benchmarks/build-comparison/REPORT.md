# Upwind, OpenNext and vinext: what each build takes, and what it gives

**English** · [日本語](REPORT.ja.md)

The same two Next.js apps, built for Cloudflare Workers with Upwind 0.9.0, OpenNext 1.21.2 and vinext
1.4.9, beside a plain `next build`. Measured on 2026-12-26.

- **On an app with Cache Components, all three sent the shell first and streamed the rest.** OpenNext did
  not replace the prerendered shell by its tag, and vinext does not prerender the shell
  ([checked again on 2026-12-29](#cache-components-checked-again)).
- **Upwind has the shortest build of the three.** A clean build took 2.9 s, against 4.4 s with
  vinext and 9.0 s with OpenNext. After one file changed: 1.7 s, 3.1 s and 7.7 s, in that order.
- **Upwind's build needs the least memory of the three:** 861 MiB at its peak, against 1,069 MiB with
  vinext and 1,253 MiB with OpenNext.
- **vinext uploads the least:** 3.28 MiB of Worker modules. Upwind's are 5.66 MiB, and OpenNext's
  6.28 MiB, or 4.30 MiB when Wrangler is told to minify them.

## What was built

| Target   | What was built                                                                             |
| -------- | ------------------------------------------------------------------------------------------ |
| Next.js  | `next@16.5.3`, `next build` (Turbopack), served by `next start`. The baseline.             |
| Upwind   | The same `next build`, with `upwind@0.9.0` and `@stayingupwind/adapter@0.9.0`.             |
| OpenNext | The same `next build` with `@opennextjs/cloudflare@1.21.2` and `wrangler@4.176.1`.         |
| vinext   | `vinext@1.4.9` with `@vinext/cloudflare@1.5.1` and `vite@8.4.5`. Next.js is not installed. |

Next.js, Upwind, OpenNext and vinext were each at their newest version on npm that day. The two apps are small, and written for Next.js
alone: [`core`](fixtures/core) has a static page, a page that depends on a cookie and a dynamic Open
Graph image; [`cache-components`](fixtures/cache-components) turns on Cache Components. No target
needed a change to application code.

Every number is a median of five builds, on one machine: Ubuntu 24.04, x64, 4 logical CPUs, 15.7 GiB
of memory, Node.js 24.24.0, pnpm 12.18.0. Each of the 90 timed builds was then served on that machine
and probed, and all 90 passed. The [summary](results/2026-12-26-linux-x64-node24-0.9.0/summary.md)
has every table with its ranges, and
[`results.json`](results/2026-12-26-linux-x64-node24-0.9.0/results.json) every build and probe.

## Does each build work?

One clean build of each app on each target, served locally and probed before anything was timed. The
[README](README.md#what-counts-as-working) defines each check.

| `core`                | Next.js | Upwind | OpenNext | vinext |
| --------------------- | ------- | ------ | -------- | ------ |
| Static page           | pass    | pass   | pass     | pass   |
| Cookie-dependent page | pass    | pass   | pass     | pass   |
| Dynamic OG image      | pass    | pass   | pass     | pass   |

| `cache-components`         | Next.js | Upwind | OpenNext | vinext   |
| -------------------------- | ------- | ------ | -------- | -------- |
| Static shell arrives first | pass    | pass   | pass ¹   | **fail** |
| Dynamic content streams    | pass    | pass   | pass ¹   | pass     |
| Cache Components           | pass    | pass   | pass ¹   | pass     |
| Revalidation by tag        | pass    | pass   | **fail** | pass     |

¹ With `experimental.maxPostponedStateSize: '25mb'` in `next.config.mjs`, which is not part of
OpenNext's documented setup. Without it, Next.js asks `node:zlib` to inflate the page's resume data
with a 500 MiB limit, `workerd` refuses any above 128 MiB, and all four checks fail.

- **OpenNext** still served the old shell after 20 s of requests, once its tag was revalidated. Its
  build prints that Cache Components are not fully supported on Cloudflare yet.
- **vinext** renders the shell for each request, not in the build. Its README lists partial shells
  among its known gaps.

A build that does less is not a faster build of the same app, so **neither is timed on
`cache-components`**.

The table for `cache-components` is as it was recorded, and two of its rows ask more than one thing:
[what follows](#cache-components-checked-again) replaces it.

### Cache Components, checked again

> **Corrected on 2026-12-29.** This report opened by saying that Upwind alone passes every check, and that
> vinext fails "Static shell arrives first". That check asked two things: that the shell arrives before
> the delayed parts, and that the build made it. vinext's shell did arrive first, and failed on the second
> alone. We split the checks so that each asks one thing, and measured again.

The same versions as on 2026-12-26, on 2026-12-29
([summary](results/2026-12-29-linux-x64-node24-cache-components/summary.md)):

| `cache-components`                                              | Next.js | Upwind | OpenNext ¹ | vinext |
| --------------------------------------------------------------- | ------- | ------ | ---------- | ------ |
| Shell arrives before the dynamic parts                          | yes     | yes    | yes        | yes    |
| Shell is prerendered by the build                               | yes     | yes    | yes        | **no** |
| Dynamic content streams                                         | yes     | yes    | yes        | yes    |
| `"use cache"` entries are kept                                  | yes     | yes    | yes        | yes    |
| `revalidateTag(tag, 'max')` replaces an entry read on a request | yes     | yes    | yes        | yes    |
| `revalidateTag(tag, { expire: 0 })` does so at once             | yes     | yes    | yes        | yes    |
| `revalidateTag(tag, 'max')` replaces an entry in the shell      | yes     | yes    | **no**     | yes    |
| `revalidateTag(tag, { expire: 0 })` does so at once             | yes     | yes    | **no**     | yes    |

| Arrival in ms, first request probed | Next.js | Upwind | OpenNext ¹ | vinext |
| ----------------------------------- | ------- | ------ | ---------- | ------ |
| Shell                               | 4       | 9      | 10         | 13     |
| Part that waits 400 ms              | 409     | 414    | 414        | 410    |
| Part that waits 1,600 ms            | 1,610   | 1,613  | 1,614      | 1,610  |

- **vinext** makes the shell in the running Worker. Its cached entry is kept in KV, so what a visitor
  loses is the build's prerender, and not the order in which the page arrives. With
  `prerender: { routes: '*' }` too, the build skips this page and the result is the same.
- **OpenNext** hangs in `workerd` when it regenerates the shell, and the runtime cancels the request.
  Marked stale, the old shell was still served after 20 s and 76 requests. Expired, the page answered 500.
- **Upwind** takes longer than the others to replace a stale shell: 1.3 s and 6 page loads, where Next.js
  and vinext took 0.3 s and 2. We have not established why.

**The newest versions of 2026-12-29 give the same table:** Upwind 0.10.0, Wrangler 4.177.0 and Vite 8.4.6,
with Next.js, OpenNext and vinext as above, which were still the newest
([summary](results/2026-12-29-linux-x64-node24-cache-components-newest/summary.md)).

All of it is one page on one machine, served by each tool's local server. It is not a score of Cache
Components, and [not a measurement of a deployment](README.md#what-counts-as-working).

## Build time

Total wall time, median and range of five.

| `core`   | Clean              | Rebuild, nothing changed | Rebuild, one file changed |
| -------- | ------------------ | ------------------------ | ------------------------- |
| Next.js  | 2.04 s (2.01–2.18) | 0.79 s (0.70–0.89)       | 0.72 s (0.68–0.86)        |
| Upwind   | 2.87 s (2.86–2.95) | 1.73 s (1.69–1.77)       | 1.74 s (1.65–1.83)        |
| vinext   | 4.35 s (4.24–4.36) | 3.19 s (3.10–3.20)       | 3.11 s (3.04–3.24)        |
| OpenNext | 9.05 s (9.02–9.18) | 7.71 s (7.42–8.00)       | 7.66 s (7.43–7.88)        |

| `cache-components` | Clean              | Rebuild, nothing changed | Rebuild, one file changed |
| ------------------ | ------------------ | ------------------------ | ------------------------- |
| Next.js            | 2.32 s (2.26–2.54) | 0.87 s (0.86–1.22)       | 0.86 s (0.75–0.94)        |
| Upwind             | 3.16 s (2.99–3.27) | 1.81 s (1.67–1.92)       | 1.75 s (1.69–1.92)        |

- **Upwind adds 0.8 to 1.0 s to `next build`,** whatever changed. Its adapter runs inside that build,
  and takes 0.8 to 0.9 s of it.
- **OpenNext adds about seven seconds,** on a rebuild as on a clean build: it converts the finished
  build each time, and Wrangler then makes the Worker a deploy uploads, which is 1.2 s of the total.
- **vinext runs one `vite build`** in place of `next build`.

## Memory

Peak resident memory of the build's process tree, median of five, MiB:

| App, scenario             | Next.js | Upwind | OpenNext | vinext |
| ------------------------- | ------- | ------ | -------- | ------ |
| `core`, clean             | 574     | 861    | 1,253    | 1,069  |
| `core`, one file changed  | 359     | 755    | 1,249    | 847    |
| `cache-components`, clean | 577     | 897    |          |        |

## What a deploy would upload

The app `core`. Files are gzipped one at a time and summed.

| Target     | Worker modules | of which JavaScript | gzip     | Largest single file   | Static assets |
| ---------- | -------------- | ------------------- | -------- | --------------------- | ------------- |
| vinext     | 3.28 MiB       | 1.53 MiB            | 1.20 MiB | 1.31 MiB `resvg.wasm` | 483 KiB       |
| Upwind     | 5.66 MiB       | 3.89 MiB            | 1.72 MiB | 2.05 MiB `app.cjs`    | 596 KiB       |
| OpenNext   | 6.28 MiB       | 4.77 MiB            | 1.61 MiB | 4.77 MiB `worker.js`  | 614 KiB       |
| — minified | 4.30 MiB       | 2.79 MiB            | 1.44 MiB | 2.79 MiB `worker.js`  | 614 KiB       |

- **Upwind's is six Workers.** 4.22 MiB of it is the app's own. The other 1.44 MiB is the edge, the
  runtime cache and the deploy's agent, which are the same for every app.
- **OpenNext's is not minified,** because the configuration its generator writes does not ask
  Wrangler to. The second row is the same build with `wrangler deploy --dry-run --minify`.

## Reading these numbers

- They are of two small apps on one machine. A larger app, or another machine, gives other times:
  [run it on yours](README.md#run-it).
- They are of builds. Every app was served by the tool's own local server, in `workerd` for the three
  that build for Workers.
- We do not read a difference in build time under a quarter as one. Two complete runs of 2026-12-23,
  half an hour apart, moved the medians of what had not changed by up to 10%.
- Each tool is set up as its own generator writes it, and every addition a check needed is
  [listed with its reason](results/2026-12-26-linux-x64-node24-0.9.0/summary.md#what-each-target-needed).
  If you maintain one of them and know a better setup, [tell us](https://github.com/arkorlab/upwind/issues/new).

## Earlier runs

[`results/`](results) also holds two runs of 2026-12-23, with Upwind 0.7.0 as published and with the
change that 0.8.0 released, [#801](https://github.com/arkorlab/upwind/pull/801). On that day's machine
the change took a clean build of `core` from 12.1 s to 5.2 s.
