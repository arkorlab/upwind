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

## Which cases count

A case counts when Next.js's own server passes it: `next build` and `next start`, with no adapter, in every
run of the reference there is. Then it counts for all three adapters. When the reference does not pass it, it
counts for none.

- The rule is decided without a look at any adapter's result, ours included.
- A case the reference fails asks for something Next.js does not do by itself. Most ask for a header or a log
  that only Vercel has. [`results/excluded-cases.csv`](results/) gives the reason for each.
- Cases upstream marks as expected to fail once deployed (`test.failing`, by `// @gate`) are among them. Jest
  passes such a case only where its body fails, so "passed" there means the opposite of what it says.
- A limit of Cloudflare's runtime, or of its local simulation, is no reason to leave a case out. It is a
  reason to give beside the number.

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

| Name                                   | Cases                                                                                   | What it answers                                                           |
| -------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| **A. Raw**                             | Every case that ran                                                                     | What Jest printed                                                         |
| **B. Comparable**                      | Those the reference passes                                                              | How far an adapter is from `next start`. The headline                     |
| **C. Without what no adapter decides** | B, less every case that failed, for any adapter, for a reason that is not the adapter's | How far that is once our simulation and Next.js's internals are set aside |
| **D. Causes**                          | One line a cause                                                                        | How many different things are wrong                                       |

C depends on our classification, and B does not. That is why B is the headline.

Cases are a poor unit. One line of configuration can fail a hundred of them, and one build error fails every
case of its file. So each count is also given by test file and by cause.

## How a failure was given a cause

Every failed case of the published runs is filed under one cause, and none was sampled or extrapolated. Most
were filed by the error in their own result, their suite's log and the files of their fixture, and only some by
running the case again: the confidence and the uncertainty of each cause say which. Each cause has a
classification, the phase it fails in, the evidence, and what would show it wrong.

- **Phase and cause are separate.** "The build failed" is where a case stopped, and never why.
- **Confirmed** means that a change of one thing removed the failure, or that the line responsible was found
  in the source and seen to run. Anything else says how sure we are.
- **Documented as unsupported** needs a page or a message of the project that says so.
- **Ours** covers every failure that went away when we set a tool up as its documentation says.

Two of the groups' headings hold several causes each where the cases are few and unlike. They say so.

## Setting each tool up

Each is set up as its own documentation says, and by no undocumented option:

- **OpenNext:** its Worker runs ahead of static files (`run_worker_first`), which
  [its guide](https://opennext.js.org/cloudflare/howtos/assets) says to do where files are behind middleware.
  Its template does not, because it costs more. In a monorepo it runs in the application's package, or is told
  where the application is.
- **vinext:** `vinext init --platform=cloudflare` with KV for its data cache, and without `--prerender`, whose
  output a Cloudflare deployment does not serve with that cache. vinext's documentation recommends another
  cache, the Workers Response Store, and we had meant to use it. On the 226 files where a cache matters it
  failed 27 more comparable cases than KV: the local preview has no Workers Cache, which the Response Store is
  built on (`ctx.cache is absent`, in vinext's own log). We would have charged vinext for our simulation, so
  the main run has KV. [Both are published](results/diagnostics/vinext-cache.csv).
- **All three** are told the port they are served on, as `next start` is.

Where a tool works better with an option that nobody documents for it, the main run does not have it, and the
effect is measured apart.

## What is not covered

- **No deployment was made for this audit.** Compression, Cloudflare Images, the global cache and everything
  else in front of a Worker are simulated or absent.
- **vinext tests itself** under `vinext start` on Node.js, with prerendering and with older releases of
  Next.js. Our lane is its Cloudflare preview, which it does not test this way.
- **We maintain Upwind**, and run this suite against it every night. The other two do not, as far as we know,
  aim at every case of it. A failure count says how far each is from the suite, not how good it is.
