# What a very large application takes to build

Measured on 2026-12-26 with this directory's generator, all of it on one machine in one day but for
[Split by default](#split-by-default), to look into a report: a very large application, whose
`next build` succeeded and prerendered 842 pages, and whose build then stopped in the bundling after
it. That step had written one server file of some 419 MiB, or 219 MiB with webpack, and had held
about 23 GiB. Nobody here has that application, or knows which versions built it. **Nothing below
says that it builds now.**

## Summary

- **It reproduces on v0.9.0 and on `main`.** The adapter's memory grows with the application's server
  code, by about 80 MiB for each MiB of code that is all syntax: 1.8 GiB at 13 MiB, 3.4 at 33, 6.0 at
  64 and 10.8 at 126. Past 64 MiB, all of that went into a build that could only end in a refusal.
- **It stops applications that would fit, too.** With a native addon in a route's trace and code that
  names `worker_threads`, an application of 34 MiB runs out of JavaScript heap on both.
- **The cause is one bundle of everything.** Rolldown keeps the syntax tree of every module until the
  bundle is written, and then parses the whole output again to minify it. By itself, on the same
  files, it takes 9.8 GiB of those 10.8. In the second case the adapter parses the output once more, in
  JavaScript.
- **With each of the build's files compiled by itself** (`packages/adapter/src/compiled-files.ts`),
  the adapter takes 1.6 to 1.7 GiB from 33 to 126 MiB, in less than half the time. What takes most
  memory in those builds is then Next.js's own compiler. The application of 34 MiB builds.
- **The number of pages is not the cause.** 842 prerendered pages with little code take the same on
  every version, and little.
- **Built is not deployed.** One Worker takes 64 MiB, uncompressed. In these builds 219 or 419 MiB of
  server code was refused for it, with the names of its largest files. Since then `upwind build` and
  `upwind deploy` split such an application into several Workers: see
  [Split by default](#split-by-default).

## How it was measured

|                  |                                                                                                                                                                |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Machine          | 4 vCPUs (Intel Xeon, 2.10 GHz, a virtual machine), 16,087 MiB of memory, no swap                                                                               |
| System           | Ubuntu 24.04.5, Linux 6.18.44                                                                                                                                  |
| Node.js and pnpm | 26.15.1, and 12.31.0 to install with (`main` was packed by 12.18.0, the repository's). No `NODE_OPTIONS`: V8's heap limit is its own, 2,144 MiB here           |
| Application      | Next.js 16.5.3, React 19.3.1, built by Turbopack where it does not say webpack                                                                                 |
| 0.7.0 to 0.9.0   | `upwind` and `@stayingupwind/adapter` from npm. The `dist` of 0.9.0 is what the tag `v0.9.0` (`fd7aef26`) builds, byte for byte: the tag has no row of its own |
| `main`           | `489fc820`, packed and installed as a project installs it                                                                                                      |
| This change      | The same install, with this change's `dist` of `@stayingupwind/adapter`                                                                                        |
| Safeguards       | A memory cgroup of 14,500 MiB for each build, and a build that held 13,673 MiB ended by the harness. One that was ended so is neither a success nor a failure  |

The versions took turns on the same application, one build at a time, each from nothing. Peak RSS is
the most the build's processes held between them, from a sample each 50 ms. "Of the adapter" is the
most while `onBuildComplete` ran, when the process still holds what Next.js has not given back.
Numbers are medians, with the least and the most of the runs beside them.

| Version     | Bundler   | Routes | Pages | Server JS, MiB | Peak RSS, MiB       | of the adapter, MiB | Adapter, s       | Total, s            | Result                         |
| ----------- | --------- | ------ | ----- | -------------- | ------------------- | ------------------- | ---------------- | ------------------- | ------------------------------ |
| 0.9.0       | Turbopack | 4      | 3     | 1              | 857 (821–868)       | 857 (821–868)       | 1.0 (1.0–1.1)    | 3.8 (3.6–4.4)       | built (5)                      |
| `main`      | Turbopack | 4      | 3     | 1              | 869 (822–878)       | 869 (822–878)       | 1.0 (1.0–1.1)    | 3.9 (3.7–4.2)       | built (5)                      |
| this change | Turbopack | 4      | 3     | 1              | 862 (829–875)       | 862 (829–875)       | 1.0 (0.9–1.1)    | 3.8 (3.6–3.8)       | built (5)                      |
| 0.9.0       | Turbopack | 40     | 20    | 13             | 1862 (1820–1894)    | 1862 (1820–1894)    | 4.1 (3.8–4.8)    | 14.4 (13.4–15.0)    | built (5)                      |
| `main`      | Turbopack | 40     | 20    | 13             | 1856 (1807–1905)    | 1856 (1807–1905)    | 4.1 (4.0–4.3)    | 14.3 (13.7–15.2)    | built (5)                      |
| this change | Turbopack | 40     | 20    | 13             | 1350 (1314–1469)    | 1350 (1314–1379)    | 2.1 (2.0–2.4)    | 11.9 (11.8–12.9)    | built (5)                      |
| 0.7.0       | Turbopack | 100    | 20    | 33             | 5545 (4553–5549)    | 5545 (4553–5549)    | 38.4 (37.5–39.8) | 60.5 (59.5–61.4)    | built (3)                      |
| 0.8.0       | Turbopack | 100    | 20    | 33             | 3648                | 3648                | 8.9              | 29.1                | built (1)                      |
| 0.9.0       | Turbopack | 100    | 20    | 33             | 3484 (3473–3492)    | 3484 (3473–3492)    | 8.7 (8.6–9.3)    | 30.0 (29.3–31.5)    | built (3)                      |
| `main`      | Turbopack | 100    | 20    | 33             | 3480 (3480–3483)    | 3480 (3480–3483)    | 9.2 (8.8–9.7)    | 32.3 (29.3–33.1)    | built (3)                      |
| this change | Turbopack | 100    | 20    | 33             | 1978 (1973–1980)    | 1670 (1638–1682)    | 4.4 (4.2–4.4)    | 25.7 (25.6–27.4)    | built (3)                      |
| 0.7.0       | Turbopack | 100    | 20    | 64             | 8649                | 8649                | 65.2             | 108.8               | ran out of JavaScript heap (1) |
| 0.8.0       | Turbopack | 100    | 20    | 64             | 6306                | 6306                | 16.9             | 53.3                | refused for its size (1)       |
| 0.9.0       | Turbopack | 100    | 20    | 64             | 6195 (6145–6205)    | 6195 (6145–6205)    | 18.0 (16.4–20.8) | 59.6 (59.2–70.5)    | refused for its size (3)       |
| `main`      | Turbopack | 100    | 20    | 64             | 6126 (6109–6138)    | 6126 (6109–6138)    | 16.8 (16.7–17.1) | 58.3 (58.0–63.9)    | refused for its size (3)       |
| this change | Turbopack | 100    | 20    | 64             | 3458 (3407–3474)    | 1656 (1607–1713)    | 7.2 (7.2–7.6)    | 52.2 (49.9–59.6)    | refused for its size (3)       |
| 0.7.0       | Turbopack | 100    | 20    | 126            | 14543               | 14543               | 103.4            | 189.3               | ended by the harness (1)       |
| 0.9.0       | Turbopack | 100    | 20    | 126            | 10716 (10679–10812) | 10716 (10679–10812) | 31.2 (30.7–32.9) | 115.3 (111.2–116.9) | refused for its size (3)       |
| `main`      | Turbopack | 100    | 20    | 126            | 11093 (10697–12102) | 11093 (10697–12102) | 35.5 (30.5–38.0) | 116.5 (114.2–121.4) | refused for its size (3)       |
| this change | Turbopack | 100    | 20    | 126            | 6257 (6187–6287)    | 1766 (1732–2482)    | 13.4 (12.8–14.1) | 96.2 (91.0–100.3)   | refused for its size (3)       |

Those builds end in a refusal past 64 MiB because `upwind build` gave an application one Function
then, and one Worker takes no more. 0.7.0 stopped at 126 MiB because it reached the harness's limit, as
`main` did below: how much more either would have taken is not known.

### Larger applications

One build of each. Next.js's own memory grows with the application too, and this machine has no room
for more than 226 MiB of server code.

| Version     | Bundler   | Routes | Pages | Server JS, MiB | Peak RSS, MiB | of the adapter, MiB | Adapter, s | Total, s | Result                   |
| ----------- | --------- | ------ | ----- | -------------- | ------------- | ------------------- | ---------- | -------- | ------------------------ |
| `main`      | Turbopack | 450    | 20    | 156            | 13848         | 13848               | 16.2       | 109.2    | ended by the harness (1) |
| this change | Turbopack | 450    | 20    | 156            | 7323          | 2220                | 14.2       | 116.4    | refused for its size (1) |
| `main`      | Turbopack | 650    | 20    | 226            | 13892         | 13892               | 12.3       | 139.4    | ended by the harness (1) |
| this change | Turbopack | 650    | 20    | 226            | 10294         | 2668                | 18.6       | 144.4    | refused for its size (1) |

Beyond that, the adapter by itself, on a build of 126 MiB that `src/saved.ts` made larger. Nothing of
Next.js is in the process, so these are lower than a whole build's:

| Server JS, MiB | `main`: peak, time               | This change: peak, time |
| -------------- | -------------------------------- | ----------------------- |
| 151            | 12,232 MiB, 36.2 s               | 1,469 MiB, 16.3 s       |
| 220            | ended by the limit of 14,500 MiB | 2,409 MiB, 23.0 s       |
| 302            | not run                          | 1,808 MiB, 31.9 s       |
| 424            | not run                          | 2,092 MiB, 46.3 s       |
| 563            | not run                          | 2,646 MiB, 60.2 s       |

Every one of these that ended by itself ended in the refusal for its size. The time grows with the
bytes, and not faster than they do.

## Where the memory goes

One build of each version at 126 MiB, with the adapter's functions timed as they ran:

| Part of the build                                    | `main`                                     | This change                                                |
| ---------------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------- |
| `next build`: compiling and prerendering             | 83.5 s, 6,183 MiB                          | 78.8 s, 6,199 MiB                                          |
| Manifests, entrypoints, prerendered pages and traces | 0.1 s                                      | 0.1 s                                                      |
| Finding the chunks that are copies of another        | 0.2 s                                      | 0.2 s                                                      |
| Bundling the runtime, beside the next                | 1.1 s                                      | 0.9 s                                                      |
| **Bundling the application's code**                  | **28.7 s, from 482 to 10,737 MiB**         | **12.5 s, from 471 to 1,808 MiB**, with the next two in it |
| Looking for loads a bundler cannot follow            | 0.5 s, 127 MiB in one go                   | 0.5 s, 330 texts                                           |
| Looking for forbidden modules                        | 0.3 s                                      | 0.4 s                                                      |
| Looking for native loads and Workers                 | under 0.1 s: nothing here asks for a parse | under 0.1 s                                                |
| Hashing and keeping the module                       | 0.1 s                                      | 0.1 s                                                      |
| The audits, which refuse it                          | 0.4 s, reading the module as a string      | under 0.1 s                                                |
| The whole adapter                                    | 30.8 s                                     | 13.2 s                                                     |

Rolldown's bundle is nearly all of the time and the memory, and that memory is not JavaScript's: the
heap never held more than 545 MiB. Of the 10,737 MiB, 6,644 were still the process's as the build
ended.

Rolldown alone, given the same files as entries of one bundle, with none of the adapter's plugins:

| Server JS, MiB | Bundled   | Bundled and minified, as the adapter has it |
| -------------- | --------- | ------------------------------------------- |
| 33             | 2,178 MiB | 2,954 MiB                                   |
| 64             | 3,744 MiB | 5,607 MiB                                   |
| 126            | 6,106 MiB | 10,026 MiB                                  |

Rolldown 1.6.0 takes 4,340 and 5,097 MiB for the last of them, half as much. It grows with the
application all the same.

## What makes it grow

One thing changed at a time. The adapter's peak and time, on `main` and with this change:

| Application                                        | Server JS, MiB | `main`                                          | This change       | Builds |
| -------------------------------------------------- | -------------- | ----------------------------------------------- | ----------------- | ------ |
| 842 pages of 2 KiB, 3 routes                       | 1              | 865 MiB, 1.6 s                                  | 893 MiB, 1.7 s    | 3      |
| 842 pages of 24 KiB, 3 routes                      | 1              | 1,001 MiB, 2.9 s                                | 1,018 MiB, 3.0 s  | 3      |
| 100 routes, all syntax                             | 33             | 3,480 MiB, 9.2 s                                | 1,670 MiB, 4.4 s  | 3      |
| 100 routes, half of the code long strings          | 36             | 2,346 MiB, 5.9 s                                | 1,471 MiB, 3.5 s  | 2      |
| 100 routes, nearly all of it long strings          | 35             | 1,168 MiB, 3.4 s                                | 1,139 MiB, 3.2 s  | 2      |
| 40 routes that share 160 modules, all of them      | 46             | 3,339 MiB, 17.0 s                               | 2,873 MiB, 12.6 s | 1      |
| 100 routes that take 20 each of 400 shared modules | 64             | 6,499 MiB, 15.6 s                               | 1,860 MiB, 6.7 s  | 1      |
| 60 routes, with webpack                            | 34             | 3,710 MiB, 24.2 s                               | 1,632 MiB, 20.3 s | 1      |
| 100 routes, a native addon and `worker_threads`    | 34             | out of JavaScript heap at 5,501 MiB, after 32 s | 1,646 MiB, 4.8 s  | 1      |

And what makes the adapter look at the code it bundled, one thing at a time: 16 routes, 6 MiB of
server code, the adapter alone, one run of each.

| With                               | `main`            | This change    |
| ---------------------------------- | ----------------- | -------------- |
| nothing                            | 1,056 MiB, 2.3 s  | 938 MiB, 1.7 s |
| `next/og`                          | 1,093 MiB, 2.6 s  | 962 MiB, 1.8 s |
| a native addon in a route's trace  | 1,081 MiB, 2.5 s  | 940 MiB, 1.7 s |
| `worker_threads` named in the code | 1,070 MiB, 2.6 s  | 963 MiB, 1.8 s |
| an `import()` of a computed name   | 1,102 MiB, 2.4 s  | 950 MiB, 1.6 s |
| the addon and `worker_threads`     | 2,374 MiB, 14.5 s | 928 MiB, 1.8 s |
| all of them                        | 2,403 MiB, 18.5 s | 969 MiB, 2.1 s |

- **Pages do not.** 842 prerendered pages take the same on both.
- **Syntax does, and not bytes.** 35 MiB of code takes the adapter 3.4 GiB where all of it is syntax,
  2.3 where half of it is long strings, and 1.1 where nearly all of it is.
- **Code that every route shares is written once.** Turbopack put 160 modules that all 40 routes import
  into one file of 36 MiB. A file is compiled whole, so this change saves the adapter little there:
  2.8 GiB, for 3.3. Next.js took 5.1 to write that file.
- **A native addon and `worker_threads` do together, and neither does alone.** With both, the adapter
  looks for Workers in the code it bundled, and `main` parses all of it in JavaScript for that. At 34
  MiB that is more than the heap holds, in 0.9.0 and on `main`.
- **webpack writes `worker_threads` into every page that uses it.** With a native addon as well, the
  adapter refuses such an application however small it is, because it cannot tell what native code a
  Worker of it would load. `main` says so of one of 3 MiB, and of one of 34 runs out of heap first, at
  5,285 MiB after 88 seconds. With this change both are refused with the same words, the larger at
  1,589 MiB after 62: each file is asked by itself. (The adapter alone, one run of each.)
- **webpack's output takes as long to look through as to bundle.** 14 of the adapter's 20 seconds, on
  both, go into parsing each page's file once more for loads a bundler cannot follow: Next.js's own
  template for a page has the word `require` in it as a property's name, which the scan before that
  parse does not tell from a use of it. That takes no more memory, and this change leaves it as it is.

An application of real packages, 30 route handlers over 37 packages from npm with 31 MiB in its
Function, two runs of each: the adapter's peak was 2,534 to 2,551 MiB on `main` and 1,921 to 2,013
with this change, in as much time. With the largest of those packages left external
(`serverExternalPackages`), and so not among the files `next build` wrote, it was 2,735 MiB on `main`
and 2,280 with this change, from one run of each.

## From a build to a deployment

A build that ends is not an application that is deployed. For the sizes of the report:

| Question                                | Answer                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does `next build` finish?               | Yes, up to the 226 MiB this machine has the memory for                                                                                                                                                                                                                                                                                                                                                              |
| Does the adapter?                       | On `main`, no, past some 150 MiB on this machine. With this change it reaches a verdict at 563 MiB                                                                                                                                                                                                                                                                                                                  |
| Does the Function fit in a Worker?      | No. [A Worker is at most 64 MiB, uncompressed](https://developers.cloudflare.com/workers/platform/limits/), on every plan. Nothing here changes that                                                                                                                                                                                                                                                                |
| Is it split into Functions that do?     | Not then by `upwind build` or `upwind deploy`, which gave an application one Function. A host that takes several can ask for it (`functions.split`), and gets what is below. Both commands split such an application [since](#split-by-default)                                                                                                                                                                     |
| Does what is built answer as it should? | Yes, where it fits: every route, in the local `workerd`, of applications of 13 MiB (180 answers of 180), 7 with every trigger (74 of 74), 6 with webpack (73 of 73) and 34 with a native addon and `worker_threads` (421 of 421), and 30 of 30 of the one of real packages. The first of them answers all 180 as a Node.js server as well (`--target node`). Not looked at on Cloudflare: nothing here was deployed |

What a host that splits gets, asking for Functions of at most 40 MiB or 20 MiB:

| Application                            | Server JS, MiB | At most 40 MiB                  | At most 20 MiB     |
| -------------------------------------- | -------------- | ------------------------------- | ------------------ |
| Each route's code its own              | 126            | 4 Functions of 14.3 to 40.0 MiB | not run            |
| Each route's code its own              | 220            | 6 of 32.0 to 39.5               | not run            |
| Each route's code its own              | 424            | 12 of at most 37.4              | not run            |
| 20 of 400 shared modules in each route | 64             | 4 of 9.4 to 40.1                | 10 of 7.9 to 20.1  |
| 36 MiB that every route shares         | 46             | 5 of 39.0 to 39.7               | 32 of 37.7 to 40.2 |

Two of these were split on `main` too, into Functions of the same sizes. The 126 MiB took the adapter
11,047 MiB and 70.4 seconds there, and 1,508 MiB and 30.4 seconds with this change; the 64 MiB of
shared modules 6,520 MiB and 53.9 seconds, and 1,831 MiB and 23.9. With this change the 424 MiB took
2,208 MiB and 99.2 seconds.

Splitting makes a Function as small as the code its routes have to themselves. What every route
imports is in every Function: with 36 MiB of it, no plan has a Function under 37 MiB, and asking for
20 MiB makes 32 of them.

A Worker also has [one second of CPU time to start in](https://developers.cloudflare.com/workers/platform/limits/).
Node.js took 605 ms (518–626) to read and run a Function of 33 MiB with this change, and 608
(541–695) without it, in 15 starts of each. At some 18 ms for each MiB, one near 64 MiB may be too
slow to start though it fits.

### Split by default

`upwind build` and `upwind deploy` now split an application that one Worker cannot hold
([#576](https://github.com/arkorlab/upwind/pull/576)). It is bundled as one Function first, for what
each route weighs, and then as several, one after another, that aim for 40 MiB each, 20 of it code.
Two of the applications above, on 2026-12-27, and the same two with `"functions": { "split": false }`
in their `upwind.json`, which keeps the refusal:

| Application, and what ran              | `split`   | Runs | Of the adapter, MiB | Adapter, s       | Result                                |
| -------------------------------------- | --------- | ---- | ------------------- | ---------------- | ------------------------------------- |
| 126 MiB, 100 routes: the adapter alone | not named | 3    | 1468 (1438–1760)    | 40.3 (39.9–41.9) | built: 8 Functions of 4.4 to 19.9 MiB |
| 126 MiB, 100 routes: the adapter alone | `false`   | 3    | 1450 (1427–1461)    | 14.9 (14.8–15.1) | refused for its size, 128.5 MiB       |
| 126 MiB, 100 routes: the whole build   | not named | 1    | 1834                | 40.1             | built: the same 8                     |
| 424 MiB, 335 routes: the adapter alone | not named | 1    | 2151                | 125.0            | built: 26 of 17.0 to 19.5 MiB         |
| 424 MiB, 335 routes: the adapter alone | `false`   | 1    | 2284                | 48.5             | refused for its size, 424.4 MiB       |

- **It takes time, and no more memory.** The adapter took between two and three times as long as it
  took to refuse the application. Its peak stayed where it was, because one Function is bundled at a
  time.
- **The whole build is still Next.js's to decide.** It held 6,248 MiB at most, in Next.js's compiler,
  and took 134.2 seconds.
- **It answers as it should.** `src/check.ts` asked `upwind preview` for every route of the eight, in
  the local `workerd`: 420 answers of 420. The application of 424 MiB is not one to run (`saved.ts`).
- **The Functions weigh more together**: 141 MiB for 128, and 471 for 424. Each has its own copy of
  Next.js's server, and the routes of these two share little else.

This was another machine of the same size: 4 vCPUs (Intel Xeon, 2.30 GHz, a virtual machine) and
16,087 MiB of memory, with Linux 6.18.44, Node.js 26.15.1 and Next.js 16.5.3, and the packages of the
checkout packed and installed. Its times are not to be compared with those of the other tables.
Nothing was deployed.

## What was suspected

| Suspicion                                                        | Found                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The output is parsed whole, in JavaScript                        | In 0.7.0 always. Since 0.8.0 ([#801](https://github.com/arkorlab/upwind/pull/801)) only for an application with a native addon in a trace and `worker_threads` in its code, which then runs out of heap. With this change each file is parsed by itself, and none together but where one writes to `worker_threads` |
| Everything is bundled into one Function before anything is split | Yes. That is still so: a plan needs the size of each part, and the bundle is what tells it. The bundle no longer takes the memory                                                                                                                                                                                   |
| Copies of the whole bundle                                       | Not what was large. Next to 10 GiB of syntax trees were a string and a buffer of 127 MiB each. A Function past the limit is no longer compressed or read as a string to be refused                                                                                                                                  |
| Work that grows with the number of routes times the size         | Not found: the time per MiB is the same with 100 routes and with 450                                                                                                                                                                                                                                                |
| Rolldown's own memory                                            | Yes, most of it (above)                                                                                                                                                                                                                                                                                             |
| A bundle larger than it has to be                                | Not in these applications: what is bundled is as large as what Next.js wrote. Turbopack wrote no module twice; webpack writes a small module that routes share into each of them (16 MiB of server code with one, 93 with the other, from the same sources)                                                         |

The last row says nothing of the application in the report. Why its bundle has 419 MiB with Turbopack
and 219 with webpack, the reverse of what was seen here, needs the list of its largest files.

## What is left

- One file is compiled whole, however large.
- A host's source maps (`sourceMaps`, which `upwind build` does not ask for) take their own room: 2.7
  GiB at 64 MiB, where `main` took 8.5, and 3.8 at 126. The map of 200 MiB of code is longer than
  Node.js can read, and is left out with a warning.
- The middleware's Function, the edge bundle and packages left external are bundled whole, as before.
- Next.js itself takes some 50 MiB for each MiB of server code: 10 GiB at 226 MiB.
- Manifests can outweigh the code. 200 routes that may each render 800 client components have 5 MiB of
  code and 98 MiB of client reference manifests, which Next.js writes in 16 and the adapter ships as
  JSON. That application is refused on `main` and with this change, which now says so.
- The application in the report has not been built with this change.

## The applications

What `src/generate.ts` was given for each of them. What is not named was left at its default. How one
is built and measured is in [`README.md`](README.md#run-it).

| Application                                                 | Options                                                                                                                                                                  |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 MiB                                                       | `--routes 3 --handlers 1 --pages 3 --route-modules 2`                                                                                                                    |
| 13 MiB                                                      | `--routes 40 --module-kib 128`                                                                                                                                           |
| 33, 64 and 126 MiB                                          | `--routes 100`, and `--module-kib` 128, 256 and 512                                                                                                                      |
| 156 and 226 MiB                                             | `--module-kib 138`, and `--routes` 450 and 650                                                                                                                           |
| 151, 220, 302, 424 and 563 MiB, for the adapter alone       | The one of 126 MiB, made larger by `src/saved.ts enlarge` with `--routes` 118, 173, 238, 335 and 445                                                                     |
| 842 pages of 2 and of 24 KiB                                | `--routes 3 --route-modules 2 --pages 842 --page-routes 4`, and `--page-kib` 2 and 24                                                                                    |
| Half of the code long strings                               | `--routes 100 --module-kib 113 --density mixed`                                                                                                                          |
| Nearly all of it long strings                               | `--routes 100 --module-kib 87 --density strings`                                                                                                                         |
| 40 routes that share 160 modules                            | `--routes 40 --route-modules 1 --shared-modules 160 --shared-per-route 160 --module-kib 400`                                                                             |
| 100 routes that take 20 each of 400                         | `--routes 100 --route-modules 2 --shared-modules 400 --shared-per-route 20 --module-kib 171`                                                                             |
| 60 routes, with webpack                                     | `--routes 60 --module-kib 220`, built with `--bundler webpack`                                                                                                           |
| A native addon and `worker_threads`, 34 MiB                 | `--routes 100 --module-kib 132 --triggers native-trace,worker-threads`                                                                                                   |
| One trigger at a time, 6 MiB                                | `--routes 8 --handlers 8 --module-kib 128`, and `--triggers` as the table names them                                                                                     |
| The addon, and `worker_threads` in every page, with webpack | `--triggers native-trace,worker-threads-in-pages`, and `--routes 4 --module-kib 200` for 3 MiB, `--routes 60 --module-kib 220` for 34                                    |
| 200 routes and 800 client components                        | `--routes 200 --route-modules 1 --shared-client-modules 800 --module-kib 8`                                                                                              |
| 16 MiB with Turbopack, 93 with webpack                      | `--routes 200 --route-modules 5 --shared-modules 3000 --shared-per-route 150 --module-kib 4`                                                                             |
| Asked for answers, with every trigger                       | `--routes 8 --handlers 8 --pages 6 --shared-modules 12 --shared-per-route 6 --client-modules 1 --module-kib 98 --triggers og,native-trace,worker-threads,dynamic-import` |
| Asked for answers, with webpack                             | The same but for `--triggers worker-threads,dynamic-import`                                                                                                              |
