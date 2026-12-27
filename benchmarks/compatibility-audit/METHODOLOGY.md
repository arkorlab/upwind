# How this audit was done

What was measured, by which rules, and what those rules leave open. The findings are in
[FINDINGS.md](FINDINGS.md) and the numbers in [REPORT.md](REPORT.md).

## What is compared

Next.js keeps a suite of end-to-end tests that it runs against deployments (`run-tests.js --type e2e`,
`NEXT_TEST_MODE=deploy`). Each test file builds one or more small applications, has a hook deploy them,
and asks the deployment. Our harness gives it hooks that build an application with one of four things and
serve it on the same machine:

| Lane      | Builds with                  | Serves with                                            |
| --------- | ---------------------------- | ------------------------------------------------------ |
| Upwind    | `next build`, Upwind         | Upwind's local stack, on workerd                       |
| OpenNext  | `next build`, OpenNext       | `opennextjs-cloudflare preview` (Wrangler), on workerd |
| vinext    | Vite, vinext                 | `vite preview` with Cloudflare's plugin, on workerd    |
| Reference | `next build`, and no adapter | `next start`, on Node.js                               |

No lane is a deployment to Cloudflare. A result says what an application does on workerd on one machine.

All three adapters are the releases npm had on 2026-12-27: Upwind 0.9.0, OpenNext 1.21.2 and vinext 1.4.9.
The harness is newer than Upwind 0.9.0, so the run takes Upwind's packages from the tag `v0.9.0`
(`upwindRef`). They do not run on one release of workerd: Upwind 0.9.0 brings 1.20261208.1 with the
compatibility date 2026-09-15, and the other two 1.20261217.1. Each has what it installs by itself.

## Which cases count

A case counts when Next.js's own server passes it: `next build` and `next start`, with no adapter, in every
run of the reference there is. Then it counts for all three adapters. When the reference does not pass it, it
counts for none. The suite was run on the reference twice, whole, at the commit of the corrected run.

- The rule is decided without a look at any adapter's result, ours included.
- A case the reference fails asks for something Next.js does not do by itself. Most ask for a header or a log
  that only Vercel has. [`results/excluded-cases.csv`](results/) gives the reason for each.
- Cases upstream marks as expected to fail once deployed (`test.failing`, by `// @gate`) are among them. Jest
  passes such a case only where its body fails, so "passed" there means the opposite of what it says.
- Two cases upstream expects to fail everywhere but in development (5b2ebfb04633, ed5c177b1090) are not among
  them, since everybody "passes" those. With some 20 cases whose body is empty, about two dozen comparable
  cases test nothing. They count, and change no rate by more than a tenth of a point.
- A limit of Cloudflare's runtime, or of its local simulation, is no reason to leave a case out. It is a
  reason to give beside the number.

Upstream asks some cases only of a deployment that an adapter of Next.js made (`NEXT_ENABLE_ADAPTER=1`).
OpenNext and vinext are not adapters in that sense, and neither is `next start`, which passes them. They count
in the headline, and the headline is given without them as well: it is Upwind that they favour.

