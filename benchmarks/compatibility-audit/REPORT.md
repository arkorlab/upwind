# Upwind, OpenNext and vinext on Next.js's own deployment tests: an audit

**English** · [日本語](REPORT.ja.md)

An audit of the comparison that upwind.surf published for Upwind 0.9.0, `@opennextjs/cloudflare` 1.21.2 and
vinext 1.4.9 on Next.js 16.5.3, made on 2026-12-27 in Upwind's own repository. We make Upwind. The brief was
to look for what is wrong with the comparison as a maintainer of the other two would.

How it was done is in [METHODOLOGY.md](METHODOLOGY.md), every cause in [FINDINGS.md](FINDINGS.md), and every
published sentence with a rating in [CLAIMS.md](CLAIMS.md).

## 1. Summary

**The published counts reproduce, and "Upwind fails none" does not hold.** Upwind failed 129 of the 4,905 cases
of the published run. 119 were taken out of its count by a list of error patterns that had been written from
Upwind's own failures, and 10, which upstream expects to fail on a deployment, were counted as passed.
21 of the 129 pass on Next.js's own server, with no adapter.

Judged by one rule that looks at no adapter's result, and run again after our own mistakes were put right:

| Of the 4,778 cases that `next start` passes                            | Upwind 0.9.0 | OpenNext 1.21.2 | vinext 1.4.9 |
| ---------------------------------------------------------------------- | -----------: | --------------: | -----------: |
| **Failed**                                                             |       **20** |         **948** |    **1,109** |
| … as a share                                                           |        0.4 % |          19.8 % |       23.2 % |
| … stopped by something the tool documents as unsupported or incomplete |            4 |             544 |          489 |
| Test files with at least one failure, of 958                           |            6 |             165 |          319 |
| Different causes, at the least                                         |            5 |              37 |           53 |

- **Upwind is well ahead on this suite, and passing this very suite is what we develop it for, every night.** OpenNext does
  not run it, as far as we know, and vinext runs it on Node.js, not on workerd.
- **OpenNext comes closer than vinext by test files, and by cases that is not certain.** Every case passes in 793 of the
  958 files with OpenNext, and in 639 with vinext. The 161 cases between them hang on a few large files: with the
  files drawn again at random, the difference lies anywhere from 200 the other way to 470 ([how](METHODOLOGY.md)).
- **About half of OpenNext's failures meet one obstacle first:** it does not support the Edge runtime, says so, and one Edge
  route stops the build of a whole application. 394 of those cases are about something else.
- **From run to run a few cases change.** Five repeats give 20 to 22 failures for Upwind, 946 to 948 for OpenNext and 1,106 to 1,109
  for vinext. The corrected run has the fewest of Upwind's, and the most of the others'.
- **Nothing here was deployed.** All of it ran in each tool's local preview. The one time all three were run on a
  Cloudflare account, with Upwind 0.8.1 and the harness as it was then, Upwind failed 307 cases, OpenNext 1,338 and vinext
  1,307. That was never published.
- **The Cache Components score of 4, 3 and 3 out of 4 was wrong about both of the others.** vinext does send the
  static shell first. OpenNext does revalidate by tag what a page reads at request time.
- **"Its build is the shortest" does not hold in general.** vinext prerenders nothing by default, and then
  builds some applications faster than Upwind. And the time that was published is of the one application, of five, where
  Upwind leads by most.

## 2. How far the published comparison can be relied on

| Question                                        | Answer                                                                                                                                                                 |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Do the numbers follow from the runs?            | Yes. Counted again from the artifacts by code that shares nothing with the harness: 4,786 / 0 / 119, 3,715 / 1,109 / 81 and 3,674 / 1,147 / 84                         |
| Was the same thing asked of all three?          | Yes. 1,288 files and 11,066 cases, of which 4,905 ran, with the same case IDs in each run. No shard is missing or doubled, and nothing was retried                     |
| Were the runs of one day and one harness?       | No. They are of 2026-12-25 and 2026-12-26, from three commits of the harness. The corrected run is of one                                                              |
| Was the same rule applied to all three?         | **No.** See below                                                                                                                                                      |
| Was each tool set up as its documentation says? | **No.** 126 of OpenNext's failures and 13 of vinext's came from our set-up, and pass now that it is right                                                              |
| 4,785 or 4,786 passed?                          | One case, `537963bbdd3f`, in which Cloudflare's local image service does or does not answer within 5 s for a picture with a cyclic EXIF. Both numbers are of real runs |

