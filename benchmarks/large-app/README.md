# Very large applications

Writes a Next.js application of the size and shape you ask for, builds it with Upwind, and measures
the build: how long each part of it took, how much memory its processes held and how much processor
time they used, how much JavaScript came of it, and whether the result answers every route correctly.
It measures a build from nothing, the builds that come after one, and several changes that are each
built in a checkout of their own.

It exists because of builds that ran out of memory on applications nobody here can have: a few
hundred megabytes of server code, in one Function. An application of nearly empty pages does not
show that, however many pages it has, and neither does one string of 400 MiB. The code this writes
runs: every route answers a number that each of its modules may have a part in, so no bundler can
drop a function of it, and the answer says whether it was bundled right.

Nothing here deploys, and no part of the repository's own tests runs it: the larger applications
take minutes and gigabytes. [`REPORT.md`](REPORT.md) has what was measured with it, and on what.

## Run it

Linux, with Node.js 24.10 or later and pnpm. The harness has nothing to install. Memory is read
from `/proc`.

```sh
cd benchmarks/large-app

# 1. An application of 100 routes with 25 MiB of server code, in a new directory. Outside this
#    repository: a build inside it would find the repository's own lockfile.
node src/generate.ts ~/large-app --routes 100 --server-mib 25

# 2. What builds it. pnpm stops until `allowBuilds` says which install scripts may run.
cd ~/large-app
printf '{"private":true,"type":"module"}\n' > package.json
printf 'packages: []\nallowBuilds: { esbuild: true, workerd: false }\n' > pnpm-workspace.yaml
pnpm add next@16.5.3 react@19.3.1 react-dom@19.3.1 upwind@0.9.0 @stayingupwind/adapter@0.9.0
cd -

# 3. Three builds, each from nothing.
node src/measure.ts ~/large-app --out ~/large-app-results --runs 3 --label 0.9.0

# 4. Whether the last of them runs: every route, in the local `workerd`.
node src/check.ts ~/large-app

# 5. Every run so far as a table: the median of each version, its least and its most.
node src/table.ts ~/large-app-results
```

`measure.ts` prints a line for each build, and adds one to `results.jsonl`, with the versions and
digests of the packages that ran, the machine, and the peak of every phase. Beside it are the build's
output and a sample of every process's memory each 50 ms, both written while the build runs, so a
build that dies leaves them.

"Peak memory" is what the processes hold themselves and the largest file one of them has mapped, as
`upwind build` says it of itself. "Peak RSS" adds up what is resident for each, and so counts Node.js
and Next.js's compiler, which are in memory once, for every process that runs them.

To compare two versions, build them in turns, on one machine with nothing else running on it.

### Beside a build without Upwind

Upwind builds with the application's own Next.js. `--without-upwind` measures what that takes by
itself, which no change to Upwind can save: the application's own `next build`, with no adapter.

```sh
node src/measure.ts ~/large-app --out ~/large-app-results --runs 3 --without-upwind
```

`agents.ts` has the same option.

### Builds after the first

A project is built once from nothing and many times after that. `--after` says what each build finds:

```sh
node src/measure.ts ~/large-app --out ~/large-app-results --runs 4                   # nothing
node src/measure.ts ~/large-app --out ~/large-app-results --runs 4 --after build     # the last build, and no change
node src/measure.ts ~/large-app --out ~/large-app-results --runs 8 --after edit      # and one page edited
node src/measure.ts ~/large-app --out ~/large-app-results --runs 4 --after restore   # what a CI job restores, and one page edited
node src/table.ts ~/large-app-results
```

`edit` changes what the first route renders, each time to something no build has seen. In its place,
`edit-handler` changes a route handler (of an application with `--handlers`), `edit-shared` a module
that every route imports, and `edit-config` the `env` of `next.config`.

