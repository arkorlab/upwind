# Upwind, OpenNext and vinext: what each build takes, and what it gives

**English** · [日本語](REPORT.ja.md)

The same two Next.js apps, built for Cloudflare Workers with Upwind 0.9.0, OpenNext 1.21.2 and vinext
1.4.9, beside a plain `next build`. Measured on 2026-12-27. We make Upwind.

- **Each serves the small app `core` as Next.js does.** On an app with Cache Components, all three send the
  shell first, stream the rest and reuse a `"use cache"` entry. OpenNext does not replace a prerendered page
  when its tag is revalidated, and vinext renders the shell on the first request, not in the build.
- **For the small app, with its static page prerendered by all three, Upwind's build took 4.3 s,** vinext's
  6.5 s and OpenNext's 14.1 s. The gap is smaller for larger apps.
- **vinext does not prerender unless told to, and is then faster than Upwind for some apps:** 4.6 s against
  6.4 s for one with 510 static pages.
- **Upwind's build needs the least memory of the three:** 874 MiB at its peak, against 1,059 MiB with
  vinext and 1,264 MiB with OpenNext.
- **vinext uploads the least:** 3.28 MiB of Worker modules. Upwind's are 5.66 MiB, and OpenNext's
  6.28 MiB, or 4.30 MiB when Wrangler is told to minify them.