**The rule.** After a run, the harness read each failure's error against a list of patterns, and what matched was
"not counted". The patterns were the same for all three, and they had been written from Upwind's errors. So a case
that no local run can pass was left out for Upwind, and counted against another tool wherever it failed there
with another message, at an earlier line, or because its build had stopped.

- Of the 119 cases left out for Upwind, `next start` fails 98 as well. 97 of those need Vercel's infrastructure.
- It passes the other 21. 13 of them come of the local preview (images with a cyclic EXIF, compression), and
  **8 are Upwind's own**: two applications with a native addon (4 cases), instrumentation that runs twice on an Edge
  route (3), and a prefetched page that is asked for again (1).
- One case went the other way. Next.js answers a request for `/_error` with 404, and Upwind with 200. Upstream
  marks that case as expected to fail on a deployment, so Jest calls Upwind's wrong answer "passed" and the right answer of OpenNext
  and vinext "failed". The harness knew ten such cases, and not this one.

## 3. What was wrong on our side

| Problem                                                                                                                                                                               | Whom it hurt                            | Now                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------ |
| Failures were left out by patterns written from Upwind's errors                                                                                                                       | OpenNext, vinext                        | A case counts if `next start` passes it, for all three or for none |
| `NEXT_ENABLE_ADAPTER=1` reached OpenNext's and vinext's builds, and four fixtures then installed a stub of an adapter. Next.js's own harness passes 0 to a builder that is no adapter | OpenNext: 66 cases                      | They are told 0                                                    |
| OpenNext's Worker stood behind its static files. Its guide says to put it ahead where files are behind middleware                                                                     | OpenNext: 39                            | `run_worker_first`                                                 |
| OpenNext and vinext were run at the root of a workspace, and not in the application's package                                                                                         | OpenNext: 7, vinext: 10                 | They run in the package, or are told where it is                   |
| Two applications whose build leaves its output elsewhere were not set up as OpenNext's guide for Nx says                                                                              | OpenNext: 5                             | They are                                                           |
| The configuration file we add for OpenNext failed a fixture's own type check                                                                                                          | OpenNext: 7                             | It is left out of that check                                       |
| The served application was not told its port, as `next start` is, or in one case the rest of its environment                                                                          | OpenNext: 2, vinext: 3                  | It is, for every lane                                              |
| Cases that upstream expects to fail on a deployment (`test.failing`) were read wrongly                                                                                                | OpenNext: 5, vinext: 4; Upwind gained 1 | They are outside of the comparison, since `next start` fails them  |
| "Static shell arrives first" also asked who made the shell, and "Revalidation by tag" asked about two kinds of data                                                                   | vinext, OpenNext                        | Six checks, one question each                                      |
| The build benchmark gave OpenNext `maxPostponedStateSize`, and the tests did not. Neither table said so of the other                                                                  | A reader of both                        | Said in both                                                       |
| "38 test files" that vinext could not build or serve was one too few                                                                                                                  | —                                       | 39                                                                 |
| The run on a real account (51728524661) was not mentioned                                                                                                                             | A reader                                | It is in this report                                               |

We also made mistakes in this audit, and a review that argued for the other tools found them before the final run: that run
would have measured Upwind as it is in the repository and not 0.9.0, one of our variables made `next start` fail a
case, and some 30 failures were filed under a wrong cause. A second one, after the final run, found the count right and
sentences around it wrong, three of them in Upwind's favour: this report said that no code of Upwind's knows a fixture
of the suite, a page of the site still said that nothing had failed, and the run on an account was given with one
number of three. [METHODOLOGY.md](METHODOLOGY.md) has what each review sampled and found.