The suite itself is told 1 in every lane, so that all four are asked the same question, and only the _build_ of
OpenNext and vinext is told 0. Told 0, the suite expects Vercel's own error page in some cases, and `next start`
fails 17 that it passes with 1 (run [52083664485](https://github.com/arkorlab/upwind/actions/runs/52083664485);
its Upwind lane is red for the same reason).

The published comparison did this otherwise. It left a case out where its error matched a pattern in a list
that had been written from Upwind's failures. [FINDINGS.md](FINDINGS.md) has what that did to the numbers.

## Cases, and how they are matched

A case is identified by its file, its full name, and its place among cases of that name in the file. Its ID is
the first 12 hexadecimal digits of the SHA-256 of those three, joined by NUL. The harness and the audit each
compute it with their own code.

Before any count, every run is checked for missing and repeated shards, files in two shards, files without a
result, interrupted files and unknown statuses, and the sets of case IDs are compared. Nothing is retried: the
suite runs with `--retries 0`.

## Four ways to count

| Name              | Cases                                             | What it answers                                                             |
| ----------------- | ------------------------------------------------- | --------------------------------------------------------------------------- |
| **A. Raw**        | Every case that ran                               | What Jest printed                                                           |
| **B. Comparable** | Those the reference passes                        | How far an adapter is from `next start`. The headline                       |
| **C. Its own**    | The failures of B, by whose they are, per adapter | How many are left once our simulation and Next.js's internals are set aside |
| **D. Causes**     | One line a cause                                  | How many different things are wrong, at the least                           |

C depends on our classification, and B does not. That is why B is the headline. C is a count for each adapter,
and never a rate over cases of its own: we first left such cases out for all three, and 146 of the 173 left
out were so for vinext's sake alone, which took failures of OpenNext's with them.

B still holds cases that test Next.js's internals: private headers, the wording of `next build`, the wire
format of its router. `next start` passes them, and an adapter that builds on Next.js's own server mostly does
as well. vinext, which is another implementation, fails 150 of them and OpenNext 13. B says so
beside the number.

Cases are a poor unit. One line of configuration can fail a hundred of them, and one build error fails every
case of its file. So each count is also given by test file and by cause.

The clearest instance is OpenNext's. It supports no Edge route, as its documentation says, and one such route
stops the build of an application. 394 of its failed cases are about something else: 23 stand beside cases of
the Edge runtime, and 371 are in 14 files that have an Edge route among many. A run apart writes the routes of those 14 as ones of Node.js, as OpenNext's guide says
to, for OpenNext and for the reference (`edgeRoutes=nodejs`), and says what those files come to then. That is also how the 371 are told from 18 others in the same files, which
`next start` fails as well without an Edge route: those ask for the Edge runtime.

## How far a difference can be trusted

- **Which files the suite happens to have.** The cases of one file stand or fall together, so the number of
  cases says little about certainty. We draw the 958 files again, with replacement, 10,000 times, count each
  difference between two adapters every time, and give what 95 of 100 draws lie between
  (`scripts/lib/resample.ts`). It is a rough guide: the suite is no random sample of applications.
- **How a case ends from one run to the next.** The reference was run whole twice. The files that hold the cases
  that moved between two runs for no change of ours were run five more times, all lanes together (all but one
  case, which had failed because the browser on the runner did not start), and
  [`results/repeats.csv`](results/repeats.csv) has each result. The headline is of the corrected run alone,
  whatever the repeats say: none of them replaces a result in it. That was decided before they ran. They came out
  against Upwind: the corrected run has the fewest failures of Upwind's that any of the six would give, and the most
  of the other two's, which the report says beside the number.

## How a failure was given a cause

Every failed case of the published runs is filed under one cause, and none was sampled or extrapolated. Most
were filed by the error in their own result, their suite's log and the files of their fixture, and only some by
running the case again. Each cause has a classification, the phase it fails in, the evidence, and what is
uncertain about it.

- **Phase and cause are separate.** "The build failed" is where a case stopped, and never why.
- **The difference and its cause are separate as well.** "Confirmed" is said of the difference: `next start`
  does what the case asks, the adapter does not, and the case asks for behaviour and not for internals. How
  well the cause of it is known has a field of its own, `cause`:
  - `shown`: a change of one thing removed the failure in the cases it was tried on, or the line responsible
    was found in the source and the log shows it ran.
  - `inferred`: read from the error and the source, and not tried.
  - `several, not told apart`: the heading holds unlike cases, and each was read by its assertion alone.
  - `not found`.
- **An adapter's bug** is only said where the cause is shown.
- **Documented as unsupported** needs a page or a message of the project that says so. OpenNext prints "Cache
  Components are not fully supported on Cloudflare yet" as it builds, and its feature list ticks them. We file
  those failures by what we found, not as unsupported. vinext's README lists its own as not supported.
- **Ours** covers every failure that went away when we set a tool up as its documentation says. The corrected
  run has none: a failure filed as ours that is still there stops the count, and is filed again.

A reviewer who argued for the other tools took 43 failures at random and checked each against its log and the
source. 34 were filed right, 6 were filed under a wrong cause (one of them in a wrong class), and 3 could not be
told. Those six are corrected, and the groups they were in were read again. So read a cause as what we think,
and expect some to be wrong; the class of a failure is safer, and B depends on neither.

A second review, after the corrected run, counted B again from the artifacts with code of its own and got the
same numbers. Of the causes it drew at random, 10 of 15 held for OpenNext and 13 of 15 for vinext. For Upwind it read all
20 failures: 13 held, and for the 7 of pictures the cause was likely and not shown. What did not hold was filed
again or tried: the 23 cases above were listed as ones of the Edge runtime, 15 of vinext's about the names in its
router's payload as ones of prefetching, and the pictures have [an experiment](reproductions/shared/images-exif)
now. Three cases it drew still answer 500 once the Edge route is gone, as 78 of the 371 fail for a
further reason.

## Setting each tool up

Each is set up as its own documentation says. Where that leaves a choice, this is what we chose:

- **OpenNext:** its Worker runs ahead of static files (`run_worker_first`), which
  [its guide](https://opennext.js.org/cloudflare/howtos/assets) says to do where files are behind middleware.
  Its template does not, because it costs more. The choice gains OpenNext about 40 cases and loses it a few,
  such as a redirect of its own that `/.well-known` is not exempt from. In a monorepo it runs in the
  application's package, or is told where the application is. Its cache interception is off, which is the
  default, and does not work with partial prerendering, as its documentation says. Its cache purge needs a zone
  on an account.
- **vinext:** `vinext init --platform=cloudflare` with KV for its data cache, and without `--prerender`, whose
  output a Cloudflare deployment does not serve with that cache. vinext's documentation recommends another
  cache, the Workers Response Store, and we had meant to use it. On the 226 files where a cache matters it
  failed 27 more comparable cases than KV, and we took KV after we had seen both. The likely reason is that the
  local preview has no Workers Cache, which the Response Store is built on; vinext's log says so
  (`ctx.cache is absent`), but only in 1 of the 10 files that got worse, so we did not show it for the others.
  [Both are published](results/diagnostics/vinext-cache.csv). It has one option that nothing documents,
  `VINEXT_NEXT_DEPLOY_CACHE_CONTROL=1`, which vinext's own script for this suite sets: with it the
  `Cache-Control` of an answer is the one a deployment has.
- **Upwind:** `next build` with the adapter, told what `upwind deploy` tells it (the runtime cache in every
  Function, and prefetch segments left to the Worker in front). The harness serves it by the same local stack as
  `upwind preview`, through a script of its own.
- **All three** are told the port they are served on, as `next start` is, and have Cloudflare Images bound, as its
  local stand-in. It is an option in each of them; in Upwind it is off unless `deploy.images` turns it on.

OpenNext reads a part of a Cache Components page only with `experimental.maxPostponedStateSize` raised, which
is an option of Next.js that no guide of either names for this. The main run does not have it, and the effect
is measured apart. That is less than we did for vinext, whose better cache we chose.

The suite itself is changed in one place: a synchronization is added to the shared test of `<Form>`
(`tools/deploy-tests/src/prepare-upstream.ts`), for every lane. Two fixtures that leave their cache to the
deployment on Vercel alone are built with `VERCEL=1` for all three adapters, so that what they ask is the deployment's cache; `next start` keeps
the handler that one of them names for it. The released adapter of Upwind knows two
more fixtures, by the hash of a file in them (`packages/adapter/src/native-loaders.ts`). That changes no result
here, [which was tried](reproductions/upwind/native-loaders).

## What is not covered

- **No deployment was made for this audit.** Compression, Cloudflare Images, the global cache and everything
  else in front of a Worker are simulated or absent.
- **There is one earlier run on an account, and it says less for Upwind.** Run
  [51728524661](https://github.com/arkorlab/upwind/actions/runs/51728524661) of 2026-12-25 deployed all three to
  Cloudflare, with Upwind 0.8.1. Upwind failed 307 cases, OpenNext 1,338 and vinext 1,307, by the harness as it
  was then, with its faults. It was not published. We may not deploy for this audit, so 0.9.0 has no such run.
- **vinext tests itself** with this suite every night
  ([its workflow](https://github.com/cloudflare/vinext/blob/main/.github/workflows/nextjs-deploy-suite.yml)),
  under `vinext start` on Node.js, with prerendering, and leaves out the cases it says no custom adapter can
  answer, and publishes the results on its own site. Our lane is its Cloudflare preview, which that run does not
  test.
- **We maintain Upwind**, and develop it to pass this very suite, which we run every night. OpenNext does not run
  it, as far as we know. A failure count says how far each is from this suite, not how good it is.