This report replaces the one of 2026-12-26, which said that Upwind alone passed every check of Cache
Components. [What was wrong with it](#what-the-report-of-2026-12-26-got-wrong) is below.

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

Every number is a median of ten builds, on one machine: Ubuntu 24.04, x64, 4 logical CPUs, 15.7 GiB
of memory, Node.js 24.24.0, pnpm 12.18.0. Each of the 180 timed builds was then served on that machine
and probed, and all 180 passed. The [summary](results/2026-12-27-linux-x64-node24-0.9.0/summary.md)
has every table with its ranges, and
[`results.json`](results/2026-12-27-linux-x64-node24-0.9.0/results.json) every build and probe. It is a
virtual machine that did a little other work now and then: some package installs in the first minutes, and a
few tests later.

## Does each build work?

One clean build of each app on each target, served locally and probed before anything was timed. The
[README](README.md#what-counts-as-working) defines each check.

| `core`                | Next.js | Upwind | OpenNext | vinext |
| --------------------- | ------- | ------ | -------- | ------ |
| Static page           | pass    | pass   | pass     | pass   |
| Cookie-dependent page | pass    | pass   | pass     | pass   |
| Dynamic OG image      | pass    | pass   | pass     | pass   |

| `cache-components`                                    | Next.js | Upwind | OpenNext | vinext   |
| ----------------------------------------------------- | ------- | ------ | -------- | -------- |
| The static shell is sent before dynamic content       | pass    | pass   | pass ¹   | pass     |
| The static shell is made by the build                 | pass    | pass   | pass     | **no** ² |
| Dynamic content streams                               | pass    | pass   | pass ¹   | pass     |
| A `"use cache"` entry is reused                       | pass    | pass   | pass ¹   | pass     |
| Revalidating a tag replaces data read at request time | pass    | pass   | pass ¹   | pass     |
| Revalidating a tag replaces the prerendered shell     | pass    | pass   | **no** ³ | pass     |

¹ With `experimental.maxPostponedStateSize: '25mb'` in `next.config.mjs`, which is not part of
OpenNext's documented setup. Without it, Next.js asks `node:zlib` to inflate the page's resume data
with a 500 MiB limit, `workerd` refuses any above 128 MiB, and nothing dynamic follows the shell in the
document. A browser then renders the rest by itself, after a hydration error.

² vinext has no partial prerendering yet, and its README lists partial shells among its known gaps. The Worker
renders the shell on the first request and reuses what is cached in it. No setting we tried changes this.

³ OpenNext still served the old shell after 20 s of requests. The request that would make the new one hangs in
`workerd`. A build of OpenNext's open pull request
[1318](https://github.com/opennextjs/opennextjs-cloudflare/pull/1318) replaced it every time. The build itself
prints that Cache Components are not fully supported on Cloudflare yet.

Six passes are six behaviours of one small app, and not all of Cache Components.

A build that does less is not a faster build of the same app, so **neither is timed on
`cache-components`**.

## Build time

Total wall time, median and range of ten. OpenNext's includes `wrangler deploy --dry-run`, about 2 s, which
makes the bundle a deploy uploads; the other two have made theirs by the end of the build.

| `core`   | Clean                 | Rebuild, nothing changed | Rebuild, one file changed |
| -------- | --------------------- | ------------------------ | ------------------------- |
| Next.js  | 3.01 s (2.76–3.48)    | 1.09 s (1.03–1.23)       | 1.05 s (1.02–1.64)        |
| Upwind   | 4.27 s (4.05–5.35)    | 2.55 s (2.39–2.81)       | 2.61 s (2.37–3.18)        |
| vinext   | 6.49 s (6.06–7.35)    | 4.80 s (4.53–5.95)       | 4.97 s (4.64–5.99)        |
| OpenNext | 14.06 s (12.93–15.38) | 12.20 s (11.39–13.87)    | 12.15 s (11.86–14.85)     |

| `cache-components` | Clean              | Rebuild, nothing changed | Rebuild, one file changed |
| ------------------ | ------------------ | ------------------------ | ------------------------- |
| Next.js            | 3.45 s (3.07–3.88) | 1.21 s (1.15–1.48)       | 1.31 s (1.13–1.38)        |
| Upwind             | 4.64 s (4.33–5.17) | 2.76 s (2.55–3.45)       | 2.80 s (2.50–3.42)        |

- **Upwind adds 1.2 to 1.6 s to `next build`,** whatever changed. Its adapter runs inside that build.
- **OpenNext adds about eleven seconds,** on a rebuild as on a clean build: it converts the finished
  build each time, and Wrangler then makes the Worker a deploy uploads.
- **vinext runs one `vite build`** in place of `next build`. It does not check types, and `next build` does;
  this app is in JavaScript, so there are none to check.

The run of 2026-12-26 was on a faster machine: 2.9 s, 4.4 s and 9.1 s for the clean build. The proportions are
the same, 1.5 times Upwind's for vinext and 3.2 to 3.3 times for OpenNext.

### Larger apps

Five clean builds each of apps that a script generates, on the machine of 2026-12-27, each as a multiple of
Upwind's time in the same rounds. The seconds, and `core` again, are in
[`builds.csv`](../compatibility-audit/results/build-phases/builds.csv).

| App                                                    | Upwind | vinext, prerendering | vinext, as it is by default | OpenNext |
| ------------------------------------------------------ | -----: | -------------------: | --------------------------: | -------: |
| `core`                                                 |  3.8 s |                 1.5× |                        1.4× |     3.2× |
| `core`, in TypeScript                                  |  5.6 s |                 1.1× |                             |     2.7× |
| Many routes: 100 pages, 20 handlers, 30 client modules |  6.3 s |                 1.1× |                        0.9× |     2.5× |
| 50 pages rendered on request                           |  5.0 s |                 1.2× |                        1.0× |     2.9× |
| 510 static pages                                       |  6.4 s |                 1.2× |                    **0.7×** |     2.3× |

By default vinext prerenders nothing, and a static page is rendered when it is first asked for. That is a
shorter build of an app that does less ahead of time, so it is beside the others and not among them.

## Memory

Peak resident memory of the build's process tree, median of ten, MiB:

| App, scenario             | Next.js | Upwind | OpenNext | vinext |
| ------------------------- | ------- | ------ | -------- | ------ |
| `core`, clean             | 564     | 874    | 1,264    | 1,059  |
| `core`, one file changed  | 373     | 774    | 1,266    | 856    |
| `cache-components`, clean | 571     | 882    |          |        |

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
  [listed with its reason](results/2026-12-27-linux-x64-node24-0.9.0/summary.md#what-each-target-needed).
  If you maintain one of them and know a better setup, [tell us](https://github.com/arkorlab/upwind/issues/new).

## What the report of 2026-12-26 got wrong

[An audit](../compatibility-audit) went through that report as the makers of the other two tools might. The
measurements reproduce. What it said of them did not hold:

- **It asked two questions as one, twice.** vinext failed "Static shell arrives first", though its shell does
  arrive first: what it does not do is make the shell in the build. OpenNext failed "Revalidation by tag",
  though it revalidates what a page reads at request time. The checks are six now, one question each.
- **It said that Upwind has the shortest build,** from one small app, with an option of vinext's turned on that
  is off by default. It did not say so.

[`results/2026-12-26-linux-x64-node24-0.9.0`](results/2026-12-26-linux-x64-node24-0.9.0) is as it was measured.

## Earlier runs

[`results/`](results) also holds two runs of 2026-12-23, with Upwind 0.7.0 as published and with the
change that 0.8.0 released, [#801](https://github.com/arkorlab/upwind/pull/801). On that day's machine
the change took a clean build of `core` from 12.1 s to 5.2 s.