## 4. OpenNext: what is OpenNext's

| Cases | Files | Cause                                                                                          | Kind                      |
| ----: | ----: | ---------------------------------------------------------------------------------------------- | ------------------------- |
|   371 |    14 | One Edge route stops the build of an application that tests something else                     | Documented as unsupported |
|   144 |    29 | Cache Components: a prerender at run time is cut short by the order of workerd's tasks         | Behaves otherwise         |
|    78 |    26 | Tests of the Edge runtime: the build stops                                                     | Documented as unsupported |
|    72 |    31 | An Edge route answers 500                                                                      | Documented as unsupported |
|    31 |     8 | Cache Components: a page's resume data is not read                                             | Bug                       |
|    28 |    10 | `fallback: true` answers 500 on the first visit of a path                                      | Bug                       |
|    23 |     7 | Tests of the Node.js runtime in the application of a test of the Edge runtime: the build stops | Documented as unsupported |
|    21 |     8 | Cache Components: both of these                                                                | Behaves otherwise         |
|    21 |     1 | One application of image and metadata routes does not run                                      | Behaves otherwise         |
|    16 |     4 | Cache Components: the task order, and something behind it                                      | Not resolved              |
|    13 |     2 | `renderToString` of `react-dom/server` is missing                                              | Bug                       |
|    12 |     4 | `locale: false` rules do not match the default locale                                          | Bug                       |
|   118 |       | 28 other causes                                                                                |                           |

