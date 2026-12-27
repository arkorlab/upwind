# Build comparison

Builds the same two Next.js applications four ways — plain Next.js, [Upwind](../../README.md),
[OpenNext for Cloudflare](https://opennext.js.org/cloudflare) and
[vinext](https://github.com/cloudflare/vinext) — checks that each build serves the application
correctly, and only then measures how long the builds took, how much memory they held and what they
would put on a host.

Nothing here deploys. Every build is served on this machine: by `next start`, by `upwind preview`,
by Wrangler's local `workerd`, or by `vite preview`. No account, no credential and no upload is
involved.

This directory is a project of its own. It is outside the repository's pnpm workspace, depends on
no package of it, and is independent of [`tools/benchmark`](../../tools/benchmark), which measures
two public deployments over the network. This one measures builds, on one machine.

- [`REPORT.md`](REPORT.md) ([日本語](REPORT.ja.md)) — historical results with scope corrections.
- [Audit](../compatibility-audit/reproductions/build/README.md) — independent recount, dedicated reruns, and limitations.
- [`results/`](results) — measured results, one directory per run: `results.json` (every build,
  every probe), `summary.json` (medians and ranges), and the tables as `summary.md` and, in
  Japanese, `summary.ja.md`.

## Run it

Linux, Node.js **24.10 or later** (Upwind's own floor) and pnpm. Node.js runs the TypeScript directly.
Install Playwright and Chromium for the default browser checks. Memory is read
from `/proc`, so the harness refuses to start anywhere else.

Each application names pnpm 12.18.0 in its `packageManager`, and another version of pnpm hands over
to that one each time it starts. OpenNext starts pnpm inside the time that is measured, so put
12.18.0 itself first on `PATH` to leave that hand-over out of its number.

```sh
cd benchmarks/build-comparison

# Install the same tools used on the dedicated runner outside the workspace.
tools="$(mktemp -d)"
npm install --prefix "$tools" --no-audit --no-fund pnpm@12.18.0 playwright@1.62.1
export PATH="$tools/node_modules/.bin:$PATH"
export NODE_PATH="$tools/node_modules"
playwright install --with-deps chromium --only-shell

# 1. Write the eight applications (2 fixtures × 4 targets) and install each one's locked dependencies.
node src/prepare.ts --work-dir /path/outside/any/repository

# 2. Check every build works, then time them: 5 rounds of clean, cached and one-file-changed builds.
node src/bench.ts --work-dir /path/outside/any/repository --out results/my-run

# 3. Rebuild the tables, in English and in Japanese, from results.json at any time.
node src/report.ts results/my-run

# 4. Set two runs side by side, to see how far a rerun moves the numbers.
node src/compare.ts results/my-run results/another-run
```

`--work-dir` defaults to `~/.cache/upwind-build-comparison` (or `BUILD_COMPARISON_WORK_DIR`). It
must be outside any project: a build run under a directory that has a lockfile or a workspace file
reads it, and the harness refuses such a directory rather than measure that.

| Option                                  | What it does                                                                                    |
| --------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `--fixtures core,cache-components`      | Which fixtures. Default: both.                                                                  |
| `--targets next,upwind,opennext,vinext` | Which targets. Default: all four.                                                               |
| `--rounds 5`                            | Timed rounds (`bench.ts`).                                                                      |
| `--scenarios clean,cached,edit`         | Which scenarios (`bench.ts`).                                                                   |
| `--routes static` or `--routes ssr`     | Add 32 pages to a freshly prepared `core` app and verify every added route twice.               |
| `--preflight-only`                      | Build, serve and probe each application once; time nothing.                                     |
| `--include-mismatched`                  | Time applications that failed the preflight too. Their runs fail and are listed, never counted. |
| `--no-browser`                          | Skip the Chromium hydration check in the preflight.                                             |

### Compare larger route sets

Run the two route profiles separately. Each adds 32 independent App Router files to `core` and keeps
its original pages, cookie checks, OG image, assets, edit-token check and preflight hydration check.
Each additional static page must have the expected route name and the same timestamp before server
startup on two requests. Each additional SSR page must render after startup and return the correct
cookie value for two visitors. The numbers describe this synthetic workload. These pages do little
computation. Prepare each app in a new work directory so another run cannot inherit its extra routes.

```bash
root="$(mktemp -d)"
for profile in static ssr; do
  node src/prepare.ts --work-dir "$root/apps-$profile" --fixtures core
  node src/bench.ts --work-dir "$root/apps-$profile" --fixtures core --routes "$profile" \
    --rounds 5 --scenarios clean --include-mismatched --out "$root/measured/$profile"
done
```

### Measure this checkout's Upwind

The `upwind` target installs the release on npm, which says nothing about a change that is not
released yet. To measure the packages of this checkout instead, build them, pack them as a release
would be packed, and prepare the applications from the tarballs:

```sh
pnpm install --frozen-lockfile && pnpm build      # at the repository root
cd benchmarks/build-comparison
node src/pack-workspace.ts --out /path/outside/any/repository/tarballs   # --repository <checkout> for another
node src/prepare.ts --work-dir /path/outside/any/repository/work \
  --upwind-tarballs /path/outside/any/repository/tarballs
node src/bench.ts --work-dir /path/outside/any/repository/work --out results/my-run
```

Only the `upwind` applications change: they depend on the four tarballs (the CLI, the adapter, the
runtime and the core they share), and everything else stays at the version their lockfile pins. The
tables say which commit was packed, and whether the checkout had uncommitted changes
under `packages/` when it was.

To probe a server you started yourself:

```sh
node src/probe-url.ts --fixture core --url http://127.0.0.1:3000 --started-at "$STARTED_MS"
```

`node --test 'test/*.test.ts'` runs the harness's own tests, which need no build: the probes are
held to a fake server that is right, and then to the same server with one thing wrong at a time —
a body cut short, an error status, a response shared between visitors, a document held back until
all of it is ready, a tag that revalidates nothing — and each fault has to fail exactly the checks
it should.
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
each; nothing else differs. No target needed a change to anything under `app/`.

## The targets

Every version is pinned, and each application installs from a lockfile of its own with
`pnpm install --frozen-lockfile`. Its `pnpm-workspace.yaml` makes it a project of its own, says which
dependencies may run an install script, and turns off the install pnpm otherwise checks for before
every `pnpm run`. The `node_modules` is the one pnpm lays out by default, links into a store and all.

| Target     | What builds                                                                                                      | Build command                                                   | Served locally by                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------- |
| `next`     | Next.js 16.5.3, Turbopack. The reference for behaviour.                                                          | `next build`                                                    | `next start`, on Node.js                                |
| `upwind`   | The same `next build`, with the published `@stayingupwind/adapter` 0.9.0 on Next.js's Adapter API.               | `upwind deploy --build-only`                                    | `upwind preview`: edge, cache and Function in `workerd` |
| `opennext` | The same `next build` with standalone output, post-processed by `@opennextjs/cloudflare` 1.21.2 into one Worker. | `opennextjs-cloudflare build`, then `wrangler deploy --dry-run` | `opennextjs-cloudflare preview`: `wrangler dev`         |
| `vinext`   | vinext 1.4.9: the Next.js API surface as a Vite plugin. Next.js is not installed.                                | `vite build`                                                    | `vite preview`, running the built Worker in `workerd`   |

`upwind` is the release on npm, not the sources beside this directory, for the reason
[`web-site`](../../web-site) gives: what is measured should be what a reader installs.

`wrangler deploy --dry-run` uploads nothing. It is part of the OpenNext build here because
`opennextjs-cloudflare build` does not write the Worker a deploy uploads: it writes an entry that
Wrangler bundles when it deploys. The other two Worker targets write their upload during the build.
`summary.md` times the two commands separately as well as together. These are local
artifact-generation commands. Preview startup, cache population, account checks, remote resource
provisioning and uploads are outside the timer. OpenNext preview bundles the entry again. The
dry-run output is weighed but is not served byte-for-byte. Upwind uses the offline
`--build-only` path and verifies the sidecar's deployment ID against the bundle. The older
`upwind build` wrote a preview bundle that `--prebuilt` would refuse.

The [audit](../compatibility-audit/reproductions/build/README.md) separates the historical and
revised protocols. [Manual CI](../../.github/workflows/build-comparison.yaml) runs on one
runner, uses no production credentials and preserves failed attempts in the artifact.

## What counts as working

Every fact a probe checks is written by the fixture into an element marked `data-bench="…"`, and
read back over HTTP as it arrives. A page is asked for the way a browser asks when somebody opens
it — the `Accept` and `Sec-Fetch-*` headers of a navigation — because a host may answer that
differently from a bare request, and it is the request a visitor makes.

| Feature                 | What has to be true                                                                                                                                                                                                                                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Static page             | `/` answers 200 with a whole document; three requests get the same render; the time written into it predates the server's start, so the build made it.                                                                                                                                  |
| Cookie-dependent page   | No cookie, visitor A, visitor B, no cookie again: each gets its own greeting, rendered after the server started, and none may be stored by a shared cache.                                                                                                                              |
| Dynamic OG image        | A whole PNG — every chunk's checksum, through `IEND`, pixels that inflate — of 1200×630, with more than one colour in it, and different pixels for a different title.                                                                                                                   |
| Shell arrives first     | The shell and both fallbacks are on the wire at least half of each delay before the delayed parts (200 ms and 800 ms).                                                                                                                                                                  |
| Shell cache entry age   | The cached shell value predates server startup. This is evidence about the age of the data. Dating the HTML itself needs a separate inspection of the built output.                                                                                                                     |
| Dynamic content streams | The fast part arrives at least 600 ms before the slow one, the slow one really waited, both were rendered after the server started, and no two requests get the same parts.                                                                                                             |
| Cache Components        | Three requests see the same shell entry and the same runtime entry, and the runtime entry was made by the running server.                                                                                                                                                               |
| Revalidation by tag     | Revalidating an unrelated tag changes neither entry. Revalidating `bench-runtime` replaces the runtime entry and leaves the shell's; revalidating `bench-shell` does the reverse. Each new entry postdates its revalidation and then stays. Stale responses are allowed during polling. |

On Cache Components the first successful readiness navigation is recorded separately from
the subsequent warm request. Earlier unsuccessful readiness attempts remain in
`serverWarmup`. The times describe HTTP bytes and marker arrivals, without measuring paint.
All probes now consume responses through EOF, including cache and tag checks. Each
`revalidateTag(tag, 'max')` change starts new polls for up to 20 seconds (250 ms between
complete responses). An outstanding request can finish later. This is an observation window.
Next.js promises no 20-second bound on background revalidation. A missing change fails the
fixture requirement and does not establish permanent non-support.

Three more checks guard the harness rather than compare the targets. **Client assets**: every
script and stylesheet the page names answers, whole. **Source edit**: the page carries the token the
harness last wrote into `app/edit-token.js`. **Hydration** (preflight only) loads the page in Chromium, checks that a click reaches the client component, and waits for
the streamed parts to replace their fallbacks. A requested browser check with missing Playwright
is marked skipped and cannot qualify the build. Use `--no-browser` for HTTP-only diagnostics.
Such runs do not qualify for the independent audit recount.

A response counts only if its status is 200 and its body was framed to its end. A body cut off
before its last chunk, one shorter than its `content-length`, an error status and a timeout are
each a failure, and a probe that throws is a failed check. A page must also reach its `</html>`: a
renderer can stop half way and still end the response as usual.

## What is measured

**Scenarios.** Each is one build of one application:

| Scenario | Starting state                                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------- |
| `clean`  | Every output and every cache the target writes is deleted first, in its temporary directory as well.                      |
| `cached` | The outputs and caches of the last build are in place, and no source file has changed since.                              |
| `edit`   | As `cached`, then `app/edit-token.js` is rewritten with a token unique to the run. The served page must carry that token. |

**Order.** A round visits each fixture; for each fixture, each scenario; for each scenario, every
target once. The target that goes first advances by one each round. Before the first round, every
application is built clean once and probed in full — the functional comparison, which is also the
warm-up.

**Time.** Wall-clock, from starting a build command to its exit, by a monotonic clock, and divided
three ways:

- _Framework build_ — Next.js's own work. For the three targets that run `next build`, it is the
  `next-build` span of the trace Next.js itself writes (`.next/trace-build`), less the span in
  which it calls an adapter. For vinext it is the whole `vite build`, which has no adapter step and
  prints no timestamps.
- _Adapter work_ — for Upwind, that adapter span (`adapter-handle-build-complete`): the adapter runs
  inside `next build`, so there is no second command to time. For OpenNext, everything in
  `opennextjs-cloudflare build` outside the `next-build` span, plus `wrangler deploy --dry-run`.
- _Outside both_ — what is left of the wall time: a CLI starting, a command wrapping another.

Reading the trace changes nothing about the build and patches nothing. It is an internal of
Next.js 16, not a documented interface; a trace without the expected spans, or one left by an
earlier build, fails the run rather than being guessed at.

**Memory.** Each build command is started as the leader of a new session, and every process of
that session is sampled every 25 ms from `/proc`. _Peak RSS, process tree_ is the largest sum of
resident set sizes in one sample; pages shared between processes are counted once per process, so
it is more than the tree held at that moment. _Peak RSS, largest process_ is the kernel's own
high-water mark (`VmHWM`) for the single largest process, read with each sample. What a process
grows by in the last 25 ms before it ends is in neither.

**Sizes.** Each target names the files it would upload as Worker code and the files it would
upload as static assets; `summary.md` says which, per target. Every file is also gzipped on its
own, at zlib's default level, and the sizes are summed. The largest single file is the largest of
both groups.

| Target     | Worker code                                                                                                                                        | Assets                                                                            |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `next`     | None. `.next/server` is listed for reference.                                                                                                      | `.next/static` and `public`                                                       |
| `upwind`   | Every module of the app Function in `.arkor/bundle.json`, **plus** the five Workers `upwind deploy` uploads from its own package (edge, cache, …). | Every static file, prerender body and postponed state the bundle names, each once |
| `opennext` | What `wrangler deploy --dry-run --outdir` writes, less the source map. Not minified: OpenNext's generated configuration leaves Wrangler's default. | `.open-next/assets`, plus the cache seed in `.open-next/cache`                    |
| `vinext`   | Every module under `.cloudflare/output/v1/workers/default/bundle`                                                                                  | `.cloudflare/output/v1/workers/default/assets`                                    |

Upwind's deployment is several Workers where the others' is one, and the shared ones are the same
for every application and come out of no build that is timed. A deploy uploads two of them, the edge
and the agent, each time, and the other three only where they changed. They are counted all the
same, and `summary.md` gives both parts.

## What the tools reach for

Every command runs with telemetry off (`NEXT_TELEMETRY_DISABLED`, `UPWIND_TELEMETRY_DISABLED`,
`WRANGLER_SEND_METRICS`, `DO_NOT_TRACK`) and `CI=1`. Two requests remain that the harness does not
make and does not stop: `next build` asks the npm registry whether a newer Next.js exists, and
Wrangler asks it the same about itself, at most once an hour. Neither is needed; all four targets
build and serve with no network at all. Miniflare's request for a `request.cf` object at server
start is switched off (`CLOUDFLARE_CF_FETCH_ENABLED=false`).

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
src/report.ts                   results.json → summary.json, summary.md, summary.ja.md
src/render.ts                   the tables; src/report-text.ts, the words around them, per language
src/compare.ts                  two runs, side by side
src/probe-url.ts                the probes, against a server you started yourself
test/                           the harness's own tests
results/                        measured results
```
