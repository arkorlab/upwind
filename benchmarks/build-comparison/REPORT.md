# What the build comparison says, and what it does not

**English** · [日本語](REPORT.ja.md)

Measured on 2026-12-23, on one machine: Ubuntu 24.04, x64, 4 logical CPUs (a virtual machine), 15.7
GiB of memory, Node.js 24.22.3, pnpm 12.18.0. Two complete runs, five rounds each:

- [`…-release`](results/2026-12-23-linux-x64-node24-release/summary.md) has Upwind 0.7.0 as
  published.
- [`…-pr801`](results/2026-12-23-linux-x64-node24-pr801/summary.md) has Upwind packed from
  [#801](https://github.com/arkorlab/upwind/pull/801) at `76eed86`, which acts on what earlier runs
  of this benchmark found. It is a commit, not a release. The other three targets are the same
  installs in both, so what moved between the runs without being changed can be read off them.

Every number is a median of five builds. Each of the 180 timed builds was served locally and probed
after it was built, and all 180 passed every stage.

| Target   | What was built                                                                             |
| -------- | ------------------------------------------------------------------------------------------ |
| Next.js  | `next@16.5.3`, `next build` (Turbopack), served by `next start`. The baseline.             |
| Upwind   | The same `next build`, with `upwind` and `@stayingupwind/adapter`.                         |
| OpenNext | The same `next build` with `@opennextjs/cloudflare@1.21.2` and `wrangler@4.176.1`.         |
| vinext   | `vinext@1.4.9` with `@vinext/cloudflare@1.5.1` and `vite@8.4.5`. Next.js is not installed. |

## Summary

This section is written to be quoted. Each statement holds for the two fixtures, the versions and
the machine above, and for nothing wider; the [last list](#what-cannot-be-claimed) says what that
leaves out.

**Function.** On a fixture with a static page, a cookie-dependent page and a dynamic Open Graph
image, all four targets passed every check, and none needed a change to application code. On a
fixture that turns on Cache Components, Next.js and Upwind passed all four checks. OpenNext passed
three, with one undocumented Next.js setting, and failed to revalidate the prerendered shell by tag.
vinext passed three and failed the fourth, because it renders the shell for each request rather than
in the build. Both projects say as much themselves.

**Build time, published releases.** A clean build of the first fixture took 3.3 s with plain
Next.js, 6.7 s with vinext, 12.1 s with Upwind 0.7.0 and 14.5 s with OpenNext. After one file
changed the same builds took 1.2 s, 5.5 s, 11.0 s and 12.9 s. Neither adapter's own work gets
shorter on a rebuild, so what a rebuild saves is what Next.js saves.

**Build time, with #801.** Upwind's own work on that fixture fell from 8.8 s to 1.9 s on a clean
build and from 9.3 s to 1.8 s after one file changed; the whole builds took 5.2 s and 3.6 s. On the
Cache Components fixture it fell from 3.9 s to 2.1 s and from 4.1 s to 1.8 s.

**Memory.** Peak resident memory of a clean build of the first fixture was 562 MiB for Next.js, 1034
MiB for vinext, 1265 MiB for OpenNext and 1259 MiB for Upwind 0.7.0, 1033 MiB with #801.

**What would be uploaded.** For the first fixture: vinext 3.28 MiB of Worker modules, OpenNext 6.28
MiB, and Upwind 6.83 MiB, or 5.65 MiB with #801. OpenNext's is not minified, which is Wrangler's
default; minified it is 4.30 MiB, less than either Upwind. Upwind's is two things added together:
the application's own Function and five Workers that ship in the `upwind` package, the same for
every application.

## Does each build work?

One clean build of each fixture on each target, served locally and probed before anything was timed.
The checks are defined in the [README](README.md#what-counts-as-working). Both runs agree.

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
OpenNext's documented setup. Without it Next.js asks `node:zlib` to inflate the page's resume data
with a 500 MiB limit, `workerd` refuses any above 128 MiB, and the dynamic parts never reach the
document: built that way beside these runs, it failed all four.

- **OpenNext** never replaced the prerendered shell after its tag was revalidated: it was still the
  old one after 20 s of requests. Its build prints that Cache Components are not fully supported on
  Cloudflare yet.
- **vinext** created the shell's cache entry about a second after its server started, not in the
  build. Its README lists partial shells among its known gaps.

So **neither is timed on `cache-components`**. A build that does not prerender the shell, or cannot
revalidate it, does less than the builds it would be compared with.

## Build time

Total wall time, median and range of five. "Upwind 0.7.0" and the other three targets are from the
first run, "Upwind #801" from the second.

| Fixture `core` | Clean                 | Rebuild, nothing changed | Rebuild, one file changed |
| -------------- | --------------------- | ------------------------ | ------------------------- |
| Next.js        | 3.27 s (2.87–3.71)    | 1.33 s (1.10–1.43)       | 1.21 s (1.15–1.46)        |
| vinext         | 6.66 s (5.77–7.56)    | 5.37 s (4.62–6.11)       | 5.48 s (4.87–6.97)        |
| Upwind #801    | 5.24 s (4.83–5.50)    | 3.53 s (3.26–3.61)       | 3.57 s (3.16–3.82)        |
| Upwind 0.7.0   | 12.14 s (10.70–14.25) | 10.61 s (9.41–12.64)     | 11.04 s (9.52–12.81)      |
| OpenNext       | 14.47 s (13.24–17.34) | 13.37 s (11.42–14.83)    | 12.88 s (11.76–15.71)     |

| Fixture `cache-components` | Clean              | Rebuild, nothing changed | Rebuild, one file changed |
| -------------------------- | ------------------ | ------------------------ | ------------------------- |
| Next.js                    | 3.55 s (3.45–4.46) | 1.49 s (1.25–1.51)       | 1.40 s (1.15–1.49)        |
| Upwind #801                | 5.87 s (5.72–6.66) | 3.79 s (3.28–4.22)       | 3.78 s (3.43–3.93)        |
| Upwind 0.7.0               | 7.93 s (6.88–8.87) | 5.97 s (5.12–6.17)       | 6.14 s (4.96–6.53)        |

**vinext's clean builds were not quite clean.** Vite has Node.js keep Vite's own compiled code in the
system's temporary directory, and when these runs were made the harness left it there. Timed
afterwards, six builds each way and alternating, a clean build took 6.30 s with it (6.14–7.00) and
6.60 s without (6.27–7.04). The numbers above are as they were measured; the harness deletes it now.
The other three leave nothing there that makes a later build faster.

What each adapter adds, as far as it can be told apart from Next.js's own work:

| Adapter work              | Clean                 | Rebuild, nothing changed | Rebuild, one file changed |
| ------------------------- | --------------------- | ------------------------ | ------------------------- |
| `core`, Upwind 0.7.0      | 8.77 s (7.73–10.24)   | 8.83 s (7.87–10.58)      | 9.31 s (7.98–10.62)       |
| `core`, Upwind #801       | 1.93 s (1.78–2.08)    | 1.73 s (1.57–1.83)       | 1.76 s (1.56–1.92)        |
| `core`, OpenNext          | 11.19 s (10.37–13.55) | 12.03 s (10.40–13.48)    | 11.72 s (10.66–14.41)     |
| `cache-components`, 0.7.0 | 3.91 s (3.48–4.35)    | 3.94 s (3.44–4.16)       | 4.13 s (3.37–4.33)        |
| `cache-components`, #801  | 2.15 s (2.07–2.39)    | 1.89 s (1.64–2.08)       | 1.84 s (1.75–1.97)        |

How the phases are told apart is in the [README](README.md#what-is-measured). The two adapters'
figures are not cut alike, so compare the totals and not these. Upwind's is timed inside
`next build` and leaves out the command around it starting up, about 0.75 s of its totals. OpenNext's
is everything outside `next build`, its own start-up with it, and `wrangler deploy --dry-run`: 1.9 s
of the clean build, because without it there is no Worker to upload.

What these tables support:

1. **Turbopack's cache makes `next build` itself about three times faster on a rebuild** (2.9 s to
   0.9 s), under every target that runs it.
2. **In the published releases that saving is most of what a rebuild gains.** Upwind 0.7.0's adapter
   and OpenNext's do about as much work with one file changed as from nothing.
3. **vinext's rebuild is four to five times Next.js's.** Next.js's is about three fifths shorter than
   its own clean build. vinext's was shorter than its own as well, by less than this report reads as
   a difference.
4. **#801 takes most of Upwind's adapter work away on `core`,** where 0.7.0 parsed nearly every
   module to learn that `sharp` is never loaded: Next.js lists that package, with its native binary,
   in the trace of any route that uses `next/og`. It takes about half away on `cache-components`,
   which has no such route.

## Memory

Peak resident set size of the build's process tree, median of five, MiB:

| Fixture, scenario         | Next.js | Upwind 0.7.0 | Upwind #801 | OpenNext  | vinext    |
| ------------------------- | ------- | ------------ | ----------- | --------- | --------- |
| `core`, clean             | 562     | 1259         | 1033        | 1265      | 1034      |
| `core`, edit              | 365     | 1267         | 907         | 1276      | 824       |
| `cache-components`, clean | 575     | 1188         | 1031        | not timed | not timed |
| `cache-components`, edit  | 375     | 1215         | 951         | not timed | not timed |

Every build inherited `NODE_OPTIONS=--max-old-space-size=8192` from the machine, which lets a
Node.js heap grow further before it is collected than the default would.

## What a deploy would upload

Fixture `core`. Files are gzipped one at a time and summed.

| Target       | Worker, all modules     | of which JavaScript | gzip     | Largest single file   | Static assets |
| ------------ | ----------------------- | ------------------- | -------- | --------------------- | ------------- |
| Next.js      | none                    | none                | none     | 224 KiB               | 560 KiB       |
| vinext       | 3.28 MiB                | 1.53 MiB            | 1.20 MiB | 1.31 MiB `resvg.wasm` | 483 KiB       |
| OpenNext     | 6.28 MiB                | 4.77 MiB            | 1.61 MiB | 4.77 MiB `worker.js`  | 614 KiB       |
| — minified   | 4.30 MiB                | 2.79 MiB            | 1.44 MiB | 2.79 MiB `worker.js`  | 614 KiB       |
| Upwind 0.7.0 | 6.83 MiB (4.21 MiB own) | 5.06 MiB            | 2.08 MiB | 2.05 MiB `app.cjs`    | 596 KiB       |
| Upwind #801  | 5.65 MiB (4.21 MiB own) | 3.88 MiB            | 1.72 MiB | 2.05 MiB `app.cjs`    | 596 KiB       |

"Own" is the application's Function, which the timed build makes. The rest is five Workers that ship
in the `upwind` package: 2.62 MiB in 0.7.0 and 1.44 MiB with #801, which minifies them. A deploy
uploads the edge and the agent each time, and the other three only where they changed. They are
counted because a deployment does not serve without them, and because OpenNext's and vinext's one
Worker contains their routing and caching.

**OpenNext's Worker is weighed as it is set up to be uploaded, and that is not minified.** Wrangler
minifies only where it is told to, and the configuration OpenNext's own generator writes does not tell
it. Upwind's Function and vinext's Worker come minified out of their builds. So the second OpenNext
row is the same build through `wrangler deploy --dry-run --minify`, weighed after the runs; served
locally with `"minify": true`, it passes every `core` check. No timed build made it, and the time it
takes was not measured.

## Revalidating a prerendered shell

After `revalidateTag(tag, 'max')` in a route handler, the probe asks for the page every 250 ms and
records when the `"use cache"` entry in the prerendered shell is new. Fifteen measurements per run:

| Target       | New after   | On request |
| ------------ | ----------- | ---------- |
| Next.js      | 0.28–0.29 s | 2nd        |
| Upwind 0.7.0 | 3.16–3.26 s | 13th       |
| Upwind #801  | 1.33–1.36 s | 6th        |

One local instance; it says nothing about a deployment.

## How far two runs differ

The three targets that did not change between the runs, about half an hour apart:

| Total, first / second run   | Clean                | Nothing changed       | One file changed      |
| --------------------------- | -------------------- | --------------------- | --------------------- |
| `core`, Next.js             | 3.27 / 3.18 s (−3%)  | 1.33 / 1.24 s (−7%)   | 1.21 / 1.16 s (−4%)   |
| `core`, vinext              | 6.66 / 6.66 s (0%)   | 5.37 / 5.47 s (+2%)   | 5.48 / 5.56 s (+1%)   |
| `core`, OpenNext            | 14.47 / 14.42 s (0%) | 13.37 / 12.32 s (−8%) | 12.88 / 12.79 s (−1%) |
| `cache-components`, Next.js | 3.55 / 3.43 s (−3%)  | 1.49 / 1.39 s (−7%)   | 1.40 / 1.25 s (−10%)  |

These medians moved by −10% to +2%. Two runs are little to go on, though, and single builds spread
further than their medians: Upwind 0.7.0's clean build of `core` is 12.14 s (10.70–14.25). So this
report does not read a difference in build time under about a quarter as one. The order of Upwind
0.7.0 and OpenNext is such a case. Upwind was ahead in all three `core` medians, by 1.8 to 2.8 s,
which is about what the Wrangler step alone takes.

## What cannot be claimed

From these results, nobody can honestly say any of the following.

**About what was not measured at all**

1. Anything about a deployment: cold starts, latency, regions, real KV, R2, D1 or Durable Objects.
   Every server was local, and every Worker ran in one local `workerd`.
2. Anything about how fast a deployed application answers. The probes check that a feature works;
   the times they record are evidence of that and no measurement of speed.
3. Anything about install time, dependency weight, cost, or how pleasant a tool is to use.
4. That any of these builds fits, or does not fit, a Cloudflare size limit. These are sums of files
   gzipped one at a time, and Upwind's is a sum over six Workers.
5. That Upwind's Worker code is smaller than OpenNext's. With #801 it is smaller than what OpenNext
   uploads by default, and larger than the same thing minified.

**About how far the numbers reach**

6. That the build times hold for a real application. The fixtures have three and two routes, and
   most of what was timed is fixed cost. How any target scales was not measured.
7. That "Upwind is N% faster than OpenNext", for any N, from the published releases.
8. That a difference under about 25% between two targets is real. There are five builds per case and
   no test of significance.
9. That the results hold on another machine, operating system, CPU count, Node.js version or package
   manager, or with Webpack instead of Turbopack.
10. That they hold for other versions. All four projects are moving, and Upwind is before 1.0. The
    #801 numbers are of a commit nobody can install from npm.

**About the Cache Components fixture**

11. That OpenNext or vinext is faster or slower than anything on that fixture. They were not timed.
12. That either "does not support Cache Components". Each passes three of the four checks, OpenNext
    with an undocumented setting.
13. That their passing checks would hold in production. vinext keeps its cached data in KV here,
    because its default, the isolate's memory, passes only while local `workerd` is one isolate.
    Real KV is eventually consistent, and was not exercised.
14. That Upwind's support is complete. Four behaviours were checked on one page. Partial
    prefetching, `updateTag`, `revalidatePath`, time-based revalidation and several isolates were
    not.

**About fairness between the targets**

15. That the four did identical work. vinext's `core` build is a non-default configuration, since
    its default fails the static-page check; OpenNext forces standalone output; an adapter changes
    which files Next.js writes. A TypeScript project would add type checking to all but vinext.
16. That the baseline is an alternative to the other three. It builds a Node.js server; the others
    build for Workers.
17. That the other tools were configured as their authors would configure them. This benchmark lives
    in Upwind's repository and follows what each project's own generator writes; a maintainer may
    know a better setup.
18. That the Upwind measured is exactly what `upwind deploy` uploads. That build leaves prefetch
    segments out of the Function and is slightly smaller; it was not timed or weighed.

**About the measurements themselves**

19. That the adapter phase is measured through a stable interface. It is read from
    `.next/trace-build`, an internal of Next.js 16.
20. That OpenNext's adapter work is purely OpenNext's. It includes pnpm and Next.js's CLI starting
    up, and Wrangler's bundling.
21. That peak RSS is what a build needs. It is a sum sampled every 25 ms that counts shared pages
    once per process, on builds given an 8 GiB heap ceiling.
22. That deploy-time work is included. Filling OpenNext's R2 and D1, staging Upwind's blobs, and
    uploading anything are in no total.

## Observed along the way

Not measurements, and not part of any number above.

- **`upwind preview` 0.7.0 answers 404 for about ten seconds if it is asked before it says it is
  serving,** because the edge remembers that there was no deployment. The harness waits for the
  line. #801 holds such a request instead.
- **`opennextjs-cloudflare build` and `wrangler deploy --dry-run` each left processes running when
  they exited.** The harness ends whatever a build leaves behind before it starts the next thing.
- **Tools reach for the network when not asked to:** `next build` and Wrangler check for newer
  releases, Miniflare asks for a `request.cf` object, and `upwind` reports anonymous telemetry. The
  harness turns off what has a switch.
