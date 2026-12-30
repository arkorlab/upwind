# upwind

**Deploy your existing Next.js app to Cloudflare Workers or Node.js.** Built on the official Next.js
Adapter API, Upwind keeps your `next build`, Cache Components and streaming.

Upwind is the open-source Next.js adapter by [Arkor](https://www.arkor.dev/), and this package is its
command line. Your app keeps its own Next.js and its own `next build`; the build also writes one
deployment, `.arkor/`, which runs on Cloudflare Workers or on Node.js.

- **It behaves as Next.js does.** Next.js ships its own test suite for deployments. On Next.js 16.5.3,
  Upwind passes 4,786 of the tests and fails none. OpenNext fails 1,109, and vinext 1,147.
  [The results, and how they were measured](https://upwind.surf/docs/resources/comparison)
- **Cache Components and Partial Prerendering work on Workers.** The edge sends the prerendered shell
  from storage at once, and a Function streams the rest.
  [Run the example](https://upwind.surf/docs/deploy/cache-components)
- **It handles the Worker size limit.** An app too large for one Worker is split across several as you
  deploy it, with nothing to configure and no change to your code.
  [Large applications](https://upwind.surf/docs/develop/large-apps)
- **It costs less than Vercel Pro, on a larger network.** Workers Paid starts at $5 a month for the whole
  account, with no charge for data transfer. Vercel Pro starts at $20.
- **Your code stays as it is.** Nothing in your pages imports Upwind, and leaving takes one diff.

## Start

**On an app you already have**, in its directory, with Node.js 24.10 or later:

```bash
npx upwind@latest try                 # builds and checks a temporary copy, and says whether it works
npx upwind@latest migrate --dry-run   # says what would change in the app itself; writes nothing
npx upwind@latest migrate             # shows the changes, and asks before it writes them
```

To look at a checkout you do not trust yet, run `npx upwind@latest migrate /path/to/app --dry-run` from
an empty directory outside it. It reads the app and runs none of its code.

After `migrate`, install, and run `upwind build` and `upwind preview --check`, which checks the build in
the local Workers runtime. None of this needs a Cloudflare account. **For a new app**, `pnpm create upwind`.

**With a coding agent**, tell it:

```text
Set up https://upwind.surf/SKILL.md and try Upwind on this project.
```

Agents: read [SKILL.md](https://upwind.surf/SKILL.md) before the first command, and work on the user's
app. When in doubt, run only `npx --yes upwind@latest migrate <app> --dry-run --json`, which reads the app
and writes nothing. Ask which app when there are several, do not upgrade Next.js, and run nothing with
`deploy` in it, `--dry-run` included.

[Documentation](https://upwind.surf/docs) ·
[Add Upwind to an existing app](https://upwind.surf/docs/get-started/existing-app) ·
[Commands](https://upwind.surf/docs/reference/cli) ·
[Release status](https://upwind.surf/docs/resources/release-status)

## `upwind dev`

You get the same Next.js server as `next dev`, including Fast Refresh. Upwind adds local
storage and answers `/__upwind` on the same port. Your pages still come from Next.js.
Nothing gets deployed.

```bash
pnpm add -D upwind
pnpm upwind dev
```

To run the development server on Bun, use `bun --bun upwind dev`. This experimental mode
uses Bun's CommonJS loader for Next.js development hooks. Fast Refresh and WebSocket
routes were tested with Bun 1.4.5 on Next.js 16.4.6 and 16.5.1.

`upwind` alone is enough to serve an application and to answer `/__upwind`. A project that also has
`@stayingupwind/adapter` installed — which is what builds the deployment — gets the second half of the
arrangement below as well, where the prefix is reserved inside Next.js's own routing.

In 0.11.0, look for **Local** to open your app and **Status** to check Upwind
(`Internal` in 0.10.0). Here's what a first run looks like in an interactive terminal.

```text
  🐬 upwind dev <version>

  Local   http://127.0.0.1:3000
  Status  http://127.0.0.1:3000/__upwind

  Same Next.js server as `next dev`.
  Upwind adds local storage in .upwind/. Nothing gets deployed.

  Applying modifyConfig from upwind
  Upwind handles /__upwind. Next.js serves your pages and /_next.
  ✓ Next.js 16.5.3 ready in 1127ms

  Test on Workers locally after Ctrl-C
    pnpm upwind build && pnpm upwind preview --check
```

When a config change restarts the server, you'll see the current URL and readiness again.
Upwind skips the introduction and the suggested commands on these restarts.

Open the `/__upwind` URL above to check that Upwind is running. Look for `"ready": true` and
the version of Next.js. The adapter path is the one the CLI suggested to Next.js. An `adapterPath`
in `next.config` takes precedence. `Applying modifyConfig from upwind` means Next.js is loading the
Upwind adapter. Under `upwind dev` the adapter reserves `/__upwind` in the dev server's routing.

Next.js still renders your pages, serves `/_next` and handles Fast Refresh.
If you see a [`turbopack.root` warning](https://upwind.surf/docs/resources/troubleshooting#the-turbopackroot-warning),
Next.js is telling you which folders it can load code from. If it picked the right workspace,
you can leave your lockfiles alone.

Want to try your app on Workers locally? Stop the dev server and run these commands.

```bash
pnpm upwind build
pnpm upwind preview --check
```

Check that this build wrote a Workers bundle to `.arkor/bundle.json`. A Node.js build can
leave an older Workers bundle there. To try the Workers build in a browser, run
`pnpm upwind preview` and open the URL it prints.
When you start dev again with a bundle in `.arkor/`, the banner shows how to preview that
last build. Rebuild to include changes made since.

## What it wraps

upwind listens, and Next.js runs in the same process behind it, started the way Next.js documents a
custom server:

```
client → upwind's http.Server
          ├─ /__upwind, /__upwind/… → answered here; Next.js never sees it
          └─ everything else        → next({ dev: true }) → prepare() → getRequestHandler()
upgrade  → Next.js HMR/origin checks → application router → native WebSocket response
```

That API is a thin wrapper over the same `getRequestHandlers` the `next dev` worker runs, so the dev
bundler, HMR, the error overlay and the request log are the ones Next.js would have used — in this
process, on this port, with no second server and no proxy hop in between.

What Next.js's _parent_ process does, `upwind dev` does: the banner, and starting the server again
when it asks to be restarted. A restart has to be a new process, because what is thrown away is
everything the old one loaded, so `upwind dev` is two processes — a supervisor, and the child that
serves. Exit code 77 means "start me again"; that is Next.js's own `RESTART_EXIT_CODE`, and both a
change to `next.config` and the error overlay's restart button leave with it.

The third thing that parent does is keep `AGENTS.md` (and, before Next.js 16.4, a `CLAUDE.md`
beside it) the way `next dev` keeps it. `next dev` maintains blocks of its own there: the agent-rules
block, which says this major is not the Next.js the agent was trained on, and from 16.5 a second one,
telling an agent to follow the upgrade reminders Next.js prints. When each is written is the
release's call — 16.3 and 16.4 write the rules block only when an AI coding agent runs the server,
16.5 on every run — and `upwind dev` does not make it: it has the project's own Next.js keep them,
from 16.4 by calling the very functions `next dev` calls, in the same order and with the same
switches, so the file ends up as that release's `next dev` would leave it. `agentRules: false` and
`experimental.agentUpgrade: false` in `next.config` take the blocks out here as they do there; on
16.3, which never takes the rules block out, `agentRules: false` stops it being written.

The banner says one more thing when it has to: a project whose Next.js is older than the newest
release carrying security fixes is told so, right under the version line. `upwind` and
`@stayingupwind/adapter` name the same floor, and the adapter says it again once a build is written.
It is worth saying in both places, because the two are exposed to different things: a deployment's
Function carries the project's own Next.js, the React Server Components transport it vendors
included, and a development run also optimizes `/_next/image` itself, where a deployment answers
that path without Next.js in it. Nothing is refused — the run is yours, and a project held to an
older Next.js still has to be runnable.

Everything is resolved from the project, not from this package: the Next.js that runs an application
is the copy the application itself depends on, and so is the adapter below.

## WebSocket development

`upwind dev` supports WebSocket Route Handlers automatically. Use the same `WebSocketPair` and
`Response(null, { status: 101, webSocket })` that the Worker uses, or the explicit
`handleNodeWebSocket(request, callback)` helper from `@stayingupwind/sdk/websocket` for supported
`ws` and Socket.IO upgrade callbacks. The SDK helper uses the same bounded adapter in development
and deployment; attaching a Node listener or opening a listening port is not required.

To keep a direct `next dev` command, preload the development bridge before Next starts:

```bash
NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--import upwind/websocket-dev" pnpm exec next dev
```

The preload starts local SDK resources once in the actual Next server process, including Durable
Objects. It does not claim local storage in the Next CLI parent. When used with `upwind dev`, both
entrypoints share the CLI's existing resource owner and startup options.

Next handles its own HMR and development origin checks first. Application upgrades then run through
its ordinary routing, including `proxy.ts`, rewrites, headers and cookies. An external rewrite keeps
Next's WebSocket proxy. Accepted connections close when the development server stops or restarts.
The preload is development-only and is not imported by deployed Workers or `next start`.

## `/__upwind`

Answered by the front door, which is why it answers while the application is still compiling and
while a compile of it is failing — what you ask when nothing works must not depend on the thing that
is not working.

| Path               | Answers                                                                      |
| ------------------ | ---------------------------------------------------------------------------- |
| `/__upwind`        | what this run is: versions, address, project directory, the adapter it named |
| `/__upwind/health` | `200` once Next.js is ready, `503` while it is starting                      |

```console
$ curl -s localhost:3000/__upwind
{
  "upwind": "0.11.1",
  "next": "16.5.3",
  "ready": true,
  "address": "http://127.0.0.1:3000",
  "prefix": "/__upwind",
  "projectDir": "/home/you/app",
  "adapter": "/home/you/app/node_modules/@stayingupwind/adapter/dist/index.js",
  "startedAt": "2026-09-26T08:22:21.884Z",
  "readyInMs": 1127,
  "endpoints": [
    "/__upwind",
    "/__upwind/health"
  ]
}
```

The rules every endpoint here is held to:

- **`GET` and `HEAD` only.** Anything else is `405`. When something here has a reason to change
  state it will need more than a method, because a page on another origin can _send_ a request to
  this port.
- **No `access-control-allow-origin`, ever.** The same-origin policy is the whole of the protection
  a developer's machine has here: another origin may send a request, and must not be able to read
  what came back.
- **`cache-control: no-store`.** Every answer describes a moment.
- **An unknown path answers with the paths that are known**, so a typo in a tool's URL says so
  rather than looking like a server that is not running.
- **HTTP only.** These internal endpoints are not WebSocket endpoints. The project's WebSocket
  Route Handlers and Next's HMR use Next's upgrade listener.

## The prefix is reserved twice

`/__upwind` never reaches the application's router, because the front door answers it first. That is
the whole of the arrangement in the ordinary case.

A request can still arrive at Next.js's router from inside — a middleware that rewrites to
`/__upwind/…`, a request Next.js makes of itself — and without a reservation a catch-all route the
project happens to have (`app/[...slug]/page.tsx`) would answer it. So `upwind dev` also points
Next.js at `@stayingupwind/adapter` (through `NEXT_ADAPTER_PATH`, and only if nothing already names
an adapter), and the adapter puts the prefix in `beforeFiles` — ahead of the filesystem — pointing at
this server's own address, which it reads from `UPWIND_DEV_ADDRESS`.

Nothing of that happens under a plain `next dev`: with no upwind in front there is no address to
send anything to, and the adapter leaves the project's routing exactly as the project wrote it. A
project's own `rewrites` are kept in the list they were declared in either way.

## `upwind build`

```bash
pnpm upwind build
```

The project's own `next build`, with the adapter named and with the project's storage bound. The
bundle under `.arkor/` is `@stayingupwind/adapter`'s work and the build is Next.js's; what was
missing was the thing `upwind dev` already does, which is to say _which_ adapter, resolved from the
project rather than from wherever this CLI is installed.

`upwind build --webpack` runs `next build --webpack`: the one flag of `next build`'s that is passed
on, since Next.js chooses its bundler from the command line alone, and stops a Turbopack build of a
`next.config` that has a `webpack` function. The build is otherwise the same one, which a
`next build --webpack` the project runs itself is not: that one is told of no host for the runtime
cache, which is next, so every cache read in it is a miss, and `upwind deploy` does not take it.

The adapter is also told of the runtime cache's host, which goes into every Function the build
writes, as it goes into a deployment's: where a runtime cache is bound — under `upwind preview`, or
deployed by `upwind deploy` — a Function reads and writes it through that host, and without one,
every read is a miss. Where none is bound, the host finds nothing to reach and stays out of the
way. A build whose environment names an adapter (`NEXT_ADAPTER_PATH`) or a host
(`UPWIND_CACHE_HOST_MODULE`) of its own is left as the environment says, and one whose adapter is of
another version than `upwind` is built without the host, and says so: the host is `upwind`'s own,
made for the runtime of its version.

A build with this command's host in it is one this command serves, and is split across Functions
where a deploy's would be ([below](#upwind-deploy)), so that `upwind preview` runs what
`upwind deploy` makes. One that names an adapter or a host of its own is served by whoever named it,
and is split only as that adapter's `functions.split` says.

### Experimental Bun builds

Run `bun --bun upwind build` for the default Cloudflare target. The adapter uses Next.js
worker threads because forked workers can stall while collecting page data. When the
TypeScript compiler API is available, Next.js uses it for type checking because Bun can
lose output from the detached compiler process.

For Cloudflare builds that use local storage, the CLI loads the storage runtime before
prerendering. Bun threads share a process ID, so the adapter uses a single rendering
worker even if `experimental.cpus` specifies more. This keeps the local database under
one writer. Custom adapters that enable worker threads must also set `experimental.cpus`
to `1` and `experimental.memoryBasedWorkersCount` to `false` for local storage. The CLI
rejects concurrent prerender threads and waits for an exiting pool to release storage
before the final static export starts using it.

## Native Node.js

```bash
upwind build --target=node
upwind start [directory] --port 3000 --hostname 0.0.0.0
```

The native target emits `.arkor/node/` and runs on Node.js 24.10 or later. An explicit adapter
`target` conflicting with the CLI's target fails the build. Cloudflare remains the default.
Node builds neither start local Cloudflare storage nor include Workers-only compatibility patches.

For an experimental native build with Bun, run `bun --bun upwind build --target=node`
and then `bun --bun upwind start` or `bun .arkor/node/server.mjs`. Use Node.js for raw
TypeScript dependencies that require Node's strip-only syntax validation.

`start` accepts `-p, --port` (`PORT`, otherwise 3000), `-H, --hostname` (otherwise `0.0.0.0`),
`--origin`, `--cache-dir`, `--keepAliveTimeout`, and repeated `--env-file` arguments.
`--keepAliveTimeout <ms>` sets how long an idle connection stays open after its last answer, as
`next start --keepAliveTimeout` does: a whole number of milliseconds from 1 to 2147482647, the
longest Node.js can keep once it adds its 1 s buffer. Without it, Node.js's default stands, and the
server closes an idle connection about 6 s after its last answer. A client that sends on a pooled
connection just as the server closes it gets `ECONNRESET`, so behind a proxy that keeps connections
open longer, set it above the proxy's idle timeout. Existing environment variables
win over environment files; a later file wins over an earlier one. With `--origin`, the application
sees that public origin even behind a TLS-terminating proxy. Client forwarding and internal control
headers are removed at the public boundary. Without it, the direct HTTP request's Host is used.
A Server Action's own requests, for the page it redirects to or for an action another page holds,
then go to the address the server bound, whatever that Host names. They do not pass the proxy in
front of the server, as they do not with `next start`; with `--origin` they go to that origin.

The artifact can be relocated and started with `node server.mjs`. For direct execution set `PORT`,
`UPWIND_NODE_HOSTNAME`, `UPWIND_NODE_ORIGIN`, `UPWIND_NODE_CACHE_DIR`, or `UPWIND_NODE_KEEP_ALIVE_TIMEOUT`
as needed. The writable cache
defaults to `.upwind/node-cache/<deploymentId>/`, relative to the original working directory (the
project directory for `upwind start`), outside the immutable artifact. When direct execution starts
inside the artifact, the default instead uses its parent's `.upwind/node-cache/`. Persist that directory across
restarts. One process owns a deployment cache; a second process opening it is refused. Rebuilding
creates a new immutable deployment and a distinct cache scope. Native addons must match the runtime's
OS, architecture, and Node ABI.

Routing, middleware/proxy, PPR streaming, Server Actions, RSC, ISR and tag invalidation use the shared
runtime. `/_next/image` resizes and re-encodes with `sharp`, as `next start` does: the build copies
it, with its platform binding and `libvips`, from beside the project's `next` (of which it is an
optional dependency) into the artifact. Without it, images are served as their sources are, and the
server says so once. What `sharp` is handed is held to the limits of Next.js 16.5.2, whichever
supported release the project has: a TIFF, or a PNG more than 65,535 pixels on a side, is served as
its source is; a PNG with more than 1,000 chunks ahead of its image data is refused; and of an
image's EXIF only the orientation is read. An optimized image of up to 8 MiB is kept on disk under
the cache directory for as long as clients are told they may keep it: as many bytes as
`images.maximumDiskCacheSize` allows, by default half the free disk. Responses are gzip-compressed as `next start`
compresses them, unless `next.config` sets `compress: false`. Cloudflare storage, Durable Objects, Containers,
Cloudflare Workflows, hosted Workflow Worlds, route gates, host cron jobs, and edge CSP nonce handling
are unavailable on this target and are rejected when declared. Project instrumentation remains
available. This target does not connect a Cloudflare edge to a Node origin or coordinate caches
between servers.

On SIGINT or SIGTERM the server stops accepting requests and drains accepted responses, handler work,
`waitUntil` tasks and cache writes for up to 30 seconds. A crash or the shutdown deadline can still
interrupt application work; the task group is not a durable queue.

## Storage during a build

A page can read the project's own storage while it prerenders — `generateStaticParams` pulling its
slugs out of D1 is the case this is for — and `upwind build` is what makes that possible: it hands
the process that renders a runtime bound to `.upwind/`, the same one `upwind dev` uses, and tells the
adapter to render in one process because a directory of storage belongs to one runtime at a time.
Either binds a store under each name the project's `deploy.storage` and `deploy.bindings` give one, so
`kv('SESSIONS')` finds here what it finds deployed; a kind the project names no store of has one all
the same, `UPWIND_D1`, `UPWIND_KV` or `UPWIND_R2`.

Two consequences worth knowing before you meet them.

- **A plain `next build` publishes no storage.** It still produces the same bundle, with the adapter
  named in `next.config`; what it cannot do is prerender a page that reads storage, and
  `@stayingupwind/sdk` says exactly that when it happens.
- **One worker collects pages** when the project has the storage reader installed. On Node.js
  you can override the count with `experimental.cpus`, but only the first process can access
  the storage. On Bun the adapter always uses one rendering worker for this build.

Neither applies to a project that never reads storage: without `@stayingupwind/sdk` installed, a
build is exactly what it was.

It is a convenience, not a requirement. A project whose `next.config` names the adapter itself —

```ts
import { createRequire } from 'node:module';

export default {
  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
};
```

— gets the same bundle from a plain `next build`, from CI, or from any other tool that runs one,
but for the runtime cache's host, which `upwind build` names through the environment: a Function
built without it is served by `upwind preview` with every cache read a miss, and refused by
`upwind deploy`. What `upwind build` adds is that a project which has _not_ written that line still
builds a bundle, and that a project with no adapter installed is refused rather than left with a
build that quietly produced none.

## On Vercel

**`VERCEL` is set, so this command names nothing.** An adapter named in a build takes the deployment
over, and on Vercel the deployment is Vercel's: `next build` writes a bundle under `.arkor/` that
Vercel does not read, and — on Next.js 16.3, which is what this was measured against — stops writing
the file traces Vercel's own build does: `next-server.js.nft.json` and
`next-minimal-server.js.nft.json` are absent from `.next/` when an adapter is named, and written when
none is. So `upwind build` on Vercel does not name the adapter and publishes no storage for one; what
runs is the project's own `next build`, and a line says so, because a command that stops doing the one
thing it is for owes you the reason. That build runs on the Node.js the Vercel project has, 22
included, where every other command asks for 24.10.

That is this command's half of it. The other half is the project's, and it is the half that decides:
**a `next.config` that names an adapter outranks anything the environment says**, including the
nothing this command now says on Vercel — so the block above, written unconditionally, produces a
bundle on Vercel too. A project that deploys to both writes it conditionally, and then one `build`
script serves both:

```ts
import { createRequire } from 'node:module';

const onVercel = process.env.VERCEL !== undefined && process.env.VERCEL !== '';

export default {
  ...(onVercel
    ? {}
    : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),
};
```

`create-upwind` writes the unconditional line, so a scaffolded project is one edit away from this.

And `NEXT_ADAPTER_PATH` still wins, for the build that means it: a job that runs on Vercel to produce
a bundle rather than a Vercel deployment names the adapter in the environment and gets one.

## `upwind preview`

```bash
pnpm upwind build
pnpm upwind preview
```

The build `upwind build` left under `.arkor/`, served on this machine as a deployment of it is
served — the edge in front, the runtime cache behind it, the Worker a Function reads the files its
build left out of it from, and the build's Functions — under one Miniflare, at
`http://localhost:3000/`. It is to `upwind build` what `next start` is to `next build`: it builds
nothing, so a change is seen once the project is built again, and it deploys nothing.

- **The project's `deploy` section is read as a deploy reads it.** The secrets `deploy.secrets` names
  are read from the environment, and each `--env-file` adds its variables, refused where a deploy
  would refuse them; `deploy.cspNonce` is the edge's; `deploy.hostnames` are the site, so a Function
  that asks its own site by one of them reaches this preview rather than the deployment; and each of
  `deploy.checks` is asked once the preview serves. The Functions are given those secrets and
  nothing else of this machine's environment: no `.env` file is read for them.
- **The stores `deploy.storage` and `deploy.bindings` name are bound under the same names**, each a D1
  database, KV namespace or R2 bucket of the preview's own: empty as it starts, as a new deployment's
  is, and gone when it stops. Nothing of `.upwind/`, which `upwind dev` keeps, is read, and nothing of
  the account. A PostgreSQL server the Functions connect to is reached over the network from this
  machine, on `localhost` too.
- **`deploy.images` has the edge transform images** as Cloudflare Images does for a deployment, here
  by Miniflare's Images binding: the same widths and formats, in bytes of its own encoder. Without
  it, each image is answered as it is.
- **The Workflow SDK's runs go on as they do deployed**, on the World a deployment keeps them in
  (`packages/workflow`), here under Miniflare: steps, sleeps, retries, hooks and streams. They last
  until the preview stops.
- **Native Cloudflare Workflows run from the build's artifacts**, with their own execution Workers
  and the project's declared KV, R2 and D1 stores. Instance operations use the SDK; state lasts until
  the preview stops. Builds without these Workflows keep the existing delivery stack.
- **What a preview would serve otherwise than the project is, is said, not left to be found.** A
  build older than files of the project — its sources, its configuration, an `.env` file, the
  lockfile an upgrade rewrote — is served as it was built, and the files are named. So is a Function
  built without the runtime cache's host, by an older upwind or a plain `next build`: every cache
  read of it is a miss.
- **A request that ends without an answer is printed with the reason.** Its visitor sees a 502 alone, and
  the application may have logged nothing: one that waits for what never comes is ended by workerd.
- **Cron jobs fire only with `--crons`.** Each job of the build is then a GET of its path on its
  schedule, in UTC, sent as a deployment's edge sends it — `user-agent: upwind-cron/1.0`, the
  schedule in `x-vercel-cron-schedule`, and `CRON_SECRET` as a bearer token where the secrets hold
  one — and each answer is printed. A `CRON_SECRET` no header carries as it is written, such as one
  with a line break in it, stops the preview before it serves. Without `--crons`, none fires: a
  preview beside a deployment of the same project would run every job twice, against whatever both of
  them reach. A job is not tried again, and one missed while the machine slept is not made up.
- **`--check` asks the build once and ends**, for a job in CI: every route and file of the build, as
  a deployment's edge has to answer it, and each of `deploy.checks`, as a deploy asks it before it
  switches. What a page or a handler that runs for each request answers is the application's own, so
  it asks for none: it names them, and asks each Route Handler `OPTIONS`, which Next.js answers once
  the handler's code has loaded. One that needs what a Worker has not, such as a native addon, fails.
  It ends with `1` where anything answered otherwise, and listens on a free port unless `--port`
  names one. It says which phase it is in and how long it has taken as it goes — a line redrawn on a
  terminal, a line a phase anywhere else — and ends with what it judged, passed, failed and did not
  judge; `--json` prints that as one JSON object.
- **It listens on the loopback alone**: on `--port`, else `$PORT`, else 3000. A port something
  answers on already is refused rather than moved from. Ctrl-C stops it; a second stops it at once.

Whether a deploy would take the project — its name on an account, the account's limits — is not a
preview's to say; `upwind deploy --dry-run` says it.

`upwind inspect /path` asks one path of the same build, served the same way, as an anonymous GET and
as a browser's navigation, and says how each was answered: its status, `x-nextjs-cache`, the edge's
decision, reason and cache source, and the time it took. Next.js's cache and the edge's are said
apart, and what no header says is `unknown`. Only a path of the build is asked: no URL, no redirect
followed, nothing of yours sent with it.

## `upwind deploy`

```bash
CLOUDFLARE_API_TOKEN=… pnpm upwind deploy
```

The project, deployed to a Cloudflare account of your own: the edge in front, the runtime cache
behind it, and each deployment's Functions as Workers of their own, the edge switched to a new
deployment only once the new one answers. `--dry-run` builds the project, checks the build and the
account, and says what a deploy would make there, changing nothing.

If a build declares its own Durable Objects, the dry run also checks their bundled exports and
shows the proposed owner Workers and conditional SQLite initialization. This is a preview only:
it does not verify namespace ownership or migration history, and normal deployment still rejects
these app-owned classes. Existing namespaces named in `deploy.bindings` are separate from this
proposal and remain untouched.

- **The build is a deploy's own.** It is `upwind build` with the deployment's id chosen first, so
  that every asset carries it; with the runtime cache's host in every Function, named to the
  adapter through the environment, so that the project's `next.config` needs no change; and with no
  storage published while pages prerender: a deployment's pages are never rendered from a
  development database. `--build-only` builds and stops, for a job that holds no credentials;
  `--webpack` makes the build webpack's, as it does for `upwind build`, and is refused where
  nothing is built;
  `--prebuilt` deploys what that build left, in a job that does.
- **An app too large for one Worker becomes several.** The project says nothing for it: an app that
  is over the limit in one Function, its largest prerendered pages left out of it, is built as
  several, each with routes that share their code. The build says why and how many, and the plan
  names each Worker and its size. `functions.split` in the project's configuration says otherwise:
  `true` splits past 40 MiB in all or 20 MiB of code, for Functions that start faster;
  `{ "maxMiB": 30, "maxCodeMiB": 15 }` past sizes of the project's own; and `false` never does. An
  app no split brings within the limit fails its build, which says which routes are in the way and
  what they need. See [how the adapter groups routes](../adapter/README.md#a-large-application-split-across-functions).
- **Credentials come from the environment, never a flag.** `CLOUDFLARE_API_TOKEN`, and
  `CLOUDFLARE_ACCOUNT_ID` where the token reaches more than one account. They are taken out of the
  environment before the project's configuration or its build runs, so neither is handed them, and
  with them every other variable `cf`, Wrangler, `cloudflared` or Cloudflare's SDK reads a
  credential from.
  Without a token, the login `cf auth login` left on the machine is used, or else the one
  `wrangler login` left: the profile that CLI uses in the project's directory, read where it keeps
  it, file or OS keychain, before the project's code runs, its token renewed as it expires. A login
  that is there and cannot be used is said, and no other is tried in its place.
- **The project says what it is given.** Its `deploy` section, in `upwind.config.ts` (or
  `upwind.jsonc`, `upwind.json`), names the project on the account, the hostnames the edge is
  reached on beside `workers.dev`, how many deployments to keep for rolling back to, the storage
  every Function is bound to, and the secrets read from the environment on every deploy.
  `--env-file` adds a file's variables to those secrets. Nothing is guessed from the code: storage
  a project does not name is not made.
- **Resources already on the account are bound, never owned.** `deploy.bindings` binds every
  Function to a KV namespace, an R2 bucket or a D1 database with the data it holds, a Hyperdrive
  configuration, another Worker (with an entrypoint), a Durable Object namespace another Worker
  owns, a Secrets Store secret or Images, by the identifiers Cloudflare's API takes. The SDK finds
  the stores, the Workers and the Durable Objects by the names given here. Each is checked before
  anything changes where the token can read it — one it cannot is said to be unchecked, and
  Cloudflare checks it at upload — and none is made, changed or deleted by a deploy, a rollback or a
  destroy. On this machine each store has a local one in its place, and the others have nothing.
- **What would be wrong is refused before the account is changed**: a Function built without the
  runtime cache, more Workers than the account can hold beside the ones it has, an account with no
  `workers.dev` subdomain to reach. Each is said, and the run ends. A project that signs users in
  with no secret among its secrets is warned of, since its auth configuration may name one itself;
  so is one with cron jobs and no `CRON_SECRET`, or one no header carries as it is written, since its
  routes may check none.
- **What can be refused without a build is refused before one**: no `CLOUDFLARE_API_TOKEN` and no
  login of `cf` or Wrangler for a deploy that reaches the account, an adapter missing or of another version, settings no deploy
  could use, a secret `deploy.secrets` names that nothing sets (not for `--build-only`, whose
  build holds no secret). Each is said with how to fix it and what to run again; the token is never
  asked for or printed, not even one no request can carry, which is refused by its variable's name.
  `--build-only` needs no token, looks for no login and reads no account.
  `--dry-run` needs neither: without one it says the account was not read, and with one it reads
  the account, and changes nothing on it.
- **The plan keeps apart what a first deploy takes for one number**: this deployment's Functions,
  the five Workers every deployment shares (seven where the application uses the Workflow SDK), what
  this deploy creates, the deployments kept to roll back to, and the most the project holds at a
  switch — estimates where the account was not read.
- **The result leads with the URL, the time it took and each check**, then what the cleanup did,
  and tells apart a new deployment live, one live already, one not switched to, and one switched to
  and not confirmed (exit `3`). `deploy.checks` takes `{ path, expect: [200] }` beside a path, for a
  path meant to answer with one status. `--json` prints one JSON result on stdout, and a failed run
  ends with a summary to share that holds no path, account, secret or log.
- **After a new deployment goes live, a terminal may be asked once** whether to star
  `arkorlab/upwind` with the `gh` you are signed in to (`[y/N]`); only `y` and Enter runs `gh api -X
  PUT /user/starred/arkorlab/upwind --hostname github.com`, nothing reaches GitHub before it, and the
  deploy's result and exit code are settled first. Never in CI, for a coding agent, with `--json`,
  or after a deploy that warned of anything; `UPWIND_NO_STAR_PROMPT=1` turns it off.
- **The account is on Workers Paid.** Its limits are the ones held to — 500 Workers an account,
  128 variables a Worker — and a deployment of a Next.js application needs them; on Workers Free,
  Cloudflare refuses at upload what goes past its lower ones.

```ts
import type { UpwindConfig } from '@stayingupwind/adapter';

export default {
  deploy: {
    name: 'shop',
    hostnames: ['shop.example.com'],
    storage: { UPWIND_D1: 'd1' },
    secrets: ['AUTH_SECRET'],
  },
} satisfies UpwindConfig;
```

### What a deploy makes, and how it goes live

For a project named `shop`, the account holds:

|                                                                   | What it is                                                                                                                                                                                                                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shop-edge`                                                       | The edge. Each deployment is a version of it, with that deployment's pointer fixed in it, so nothing is read before a visitor's first byte that the version could have been given. On `workers.dev` unless `deploy.workersDev` is `false`.                          |
| `shop-<deployment>-app`, `-app-2`…, `-mw`                         | Each deployment's Functions. On neither `workers.dev` nor a preview URL: only the edge reaches them.                                                                                                                                                                |
| `shop-cache`, `shop-cache-read`, `shop-prefetch`                  | The runtime cache's authority and read gateway, and the Worker a Function reads the files its build left out of it from. Reached by service bindings alone.                                                                                                         |
| `shop-agent`                                                      | What a deploy writes the stores through, on `workers.dev`, answering only a key the running deploy set and discards when it ends. The key writes files by digest, and the runtime cache only of the deployments that run makes or deletes.                          |
| `shop-workflow`, `shop-workflow-dispatch`, `shop-<deployment>-wf` | For an application that uses the Workflow SDK alone. The World its runs are kept in, in Durable Objects, across deployments; what hands their messages to the deployment each began on; and each deployment's workflow Function. Reached by service bindings alone. |
| `upwind:shop:edge-state`, `upwind:shop:cache-state`               | KV namespaces: what the edge serves by, and the runtime cache's state.                                                                                                                                                                                              |
| `shop-artifacts`                                                  | The R2 bucket of every deployment's files, with a mark saying it is the project's. A deploy uses nothing of that name it did not make.                                                                                                                              |

A Worker is the project's only where a deploy uploaded one of its versions, each of which it tags.
One under a name above that no deploy did, as a Worker of your own may be once a destroy has freed
the name, stops a deploy, a rollback or a destroy before anything changes, and the run names it.

The project is the one `deploy.name` names, or the package's name with its scope dropped. The mark
says which package deployed it last, by its whole name, and another package whose name comes to the
same project is refused, by a deploy, a rollback and a destroy alike, unless its configuration names
the project in `deploy.name`.

A deploy uploads the new deployment's Functions and a version of the edge that takes no traffic,
then asks that version, by name, which deployment it serves, and asks it for each of
`deploy.checks` (`/` by default). Only when it answers as itself, and no check answers with a 5xx,
is it given all the edge's traffic. Otherwise the version that was live stays live, and the run
says what failed. The scripts and styles of the deployment live before it stay served beside its
own, to pages still open; where the bucket no longer holds one of them, or keeps no bundle of that
deployment this version of upwind can read, the deploy says so and goes on without. A deploy
stopped part way can be run again: what it wrote is found again, under its digest or the
deployment's id. A deployment is what it was built as: deploying the live one again changes
nothing, so a new secret's value reaches the Functions with a new build.

Once a deployment is live, a deploy keeps it, every deployment the edge's traffic is with, and the
newest `deploy.keep` others (`--keep`, for one run) whose version of the edge can still be given
the traffic again; the rest lose their Functions, and their scope of the runtime cache. One whose
workflow runs have not all ended keeps the Function they run on until they have. One whose
version of the edge this version of upwind cannot read, as a newer one may make it, is left as it
is, and said. Cloudflare keeps the newest hundred versions of the edge for a deployment to choose
among, so nothing older can be gone back to, whatever is kept. Every deployment's files stay in the
bucket. One deploy of a project runs at a time.

The token needs, on the account: **Workers Scripts: Edit**, **Workers KV Storage: Edit**, **Workers
R2 Storage: Edit**, and **D1: Edit** where `deploy.storage` names a database. A custom domain is
attached to `shop-edge` by hand, in Cloudflare, and named in `deploy.hostnames`.

`upwind destroy --yes` deletes everything a deploy made for the project, its edge first, and every
run of its workflows with it, finished or not. The storage
`deploy.storage` names holds the application's data, and is deleted only with `--include-storage`.

### A static site

**Next release**

`upwind deploy --static-assets` deploys an application whose every page is finished when it is
built as files on Cloudflare's Workers Static Assets, with one small Worker, `shop-static`, that
answers each page's document, its payload and the parts a router prefetches at the one path they
share. It makes no Function, KV namespace or R2 bucket, and its token needs **Workers Scripts:
Edit** alone.

- **It is a second site**, on `workers.dev`, beside the one a deploy without the flag makes. Neither
  reads or changes the other, and a Worker of its name that no deploy made is never replaced.
- **What a request would have to be rendered for is refused**, by name, before the account is read:
  a page rendered on demand or again (ISR), a dynamic route open to parameters the build did not
  list, route handlers, the Pages Router, Server Actions, a middleware, rules of `next.config`, URL
  settings other than the defaults, and images for the optimizer. So are the settings of `deploy`
  and the options that say something of a deployment.
- **It is published at once.** `deploy.checks` do not run, and a tab opened before a deploy may ask
  for a file only the last build had. A first deploy makes the Worker, empty, before it sends the
  files. Every deploy then uploads one version, live at once, to the Worker it began with: where that
  was deleted meanwhile the deploy stops, and another that has its name is left as it is. A run whose
  upload got no answer says the site may have the build.
- **Run static deploys one at a time.** They take no project lock, so an older build can finish
  last and replace a newer one.
- **It is rolled back in Cloudflare**, in the version history of `shop-static`; `upwind deployments`
  and `upwind rollback` do not cover it. `upwind destroy` deletes it, first.

### Cron jobs

The cron jobs a project declares (`crons` in `upwind.config.ts`, or in `vercel.json`) run as on
Vercel: each a `GET` of its path on the site, on its schedule, read in UTC.

- **On the edge's Cron Triggers.** Each schedule is written as the Cloudflare Cron Trigger that
  fires when it does: Cloudflare counts the days of the week from 1, so `0 9 * * 1`, Monday, is
  `0 9 * * 2` there. Schedules that select the same minutes share a trigger. The edge's version for
  the deployment holds its jobs, and the triggers are set to them once it has the traffic; a
  rollback sets them back to the deployment it goes back to. Cloudflare says a trigger it was
  just given may take up to 15 minutes to fire, and an account holds 5 triggers on Workers Free,
  250 on Workers Paid, across its Workers.
- **As Vercel sends them.** A job goes through the edge like a visitor's request, with
  `user-agent: upwind-cron/1.0`, the schedule it fired on in `x-vercel-cron-schedule`, and
  `Authorization: Bearer <CRON_SECRET>` if `deploy.secrets` names `CRON_SECRET` and the environment
  supplies it, or any `--env-file` sets it.
  It is tried once, and its answer read to its end; nothing is retried, and a run can be missed, so
  a job should not mind running twice or not at all. What it was answered is in the edge's logs.
- **A rollback reads `CRON_SECRET` as a deploy does**, from the environment where
  `deploy.secrets` names it and from each `--env-file`; where neither sets it, its version of the
  edge keeps the one the edge's newest version holds, which a deploy holds whether or not its
  deployment has jobs, and the rollback says so. A deployment gone back to past a change of
  `CRON_SECRET` checks its jobs against the value it was deployed with, and refuses them until it
  is deployed again.
- **Where the triggers could not be set**, the deployment is still live, and the run says so and
  fails; a deploy of the live deployment sets them.

### Deployments, and going back to one

```bash
CLOUDFLARE_API_TOKEN=… pnpm upwind deployments
CLOUDFLARE_API_TOKEN=… pnpm upwind rollback [--to dpl_…]
```

- **`upwind deployments`** lists the project's deployments, the one deployed most recently first: the
  live one, one held at none of the traffic while a run checks it, those kept — their edge version
  and Functions still there, so a rollback tries them — those whose Functions are gone, or gone but
  for the one that finishes their workflow runs (`runs left`), those deployed before the runtime
  cache's key was reset (`key reset`), and those a newer version of upwind made that this one cannot
  read (`unreadable`). It reads the Workers API alone and changes nothing on the account, so a
  deployment it lists as kept may still be refused by a rollback, for a bundle the bucket no longer
  keeps or a cache scope a stopped cleanup retired.
- **`upwind rollback`** gives the edge's traffic back to an older deployment — one first deployed
  before the live one, the one live most recently among those first, or the one `--to` names. Run
  again, it goes further back: a deployment gone back to is no newer for it. One that cannot be
  published again — whose cache scope a stopped cleanup retired, whose bundle the bucket no longer
  keeps or this version cannot read, or whose staging or publishing is refused otherwise — is
  passed over, or, named, refused, saying why: deploy its build again instead. A kept build declaring
  route gates is refused before staging or publishing it, because this command binds none of its
  gates. Where every one tried
  is passed over, the rollback is refused, saying why of each. So is one deployed before
  `--reset-cache-key` gave the runtime cache a new key: its Functions hold a token of the key before.
  Nothing of it is built: its bundle, kept in the bucket, is published again against the live
  deployment, as a new deployment is against the one before it, so the live deployment's files stay
  served to its pages still open — but for one the bucket no longer holds, or all of them where no
  bundle of the live deployment it can read is kept, which the rollback says and goes on without;
  and its Functions are the ones it has had since it was deployed.
  It is checked first, as a new deployment is, and given the traffic only once it answers as itself
  and passes the project's checks; one that does not is given none.
- **One at a time.** Standard deploy, rollback and destroy acquire the same project lock before reading
  the account, and hold it through provisioning, activation and cleanup. Another command, even on
  another host, is refused while the lock exists. Dry runs and deployment listings remain read-only.
  Every host must use a version with this lock; older clients do not honor it.
  The lock is an empty, private R2 bucket named `upwind--<project>--deploy-lock`, made once and deleted
  once per command with the existing API token. It is never bound to a Worker or used by a visitor
  request. It uses one bucket slot while held and two additional management API requests, subject to
  [R2's account and management limits](https://developers.cloudflare.com/r2/platform/limits/).
  There is no expiry or automatic takeover: a crashed command, a lost create answer or a failed
  release can leave the bucket. An unknown outcome of any mutating API or agent request also keeps
  the lock, stops further writes and disables retries of that write: a timed-out request can still
  commit after its caller stops waiting. The one write still made takes the agent's key away as the
  run ends. A caught cleanup error cannot silently release this lock.
  A request that breaks off before Cloudflare has all of it is no such request: it was not made, so it
  is made again on a new connection, for at least two minutes, and never keeps the lock.
  What a deployment is staged with, its files, its Functions and its cache's seeds, leaves the same
  made twice as once, and so does telling the World of the project's workflows of a deployment. So
  each is made again where its answer is lost, and where it is a `500`, which a first deploy can meet
  while the Workers and stores it just made are not there yet. Once it is taken the lock is released
  as usual; if it never is, the lock is kept.
  First stop every deploy, rollback and destroy of this project on every host, including CI jobs
  that may resume. For an uncertain write, confirm its provider-side outcome has settled; a negative
  read alone does not prove an old operation finished. Then confirm the named bucket is empty and delete
  it by hand in Cloudflare before running another command. Never delete it while a command may
  still be running. A failed release is reported without changing the deployment's result.

## Options

`upwind --help` lists every command:

```
upwind runs, builds and deploys your Next.js app.

Usage
  upwind <command> [options]

Examples
  upwind dev     # Start the development server
  upwind deploy  # Build and deploy to your Cloudflare account

Develop
  dev            Start the development server
  build          Build the app
  preview        Serve the build locally, as it runs deployed
  inspect        Show how the build serves one path
  start          Serve a Node.js build

Deploy
  deploy         Build and deploy to your Cloudflare account
  deployments    List the project's deployments
  rollback       Go back to an earlier deployment
  destroy        Delete everything a deploy made

Project
  try            Try upwind on a copy of your app
  migrate        Set up an existing Next.js app (also: init)
  telemetry      Show or change anonymous usage data

Options
  -h, --help     Show help, for upwind or for a command
  -v, --version  Show upwind's version

Run `upwind <command> --help` for a command's options.
Docs: https://upwind.surf/docs/reference/cli
All options: upwind <command> --help-all
```

Each command has a page of its own, `upwind <command> --help`: what it is for, how it is run, the
ways it is most often run, and then its options alone, in groups, each in a line with its default.
An option taken both ways is one line, `--[no-]name`. The pages are laid out to the terminal's width
and coloured only in a terminal outside CI, or wherever `FORCE_COLOR` asks for it, and never with
`NO_COLOR` set.

`--help` shows the options most runs need. `upwind <command> --help-all` shows every one — for
`deploy`, `--build-only`, `--prebuilt`, `--keep`, `--reset-cache-key` and `--json` too — and the
options every command takes. Help is only printed: it works outside a project, without
configuration or credentials and without the arguments a command needs, and reads, writes, sends
and asks nothing.

| Option                                                                                | Commands                                                        |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `-p`, `--port`                                                                        | `dev`, `preview`, `start`                                       |
| `-H`, `--hostname`                                                                    | `dev`, `start`                                                  |
| `--target`                                                                            | `build`                                                         |
| `--webpack`                                                                           | `build`, `deploy`                                               |
| `--origin`, `--cache-dir`, `--keepAliveTimeout`                                       | `start`                                                         |
| `--remote-ai`                                                                         | `dev`                                                           |
| `--check`, `--crons`                                                                  | `preview`                                                       |
| `--dry-run`, `--build-only`, `--prebuilt`, `--keep`, `--message`, `--reset-cache-key` | `deploy`                                                        |
| `--static-assets` **Next release**                                                    | `deploy`                                                        |
| `--json`                                                                              | `preview`, `inspect`, `deploy`, `deployments`, `migrate`, `try` |
| `--env-file`                                                                          | `deploy`, `preview`, `inspect`, `start`, `rollback`, `try`      |
| `--to`                                                                                | `rollback`                                                      |
| `--yes`, `--include-storage`                                                          | `destroy`                                                       |
| `--dry-run`, `--apply`                                                                | `migrate`                                                       |
| `--path`, `--keep`                                                                    | `try`                                                           |
| `-h`, `--help`, `--help-all`, `-v`, `--version`                                       | all                                                             |
| `--`                                                                                  | all but `telemetry`                                             |

`--` ends the options: everything after it is the directory, even `--help`. A directory that is not
there is refused by its path: nothing is made there, and no login is looked for.

`upwind try` finds out whether an existing app works with upwind, on a copy of its current commit: it
makes `migrate`'s changes there, installs, builds, checks and reports, and deletes the copy. The
app itself is left as it is, and no account is needed.

`upwind migrate` (or `upwind init`) brings an existing Next.js app: it says what it found — the
Node.js, Next.js, package manager, workspace, scripts, and what Vercel, OpenNext and Wrangler
configure, each part ready, manual, unsupported or not needed — and the change it would make to
each file, and writes them only with `--apply` or once you answer yes. `--dry-run` writes nothing.

A mistyped command or option is answered with the one likeliest meant
and where its help is, not with this list again, and nothing typed is said back unless it is close
to a command or an option's name.

Under `upwind dev`, a port already in use moves up, up to ten times, as `next dev` does; `upwind
preview` refuses one, as `next start` does. `next dev`'s other flags —
`--experimental-https`, `--inspect`, `--turbopack`, `--webpack` — are refused rather than quietly
ignored. Development uses Next.js's default, Turbopack, and so does a production build unless it is
asked for webpack: for Webpack SSR and PPR on Workers with Next.js's default Node.js route runtime,
which is experimental, build with `pnpm upwind build --webpack` and deploy with
`pnpm upwind deploy --webpack`. No other flag of `next build`'s is passed on: for one, set
`adapterPath` in `next.config` as shown above and invoke Next.js directly.

`upwind telemetry` says whether this machine reports anonymous usage data, which it does until it is
turned off, in CI too. `upwind telemetry disable` turns it off for `upwind` and `create-upwind`
both; `UPWIND_TELEMETRY_DISABLED=1` or `DO_NOT_TRACK=1` turns it off wherever they are set. [What is collected](https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md).

## Local Cloudflare Workflows

Hosts can provide downloaded registrations through `UPWIND_CLOUDFLARE_WORKFLOWS`:

```sh
export UPWIND_CLOUDFLARE_WORKFLOWS='[{"name":"JOBS","module":"src/jobs.ts","className":"Job"}]'
upwind dev
```

The registered class extends `WorkflowEntrypoint` from `cloudflare:workers`. Upwind bundles it
independently from application pages and starts it in Miniflare with the project's local D1, KV, R2,
Durable Objects and declared Workflows in `this.env`. Native steps, sleeps, retries, event waits and
instance controls execute locally; state uses the project's `.upwind` persistence directory. No remote
Workflow or account credential is needed. Source changes restart the local runtime.

`upwind build` also stores these classes in the deployment bundle. `upwind preview` runs the built
classes in the local Miniflare stack, including native steps, event waits and instance controls.
Workflow previews bind the KV, R2 and D1 stores that `deploy.storage` and `deploy.bindings` name; those
stores and Workflow instance state last until the preview stops. Rebuild to preview changed Workflow
code.

Application code uses `workflow('JOBS')` from `@stayingupwind/sdk` or the sole accessor from
`@stayingupwind/sdk/workflow`, with the same scoped bridge protocol used by a supporting host.
Import and lookup never start a run. Keep run creation in explicit actions or API handlers when it
should not execute during prerendering. The standalone `upwind deploy` command rejects these bundles
until its host provisions Workflow execution; it does not silently omit their classes.

## Workers AI

AI bindings are explicit capabilities. Declare their names as a JSON array:

```sh
export UPWIND_AI_BINDINGS='["INFERENCE"]'
upwind dev
```

This publishes an unavailable inference capability, so AI calls give a clear opt-in error while local
D1, KV, R2 and Durable Objects remain usable. There is no local AI emulator. Builds always keep AI
disabled, including when the development flag was used in another process.

To use real Workers AI during development, set your own `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN`, then run `upwind dev --remote-ai`. The token needs Workers AI access and the
Worker preview permissions required by Wrangler's remote-binding session. Upwind does not initiate
a login, invoke a model or load the model catalogue during setup. Actual inference uses your account
and incurs Cloudflare charges; ordinary CI should use doubles instead.

The remote session is disposed when development stops or restarts. A connection or authentication
failure leaves other local resources available. Customer Durable Objects receive the same restricted
service binding under the declared name in `this.env`, rather than the account-wide native `Ai`.

`@stayingupwind/sdk/ai` selects the sole binding lazily. `ai(name)` supports named access. See the
[SDK documentation](../sdk/README.md#workers-ai-inference) for an explicit POST Route Handler example.

## Local Durable Objects

Use the registrations exported by your host as `UPWIND_DURABLE_OBJECTS`, a JSON array of
`{ name, module, className }`. Modules are relative to the Next.js project directory. Both
`upwind dev` and `upwind build` use it; the corresponding adapter and SDK packages must support
Durable Objects.
Registrations may include the host's positive safe integer `definitionRevision`; local builds carry
it unchanged into deployment metadata so the host can validate the definition used for the build.

Each class runs in its own local Worker and gets a SQLite namespace persisted in `.upwind/`.
The namespace is published under its registered name, so `durableObject('COUNTERS')` and the
`@stayingupwind/sdk/durable-object` default import work as they do in the deployment. Namespace
startup does not instantiate objects. The first application invocation runs the class.

Editing a bundled class dependency restarts the dev server through the existing supervisor,
keeping persisted data. Updating the registration input requires restarting the command with the
new exported array. Deleting `.upwind/` also deletes the local objects' data.

If class bundling or native Worker startup fails, the CLI reports the error and keeps default D1,
KV and R2 storage available. The class sources stay watched so editing them restarts development.
Native startup errors naming a particular owner remove that owner while healthy namespaces remain
available; failures that cannot identify an owner fall back to the default storage.
Storage probe failures retain their original diagnostics and do not trigger owner recovery.
The watch also covers TypeScript aliases and package `imports`/`exports`, including targets or
dependency packages that have not been generated yet. If a
registration uses a default storage name, the default gets a unique local alias while its persisted
data and the SDK's default accessor stay available; the object's registered name is preserved.

### Local Containers

A host-exported Durable Object registration can include `container`, with the same shape as the
[adapter's Container definition](../adapter/README.md#container-enabled-objects). Both Dockerfile
sources and existing image references work with `upwind dev` and `upwind build`. Install and start a
Docker-compatible CLI and engine before using these namespaces. Images are built or pulled for
`linux/amd64`, then attached to the object's local runtime export. Class code uses the native
`ctx.container` API with the `default` scheduling policy, including `start()` without runtime image
or size options; `@cloudflare/containers` classes can use the same binding.

Image preparation does not launch an application instance. The first explicit object operation
starts its Container, and Miniflare stops the run's instances on shutdown. Docker keeps images for
its build cache. Cloudflare's configured instance size and `maxInstances` apply after deployment;
local Docker does not reproduce those limits.

Editing a Dockerfile or its `.dockerignore` restarts development and rebuilds the image. Restart
`upwind dev` after changing other files in the build context. Docker failure makes only the affected
namespace unavailable; ordinary objects and D1, KV and R2 remain usable. No remote Container is
started by local image preparation.

For a nondefault local Docker socket, set `DOCKER_HOST` to the same engine used by the Docker CLI.
Container-enabled local namespaces use this socket; ordinary local resources require no Docker engine.

## Licence

MIT or Apache-2.0, at your option.