- **The Edge runtime** is documented as [not supported yet](https://opennext.js.org/cloudflare/get-started).
  394 of these cases are about something else, and 371 of those are in 14 files that test routing, caching or middleware in an application where one route
  among many is an Edge route. With the routes of those files written as Node.js ones, as OpenNext's guide says to, 293 of them pass, and `next start` passes them all.
  66 of the other 78 are one file about middleware on the Node.js runtime, for which OpenNext has experimental support: it answered 500 there.
- **Cache Components.** Two causes explain 182 of the 203 failing cases that could be tried again with both removed. workerd runs
  `process.nextTick` earlier than Node.js does, which cuts a prerender at run time short. And `node:zlib` of workerd
  refuses the 500 MiB limit with which Next.js reads a page's resume data, which
  `experimental.maxPostponedStateSize: '25mb'` avoids. OpenNext's open pull request 1318 addresses the first.
  OpenNext's feature list ticks Cache Components, and its build prints that they are not fully supported yet.
- **Bugs with a small reproduction:** `getStaticPaths` with `fallback: true` answers 500 on the first visit of a path; `has` and
  `missing` of a middleware matcher are ignored; `locale: false` routes do not match the default locale; `renderToString` is
  missing under the default setting; a second `?` is lost in a `trailingSlash` redirect.
  [Reproductions](reproductions/opennext).
- **The 108 files that did not build** were 55 whose build Next.js expects to fail, which pass, and 53 with 559 failures. In
  the corrected run they are 102: the same 55, and 47 with 540 failures, 472 of them for an Edge route.
- **Two of its failures appeared with our correction.** Ahead of its static files, OpenNext's Worker redirects a file below
  `/.well-known` to a path with a slash, and serves the service worker of Next.js 16.5 as immutable for a year. The second follows from the
  `_headers` file that OpenNext documents.

## 5. vinext: what is vinext's

| Cases | Files | Cause                                                                          | Kind                      |
| ----: | ----: | ------------------------------------------------------------------------------ | ------------------------- |
|   115 |    28 | Cache Components: nothing is prerendered in the build                          | Documented as unsupported |
|    91 |     9 | Cache Components: `prefetch` of `next/cache` is missing, and what it tests too | Documented as unsupported |
|    74 |    24 | Prefetching by segment, and what builds on it                                  | Documented as unsupported |
|    73 |     3 | A top-level `await` on a timer or a request stops the Worker                   | Behaves otherwise         |
|    61 |    17 | The wire format or the client's internals of Next.js                           | Tests Next.js's internals |
|    50 |    10 | Experimental features that Next.js does not document                           | Documented as unsupported |
|    50 |    26 | Loaders and other settings of webpack and Turbopack                            | Documented as unsupported |
|    39 |     5 | `unstable_paramMatching`                                                       | Documented as unsupported |
|    37 |    14 | Modules are resolved or compiled otherwise                                     | Behaves otherwise         |
|    27 |     1 | `notFound()` and redirects inside Suspense answer 200                          | Bug                       |
|    26 |    23 | A build that Next.js refuses succeeds                                          | Behaves otherwise         |
|    25 |     6 | The Edge runtime is no runtime of its own                                      | Documented as unsupported |
|   441 |       | 42 other causes                                                                |                           |

- **vinext says of itself that Cache Components are incomplete.** Its README lists partial shells and per-segment
  prefetching as known gaps. 489 of its failures are stopped by what it documents so, 89 of them only under its general line
  that recently introduced or undocumented behavior may not be reproduced yet.
- **`navigation` and `prefetch` of `next/cache`,** which Next.js 16.4 added, are missing in 1.4.9, and the build stops at
  their import. 16 cases fail on that alone. 91 more meet it first, and fail on the prefetching they test
  when the two are added by hand.
- **Modules run in the Worker's global scope,** where workerd forbids timers, random values and requests: a top-level
  `await` on one stops the whole Worker (73 cases).
- **Bugs with a small reproduction:** `fetch` with `cache: 'force-cache'` throws; `notFound()` inside `<Suspense>` answers 200;
  an unknown Server Action answers 404; several documented metadata options are missing; a PNG is turned into a
  JPEG. [Reproductions](reproductions/vinext).
- **150 failures are of tests that look at Next.js's internals:** private headers, the wording of `next build`, the wire
  format of its router. Another implementation can work and fail them. They are in the count, since `next start` passes them.
- **The 39 files that did not build or start** are 37 in the corrected run. 34 of them hold 178 failures; 91 are the
  missing exports again, and 30 are a module that is resolved or compiled otherwise.
- vinext's `main` had fixed several of these when we looked, and its own nightly run of the suite, on Node.js and with
  prerendering, leaves out the cases that it says no custom adapter can answer.

## 6. Upwind: what is Upwind's

| Cases | Files | Cause                                                                                                 | Kind                      |
| ----: | ----: | ----------------------------------------------------------------------------------------------------- | ------------------------- |
|     7 |     1 | Pictures whose EXIF refers to itself, and those after them: the local image service hangs             | Local preview             |
|     5 |     1 | Compression, which Cloudflare's network does and not the Worker                                       | Local preview             |
|     4 |     2 | An application with a native addon is built, and then refused by `upwind preview` and `upwind deploy` | Documented as unsupported |
|     3 |     1 | Injected instrumentation runs twice on an Edge route                                                  | Behaves otherwise         |
|     1 |     1 | With `htmlLimitedBots: /.*/`, a prefetched page is asked for again                                    | Behaves otherwise         |

- **The upstream suite is what Upwind is developed against.** Failures that other applications would show and this suite does
  not are not in any of these numbers.
- **`/_error`** answers 200 where Next.js answers 404. It is outside of the comparison, because `next start` "fails" the inverted
  case, and is a bug of Upwind all the same. [Reproduction](reproductions/upwind/error-route).
- **On an account, more fails.** In run 51728524661 (0.8.1) Upwind failed 307 cases against real Cloudflare, OpenNext 1,338 and
  vinext 1,307. We know of none with 0.9.0, and may not make one for this audit.
- **A native addon is built, and then refused.** `upwind build` succeeds, and `upwind preview` and `upwind deploy` do not take the result.
  OpenNext passes 2 of these 4 cases.
- **The pictures are Upwind's too, in part.** On a picture whose EXIF refers to itself, the local stand-in for Cloudflare Images
  hangs, and after two of them it answers for no picture at all, with every tool. Next.js cleans the file first. Upwind does so on
  Node.js and not on Workers. Whether Cloudflare Images hangs as well was not tried. [Experiment](reproductions/shared/images-exif).
- **The released adapter knows two fixtures of the suite.** `packages/adapter/src/native-loaders.ts` lists, by hash, a file that exists
  only in the fixtures `prerender-native-module` and `turbopack-reports`. It changes no number here: on workerd their 4 cases fail with it, and
  on Node.js they pass without it, [which we tried](reproductions/upwind/native-loaders). It is the only code we found that is tied to
  the suite. Comments of the released source name 40 of its suites, as where a fault was seen. We read those fixes, and each is of
  behaviour that any application can meet.
- The harness treats three fixtures apart, for every tool. [METHODOLOGY.md](METHODOLOGY.md) lists them.

## 7. Where the suite cannot compare fairly

- **What needs Vercel.** 127 of the 4,905 cases fail with `next start` as well. They ask for `x-vercel-cache`, for logs
  read with the `vercel` command, or for what Vercel's image service answers. They count for nobody.
- **What only an adapter is asked.** Upstream runs 104 of the comparable cases only against a deployment that a Next.js adapter
  made. `next start` passes them. OpenNext fails 54 of them, vinext 66 and Upwind 0. Without them: 20, 894 and 1,043 failures of
  4,674.
- **What tests the implementation.** 150 of vinext's failures and 13 of OpenNext's.
- **What the local preview cannot do.** 12 of Upwind's failures, 14 of OpenNext's and 14 of vinext's: pictures whose EXIF
  refers to itself, and the ones asked for after them, and compression, which Cloudflare's network does and not the Worker.
- **What everybody passes.** 304 of the 4,905 cases pass with nothing served at all, and about two dozen of the
  comparable ones test nothing.
- **How the cases are spread.** One file of 235 cases weighs as much as 235 files of one. So read the test files and the
  causes beside the cases.

## 8. What was changed

In the harness, for every lane or for the lane that was wrong ([`tools/deploy-tests`](../../tools/deploy-tests)):

- `compare` runs the three adapters **and `next start`** from one commit, and counts what the reference passes
  (`src/comparison.ts`). Nothing in it knows an adapter's error messages.
- The five set-up mistakes above. None of them turns off anything an application asks for, changes an assertion or
  touches an adapter's package.
- `upwindRef` measures a release of Upwind, and not the repository. `edgeRoutes`, `nextAdapter` and `vinextCache` run the
  diagnoses of this report.
- The Cache Components checks ask one question each, and the build report has been
  [written again](../build-comparison/REPORT.md).

No case was skipped or retried for an adapter, and no competitor's package was patched in any number of this report. Where we
patched one to find a cause, it is called a diagnosis and its result is in no table.

## 9. Before and after

| Failed cases                                       | Upwind | OpenNext |    vinext |
| -------------------------------------------------- | -----: | -------: | --------: |
| As published                                       |      0 |    1,109 |     1,147 |
| The published runs, by Jest alone, of 4,905 (A)    |    129 |    1,192 |     1,235 |
| The published runs, of the comparable 4,778 (B)    |     21 |    1,071 |     1,121 |
| The corrected run, by Jest alone (A)               |    128 |    1,070 |     1,223 |
| **The corrected run, of the comparable 4,778 (B)** | **20** |  **948** | **1,109** |

The published runs and the corrected one are never added up or mixed. How one number leads to the other, case by case:

| Failed cases                                       | Upwind |  OpenNext |    vinext |
| -------------------------------------------------- | -----: | --------: | --------: |
| As published                                       |      0 |     1,109 |     1,147 |
| `next start` does not pass it either               |      0 |       −48 |       −40 |
| Had been "not counted", and `next start` passes it |    +21 |       +10 |       +14 |
| **The published runs, by the rule of this report** | **21** | **1,071** | **1,121** |
| Our set-up, put right: passes now                  |      0 |      −126 |       −13 |
| Passes now for another reason                      |     −1 |        −1 |         0 |
| Passed then, and fails now                         |      0 |        +4 |        +1 |
| **The corrected run**                              | **20** |   **948** | **1,109** |

Every case, once:

| Of all cases                                               |    Upwind |  OpenNext |    vinext |
| ---------------------------------------------------------- | --------: | --------: | --------: |
| Passed                                                     |     4,758 |     3,830 |     3,669 |
| Documented as unsupported                                  |         4 |       544 |       489 |
| A bug, or behaves otherwise                                |         4 |       351 |       456 |
| Tests Next.js's internals                                  |         0 |        13 |       150 |
| Local preview                                              |        12 |        14 |        14 |
| Comes and goes                                             |         0 |         0 |         0 |
| Not resolved                                               |         0 |        26 |         0 |
| Our configuration                                          |         0 |         0 |         0 |
| Our harness                                                |         0 |         0 |         0 |
| Not applicable: `next start` does not pass it in both runs |       127 |       127 |       127 |
| **Total**                                                  | **4,905** | **4,905** | **4,905** |

The columns the brief asked for, which overlap:

|                                       | Upwind | OpenNext | vinext |
| ------------------------------------- | -----: | -------: | -----: |
| Total cases                           |  4,905 |    4,905 |  4,905 |
| Not applicable                        |    127 |      127 |    127 |
| Comparable                            |  4,778 |    4,778 |  4,778 |
| Passed                                |  4,758 |    3,830 |  3,669 |
| Failed assertions                     |     16 |      413 |    931 |
| Blocked by build                      |      0 |      535 |    175 |
| Blocked by startup                    |      4 |        0 |      3 |
| Harness errors                        |      0 |        0 |      0 |
| Configuration errors                  |      0 |        0 |      0 |
| Documented unsupported                |      4 |      544 |    489 |
| Confirmed incompatibilities           |      4 |      351 |    456 |
| Flaky, in five repeats of 105 of them |      2 |        2 |      3 |
| Unresolved                            |      0 |       26 |      0 |
| Different root causes, at the least   |      5 |       37 |     53 |

**How steady this is.** The reference was run twice, whole, and 1 of its 4,905 cases changed. The seven files of the cases that moved for no
change of ours were run five more times, with all four lanes. They hold 105 comparable cases, and 101 of those ended the same way
in all five runs. `next start` passed all 105 every time. The other 4 are two pictures, on which the local stand-in for Cloudflare
Images hangs or does not, and two of vinext's about focus ([`results/repeats.csv`](results/repeats.csv)). **The corrected run was kind to
Upwind and not to the other two:** with each repeat's results in place of its own, the counts would be

| Failed, of 4,778 | The corrected run | With each of the five repeats     |
| ---------------- | ----------------: | --------------------------------- |
| Upwind           |                20 | 22, 21, 20, 22, 22                |
| OpenNext         |               948 | 948, 946, 948, 948, 948           |
| vinext           |             1,109 | 1,109, 1,106, 1,107, 1,107, 1,107 |

The headline stays that of the corrected run, as was decided before the repeats ran.

Every line of these can be followed to its cases in [`results/case-matrix.csv`](results/case-matrix.csv).

## 10. How to reproduce it

Someone with a fork of this repository and GitHub Actions can run all of it. Nothing needs a Cloudflare account.

```sh
# The corrected comparison: 4 lanes of 64 shards. Its last job writes the comparison as an artifact.
gh workflow run deploy-tests.yaml -f target=compare -f tests=all -f nextjsRef=v16.5.3 -f upwindRef=v0.9.0
# The reference again
gh workflow run deploy-tests.yaml -f target=next -f tests=all -f nextjsRef=v16.5.3
```

```sh
# The tables of this report, from the downloaded artifacts of those runs
cd benchmarks/compatibility-audit/scripts
node results.ts --original upwind=<51968340983> --original opennext=<51734164043> --original vinext=<51748103096> \
  --reference <52083657030> --corrected <52083649287> --without-adapter <52083664485> \
  --classification ../classification --output ../results
```

GitHub keeps artifacts for a limited time. What the tables need of them is committed: one line a case in
[`results/original-case-matrix.csv`](results/original-case-matrix.csv) and [`results/case-matrix.csv`](results/case-matrix.csv).

[`benchmarks/build-comparison`](../build-comparison#run-it) has the build benchmark. [`reproductions/`](reproductions) has the small
applications.

## 11. Evidence

| What                                                        | Where                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The published runs                                          | [Upwind](https://github.com/arkorlab/upwind/actions/runs/51968340983), [OpenNext](https://github.com/arkorlab/upwind/actions/runs/51734164043), [vinext](https://github.com/arkorlab/upwind/actions/runs/51748103096)                                                                 |
| The corrected run, and the reference again                  | [52083649287](https://github.com/arkorlab/upwind/actions/runs/52083649287), [52083657030](https://github.com/arkorlab/upwind/actions/runs/52083657030), both of harness commit `80756ca8`                                                                                             |
| Diagnoses                                                   | No adapter flag: [52083664485](https://github.com/arkorlab/upwind/actions/runs/52083664485). Edge routes as Node.js ones: [52083671900](https://github.com/arkorlab/upwind/actions/runs/52083671900) and its [reference](https://github.com/arkorlab/upwind/actions/runs/52083679298) |
| The run on an account                                       | [51728524661](https://github.com/arkorlab/upwind/actions/runs/51728524661)                                                                                                                                                                                                            |
| Every case, in every run                                    | [`results/case-matrix.csv`](results/case-matrix.csv)                                                                                                                                                                                                                                  |
| Every cause, with its error, evidence and what is uncertain | [`results/root-causes.json`](results/root-causes.json), [FINDINGS.md](FINDINGS.md)                                                                                                                                                                                                    |
| The cases that count for nobody, with the reason            | [`results/excluded-cases.csv`](results/excluded-cases.csv)                                                                                                                                                                                                                            |
| Bundlers, caches, the adapter flag, Cache Components        | [`results/diagnostics`](results/diagnostics), [`results/cache-components`](results/cache-components)                                                                                                                                                                                  |
| Builds                                                      | [`../build-comparison/results`](../build-comparison/results), [`results/build-phases`](results/build-phases)                                                                                                                                                                          |

## 12. Not resolved

- **26 of OpenNext's failures have no cause that we can show** ([`results/unresolved-cases.csv`](results/unresolved-cases.csv)).
  21 are of Cache Components, and fail with both of the causes above taken away. The others are two in
  `on-demand-prerender-error-boundary`, and one each about the draft of a path that is not listed, a rewrite with
  `basePath: false`, and the header of a rewrite to an intercepted route. All 26 count as failures.
- **Of 89 failures we read the cause and did not try it** (`inferred` in FINDINGS.md): 58 of OpenNext's, 30 of vinext's
  and 1 of Upwind's. **142 more stand in groups of unlike cases** whose causes we did not tell apart: 136 of vinext's and 6
  of OpenNext's.
- **Nothing on Cloudflare itself.** Cold starts, Cloudflare Images, compression, the global cache and KV's delay between
  places were not measured. It takes an account, and a decision to spend on it: the suite deploys at least one application for
  each of its 1,288 files, for each adapter.
- **Cloudflare's own build of these applications.** The build times are of one kind of machine.
- **Cloudflare Images with those pictures.** If it answers, 7 of Upwind's failures, 9 of OpenNext's and 9 of vinext's may go. If it
  hangs, they are failures of all three on Cloudflare as well.
- **[`REVIEWED.md`](../../tools/deploy-tests/REVIEWED.md)**, the reasons written by hand for the 119 cases, was not read: the environment
  this audit ran in refused it. The same judgements are code in `tools/deploy-tests/src/reviewed.ts`, which was read, and each of
  the 119 was judged anew from its log.

## 13. What we can say

- "Of 4,778 of Next.js's own deployment tests, all of which Next.js's own server passes, Upwind 0.9.0 fails 20, OpenNext 1.21.2
  948 and vinext 1.4.9 1,109, each in its local preview, on Next.js 16.5.3."
- "544 of OpenNext's failures and 489 of vinext's are stopped by something they document as unsupported or incomplete."
- "We develop Upwind against these tests, every night."
- "Upwind prerenders the shell of a Cache Components page in the build and revalidates it by tag."
- "With prerendering in all three, OpenNext took 2.3 to 3.3 times as long as Upwind to build five applications, and vinext 1.1 to 1.5
  times." And beside it: "vinext does not prerender by default, and is then faster than Upwind for some applications." Below about
  25 % we call nothing a difference, and vinext's four smaller leads are below it.

## 14. What we should not say

- "0 failures", "fails none of them", "all cases pass", in any form.
- "4 of 4" or any score of Cache Components, and that Upwind is the only one that supports them or passes.
- "OpenNext fails revalidation by tag", or "vinext does not send the shell first", without what they do.
- "Its build is the shortest", or "a third of the time", without the application and vinext's setting. That Upwind's upload is the
  smallest: gzipped, it is the largest of the three (1.72 MiB; OpenNext 1.61, vinext 1.20).
- That Upwind fails exactly 20. It fails 20 to 22, from run to run.
- That OpenNext leads vinext by 161 cases. By test files it leads; by cases that is not certain.
- That the numbers are of Cloudflare's network. They are of a local preview.
- That a failed case is a broken feature. 371 of OpenNext's say only that one Edge route was in the application, and 293 of those pass once it is written for Node.js.

## 15. The table and the words for the site

The site has these now, in a commit apart from this audit.

**English**

> **By Next.js's own deployment tests, Upwind is the closest of the three to `next start`.**

| Next.js 16.5.3, each in its local preview                                                | Upwind 0.9.0 | OpenNext 1.21.2 | vinext 1.4.9 |
| ---------------------------------------------------------------------------------------- | -----------: | --------------: | -----------: |
| Next.js's own deployment tests: failed, of the 4,778 `next start` passes                 |           20 |             948 |        1,109 |
| … stopped by something the tool documents as unsupported or incomplete                   |            4 |             544 |          489 |
| Clean build of five apps, with prerendering in all three: time as a multiple of Upwind's |            1 |      2.3 to 3.3 |   1.1 to 1.5 |

> Upwind is ours, and we develop it against these tests every night. Nothing was deployed for them. How each was
> set up, every failure with its cause as far as we know it, and where the comparison is unfair:
> [the audit](https://github.com/arkorlab/upwind/tree/main/benchmarks/compatibility-audit).

**日本語**

> **Next.js 自身のデプロイ用テストの結果が `next start` に最も近いのは、3 つのうち Upwind です。**

| Next.js 16.5.3、各ツールのローカル環境                                                     | Upwind 0.9.0 | OpenNext 1.21.2 | vinext 1.4.9 |
| ------------------------------------------------------------------------------------------ | -----------: | --------------: | -----------: |
| Next.js 自身のデプロイ用テストの失敗（`next start` が合格する 4,778 件のうち）             |           20 |             948 |        1,109 |
| … そのうち、ツールが未対応または未完成と明記している機能で止まったもの                     |            4 |             544 |          489 |
| 5 つのアプリのクリーンビルドの時間（3 つともプリレンダリングあり、Upwind を 1 とした倍率） |            1 |        2.3〜3.3 |     1.1〜1.5 |

> Upwind は私たちが開発していて、毎晩このテストを実行しながら改良しています。計測では、どのツールもデプロイしていません。
> 各ツールの設定、すべての失敗と分かっている範囲の原因、公平に比べられない点は[監査の記録](https://github.com/arkorlab/upwind/tree/main/benchmarks/compatibility-audit)にあります。
