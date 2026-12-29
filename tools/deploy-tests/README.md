# `@upwind-tools/deploy-tests`

Runs Next.js's own deploy-mode test suite against this adapter: each test application is built and
served by the whole of what serves a deployment of it — on a host, deployed over that host's public API,
on this machine, on Cloudflare's runtime or on Node.js's, or on a Cloudflare account (below). On
Cloudflare's runtime here, and on an account, the same suite runs against OpenNext and vinext too.

That is the only honest way to run that suite against an adapter. What the adapter produces is a
deployment bundle; serving one — its static files, its prerendered shells, the routing in front of the
Function — is the other half of the contract. A harness that stood the bundle's Function up on its own
would answer `404` for every `/_next/static/…`, and a page without its chunks never hydrates: measured
on a host's private harness, 240 of 944 suites failed for that one reason and nothing else. So a whole
deployment it is.

## Where the applications are served

`ADAPTER_TEST_TARGET` names it:

| Target               | What serves each application                                                                                                                                                       |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `host` (default)     | A host, deployed to over its public API: the variables below                                                                                                                       |
| `cloudflare`         | Cloudflare's runtime, on this machine: the local stack `upwind preview` serves on — the edge, the runtime cache, the prefetch Worker and the Functions, on workerd                 |
| `node`               | Node.js, on this machine: the native server `upwind start` runs                                                                                                                    |
| `account`            | Cloudflare itself: a Worker per application on an account, deployed by `upwind deploy`, by OpenNext's command or by vinext's ([On a Cloudflare account](#on-a-cloudflare-account)) |
| `next`               | Node.js's runtime, on this machine, by `next start` with no adapter: what the others are read against ([To compare with](#to-compare-with))                                        |
| `opennext`, `vinext` | Cloudflare's runtime, on this machine, by the preview of the adapter named, which builds the application too ([To compare with](#to-compare-with))                                 |

`cloudflare` and `node`, on this machine, need no credential and no project. For `cloudflare`, the build is the one
`upwind deploy` makes — the runtime cache's host in every Function, the prefetch segments left to the
prefetch Worker, the routes split across several Functions where one would be over its size limit —
and the edge transforms images, as one bound to Cloudflare Images does. For `node`, the
build is `upwind build --target=node`'s. The deploy hook starts the server as a process of its own,
which outlives the hook and logs to `.adapter-runtime.log`. The cleanup hook stops it and then prints
the end of that log. The suite passes the cleanup hook's output into its own, which a run prints only
for a failing suite, so a test that saw a 500 shows the server's stack too. The logs hook is called
before the tests, so it cannot. Each application is served on a port of its own, so the suite may run several at once
(`-c 2`).

The lifecycle is the
[documented contract](https://nextjs.org/docs/app/api-reference/adapters/testing-adapters): three
scripts, named to the suite through `NEXT_TEST_DEPLOY_SCRIPT_PATH`,
`NEXT_TEST_DEPLOY_LOGS_SCRIPT_PATH` and `NEXT_TEST_CLEANUP_SCRIPT_PATH`. Their
`test/deploy-tests-manifest.json` decides which suites deploy mode selects. Before the CI run,
`src/prepare-upstream.ts` adds a prefetch barrier to the shared Form loading-state test: observe the
actual `/search` prefetch response, wait for its body, and use the idle-network barrier already used
by Next.js's dedicated Form prefetch test. Loading, result, and soft-navigation assertions remain
unchanged. Preparation rejects an unfamiliar source layout instead of silently changing it. It
changes only the test checkout, with no delay in a deployed application's request path. One run
takes what the manifest leaves out instead; for it, the checkout gains a manifest of its own and copies
of cases beside their suites ([What Next.js skips in deploy mode](#what-nextjs-skips-in-deploy-mode)).

## What a host needs

| Variable                      | What it is                                                             |
| ----------------------------- | ---------------------------------------------------------------------- |
| `ARKOR_API_URL`               | The host's public API, for example `https://api.example.com`           |
| `ARKOR_API_TOKEN`             | A token of that host with the `write` scope                            |
| `ARKOR_API_TOKEN_FILE`        | Or a file holding that token, read instead of the variable             |
| `ADAPTER_TEST_PROJECT_ID`     | A project on that host, **used by nothing else**                       |
| `ADAPTER_TEST_SETTLE_SECONDS` | Seconds waited once per fixture, before its suite starts; `0` if unset |

The names are the host's own, so that the script an operator already drives this suite with drives this
too. Nothing is passed on a command line, which is in every process list on the machine.

**The suite is somebody else's code, on the machine that holds the credential.** It is Next.js's
repository at a ref the run chose, and its applications' `package.json` scripts are run by the deploy
hook. So: the hook runs a fixture's install and build with these variables removed, the workflow keeps
the token in a file — there for the preflight alone, and then not again until Next.js is built — and
gives the suite only its path, and a dispatch's `nextjsRef` has to name a release tag of Next.js
(`v16.5.3`, `v16.6.0-canary.1`). None of that
is a boundary — a fixture's build and the deploy hook are the same user on the same machine, and a
process can read what another process of its own user can. What it removes is the ordinary way a secret
escapes, which is something printing the environment it was handed. So use a credential whose loss is
survivable: one project's worth of write access, rotatable, and nothing else.

**The project has to be dedicated.** Each fixture's deployment _replaces_ the project's whole runtime
environment with that fixture's own, so a project anything else uses would have its environment taken
out from under it. Create one however the host creates projects — its public API deploys into a project
and does not make one.

## Running it

```console
$ pnpm --filter @stayingupwind/adapter build     # the suite tests dist, as a project would
$ pnpm test:deploy preflight
```

`preflight` answers whether a run would get as far as its first deployment, without making one: the
configuration, that the project is served somewhere public, and that the token may write. The last is
proved by reading the project's environment and putting the same environment straight back — a no-op by
the API's own definition, since a secret reads back as `null` and `null` put back keeps the stored
value. A fixture is minutes of building before the first call to the API, so a token that cannot write
is worth learning about first.

Then, from a checkout of Next.js that has been built (`pnpm install && pnpm build && pnpm install`, and
`pnpm playwright install --only-shell chromium`, with `--with-deps` on a machine that lacks Chromium's
libraries):

```console
$ NEXT_TEST_MODE=deploy \
  NEXT_ENABLE_ADAPTER=1 \
  NEXT_E2E_TEST_TIMEOUT=1200000 \
  NEXT_EXTERNAL_TESTS_FILTERS=test/deploy-tests-manifest.json \
  ADAPTER_DIR=/path/to/upwind \
  NEXT_TEST_DEPLOY_SCRIPT_PATH=$ADAPTER_DIR/tools/deploy-tests/scripts/e2e-deploy.sh \
  NEXT_TEST_DEPLOY_LOGS_SCRIPT_PATH=$ADAPTER_DIR/tools/deploy-tests/scripts/e2e-logs.sh \
  NEXT_TEST_CLEANUP_SCRIPT_PATH=$ADAPTER_DIR/tools/deploy-tests/scripts/e2e-cleanup.sh \
  node run-tests.js --type e2e -c 1 --retries 0 \
    test/e2e/app-dir/app-simple-routes/app-simple-routes.test.ts
```

A fixture that pins another package manager than pnpm (`handle-non-hoisted-swc-helpers` pins npm) is
run with Corepack's last known good pnpm, and pnpm 11 and 12 refuse such a project. Make that the
version Next.js pins every other fixture to, from the Next.js checkout, as the workflow does:
`corepack install -g "$(node -p "require('./package.json').packageManager")"`.

### The runtime cache on a host

A host's builds are the adapter alone unless `ADAPTER_TEST_CACHE=hosted` (the workflow's `cache`
input) asks for the runtime cache a host serves behind an edge of its own: then
`packages/cache/src/function/hosted.ts` goes into every Function the build writes. Where the host
binds the application a cache, its Functions read and write it, and learn where its scope stands
from the host's edge alone (`SCOPE_REVISION_HEADER`). They keep none of their own, as a standalone
cache's do (`function/host.ts`, the `cloudflare` target's): one that asked the authority itself
would learn of an invalidation whatever the edge in front of it said, and a suite would then pass
whether that edge had told it or not. Where the host binds none, the host module finds nothing to
reach, and every read is a miss, as without it. Unset, empty or `none` is the adapter alone; another
value, or `hosted` for a target on this machine, fails before anything is built.

The build is then the one a host makes of its own deployments in what it leaves out of the Functions
as well: the prefetch segments (`UPWIND_UNSHIPPED_OUTPUTS=prefetch-segments`), for the host's edge to
answer from the bundle, and — the adapter's default beside a named cache host — the large bodies of
completed pages where a Function would be over its size limit with them, for the host's reader.

That size limit is the host's where it takes a Function at less than the platform's 64 MiB.
`ADAPTER_TEST_FUNCTION_LIMIT_BYTES` names it, in bytes, and a host's build is told it
(`UPWIND_FUNCTION_LIMIT_BYTES`): bodies are then left out until every app Function fits the host's
size, rather than until it fits 64 MiB and the host refuses the upload. The workflow sets it from
`HOST_FUNCTION_LIMIT_BYTES`, the most the host its runs deploy to takes a Worker at (62914560 bytes,
60 MiB), for a host's shards alone. Unset or empty, the build is told nothing, and the limit is 64
MiB. The adapter reads it only beside a cache host or where it splits routes by size, so a host's
build with the adapter alone is the same with it or without; a value that is not a whole number of
bytes from 1 to 64 MiB fails the build. For `account` and `cloudflare` it is what has an application
[split](#an-application-split-across-functions); `node`, which has no such limit, is not told it.

### What a host's run keeps

Each shard of a run on a host keeps a public artifact, `deploy-results-<run>-<attempt>-<shard>`, for
a compatibility record to be made from: `metadata.json` (the run and its attempt, when it was planned
and when the shard ended, the selection and its pieces, the target, the cache, and the commits of
Next.js and of this adapter), `expected-tests.txt` (the suites the shard was to run, listed before it
ran them, so that one it never reached is known to be missing), `runner-exit-code.txt` (where the
runner ran: a shard whose setup failed before it has none, rather than a code nothing returned), and
`results/<suite>.json` for each suite that left a result (`src/keep-results.ts`). A result keeps each
case's names and status and nothing it said — no message, no application URL, no project — except
that a case failed only by Jest's `test.failing` refusal, its body having completed, says so
(`failure: "failing-test-passed"`): a case upstream expects to fail on its own provider reads by
that.

### How a run on this machine is judged

A run on this machine's targets keeps its results in the same form, as
`deploy-results-<run>-<attempt>-<target>-<shard>`, and judges them where it ran
(`src/judge-results.ts`). Every failure is read against [`REVIEWED.md`](REVIEWED.md): for each
release of Next.js, the cases whose failure says nothing against this adapter, with the reason, the
evidence and upstream's word where it has one, and the failure each was read from. A case read there
does not fail its shard. Any other failure does, as does a suite that left no result, and so does a
runner that did not finish: on these targets the run is given two minutes a suite, thirty at the
least, where a night's slice takes a few in all, and a runner stopped there wrote no exit code beside
the results. The verdict, names and counts and never a message, goes into the results kept
(`verdict.json`) and into the job's summary, and a last job sums every shard's for each target
(`src/report-results.ts`).

The run goes through a watchdog (`src/runner-watchdog.ts`). Where every suite has left its result and
the runner still waits five minutes later, a Jest process has not exited: the watchdog writes what
the processes are doing to the job's log and ends it, and the summary names its suite, whose result
stands.

A failure that is not this adapter's is recorded in `REVIEWED.md` and in `src/reviewed.ts`
together, and a test holds the two to each other. A run of another release of Next.js reads nothing
there until its failures have been read again.

### To compare with

`opennext` and `vinext` build each application with that adapter, at the versions `adapters/` pins,
and serve it by the adapter's own local preview: `opennextjs-cloudflare preview`, which fills a local
R2 and runs `wrangler dev`, and `vite preview` with Cloudflare's plugin. Both run on workerd with every
binding simulated beside it, as `cloudflare` does for this adapter, and none needs an account. The
project is set up as [on an account](#on-a-cloudflare-account): as each adapter's documentation says,
with what vinext's own script for this suite gives an application, and no undocumented option. Where a
suite hands over a workspace, it is set up in the application's own directory, or told where that is
(`src/account/project.ts`). OpenNext's Worker runs ahead of its static files, which its guide says to
have where public files are behind middleware, rewrites and headers, as they are in Next.js; its
template leaves them ahead of the Worker, which costs less. Each application is told the port it is
served on (`PORT`), as `next start` tells it. Three things are for the suite alone, and change nothing
an application does: OpenNext's configuration is in a directory no fixture's type check reads, vinext's preview runs with no
inspector, whose one port two previews at once would both take, and the `type` that `vinext init`
writes to `package.json` is taken out after the build, so that Next.js's harness can still read the
application's `next.config.js`. Images are transformed by the local stand-in for
Cloudflare Images, as `cloudflare`'s are.

`next` serves each application with no adapter: its own `next build`, and `next start` on Node.js. It
is what the others are read against. A case that Next.js's own server fails too asks for more than
Next.js, and that is known without a look at any adapter's result.

They are dispatched by hand alone: no pull request and no night's run takes them. The comparison published
before 2026-12-29 is withdrawn, and [CORRECTIONS.md](CORRECTIONS.md) says what was wrong with it.
[`benchmarks/deployment-tests`](../../benchmarks/deployment-tests) has the records since, and is where a
published count comes from.

```console
$ gh workflow run deploy-tests.yaml --ref <branch> -f target=compare -f tests=all
```

`-f bundler=webpack` builds every application with webpack instead of Turbopack, which Next.js 16
builds with unless told otherwise. The suites then expect webpack's output, and some register other
cases, so its results are compared by case and never added to a run with Turbopack. OpenNext's own
end-to-end applications are built with webpack first and with Turbopack second. vinext builds with
Vite, and takes no bundler.

`-f vinextCache=response-store` gives vinext the Workers Response Store, the cache its documentation
recommends, instead of KV, which it documents as well. A comparison has KV: the local preview has no
Workers Cache, which the Response Store is built on, so on this machine an application gets less from
it than on an account (`src/account/vinext.ts`). `static-assets` has vinext render pages in the build and
serve them from a cache that is only read, which it documents for output that does not change: a run says
what waits on pages rendered in the build, and is no setup for a suite that revalidates.

`-f nextAdapter=0` tells the suites that no adapter of Next.js made the deployment. Upstream registers
some cases, and expects some answers, only of one that an adapter made (`NEXT_ENABLE_ADAPTER=1`, the
default here). OpenNext and vinext are not adapters in that sense, and neither is `next start`, so a
comparison says how many of its cases are of this kind.

`-f edgeRoutes=nodejs` is for a diagnosis alone. It writes every Edge route of an application as one of
Node.js before anything builds it (`src/edge-to-node.ts`). OpenNext supports no Edge route, and one of
them stops the build of a whole suite that is about something else; this says what that suite comes to
otherwise. Read it beside a run of `next` with the same input.

To compare, dispatch `compare`: `cloudflare`, `opennext`, `vinext` and `next` in one run, from one
commit, with one `nextjsRef`. Name the release of Upwind as well, `-f upwindRef=v0.9.0`: the other
adapters are measured as npm has them, and without it the run is of this commit's own packages, which no
reader can install. The run ends in one comparison (`src/comparison.ts`), in its summary and
as an artifact, `comparison-<run>-<attempt>`: `comparison.json`, and `comparison.csv` with every case
that ran. It counts the cases `next` passes, for every adapter, and no other case for any. So whether a
case counts is known without a look at an adapter's result, this one's included, and a limit of
Cloudflare's runtime or of its local simulation is a failure of whoever meets it. The few cases upstream
expects to fail once an adapter has deployed them (`test.failing`) stand apart, read by their body: Jest
passes one where its body fails, so an adapter that answers as Next.js does would be marked down for it.
It refuses runs of different commits, releases or cases. The report job's log has every case that some target failed as
well, with the SHA-256 of those lines: a log can be read by anyone, and long after an artifact is gone.
`src/record-comparison.ts` makes the files of a record from it, and refuses a log that does not agree
with its own counts and digest.

Compare by that alone, and not by the verdicts of the shards. Those read each run against
[`REVIEWED.md`](REVIEWED.md), which holds failures of this adapter that were looked into: it says
whether this adapter got worse, and a case it sets aside where this adapter fails may be one another
adapter passes.

A case can pass on `next` in one run and fail in another. Run `next` again and give the comparison both:
such a case is then counted for nobody.

```console
$ node tools/deploy-tests/src/write-comparison.ts --dir <artifacts of the run> \
    --reference <artifacts of another run of next> --output <directory>
```

A failure of another adapter is a result and does not fail its shard; a suite that left no result, or
none that can be read, does. The verdict also names the suites whose application was not built, or was
built and not served: some of them ask for exactly that, and have no failed case. The results are the
run's artifacts, for a month, and are not kept in Git.

What it does not say: how an adapter does once deployed. A local preview has one isolate and one
location, and a failure can be the preview's own; read the shard's log before calling it the
adapter's. Only a run on an account answers for a deployment.

### What Next.js skips in deploy mode

`population: skipped` (a dispatch, and the night's third run) takes what Next.js
leaves out when its suite is deployed, rather than what it selects (`src/population.ts`):

- the suites `test/deploy-tests-manifest.json` excludes whole;
- the suites it lists cases of, as failing or flaky on Vercel. Nothing selects a case by name, so these
  run whole, and their other cases are the manifest's own as well;
- the cases its suites register otherwise when deployed, or not at all: copied into `supplements/`, each
  beside a record in `SUPPLEMENTS`. A copy keeps the suite's and the case's names, and resolves each
  branch on `isNextDeploy` to the side the suite takes when it is not deployed. A check of
  `x-vercel-cache`, which only Vercel answers, goes with its branch, so that a case goes on to what it
  asks of the page; where a case waited on it, the copy waits on the page's own render time instead,
  since a deployment may publish a shell behind its answer, and where it was the only proof a case
  had, the copy leaves the case out. It is written into the
  checkout beside its suite, as a `.test.ts` of its own, so that `files: __dirname` builds the same
  fixture, and upstream's own file is left as it was. It holds for the upstream directory it was copied
  from, by its Git tree: on another commit, a directory that changed or is gone leaves the copy out, and
  the step's summary says so; on the commit it was copied from, it is refused as a broken record.

Not in it: a case under `@force-gate !deploy`, which upstream marks as one whose body cannot run against
a deployment at all.

The run is given a manifest of its own (`skipped-manifest.json`), written beside the shard's results
with what the population is made of (`population.json`). Its `metadata.json` says `"population":
"skipped"`, a field a run of the manifest's suites never has. Its counts are not the suite's, and the
summaries head them so. It is judged as any other run, against the same readings, and a failure nobody
has read fails its shard. Only `tests: all` runs the whole population: named paths run as one piece, as
they do for the manifest's suites. With `all` and no `shards`, it is cut into 8 pieces on the runner,
and on a host as any other run there (one piece per project, six under six projects) but into no more
than 8. A `shards` that is given is used as it is, as for any other run. Its results are not judged on
a host, and their metadata keeps them apart from a record of the manifest's suites.

### Choosing the installer

`ADAPTER_TEST_INSTALL_MANAGER=npm` selects npm for the isolated application's **install step**.
Unset, or explicitly `pnpm`, keeps the existing `pnpm install --no-frozen-lockfile --prod=false`.
An empty or another value fails before installation. This option never changes an official fixture,
its dependencies or its assertions. The build still uses pnpm, including `prebuild`, the harness's
appended `pnpm post-build`, and `postbuild`, so the pnpm setup above is still required.

The npm option currently requires **npm 11.19.1**. It uses a two-day minimum release age and allows
git, remote, directory and file dependencies only when declared by the root application. Its package
name exemptions match the unversioned entries in the test-install security profile of Next.js 16.4.3
through 16.4.6, which is the same in all four.
That profile also has five version-qualified exemptions; npm's name-only matcher cannot express
them, so this hook omits them rather than exempting every version of those packages. The npm policy
is consequently more restrictive for those entries.

This is a narrow opt-in: an absent `pnpm-workspace.yaml`, or the exact three-key security profile
written by Next.js 16.4.3 through 16.4.6 (standard js-yaml YAML or canonical JSON), is supported.
Other workspace settings, comments, reordered or custom security profiles are rejected instead of
being silently ignored. The hook also checks npm's effective security settings privately: a custom
`before`, age, exemption list or stricter exotic-dependency restriction fails before installation.
Registry and authentication configuration is not printed. Other npm settings remain in force. A
failed policy probe or install fails the hook before build or deployment.

Choosing npm changes dependency layout and can change installation outcomes. A successful build with
one manager does not establish that every official test passes, or that the managers have identical
policies. Record the installer with the results when comparing runs; this option adds no work to a
deployed application's request handling.

A fixture that is a workspace and builds one of its packages (`pnpm run --dir apps/web build`, as
`import-meta-glob-monorepo` does) has its bundle beside that package, which is where the adapter writes
it, rather than at its own root. The deploy hook deploys from the one place that holds a bundle — the
application or one of its packages (`node src/main.ts bundle` prints which) — with that project's own
`.env` files, and refuses a build that left a bundle in two.

`NEXT_ENABLE_ADAPTER=1` is what Next.js's own job for adapters sets. A few suites expect a deployment
an adapter made to answer otherwise than one Vercel's own builder made, and read it to know which they
are testing: with it set, they expect the adapter's answers; without it, the builder's.

`.github/workflows/deploy-tests.yaml` is the same thing on a runner, dispatched by hand and run every
night. No pull request runs it; to run it on a branch, dispatch it there
(`gh workflow run deploy-tests.yaml --ref <branch> -f target=node -f tests=all`). Its `tests` input takes
upstream paths, or `all` for everything the manifest allows; `shards` cuts `all` into that many pieces
(upstream's own `-g n/total`), and `only` runs one piece on its own, for taking a slice again after it
was cut short. On the runner's targets nothing is shared, so a run is cut as finely as the workflow cuts
— 64 pieces unless `shards` says otherwise, all at once. Every night both targets run the whole manifest
in two separate runs: the supported release (16.5.3, `NIGHTLY_NEXTJS_REF`) at 17:23 UTC (02:23 JST), and
the latest published `next@canary` at 18:23 UTC (03:23 JST). Each run builds and serves the applications
under Node.js 24 and under Node.js 26, so it has 256 jobs, the most a matrix holds. A dispatch picks
either or both with `node` (24 unless it says otherwise). The harness itself
runs on Node.js 24.24.0 either way, since Next.js's `run-tests.js` does not load on 26. Under 26, the
deploy and cleanup hooks put Node.js 26.15.1 first on their own `PATH` (`ADAPTER_TEST_NODE_DIR`), so the
application's install, its build and the server that serves it all run on it. The job summary and the
report name each lane: `node, Node.js 26`. The canary run reads npm's
dist-tag once and resolves that version's Git tag to a commit SHA, which every shard checks out. Its
plan summary names the version and SHA; a failed lookup stops the plan. Results and summaries stay
separate for each run, and canary failures are judged on their own version and commit, without the
supported release's reviewed exceptions. A third run each night, at 19:23 UTC (04:23 JST), takes what
the supported release skips in deploy mode, on both targets under both Node.js versions, in 8 pieces
([below](#what-nextjs-skips-in-deploy-mode)). Both targets run locally on the runner, with no hosted
deployment or credentials. What follows is a host's.

**Queueing behind one project, a full run is bounded by two of GitHub's limits at once**, and they pull in
opposite directions. The manifest selects around 1,100 suites, about six hundred of which deploy — the
rest declare `skipDeployment` upstream and pass in a couple of seconds. A shard runs for `total / n` plus
about three minutes of its own setup, and must stay under the 6 hours a job may execute; the last shard
waits for the other `n - 1` of those, and must start within the 24 hours a job may sit in the queue before
it is cancelled. Measured: a full pass in six shards took 11h41m, about two hours a shard, the last one
starting nine and three-quarter hours in — which is why a host of fewer than six projects is cut into `6`,
with room on both sides.

A settle is paid by every deploying suite: at its one-minute ceiling, about six hundred minutes across the
run, a hundred or so a shard — about four hours a shard at most, at six, still inside both limits. A host
that gives each deployment a URL of its own costs none of it (below).

Given a project per shard, none of that applies: the jobs all start at once, the queue limit never comes
near, and the run is one shard long. That is the section below, and it is the answer for a run much longer
than the measured one rather than a different number of shards — and, with six projects or more, the
default.

Without a host at all, `pnpm check:deploy-tests` runs the three hooks against a fake one: a fake
application, a fake API, and the real scripts. It is what CI runs, and what keeps the shell contract
(standard output, which variables a fixture's scripts can see, which file the build id comes from) and
the order of the calls from breaking quietly between runs against a real host.

`pnpm check:deploy-tests --group <host|environment|lifecycle-workspace|install-manager>` runs one
independent group. CI runs these groups on separate runners, each with its own applications, fake
hosts, deployment claims and harness process. Without `--group`, every scenario runs in its original
order. Poll intervals, settle checks and timeouts are the same for grouped and complete runs.

`pnpm check:deploy-tests-local [--target cloudflare|node]` runs the same hooks for real on this machine's
targets, with no harness: `fixtures/next-minimal` copied, installed and built by the deploy hook, asked
over HTTP, its markers read back through the logs hook, and its server gone after the cleanup hook,
which prints what the server said. CI
runs it for both targets on every pull request.

**On a host, serially, `-c 1`.** One project takes one fixture at a time, because a deployment replaces
the project's environment and changes which deployment its requests reach; a second fixture deploying while
the first is under test makes the _first_ fail, for a reason nothing in its own output explains. The
deploy hook refuses rather than let that happen, and says which application holds the project. On this
machine nothing is shared, and the workflow runs two at a time.

**Parallelism is bought with projects, one per shard.** `ADAPTER_TEST_PROJECT_IDS` holds them, separated
by whitespace, and the count is how many shards the workflow runs at once — a shard takes the id at its
own position, so nothing is pooled and no two shards share a project. Fewer ids than shards is a slower
run rather than a broken one: the extra shards queue behind the ids that exist. Six projects turn a
day-long serial run into an afternoon, and they are made on the dashboard, since the public API deploys
into a project and does not create one. Unless `shards` says otherwise, a run of `all` on a host is cut
into a shard a project — the ids in order, up to the first that repeats, at most 32 (`HOST_SHARDS`) — and
every shard runs at once; under six projects it is six shards, one after another. A slice taken again
with `only` names the run's `shards` as well, since the split follows the list.

**A project's run still under way is waited for.** A host deploys one run of a project at a time and
refuses the next finalize while one is going (`run_in_progress`). That run is the previous fixture's —
one that outlasted the suite's hook timeout, which the host goes on deploying, or one whose last steps
the host finishes after it has said the deployment is live — and it ends on its own, so the hook waits
for it (ten minutes at most) rather than failing the fixture after it. The workflow gives a suite's
hooks twenty minutes (`NEXT_E2E_TEST_TIMEOUT`): the wait, and a fixture of a few hundred prerendered
pages, which takes a host minutes to bring in. No wait of the deploy hook goes past that time: the hook
stamps when it began, and a wait the harness would cut off in the middle — a request to the host under
way included — is ended first, saying what it was waiting for (`src/hook.ts`). Nor is a finalize asked
for once that time has passed: the run it began would be one nobody waits for.

**That refusal is one machine's.** The claims are files in the machine's own temporary directory, so a
run on a laptop and a dispatched workflow run cannot see each other, and the API has nothing to hold a
lock in. Between runners the rule is the workflow's `concurrency` group; between a runner and a terminal
it is whoever dispatched them. If two must overlap, give the second its own project.

## On a Cloudflare account

`.github/workflows/deploy-tests-account.yaml` deploys every application to a Cloudflare account, by the
command each adapter's own users deploy with, and runs the same suites against each. It is started by
hand, on `main` alone:

| Input           | What it says                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `adapter`       | `upwind`, `opennext`, `vinext`, or `all` three                                                                                  |
| `nextjsRef`     | A release tag of Next.js                                                                                                        |
| `tests`         | Paths of suites — three small ones by default — or `all` for the whole manifest, which takes hours                              |
| `shards`        | How many pieces `all` is cut into, for each adapter                                                                             |
| `only`          | One of those pieces, to take it again on its own                                                                                |
| `parallel`      | How many jobs run at once. They share what the run may ask of the API, so more of them is not faster for long                   |
| `functionLimit` | The most a Function of upwind may be, in MiB, so that an application over it is [split](#an-application-split-across-functions) |

What deploys, and what is given to it:

| Adapter    | How it deploys                                                                                     | Its caches                                          |
| ---------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `upwind`   | `upwind deploy --prebuilt`, packed from the commit the run is of                                   | upwind's own                                        |
| `opennext` | `opennextjs-cloudflare build`, then `deploy`, at the version `adapters/opennext/package.json` pins | R2, with Durable Objects for the queue and the tags |
| `vinext`   | `vinext init`, `vite build` and `vinext-cloudflare deploy`, at `adapters/vinext/package.json`'s    | Workers KV for data                                 |

None of the three is given a binding to Cloudflare Images: one lists, uploads and deletes
[every image of the account](https://developers.cloudflare.com/images/storage/binding/), and it would be
in the hands of the applications. Images are served as they are, so a suite that asks for a transformed
one fails for that and not for its adapter.

### An application split across Functions

`upwind deploy` splits the routes of an application across several Functions, each a Worker of its own,
where one would be over the 64 MiB Cloudflare takes a Worker at. The applications of the suite are far
smaller, so a run as it is says nothing of a split one. `functionLimit` holds a Function to fewer MiB
(`UPWIND_FUNCTION_LIMIT_BYTES`), and an application over that many is split the way one over 64 is: by the
same plan, behind the same edge, with a Worker on the account for each Function. The summary names the
suites whose application was split, and across how many Functions, since a suite passes the same either
way.

Every Function has Next.js's own server in it, some 2 to 3 MiB in Next.js 16.5, and an application with a
route that does not fit beside that is not built. So name a few suites, and a size between that and what
their applications weigh. [On this machine](#running-it), `ADAPTER_TEST_TARGET=cloudflare` and
`ADAPTER_TEST_FUNCTION_LIMIT_BYTES`, in bytes, build and serve them the same way first, and the build
says what each Function weighs.

### What the account needs

The `cloudflare-suite` environment of this repository, open to `main` alone and with no custom
protection rule, holds three settings:

| Setting                 | Kind     | What it is                                                           |
| ----------------------- | -------- | -------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | secret   | A token of the account's, with an end date and the permissions below |
| `CLOUDFLARE_ACCOUNT_ID` | secret   | The account's id                                                     |
| `DEPLOY_TESTS_DOMAIN`   | variable | A zone of that account's, such as `example.com`                      |

- **The token**: Workers Scripts, Workers KV Storage and Workers R2 Storage, each to edit, on the
  account; Zone to read and Workers Routes to edit, on that one zone.
- **The zone**: a proxied wildcard record (`*`, `AAAA`, `100::`), and a configuration rule for the hosts
  that start with `dt-` that turns off what rewrites a page or stops a client that is not a browser —
  Browser Integrity Check, Web Analytics, Email Obfuscation, Rocket Loader. A more specific record or
  route wins over these, so the zone's other hosts are served as before. Bot Fight Mode has to be off
  for the whole zone: [no rule skips it](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/).
  `workers.dev` would not do:
  [the Cache API does nothing there](https://developers.cloudflare.com/r2/examples/cache-api/),
  and upwind's edge and OpenNext's tag cache are built on it.
- **The account**: a `workers.dev` subdomain, R2 turned on, and room for a hundred more Workers and routes.

Two jobs look at all of it before Next.js is built in any other. `sweep` reads the settings, and deletes
what a run of over a day ago left; `preflight` looks whether there is room, and deploys one small Worker to
see the domain reach it. The run stops at whichever fails, which says what is wrong.

### Who holds the token

Deploying a Worker takes a token that can write every Worker of its account. A run installs, builds and
serves some six hundred applications, and each adapter's command runs their code as it deploys them. So
nothing that is not this repository's own ever runs beside the token:

- One process holds it, the relay (`src/account/relay.ts`), as an operating-system user that runs nothing
  else. The suite, Next.js, the applications and all three commands run as another user, which cannot
  become root, see the relay's process or files, or change what the job runs after it
  (`scripts/account-job.sh`). `src/account/probe.ts` tries each of those before anything is built.
- The commands send their requests to the relay, with a token that is none. It asks Cloudflare for what a
  deployment is made of, on names it gave out itself, and refuses everything else
  (`src/account/policy.ts`). A Worker with a binding to anything but its own application's parts is
  refused as it is uploaded (`src/account/upload.ts`). The one that fills OpenNext's cache, which every
  application's deployment runs under the same name, may bind any of the job's.
- The jobs that look at the account and clean it up run this repository's code alone, on Node.js, with
  nothing installed.

What it leaves open is the applications of a run to each other. Those of one job run as one user and use
one relay, which does not ask who is asking, so the code of one could change another's Workers and stores
while they are up. And all of them share the zone: one can set a cookie for the whole domain, and the
zone's cache is one.

### What is made, and what is deleted

Every application gets a Worker, a route and storage of its own, called
`dt-<run id>-<when it was made and a random part>`, and everything goes again after its suite. Three
things delete, and only what has exactly that form: the relay, what its own shard made; `cleanup`, what
the run made; `sweep`, before a run, what is over a day old. Nothing else on the account is ever deleted.

Cloudflare refuses an account's every request for five minutes past
[1,200 in five minutes](https://developers.cloudflare.com/fundamentals/api/reference/limits/). A run
keeps to 600, cut evenly between the jobs that run at once, and waits as long as a `429` tells it to
(`src/account/budget.ts`). Deploying and deleting one application took 54 requests with upwind, 21 with
OpenNext and 16 with vinext, against an account held in memory; two more Functions took upwind eight
more.

### How to read its results

It is an inventory and not a gate. A suite that fails, or an application an adapter does not build, is a
result, and the run stays green. It is red where the run did not work: a suite that left no result, an
operation that was refused, or something still on the account.

The summary has each adapter's counts, the versions and settings they were made with, and the suites that
came out differently between adapters. The manifest and the way of counting are the same for all three;
`REVIEWED.md` is about upwind and plays no part. The artifacts hold the names and statuses of cases, never
a message or an address, since anyone can read them.

`pnpm check:deploy-tests-account` goes through a deployment without an account, on every pull request:
`fixtures/next-minimal` is built and deployed by each adapter's command, through the relay, to an account
held in memory, and taken down again — by upwind's a second time, split across Functions. It does not
show what only Cloudflare does: whether a token has the permissions it needs, whether a route takes
effect in time, and whether the Worker that fills OpenNext's cache runs — here it is uploaded, and the
account writes what would have been sent to it.

## What the numbers do and do not mean

A run is an inventory of observed compatibility, not an assertion that every feature is supported.
Beyond that, these limits are worth knowing before reading a failure as this adapter's:

- **The fixture's build lifecycle runs in order.** The deploy hook uses
  `pnpm --config.enable-pre-post-scripts=true run build`, so `prebuild` can prepare files before
  Next.js reads the configuration and `postbuild` runs only after success. The harness's separate
  `post-build`, appended to its build command, still runs once. A package without a build script
  falls back to `next build`. Every stage runs without the deployment tool's credentials, and the
  log starts with the adapter's markers derived from the built bundle.

- **A fixture's environment is its own `.env` files, and the suite's own variables over them** —
  those of them that differ from the harness's. A
  suite's `env` (`createNext({ env })`) is what Next.js's deploy mode gives a Vercel deployment as its
  environment; its harness hands it to the hook on top of its own environment. The hook reads the
  harness's environment as that process was started (`/proc/<pid>/environ`) and gives the deployment
  what it was handed beyond it (`src/suite-env.ts`) — nothing of the machine's, which the harness held
  too. Two limits of reading a difference: a suite's variable with the very value the harness started
  with is not told apart, and is not given; and a variable the harness's process sets as it runs is
  taken for the suite's unless it is named. Named and never given: the shell's own (`PWD`, `OLDPWD`,
  `SHLVL`, `_`), Next.js's harness's (`TEST_FILE_PATH`, `NEXT_TEST_*` but for the
  `NEXT_TEST_CACHE_TAG_PREFIX` a suite sets), Jest's (`JEST_*`), the stack
  size Next.js sets in any process that loads its native bindings, the harness included
  (`RUST_MIN_STACK`, at Next.js's own value: a suite's other value is given), `NEXT_DEPLOYMENT_ID` (the
  host gives a deployment its own), this tool's (`ARKOR_*`, `ADAPTER_TEST_*`), and what a `.env` file
  is never given either (`NODE_ENV`, `__NEXT_PROCESSED_ENV`). The hook's log names the suite's
  variables it found, never their values. A harness whose environment cannot be read is said on the
  hook's standard error; a machine without `/proc` is one such case.
  Every variable goes up as a secret, except a value too short for the API to take as one, which goes
  up as it is and is named in the log: Next.js's deploy mode gives every fixture kept as a directory
  `NEXT_PRIVATE_LOCAL_DEV=1`. What a suite hands over is Next.js's own test data, and refusing a short
  value would fail the suite on how it is stored rather than on what the adapter did. A variable
  something else gives the harness's process as it runs is taken for the suite's too, and goes up as
  it is where it is short: one more reason to load nothing sensitive into that process.
  A machine without `/proc` gives a deployment its `.env` files alone, and a suite whose application
  reads a variable that arrives only through its harness fails there.
- **The adapter under test has no cache unless one is plugged in.** This repository's adapter, as its
  default export, is configured with nothing, so its Functions answer every cache read a miss: no
  data cache, no `use cache`, no page kept between requests and no regeneration seen. Every suite that
  asserts on caching or revalidation fails for that alone. A host that plugs its cache in
  (`createAdapter({ cacheHostModule })`) tests what it deploys by naming that adapter in
  `NEXT_ADAPTER_PATH`, which the deploy hook then uses instead of its own. A host that serves the
  runtime cache behind its own edge can instead have this adapter carry its Function host
  ([`ADAPTER_TEST_CACHE=hosted`](#the-runtime-cache-on-a-host)).
- **A `next.config.ts` that Node.js loads itself is built the way Next.js's own CI builds it.** The
  suites under `next-config-ts-native-ts` and `-mts` await at the top level of their configs on
  purpose, and Next.js's CI builds them alone with Node.js's loader turned on
  (`__NEXT_NODE_NATIVE_TS_LOADER_ENABLED=true`, `NODE_OPTIONS=--experimental-transform-types`). The
  deploy hook selects that loader for those suites, by the test file `run-tests.js` names in
  `JEST_SUITE_NAME`, and adds the transformation flag only on runtimes that support it. Node 26
  uses its built-in type stripping. Run outside `run-tests.js`, these suites fail as they would anywhere.
- **`non-ascii-cache-item-name` and `use-cache-streaming-revalidation` are built with `VERCEL=1`.**
  Each fixture leaves its cache to the deployment only where `VERCEL` is set at build. Otherwise the
  first configures a handler that keeps nothing, and the second a `remote` handler that keeps its
  entries in the memory of one process, while the cases they run when deployed expect values to stay
  cached across requests — on a host, across isolates. The deploy hook sets it for those suites' builds
  alone, by `JEST_SUITE_NAME`, so that the cases test the deployment's cache, as they do on Vercel. The
  deployment itself is not given it.
- **No runtime logs.** The API serves a built deployment's build log, and an uploaded deployment has
  none, so what the logs hook shows is the build and the deployment. A suite that asserts on server
  output may fail for want of it.
- **Which deployment answered is proved by an asset, where one can prove it.** A `HEAD` for one of the
  bundle's static files, with its digest as the expected `ETag` — one whose answer the build's own
  routing would not have decided, since a middleware matcher, a redirect or rewrite ahead of the
  filesystem, or a `headers()` rule that sets `ETag` would each leave the host answering correctly with
  something that is not that digest. Which of them apply to the probe's own request is asked of the
  host's own `middlewareApplies`, so a rule conditioned on a header the probe does not send does not
  disqualify an asset. A path carrying the build id is preferred, because it is the one digest another
  deployment cannot have: the public endpoint exposes no deployment id, so where the only candidate is a
  content-addressed asset — shared across deployments on purpose — or an unchanged `public/` file, the
  digest is evidence that the file is served and not that this deployment served it. The log says which
  of the two it had.
  Where the build has no such file, the host's own account of which deployment is current is the whole
  of the evidence, and then any answer at all — including a `5xx`, which a route-only application may
  mean — counts as served. Both cases say so in the log. A redirect is the one answer that can never
  become the digest, so it is given thirty seconds — a host can name the new deployment before every part
  of it has caught up, and what answers in between is the previous fixture, which may redirect everything — and
  then said plainly: a project that is access-protected, or something in front of it redirecting static
  files, rather than a quarter of an hour of polling.
- **Where the host gives a deployment a URL of its own, the suite goes there.** Such a URL — the `url`
  of the deployment as the API answers it — serves that deployment and no other, so nothing below about
  the deployment before it applies: the probe asks there, and nothing is settled. The answer that says
  the deployment is live is read once more when it carries no URL yet; a host that gives none leaves the
  project's URL, and the log says so.
- **A request that reached the new deployment proves that it did, and no more.** A host that brings a
  deployment in place by place can answer the probe with the new one and the suite's next request with
  the one before — seen in a full run, where pages a suite received carried Next.js's own `data-dpl-id`
  naming an earlier fixture's deployment while other requests of the same suite reached their own. How
  long that lasts is the host's to know, so it is the operator's to say: `ADAPTER_TEST_SETTLE_SECONDS`
  is waited out in full before the suite starts, from the first request this deployment is known to have
  answered: the application's own page — through a redirect or two on its own host, since a root with a
  base path or a locale redirects to where the page is — whose `data-dpl-id` is waited on while it still
  names the deployment before. Not the probe's file — a file is at best this build's, and two deployments of one
  build share all of them (the same fixture deployed again, or a constant `generateBuildId`). Not from the host naming
  the deployment, because a host may name one before the switch has reached any request; and where no
  page names a deployment either, the probe is the best there is and the log says so. It is paid once
  per fixture, so it is worth setting to the host's real bound rather than to a round number above it,
  and it stops at a minute: around six hundred of the manifest's suites deploy, and a minute each is as
  much as the workflow's default split has room for. A host that takes longer than that to bring a
  deployment in everywhere is not one this setting can serve — more projects shorten the queue, not the
  wait. The page is asked for only when a settle is set, and is a request the application's own tests did
  not make: a fixture whose tests count its first visit may see one more.
- **The Next.js under test must be inside `SUPPORTED_NEXT_RANGE`.** Outside it the host refuses every
  deployment, and the suite reports every suite as failed for a reason that has nothing to do with the
  test. Inside it, 16.2 does without the content-addressed `/_next/static/immutable/*` — it ignores the
  option the adapter sets, while still marking files `immutable` for caching — and the deploy hook
  reports that as it finds it: the marker the harness reads is whether the bundle has a file under that
  path, not a constant.

Deployments are left in place. The API has no delete, and a host retires what a later deployment
replaces; the cleanup hook gives the project back and nothing else.

One environment note, from a machine that needed it: where IPv6 is advertised but unreachable, every
call waits out the happy-eyeballs attempt first.
`NODE_OPTIONS=--network-family-autoselection-attempt-timeout=2000` is what made it bearable.