`restore` leaves of `.next` the three paths that
[the documentation](https://upwind.surf/docs/develop/build-performance#keep-it-between-ci-runs) has a
CI job keep, and takes away the rest. It does not count the restoring itself, and the files are still
in the system's memory, as they are not on a new machine.

### Several changes, each in a Git worktree

Coding agents work side by side, and pull requests come one after another. `agents.ts` measures what
all of them cost together:

```sh
# Ten changes, one after another, each built once.
node src/agents.ts ~/large-app --out ~/large-app-results --changes 10 --at-once 1

# Four at the same time, each built three times over, with an edit before every build.
node src/agents.ts ~/large-app --out ~/large-app-results --changes 4 --at-once 4 --builds 3

# The same, where a new worktree starts from what another checkout has built.
node src/agents.ts ~/large-app --out ~/large-app-results --changes 4 --at-once 4 --builds 3 --seeded

node src/table.ts ~/large-app-results
```

It makes the application a Git repository and builds it once, which it does not count. Every change
is given a new worktree beside it, from `<app>-change-0` on, an install from the lockfile, and an
edit of a route that no other change touches. Counted are the builds: how long all of them took
together, their processor time, the most memory all of their processes held at one moment, and what
they left on the disk beside the main checkout's. After them it looks for the edits in what each
build wrote, and a run in which one holds another change's edit, or misses its own, is reported as
wrong. The worktrees are removed when the run ends. One that was stopped leaves them, and the next
says which are there: it removes none that it did not make.

`--seeded` sets `experimental.turbopackSeedCacheFromWorktree` in the application, which
[the documentation](https://upwind.surf/docs/develop/build-performance#start-a-new-worktree-from-another-checkout)
explains. `--without-upwind`, `--label`, `--runs`, `--wrap`, `--stop-above-mib` and
`--timeout-minutes` are what they are for `measure.ts`, and the memory limit holds for all of the
builds together.

### This checkout in place of a release

Once the steps above have run:

```sh
# 1. The packages of this checkout, as a release would publish them.
(cd ../.. && pnpm install --frozen-lockfile && pnpm build)
node ../build-comparison/src/pack-workspace.ts --out ~/upwind-checkout

# 2. All four of them for the release's: the CLI and the adapter bring the other two.
cd ~/large-app
cat > pnpm-workspace.yaml <<END
packages: []
allowBuilds: { esbuild: true, workerd: false }
overrides:
  upwind: 'file:$HOME/upwind-checkout/upwind-0.9.0.tgz'
  '@stayingupwind/adapter': 'file:$HOME/upwind-checkout/stayingupwind-adapter-0.9.0.tgz'
  '@stayingupwind/core': 'file:$HOME/upwind-checkout/stayingupwind-core-0.9.0.tgz'
  '@stayingupwind/runtime': 'file:$HOME/upwind-checkout/stayingupwind-runtime-0.9.0.tgz'
END
pnpm install --no-frozen-lockfile
cd -

# 3. The same builds, under a name of their own.
node src/measure.ts ~/large-app --out ~/large-app-results --runs 3 --label checkout
node src/table.ts ~/large-app-results
```

### The application

The same options write the same files, byte for byte.

| Option                     | Default | What it decides                                                                                                                                          |
| -------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--routes`, `--handlers`   | 20, 0   | Pages rendered per request, and route handlers. Each is a route of its own.                                                                              |
| `--route-modules`          | 4       | Server modules that one route alone imports, for each of them.                                                                                           |
| `--shared-modules`         | 0       | Server modules in a pool that routes share.                                                                                                              |
| `--shared-per-route`       | 0       | How many of the pool each route imports.                                                                                                                 |
| `--client-modules`         | 0       | Client components of each page's own, which the server renders too.                                                                                      |
| `--shared-client-modules`  | 0       | Client components of 1 KiB that every page may render: each page's client reference manifest lists all of them.                                          |
| `--module-kib`             | 32      | The source of each of the others.                                                                                                                        |
| `--server-mib`             |         | In place of `--module-kib`: about how much server code to make in all.                                                                                   |
| `--density`                | `dense` | `dense`: all of it syntax. `strings`: nearly all of it text in long strings. `mixed`: about half of each.                                                |
| `--pages`, `--page-routes` | 20, 1   | Prerendered pages, and the dynamic routes they are divided among.                                                                                        |
| `--page-kib`               | 2       | The text in each of those pages.                                                                                                                         |
| `--traced-files`           | 0       | Data files in the trace of every route.                                                                                                                  |
| `--triggers`               | none    | What makes the adapter analyse the code it bundled, of `og`, `native-trace`, `worker-threads`, `worker-threads-in-pages`, `dynamic-import`, with commas. |
| `--seed`                   | 1       | Another application of the same shape.                                                                                                                   |

### The build

| Option                           | What it does                                                                                                                                                      |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--after nothing`                | What each build finds ([above](#builds-after-the-first)): `nothing`, the last `build`, that and an `edit` of one of four kinds, or what a CI job would `restore`. |
| `--bundler turbopack\|webpack`   | `upwind build`, or `next build --webpack` with the adapter named in `NEXT_ADAPTER_PATH`.                                                                          |
| `--runs 3`, `--label x`          | How many builds, and what to call them in the results: by default, the version of `upwind` that ran.                                                              |
| `--stop-above-mib 12000`         | Ends a build that holds more than this. By default, 85% of the machine's memory.                                                                                  |
| `--timeout-minutes 30`           | Ends a build that takes longer.                                                                                                                                   |
| `--without-upwind`               | The application's own `next build`, with no adapter: what Next.js takes by itself.                                                                                |
| `--node-options='…'`             | `NODE_OPTIONS` for the build. The shell's own are left out: a raised heap limit changes what is measured.                                                         |
| `--wrap 'systemd-run --scope …'` | A command to start the build with, such as one that limits its memory.                                                                                            |
| `--saved`                        | The adapter alone, on a build kept by `saved.ts` (below), whichever bundler made it. `--after build` leaves it what it compiled last time.                        |
| `--split-mib 40`                 | With `--saved`: the adapter as a host configures it that takes several Functions, each of at most this many MiB.                                                  |

A build this ends is reported as `stopped by this harness`, which is neither a success nor a failure
of the build.

## What to ask of it

```sh
# Prerendered pages and little code: does the number of pages cost memory?
node src/generate.ts <app> --routes 3 --pages 842 --page-routes 4 --page-kib 20 --module-kib 32

# Much code, each part of it one route's.
node src/generate.ts <app> --routes 100 --server-mib 50

# Much code, all of it every route's: what does splitting routes save?
node src/generate.ts <app> --routes 40 --route-modules 1 --shared-modules 200 --shared-per-route 200 --server-mib 50

# As many bytes, with little syntax in them.
node src/generate.ts <app> --routes 100 --server-mib 50 --density strings

# What makes the adapter analyse the code it bundled, one at a time or together.
node src/generate.ts <app> --routes 100 --server-mib 25 --triggers native-trace,worker-threads
```

## Larger than the machine

`--server-mib 400` writes an application as large as they come. Next.js holds about 50 MiB of memory
for each MiB of server code as it compiles one, so building it whole takes a machine with 32 GiB or
more:

```sh
node src/generate.ts <app> --routes 335 --server-mib 420
node src/measure.ts <app> --out <dir> --stop-above-mib 30000 --timeout-minutes 60
```

On a smaller one, keep what a build that does fit hands the adapter, make more of it, and measure
the adapter alone:

```sh
node src/saved.ts save <app>                                   # one `next build`, whose adapter writes down its input
node src/saved.ts enlarge <app> <larger app> --routes 335      # more routes like them, without Next.js
node src/measure.ts <larger app> --saved --out <dir>           # the adapter, on that
node src/measure.ts <larger app> --saved --split-mib 40 --out <dir>
```

The routes added are copies of the application's own, each with one module more, so that no two
chunks are the same file. The adapter is handed as many bytes of real chunks as an application of
that size has. The result is to be built, not run: `check.ts` is for applications that Next.js built.

## Test it

```sh
pnpm --dir benchmarks/large-app test
pnpm exec tsc -p benchmarks/large-app      # at the repository's root, whose TypeScript it is
```
