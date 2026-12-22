# Build comparison

Builds the same two Next.js applications four ways — plain Next.js, [Upwind](../../README.md),
[OpenNext for Cloudflare](https://opennext.js.org/cloudflare) and
[vinext](https://github.com/cloudflare/vinext) — checks that each build serves the application
correctly, and only then measures how long the builds took, how much memory they held and what they
would put on a host.

Nothing here deploys. Every build is served on this machine: by `next start`, by `upwind preview`,
or by Wrangler's local `workerd`. No account, no credential and no upload is involved.

This directory is a project of its own. It is outside the repository's pnpm workspace, depends on
no package of it, and is independent of [`tools/benchmark`](../../tools/benchmark), which measures
two public deployments over the network. This one measures builds, on one machine.

- [`results/`](results) — measured results: `results.json` (every run), `summary.json` (medians and
  ranges), `summary.md` (the tables).
- [`REPORT.md`](REPORT.md) — what the latest results say, in prose, and what they do not let anybody
  claim.

## Run it

Node.js **24.10 or later** (Upwind's own floor) and npm. Nothing to install for the harness itself:
its scripts are TypeScript that Node.js runs directly, with no dependency.

```sh
cd benchmarks/build-comparison

# 1. Write the eight applications (2 fixtures × 4 targets) and install each one's locked dependencies.
node src/prepare.ts --work-dir /path/outside/any/repository

# 2. Check every build works, then time them: 5 rounds of clean, cached and one-file-changed builds.
node src/bench.ts --work-dir /path/outside/any/repository --out results/my-run

# 3. Rebuild the tables from results.json at any time.
node src/report.ts results/my-run
```

`--work-dir` defaults to `<tmpdir>/upwind-build-comparison` (or `BUILD_COMPARISON_WORK_DIR`). It
must be outside any project: a build run under a directory that has a lockfile or a workspace file
reads it, and the harness refuses such a directory rather than measure that.

| Option                                  | What it does                                                                                    |
| --------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `--fixtures core,cache-components`      | Which fixtures. Default: both.                                                                  |
| `--targets next,upwind,opennext,vinext` | Which targets. Default: all four.                                                               |
| `--rounds 5`                            | Timed rounds (`bench.ts`).                                                                      |
| `--scenarios clean,cached,edit`         | Which scenarios (`bench.ts`).                                                                   |
| `--preflight-only`                      | Build, serve and probe each application once; time nothing.                                     |
| `--include-mismatched`                  | Time applications that failed the preflight too. Their runs fail and are listed, never counted. |
| `--no-browser`                          | Skip the Chromium hydration check in the preflight.                                             |

To probe a server you started yourself:

```sh
node src/probe-url.ts --fixture core --url http://127.0.0.1:3000 --started-at "$STARTED_MS"
```

`node --test 'test/*.test.ts'` runs the harness's own tests, which need no build: the probes are
held to a fake server that is right, and then to the same server with one thing wrong at a time.
With the repository's dependencies installed, `pnpm exec tsc -p benchmarks/build-comparison` from
the repository root type-checks the scripts.

## The fixtures

Two small App Router applications in plain JavaScript, written for Next.js and for nothing else.
They are plain JavaScript on purpose: `next build` type-checks a TypeScript project and vinext does
not, and a comparison of builds should not be a comparison of who ran `tsc`.

[`fixtures/core`](fixtures/core) — what every target is expected to do:

| Route         | What it is                                                       |
| ------------- | ---------------------------------------------------------------- |
| `/`           | A static page with a client component. Prerendered by the build. |
| `/cookie`     | A page that greets whoever the `bench_user` cookie names.        |
| `/og?title=…` | A 1200×630 Open Graph image drawn for the title, with `next/og`. |

[`fixtures/cache-components`](fixtures/cache-components) — `cacheComponents: true`:

| Route                        | What it is                                                                                                                                                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/`                          | A static shell holding a `"use cache"` entry tagged `bench-shell`, and three `<Suspense>` holes that wait for the request: a second `"use cache"` entry tagged `bench-runtime`, a part that waits 400 ms and one that waits 1600 ms. |
| `POST /api/revalidate?tag=…` | Calls `revalidateTag(tag, 'max')`.                                                                                                                                                                                                   |

Each target's changes to a fixture are files under [`overlays/<target>/<fixture>`](overlays), copied
over the fixture when the application is written. `summary.md` lists them, with the reason for
each; nothing else differs.

## What counts as working

Every fact a probe checks is written by the fixture into an element marked `data-bench="…"`, and
read back over HTTP as it arrives.

| Feature                    | What has to be true                                                                                                                                                                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Static page                | `/` answers 200 with a whole document; three requests get the same render; the time written into it predates the server's start, so the build made it.                                                                                                                               |
| Cookie-dependent page      | No cookie, visitor A, visitor B, no cookie again: each gets its own greeting, rendered after the server started, and none may be stored by a shared cache.                                                                                                                           |
| Dynamic OG image           | A whole PNG — every chunk's checksum, through `IEND`, pixels that inflate — of 1200×630, with more than one colour in it, and different pixels for a different title.                                                                                                                |
| Static shell arrives first | The shell and both fallbacks are on the wire at least half of each delay before the delayed parts (200 ms and 800 ms), and the shell's cache entry predates the server's start: it is the build's prerender, not a render on demand.                                                 |
| Dynamic content streams    | The fast part arrives at least 600 ms before the slow one, the slow one really waited, both were rendered after the server started, and no two requests get the same parts.                                                                                                          |
| Cache Components           | Three requests see the same shell entry and the same runtime entry, and the runtime entry was made by the running server.                                                                                                                                                            |
| Revalidation by tag        | Revalidating an unrelated tag changes neither entry. Revalidating `bench-runtime` replaces the runtime entry and leaves the shell's; revalidating `bench-shell` does the reverse. Each new entry postdates its revalidation and then stays. A stale answer or two first is accepted. |

Three more checks guard the harness rather than compare the targets. **Client assets**: every
script and stylesheet the page names answers, whole. **Source edit**: the page carries the token the
harness last wrote into `app/edit-token.js`. **Hydration** (preflight only, when Playwright is
installed): Chromium loads the page, a click reaches the client component, and the streamed parts
replace their fallbacks.

A response counts only if its status is 200 and its body was framed to its end. A body cut off
before its last chunk, one shorter than its `content-length`, an error status and a timeout are
each a failure, and a probe that throws is a failed check.

## What is measured

**Scenarios.** Each is one build of one application:

| Scenario | Starting state                                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------- |
| `clean`  | Every output and every cache the target writes is deleted first.                                                          |
| `cached` | The outputs and caches of the last build are in place, and no source file has changed since.                              |
| `edit`   | As `cached`, then `app/edit-token.js` is rewritten with a token unique to the run. The served page must carry that token. |

**Order.** A round visits each fixture; for each fixture, each scenario; for each scenario, every
target once. The target that goes first advances by one each round. Before the first round, every
application is built clean once and probed in full — the functional comparison, which is also the
warm-up.

**Time.** Wall-clock, from starting a build command to its exit, by a monotonic clock. A target
whose build is two commands has each timed on its own; the report says, per target, how the
framework's build was told apart from the adapter's work.

**Memory.** Each build command is started as the leader of a new session, and every process of
that session is sampled every 25 ms from `/proc`. _Peak RSS, process tree_ is the largest sum of
resident set sizes in one sample; pages shared between processes are counted once per process, so
it is an upper bound on what the tree held. _Peak RSS, largest process_ is the kernel's own
high-water mark (`VmHWM`) for the single largest process.

**Sizes.** Each target names the files it would upload as Worker code and the files it would
upload as static assets; `summary.md` says which. Every file is also gzipped on its own, at zlib's
default level, and the sizes are summed. The largest single file is the largest of both groups.

## What does not count

A run is counted only if every stage passed: each build command exited 0 within its time limit, the
phases could be told apart, every expected artifact was written, the local server came up, and
every probe passed against it. Otherwise the run is recorded with the stage it failed at and the
end of that stage's log, listed by name in `summary.md`, and left out of every median. A scenario
that needs a previous build does not run on top of a failed one.

An application that fails the preflight is not timed at all, unless `--include-mismatched` asks for
it: a build that does less is not a faster build of the same thing.

## Layout

```
fixtures/<fixture>/             the application, as plain Next.js builds it
overlays/<target>/<fixture>/    what one target adds to or replaces in it
src/targets/                    each target: its commands, what it writes, how it is served
src/probes/                     what "works" means, per feature
src/lib/                        timing and memory, the local server, HTTP, PNG, sizes
src/prepare.ts                  writes the applications and installs them
src/bench.ts                    preflight, then the timed rounds; writes results.json
src/report.ts                   results.json → summary.json, summary.md
test/                           the harness's own tests
results/                        measured results
```
