---
title: Next.js support
description: Upwind’s supported features and limitations on Next.js `>=16.2.0 <17`, bundlers, security floor, deployment test results and how to reproduce them.
sidebar: Next.js support
---

**Upwind serves the Next.js you already use: every 16.2 or later 16.x, App Router and Pages Router, in any mix.** It carries no copy of Next.js. `upwind dev` and `upwind build` run the one your project installed, and the adapter turns what that `next build` writes into a deployment.

To find out about your own app, run `npx upwind@latest try` in it. It [builds and checks a copy](/docs/get-started/existing-app#try-it-on-a-copy-first), and leaves the app as it is.

## What it serves

| Feature                                                                                                  | How it is served                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| App Router: Server Components, streaming, Server Actions                                                 | By the app Function                                                                                                                                                                                                |
| Partial Prerendering, Cache Components                                                                   | The shell from storage, the rest from the Function                                                                                                                                                                 |
| `"use cache"`, ISR, `revalidateTag` / `updateTag`, cached `fetch`                                        | Kept by a host's cache module, named at build time; `upwind build` names Upwind's own. See [Caching](/docs/concepts/caching)                                                                                       |
| A `cacheHandler` / `cacheHandlers` of your own                                                           | Bundled into the Function. A static export has no Function to bundle it into                                                                                                                                       |
| Pages Router: `getStaticProps`, `getServerSideProps`, API routes                                         | Including the `_next/data` outputs the client router asks for                                                                                                                                                      |
| `proxy.ts`, and the deprecated `middleware.ts`                                                           | Also a Function of its own, which the edge can run before waking the app                                                                                                                                           |
| Routes with `export const runtime = 'edge'`                                                              | Served as built, or rendered in full on each request. See [Runtimes](/docs/develop/runtimes)                                                                                                                       |
| `next/image`                                                                                             | Workers resize with `deploy.images: true`, otherwise serve the source. [Node.js](/docs/deploy/node) uses `sharp` when available.                                                                                   |
| `next/og`                                                                                                | Drawn by the build, or by the Function when the route is dynamic                                                                                                                                                   |
| WebAssembly                                                                                              | Compiled once, at upload. So is [what packages carry in their code](/docs/develop/runtimes#packages-with-their-own-webassembly), such as shiki                                                                     |
| `instrumentation.ts`, Draft Mode                                                                         |                                                                                                                                                                                                                    |
| `basePath`, `trailingSlash`, `i18n`                                                                      |                                                                                                                                                                                                                    |
| Static export (`output: 'export'`)                                                                       | The same bundle, with the server parts empty. See [Static export](/docs/develop/static-export)                                                                                                                     |
| Cron jobs                                                                                                | Declared in `upwind.config.ts` or `vercel.json`, checked at build time. See [Scheduled work](/docs/storage/scheduled-work)                                                                                         |
| The Workflow SDK (`"use workflow"`, `workflow` 5.x)                                                      | A Function of its own; the World is the host's. Below 5.12 with Upwind 0.9.0. :badge[Next release]{tone="next"} `upwind deploy` [brings one](/docs/storage/workflow-sdk). See [Workflows](/docs/storage/workflows) |
| WebSocket Route Handlers (a `GET` that answers `101` with a `webSocket`)                                 | See [WebSockets](/docs/develop/websockets)                                                                                                                                                                         |
| Rust Route Handlers (`app/**/route.rs`)                                                                  | See [Rust](/docs/develop/rust)                                                                                                                                                                                     |
| Go Route Handlers (`app/**/route.go`), experimental                                                      | Compiled to WebAssembly. Next.js 16.5 and `experimental.goRoutes`                                                                                                                                                  |
| Go Proxy (`proxy.go`), experimental                                                                      | A Worker of its own. Next.js 16.5 and `experimental.goRoutes`                                                                                                                                                      |
| Python Functions (`api/**/*.py`), experimental                                                           | In a container the host runs; `upwind deploy` does not run one. See [Python Functions](/docs/develop/runtimes#python-functions)                                                                                    |
| PostgreSQL, through `pg`, `postgres`, Drizzle or Prisma                                                  | A client made at module scope works: [each request has connections of its own](/docs/storage/external-databases). See [what Prisma 7 needs](/docs/storage/external-databases#prisma) with 0.9.0                    |
| MySQL, MongoDB and Redis, through `mysql2`, `mariadb`, `mongodb`, Mongoose, `redis`, `ioredis` or an ORM | A client made at module scope works: [each request has connections of its own](/docs/storage/external-databases#what-works)                                                                                        |
| Mail, through `nodemailer`                                                                               | Sent over ports 465 and 587, from a pool too. With 0.9.0, use `nodemailer` 9 and port 465                                                                                                                          |
| Clients of other services: Stripe, OpenAI, Google, AWS, `axios`                                          | They run as they are: [requests made with `node:http`](/docs/develop/runtimes#what-the-runtime-provides) are answered as on Node.js                                                                                |
| npm packages: PDF and Office files, e-mail, HTML, Markdown, AI                                           | Most run as you install them. [npm packages](/docs/develop/npm-packages) lists the ones that were checked, and what to use in place of a native addon                                                              |
| MCP Route Handlers (`@next/mcp`)                                                                         | Tool schemas are checked by the MCP SDK's Workers validator, which generates no code                                                                                                                               |
| Webpack builds, experimental                                                                             | See [Bundlers](#bundlers)                                                                                                                                                                                          |

You do not import anything from Upwind for any of these. Your code stays Next.js code. Storage through `@stayingupwind/sdk` and crons in `upwind.config.*` are the only things you would replace if you left.

### What it does not serve

| Feature                                                        | What happens                                                                                                                                                                         |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Revalidating a route on the edge runtime                       | Its outputs are served as built, or rendered in full on each request. They are never regenerated                                                                                     |
| `experimental.optimizeCss`                                     | It inlines critical CSS from stylesheets on disk, and a Function has no disk. The first render that needs it fails with `experimental.optimizeCss is not supported on this platform` |
| `partialFallback`                                              | Recorded in the bundle, not acted on. With `cacheComponents` and `partialPrefetching` on, Upwind completes a partial fallback shell for the requested parameters in the background   |
| `experimental.runtimeServerDeploymentId`                       | Its manifests evaluate, but the Function would need `NEXT_DEPLOYMENT_ID` in `process.env` at request time                                                                            |
| A cache handler that reads files through `node:fs` at run time | What the handler imports is bundled. A file it reads is not carried                                                                                                                  |
| A cache handler that is an ES module with top-level `await`    | The Function's bundle is CommonJS, and the bundler refuses it                                                                                                                        |

## Held to Next.js's own tests

We run Next.js’s deployment suite against Upwind on workerd and Node.js [every night](https://github.com/arkorlab/upwind/actions/workflows/deploy-tests.yaml).

**CI results from 2026-12-26.** We built the test apps with [Upwind 0.9.0](https://github.com/arkorlab/upwind/tree/fd7aef262fa5370133a86a15c667fbd394aa3853), Next.js 16.5.3 and Node.js 24 and served them locally on GitHub Actions runners. Next.js’s deployment manifest selected 1,288 files. Each run covered 4,905 registered cases after omitting the 6,161 cases Jest marked `pending`.

| CI verdict   | [workerd](https://github.com/arkorlab/upwind/actions/runs/51968340983/job/160686772187) | [Node.js](https://github.com/arkorlab/upwind/actions/runs/51972299688/job/160699983716) |
| ------------ | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Passed       | 4,776                                                                                   | 4,793                                                                                   |
| Deploy gates | 10                                                                                      | 10                                                                                      |
| Failed       | 0                                                                                       | 0                                                                                       |
| Excluded     | 119                                                                                     | 102                                                                                     |

**How to read the counts.** The original totals of 4,786 on workerd and 4,803 on Node.js included the 10 “Deploy gates” in each run. Those tests passed their assertions even though Next.js marked them as expected failures. We set aside cases tied to Vercel infrastructure, the test itself or the environment [for the reasons recorded here](https://github.com/arkorlab/upwind/blob/v0.9.0/tools/deploy-tests/REVIEWED.md).

A test marked as an expected failure can also appear under “Passed” when its assertion fails. In a separate check on workerd, [`GET /_error` returned 200 instead of the expected 404](https://github.com/arkorlab/upwind/blob/f798aa7880a7456ef70021d900e75bd8032bfe07/benchmarks/compatibility-audit/reproductions/upwind/README.md). Jest counted that case as a pass in the original run.

**To reproduce the runs**, run [Deploy tests](https://github.com/arkorlab/upwind/blob/v0.9.0/.github/workflows/deploy-tests.yaml) in a fork at tag `v0.9.0`. Choose `target=cloudflare` (local workerd) or `target=node`, with `nextjsRef=v16.5.3`, `tests=all`, `population=upstream`, `node=24`, `shards=64` and `concurrency=2`. See [test preparation and scoring](https://github.com/arkorlab/upwind/tree/v0.9.0/tools/deploy-tests#how-a-run-on-this-machine-is-judged).

While GitHub retains the artifacts, you can recount the workerd run from a checkout of `v0.9.0`. For Node.js use run ID `51972299688` and a separate empty directory.

```sh
gh run download 51968340983 -R arkorlab/upwind -D results
node tools/deploy-tests/src/report-results.ts --dir results
```

## Which Next.js

| Requirement  | Supported                                                              | Where it is declared                                                                                                                                                                                                                     |
| ------------ | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Next.js      | `>=16.2.0 <17`: 16.2 and every later 16.x                              | `SUPPORTED_NEXT_RANGE` in [`packages/adapter/src/patches/versions.ts`](https://github.com/arkorlab/upwind/blob/main/packages/adapter/src/patches/versions.ts), and `peerDependencies.next` of both `upwind` and `@stayingupwind/adapter` |
| Bundler      | Turbopack. Webpack is experimental ([Bundlers](#bundlers))             |                                                                                                                                                                                                                                          |
| Workflow SDK | `workflow` 5 or later, if you use it. An earlier major fails the build | The adapter                                                                                                                                                                                                                              |
| Node.js      | 24 or later (`engines.node`). `upwind` asks for 24.10 or later         | `package.json` of each package                                                                                                                                                                                                           |

What a release of Upwind can build is narrower than the range when a later Next.js moves code its patches rewrite: see [When a new Next.js breaks your build](#when-a-new-nextjs-breaks-your-build).

### Why 16.2 is the floor

16.2 is where Next.js's Adapter API became stable: the top-level `adapterPath` option (or `NEXT_ADAPTER_PATH`), and the `onBuildComplete` hook with the outputs Upwind builds from. Before 16.2 the hook is `experimental.adapterPath` and hands the adapter `ctx.routes`, a different shape altogether. There is no `@next/routing` release that resolves it, and no `edgeRuntime` metadata to build an edge bundle from. Supporting those versions would take a different adapter, not a wider range.

16.2 builds, but with less than 16.3 gives the adapter. See [What a build before 16.3 does not carry](#what-a-build-before-163-does-not-carry).

### Why the ceiling is 17

The Adapter API's shape changes only in a major release of Next.js. A new 16.x minor is admitted on the strength of the checks described in [How Upwind keeps up with Next.js](#how-upwind-keeps-up-with-nextjs), which run against every 16.x release and against the current canary.

### What holds you to the range

The adapter does not compare your Next.js version with the range when it builds. Two things do:

- **Your package manager**, through `peerDependencies.next`. Depending on the package manager and its settings, it warns or refuses to install when `next` is outside `>=16.2.0 <17`. A prerelease such as `16.5.0-canary.12` never satisfies a semantic-version range that does not name it, so a canary gets the warning too.
- **The patches.** Each patch looks for an exact piece of Next.js's code. When a release moved that code, the build fails and names the patch and the file, instead of shipping a Function that fails on its first request. See [When a new Next.js breaks your build](#when-a-new-nextjs-breaks-your-build).

A host built on `@stayingupwind/host` and `upwind deploy` also judge the version a bundle records (`nextVersion` in `bundle.json`). See [What hosts do with the version](#what-hosts-do-with-the-version).

### Check your version

::pm{type="exec" cmd="next --version"}

After a build, the version is also in the bundle:

```console
$ jq -r .nextVersion .arkor/bundle.json
16.5.3
```

## Bundlers

### Turbopack

Turbopack is Next.js 16's default, and the bundler Upwind is built for. `upwind dev` and `upwind build` leave the choice to Next.js, so they use Turbopack. `upwind dev` refuses `--turbopack` and `--webpack` rather than ignoring them, and `upwind build` does not forward `next build`'s flags. :badge[Next release]{tone="next"} `upwind build` and `upwind deploy` forward `--webpack`, and no other.

### Webpack

Upwind builds webpack output for Cloudflare Workers, experimentally. What it covers:

- Static exports.
- SSR and Partial Prerendering pages on Next.js's default Node.js route runtime, including serving a prerendered shell and resuming its dynamic part.
- Rust Route Handlers.
- The [Workflow SDK](/docs/storage/workflow-sdk). :badge[Next release]{tone="next"}
- :badge[Next release]{tone="next"} Images from `next/og`, in a Route Handler, an `opengraph-image` file, a Pages Router API route or `proxy.ts`. Up to 0.10.0, a webpack build of an application with one of them fails, on `a load the bundler could not follow: sharp/dist/libvips.mjs` or on `yoga.wasm is imported as WebAssembly but no output's trace named it`.

To use it, configure `adapterPath` as usual and run `next build --webpack` yourself. `upwind build` does not take `--webpack`. Note that a plain `next build` does not do what `upwind build` adds around the build, and that `upwind deploy` does not take it; see [Caching](/docs/concepts/caching#a-plain-next-build).

:badge[Next release]{tone="next"} Run `upwind build --webpack`, and deploy with `upwind deploy --webpack`. Both pass the flag on to `next build`; the build is otherwise the one they always run, with the runtime cache's host named.

If you customize webpack's server `output.chunkFilename`, it must produce a relative `.js` path under Next.js's `server/chunks` directory, such as `lazy/[name].js`. The Function finds chunks through a table keyed by the traced filenames, so a name with `.` or `..` segments, a backslash or another extension fails the build:

```txt
@stayingupwind/adapter: cannot bundle Webpack server chunk "<name>". Set output.chunkFilename to a relative .js filename under server/chunks without "." or ".." segments.
```

Not supported with webpack: Native Functions (`Webpack server builds with native Node Functions are not supported`), and Go Route Handlers and the Go Proxy, which need Turbopack. A build whose server runtime is neither Turbopack's nor webpack's fails with `no supported Turbopack or Webpack server runtime found`.

## Security releases

**Upwind tells you when your Next.js lacks security fixes.** `upwind dev` and every build compare it with a **security floor**: the newest Next.js release with security fixes that your release of Upwind knows of. In Upwind 0.10.0 that is **16.5.2**, and for canaries `16.6.0-canary.21`. The warning links to [the advisory of that release](https://nextjs.org/blog/december-2026-security-release). It does not stop the build, so a project that has to stay on an older 16.x can still be deployed.

How a version is judged:

- A release below the floor gets the warning.
- A canary of the canary floor's own release (`16.6.0-canary.N`) is held to the canary floor. A canary numbered past the floor was not necessarily built after the fixes.
- Any other prerelease is judged as the release it is numbered as: `16.4.0-canary.N` is below 16.4.5, and `16.5.0-canary.N` below 16.5.2.
- A version Upwind cannot read gets no warning.

Where the warning appears:

- **At the end of a build**, from the adapter:

  ```txt
  @stayingupwind/adapter: Next.js 16.5.1 is older than 16.5.2, the first release with the newest Next.js security fixes that this adapter knows of. What answers a request is the Next.js this project installed: where a Server Action's redirect takes the request's headers, and whether a HEAD request ends the stream a Route Handler began, travel into the Function, and which origin a link is prefetched from travels to the browser. Nothing here stands in for them. Upgrade and build again — https://nextjs.org/blog/december-2026-security-release
  ```

  A static export carries no Next.js server code, but it gets a warning of its own, since one of 16.5.2's fixes is in the client code an export carries: a prefetch of a path that begins `//` left the site's origin ([GHSA-v7pf-f7p7-pj9g](https://github.com/vercel/next.js/security/advisories/GHSA-v7pf-f7p7-pj9g)).

- **In `upwind dev`**, on the line after the banner's `✓ Next.js <version> ready` line. A development run optimizes `/_next/image` itself, where a deployment answers that path without Next.js, so it is exposed to one more class of advisory:

  ```txt
  upwind: Next.js 16.5.1 is older than 16.5.2, the first release with the newest security fixes that upwind knows of, and a development run is the one that optimizes images itself — https://nextjs.org/blog/december-2026-security-release
  ```

**Two of the three fixes the warning names are in Upwind's runtime too**, whichever Next.js the project installed:

- **A Server Action's redirect** is followed only on the app's own origin, so the request's headers never go to another ([GHSA-4f2j-f7g9-g3gf](https://github.com/vercel/next.js/security/advisories/GHSA-4f2j-f7g9-g3gf)).
- **A `HEAD` request to a Route Handler** ends the stream the handler began ([GHSA-88fg-wmqf-r2vf](https://github.com/vercel/next.js/security/advisories/GHSA-88fg-wmqf-r2vf)).

The third, the prefetch above, is in the code the browser runs. Upgrade Next.js to get it.

Each release of Upwind carries the floor of its day, so keep `upwind` and `@stayingupwind/adapter` up to date too.

### Routing advisories

A deployment's requests are routed by Upwind — its edge, and its runtime through the `@next/routing` Upwind ships with — not by Next.js's own server. A fix in Next.js's router never runs in a deployment, so an advisory against routing is fixed in Upwind's runtime instead, whatever Next.js you installed.

[GHSA-492v-c6pp-mqqv](https://github.com/vercel/next.js/security/advisories/GHSA-492v-c6pp-mqqv) is one. A handler Next.js's server does not wrap takes its route parameters from the query keys routing writes them into (`nxtP…`, and `nxtI…` for an interception marker), over what its path matched. Upwind's runtime removes every such key a client sends before it runs the middleware or routes the request, so a page of either router gets only the parameters routing matched from its path.

[GHSA-v3w4-h9c5-whmh](https://github.com/vercel/next.js/security/advisories/GHSA-v3w4-h9c5-whmh) is another. A request can repeat a query key, and a `proxy.ts` matcher with a `has` or `missing` condition on that key has to judge every value, or a request could pass over the middleware that guards a route. On Upwind, `has` holds when any value matches, and `missing` finds the key only when every value does. An empty value matches neither.

## Release by release

What each minor release changes for Upwind.

### 16.2

- **The floor.** Everything the adapter does works on 16.2, with the gaps listed in [What a build before 16.3 does not carry](#what-a-build-before-163-does-not-carry). Two fixture builds of the same application, one with 16.2.12 and one with 16.3.6, come out with the same documents in the shell index, the same generations seeded and the same prerenders servable from the edge.
- **The build ends with a warning.** 16.2 does not classify its prerenders, and does not write `/_next/static/immutable/*`:

  ```txt
  @stayingupwind/adapter: Next.js <version> does not classify its prerenders, which Next.js 16.3 is the first to do. This deployment's <count> prerenders are read as their outputs describe them instead; `/_next/static/immutable/*` is off, since 16.2 does not offer it.
  ```

- **WebAssembly.** 16.2's Turbopack runtime carries its own WebAssembly loaders. The `runtime-wasm-loader` patch rewrites them there.
- **No agent files in development.** `upwind dev` keeps `AGENTS.md` current the way `next dev` does, using your Next.js's own code. 16.2 has none of that code, so `upwind dev` writes no agent files and says nothing about it, as `next dev` 16.2 would.

### 16.3

- **Full support begins.** Next.js classifies its prerenders (`routeType` and the rest), names each prerender's source route, hands the middleware matchers to the adapter in `routing.middlewareMatchers`, and honours `supportsImmutableAssets`, which gives a deployment content-addressed `/_next/static/immutable/*` files that are cached forever.
- **WebAssembly.** Turbopack moved the loaders out of its runtime into a module of their own. The `wasm-loader` patch rewrites that module instead.
- **`"use cache"` deduplicates across requests.** From 16.3, an invocation of a cached function whose key another request is already filling joins that request and reads its result through a shared stream. A Function serves many requests in one isolate, and a stream read in one request's context cannot be used from another's, so the joining request could be answered with an error. Upwind turns the cross-request join off inside a Function (the `use-cache-cross-request` patch): two requests in one isolate that want the same key at the same moment each ask the cache, as every release before 16.3 did. Joins within one request are unchanged.
- **Agent files.** When an AI coding agent runs `upwind dev`, it writes `AGENTS.md` and `CLAUDE.md` with the same pieces of Next.js that 16.3's `next dev` uses.

### 16.4

- **A collapsed route table.** 16.4 collapses the dynamic routes it hands an adapter by default (`experimental.collapseAdapterRoutes`): a page and its data become one entry, and fallback shells that sit side by side become one. Upwind reads each collapsed entry back into the pages it replaced, so the edge still knows which page a request lands on. A build that turns the option off is read as it is.
- **`CacheSignal` timers.** 16.4's canaries changed how Next.js's module-loading `CacheSignal` schedules its work, through an `immediateTracker`. 16.4 shipped with that shape, and the `cache-signal-timers` patch rewrites both: the helper before 16.4, and the tracker from 16.4. This is the case the canary forecast exists for; see [The canary forecast](#the-canary-forecast).
- **A missing client reference manifest** is `{}` before 16.4 and `undefined` from 16.4. The `load-manifest` patch, which replaces Next.js's `node:vm` evaluation of the manifests, keeps each release's answer.
- **Immutable assets in a static export.** Before 16.4, Next.js turns `supportsImmutableAssets` off for a static export after the adapter has asked for it. The adapter then recognizes the build's immutable assets from the build's own routing rule instead.
- **Agent files.** From 16.4, Next.js no longer writes `CLAUDE.md`. `upwind dev` calls 16.4's own `syncAgentRulesForDev`, as `next dev` does: it writes the rules block only when an agent is running, and takes it out when `agentRules` is `false`.
- **16.4.2** keeps the Pages Router API template's route module private. The `external-pages-api-dist` patch handles that for a build whose `distDir` is outside the project directory.
- **Native Functions**, which run a Function that needs a native Node.js addon as a Node.js container, accept only the published bytes of Next.js 16.4.3 to 16.4.6 and 16.5.0 to 16.5.3. Any other version is refused with `Unproved Next.js client manifest version or package identity; refusing native publication`.

### 16.5

- **Manifests.** 16.5 evaluates its manifests with `vm.compileFunction` where 16.4 used `runInNewContext`. The `load-manifest` patch rewrites both forms, and the adapter shares one copy of the OpenTelemetry API across the strict module chunks 16.5's Turbopack writes.
- **Go.** 16.5 adds Go outputs to the Adapter API, behind `experimental.goRoutes`. Upwind builds Go Route Handlers and a Go Proxy from them, both experimental and with Turbopack only. See [Go Route Handlers](/docs/develop/go) and [Go Proxy](/docs/develop/go-proxy).
- **Prerender bypass by method.** 16.5 can mark a prerender as bypassed for a request method (`{ type: 'method', value: 'POST' }`) instead of by the two conditions that identify a Server Action, but only for an adapter that declares `supportsPrerenderMethodBypass`. Upwind's adapter declares it (`getCapabilities`) and leaves the `POST` condition out of the bundle, since nothing Upwind deploys serves a prerender to any method but `GET` and `HEAD`; a `GET` or `HEAD` that carries a `next-action` header or a multipart body is then served the prerender, as Next.js serves it. A condition on `GET` or `HEAD` itself would bypass the prerender for every request it is served to, so a build that writes one is refused:

  ```txt
  @stayingupwind/adapter: Next.js bypasses a prerender for the GET method, which every prerender is served for; only a method that is never served one can be left out (supportsPrerenderMethodBypass)
  ```

- **Prerenders for HTML-limited bots.** A build before 16.5 marks each partially prerendered page as bypassed for the crawlers `htmlLimitedBots` names, which are then rendered whole every time. From 16.5, an adapter can declare `supportsHtmlLimitedBotPrerenders` instead. Upwind declares it when `cacheComponents` is on and the list is at most 4,096 bytes and one the edge can run. Such a crawler is then served the stored page, unless that page lacks its metadata. See [Crawlers](/docs/concepts/requests#crawlers).
- **Agent files.** 16.5's `next dev` keeps a second managed block, telling an agent to follow the upgrade reminders Next.js prints. `upwind dev` calls `syncAgentUpgradeForDev` after `syncAgentRulesForDev`, as `next dev` does.
- **16.5.2** is the security floor, and the first 16.x release with its fixes: none was made for 16.4, 16.3 or 16.2.
- **Canaries.** Every 16.5 canary is held to 16.5.2, and 16.6 canaries to `16.6.0-canary.21`.
- The repository builds and tests against 16.5.3.

## What a build before 16.3 does not carry

16.2 reaches the whole adapter. Three of the things the bundle is built from arrived in 16.3, and two settings are new or different. None of them is something a deployment has to do without, except the immutable assets.

| What 16.2 lacks                                            | What the adapter does                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `routing.middlewareMatchers`                               | Fills it from the middleware output's own `config.matchers`, which is the same table                                                                                                                                                                                                                                       |
| `outputs.prerenders[].route`, the prerender's source route | Resolves it through the prerender's parent entrypoint. A prerender whose parent is not among the entrypoints **fails the build** (below), because a route guessed from the pathname would file every `/blog/[slug]` page under its own name and serve one page's shell for another's                                       |
| The prerender classification                               | Reads it off the outputs instead. The document of a group of outputs is the group's shortest pathname; every sibling adds `.rsc`, `.segments/…` or the `_next/data` form to it. Whether a route renders a document is its entrypoint's kind, and what a build finished and what it left to a resume is its postponed state |
| `config.supportsImmutableAssets`                           | 16.2 ignores it, so there are no `/_next/static/immutable/*` files. 16.2 already gives files an `immutableHash`, so the files Next.js named by content are still marked `immutable`. **This is the one thing a 16.2 deployment does without**, and the build says so at the end                                            |
| `config.partialPrefetching`                                | Recorded as absent. 16.2's `partialFallbacks` is a different setting                                                                                                                                                                                                                                                       |

The build fails on 16.2 when a prerender's parent is missing:

```txt
@stayingupwind/adapter: the prerender <id> (<pathname>) has no source route, and its parent output <id> is not among the entrypoints; Next.js 16.3 is the first to carry one, so this build cannot say which route it belongs to
```

If you see it, upgrade to 16.3 or later.

### What hosts do with the version

`@stayingupwind/host` sorts a bundle's `nextVersion` into one of three levels of support:

| Level         | Versions                                     | What the host serves                                                                                                                                                        |
| ------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `full`        | `>=16.3.0 <17.0.0`                           | Everything                                                                                                                                                                  |
| `limited`     | `>=16.2.0 <16.3.0`                           | Everything except what needs 16.3's prerender classification or immutable assets. A feature that needs them is refused for that deployment, and the refusal says to upgrade |
| `unsupported` | Anything else, or text that is not a version | Nothing. The deployment is refused                                                                                                                                          |

A prerelease, and a version with build metadata, is read as the release it is numbered as: `16.4.0-canary.48` gets what 16.4.0 gets. `upwind deploy`, through `@stayingupwind/deploy`, refuses a bundle outside the range:

```txt
next 15.5.0 is outside the versions deployed (>=16.2.0 <17.0.0)
```

A host that re-assembles a deployment it already admitted can pass `nextVersionJudged` to `@stayingupwind/deploy`'s manifest assembly, so a deployment admitted under the range of its day is not refused after the range moves.

## How Upwind keeps up with Next.js

Where the Adapter API is not enough, the adapter rewrites Next.js's own code while it bundles a Function. These rewrites, the patches, are matched by text. So whether a Next.js version is supported is a question with an answer: do all the patches still find what they expect?

### How a patch fails

Each patch knows how many places it expects to rewrite in a file. Fewer means Next.js moved the code and the rewrite missed it. More means it matched something it never meant to. Either fails the build:

```txt
@stayingupwind/adapter: <patch> could not patch <file>: <detail>; this Next.js version is not supported
```

The alternative would be a Function that builds and then fails at the first request that needs the code: a `require("vm")`, or a chunk loader still resolving paths on a disk that is not there.

A patch also says which copies of its target it must reach, because Next.js ships some modules more than once and a Function may load several:

| Copy             | What it is                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------- |
| `module`         | The file under `next/dist/`                                                                             |
| `esm-module`     | The ES module beside it, under `next/dist/esm/`                                                         |
| `server-runtime` | The copy bundled into each compiled server runtime (`next/dist/compiled/next-server/*.runtime.prod.js`) |
| `vendored`       | A vendored package's own copy                                                                           |
| `build-output`   | What `next build` writes: the chunks Turbopack (or webpack) emits                                       |

A patch that reaches one copy and stops reaching another is a Function with the bug back, so the checks hold each patch to every kind it declares.

### The checks

| Command                     | When it runs                                                     | What it answers                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check:patches`        | Every pull request, and before every release                     | The patches that reach Next.js's published package still find what they expect, in the Next.js the repository builds against. No build, no network, seconds. It also checks that `peerDependencies.next` of `upwind` and the adapter equal the range, that the repository's pinned Next.js is inside it, and that the security floors are inside it                                 |
| `pnpm check:patches:range`  | Daily                                                            | The same, for every published release the range admits                                                                                                                                                                                                                                                                                                                              |
| `pnpm check:matrix`         | Daily, for the range's oldest and newest releases and the canary | A real `next build` of the fixture applications under [`fixtures/`](https://github.com/arkorlab/upwind/tree/main/fixtures), with the adapter as published. This is the only check that reaches the patches aimed at build output, because no reading of a package produces a Turbopack runtime. It also proves that every patch finds its file in a bundle, not merely in a package |
| `pnpm check:patches:canary` | Daily, allowed to fail                                           | The current canary, as a forecast                                                                                                                                                                                                                                                                                                                                                   |

The daily run is the [`Next.js matrix`](https://github.com/arkorlab/upwind/blob/main/.github/workflows/next-matrix.yaml) workflow. It runs daily at 05:00 UTC, on demand, and on a push to `main` that touches the adapter, `packages/upwind/package.json`, the fixtures, the matrix tool or the workflow itself. Its first job runs `check:patches:range` and the canary forecast, then reads the build matrix off the range: the oldest release, the newest, and the canary as a forecast. Its second job builds the fixtures with each.

Build-output patches are where most changes have shown up. Of the five differences that extending the range down to 16.2 turned up, four were in build output, where reading a package cannot see them.

### The canary forecast

A canary is numbered as the next minor (`16.5.0-canary.N`), whatever it is going to become. If it ships as a major, it is outside the range and costs nothing. If it ships as a minor, it is inside the range, and a patch it breaks has to learn the new shape first. So a canary failure is a notice, not a verdict, and arrives as a step that is allowed to fail, weeks before it would have been a broken release.

16.4 is the example. Its canaries had `CacheSignal` schedule through an `immediateTracker` that `cache-signal-timers` had never seen. It shipped as a minor with that shape, and the patch now rewrites both shapes.

### The patches

The full list is [`PATCHES`](https://github.com/arkorlab/upwind/blob/main/packages/adapter/src/patches/index.ts). The ones that reach only build output are checked by the matrix alone.

| Patch                                | Reaches                                          | What it does                                                                                                                           |
| ------------------------------------ | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `turbopack-runtime`                  | Build output                                     | Turns the Turbopack runtime's computed chunk `require` into a static table                                                             |
| `turbopack-root`                     | Build output                                     | Tells the Turbopack runtime where it is inside the Function, so files referred to by URL resolve under `/bundle`                       |
| `wasm-loader`, `runtime-wasm-loader` | Build output                                     | Load WebAssembly the Function carries instead of reading it off disk: `wasm-loader` for 16.3 and later, `runtime-wasm-loader` for 16.2 |
| `vercel-og`                          | Build output                                     | Points `next/og` at the edge build of `@vercel/og`                                                                                     |
| `vercel-og-webpack`                  | Build output                                     | The same in a webpack build, which writes the import into each file that draws an image :badge[Next release]{tone="next"}              |
| `workflow-quickjs-modules`           | Build output                                     | Hands the Workflow SDK from 5.12 its engine, whose WebAssembly is files of an installed package, compiled at upload                    |
| `vercel-og-image-response`           | Module                                           | The same for an app's own `@vercel/og` import, without the Cache Components branch                                                     |
| `vercel-og-font`                     | Vendored                                         | Reads the fallback font from the Function                                                                                              |
| `cache-signal-timers`                | Module, server runtime                           | Makes the module-loading `CacheSignal`'s timer safe to cancel from another request, which a Function otherwise refuses                 |
| `fetch-cache-wait-until`             | Module, ESM module, server runtime, build output | Keeps a cached `fetch`'s write in what `waitUntil` waits for                                                                           |
| `hanging-input-abort`                | Module, ESM module, build output                 | Waits for a cached function's inputs as Node.js would before a prerender gives up                                                      |
| `instrumentation`                    | Module                                           | Bundles `instrumentation.ts`, or an empty module when there is none                                                                    |
| `cache-handlers`                     | Server runtime                                   | Loads your `cacheHandler` and `cacheHandlers` from the Function                                                                        |
| `load-manifest`                      | Module                                           | Reads client reference manifests evaluated at build time instead of with `node:vm`                                                     |
| `resume-cache-limit`                 | Server runtime                                   | Bounds the resume-cache inflation limit by what workerd's zlib accepts (128 MiB)                                                       |
| `resource-cache-bridge`              | Module, ESM module, build output                 | Registers Next.js's own cache stores and `revalidateTag` with Upwind's runtime, instead of a second copy                               |
| `task-timers`                        | Server runtime                                   | Hands a prerender's task timers to the runtime's scheduler                                                                             |
| `fast-immediates`                    | Module                                           | Runs a prerender task's captured immediates when Node.js would                                                                         |
| `graph-manifests`                    | Module, ESM module, server runtime, build output | Keeps the Node.js and edge copies of Next.js in one Function from sharing one manifests object                                         |
| `lazy-source-map`                    | Module                                           | Loads `source-map` on first use, not at startup                                                                                        |
| `websocket-response`                 | Module, ESM module, server runtime, build output | Lets a route's `101` response with a `webSocket` through                                                                               |
| `external-pages-api-dist`            | Server runtime                                   | Fixes the Pages API runtime's `distDir` for a `distDir` outside the project (16.4.2 and later)                                         |
| `webpack-runtime`                    | Build output                                     | Turns webpack's computed chunk `require` into a static table                                                                           |
| `use-cache-cross-request`            | Module, ESM module, build output                 | Turns off `"use cache"`'s cross-request join inside a Function                                                                         |

After a build, `.arkor/dependencies.json` records every rewrite applied to each Function (`patches`: `{ patch, file, edits, notes }`):

```console
$ jq -r '.app.patches[].patch' .arkor/dependencies.json | sort | uniq -c
```

## When a new Next.js breaks your build

A Next.js release inside the range can still move code a patch relies on, before the daily checks catch it and a fixed Upwind is released. When that happens, the build fails instead of the deployment. What to do:

1. **Read the error.** A message ending `this Next.js version is not supported` comes from a patch, or from the bundler following Next.js's require hook. It names the patch (or the module) and the file. It is not a bug in your application.
2. **Pin the last version that built.** Install the exact Next.js version you had before, and build again. Your lockfile's history tells you which one.
3. **Check the matrix.** The [Next.js matrix](https://github.com/arkorlab/upwind/actions/workflows/next-matrix.yaml) workflow shows whether the release already fails there.
4. **Report it** on [GitHub Issues](https://github.com/arkorlab/upwind/issues/new) if it is not already known: your Next.js version, your `next.config`, and the full error. Report security issues privately instead, as [`SECURITY.md`](https://github.com/arkorlab/upwind/blob/main/SECURITY.md) describes.
5. **Try a fix before it is released**, if one is on `main`: build Upwind from source as [Contributing](/docs/resources/contributing) describes. It is not installable from npm until the next release.

To stay ahead of it, pin `next` to an exact version and upgrade it deliberately, building after each upgrade. A `^` range lets a fresh install move to a release you have not built with yet.

:::prompt{title="Upgrade Next.js within Upwind's supported range" description="Move the project to the newest Next.js 16.x and confirm the Upwind build still works."}
Upgrade this project's Next.js to the newest 16.x release and confirm that the Upwind build still works.

1. Find the package manager from the lockfile (pnpm-lock.yaml, package-lock.json, yarn.lock or bun.lock). Use it for every command.
2. Record the current version: run `next --version` through the package manager, and note the `next` entry in package.json.
3. Check that `upwind` and `@stayingupwind/adapter` are in devDependencies. Their supported range is `>=16.2.0 <17`. Do not install Next.js 17 or any canary.
4. If a newer release of `upwind` and `@stayingupwind/adapter` is on npm, upgrade both to it first, at the same version. Then install the newest 16.x: `next@16`. If the build has Native Functions (a Function that loads a native Node.js addon), install only a version they accept: 16.4.3 to 16.4.6, or 16.5.0 to 16.5.3. If the project has a Go Proxy (`proxy.go`), install 16.5.3 at the newest. If the project has `eslint-config-next` or other `@next/*` packages, move them to the same version. If Next.js's peer dependencies ask for newer `react` and `react-dom`, upgrade those to what it asks for. Pin the exact Next.js version in package.json, without `^` or `~`.
5. Run the project's build script (normally `upwind build`). It must finish without an error.
6. In the build output, look for warnings that start with `@stayingupwind/adapter:`. Report any security-floor warning ("is older than … the first release with the newest Next.js security fixes") and any "does not classify its prerenders" warning.
7. Run `jq -r .nextVersion .arkor/bundle.json` and confirm it prints the new version.
8. If the build fails with a message ending "this Next.js version is not supported", or with any other `@stayingupwind/adapter:` error the previous version did not print, revert package.json and the lockfile to the previous Next.js version, build again to confirm it works, and report the full error text.

Do not change next.config, `adapterPath`, upwind.config, or any application code. Do not delete `.arkor/` or `.upwind/` by hand.

Report the old and new Next.js versions, the files you changed, and every warning the build printed.
:::

### Errors and warnings

| Message                                                                                                                                                                   | Cause                                                              | What to do                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------- |
| `@stayingupwind/adapter: <patch> could not patch <file>: …; this Next.js version is not supported`                                                                        | A patch did not find the code it expects                           | Pin the last version that built; report it                 |
| `@stayingupwind/adapter: <module> requires <specifier>, which Next.js's require hook sends to <file>, and there is no such module; this Next.js version is not supported` | Next.js's require hook points at a file this version does not have | Same                                                       |
| `@stayingupwind/adapter: no supported Turbopack or Webpack server runtime found`                                                                                          | A build whose server runtime is neither Turbopack's nor webpack's  | Build with Turbopack                                       |
| `@stayingupwind/adapter: the prerender … has no source route …`                                                                                                           | 16.2, with a prerender whose parent is not an entrypoint           | Upgrade to 16.3 or later                                   |
| `@stayingupwind/adapter: Next.js … does not classify its prerenders …` (warning)                                                                                          | A 16.2 build                                                       | Nothing is broken; upgrade for `/_next/static/immutable/*` |
| `… is older than …, the first release with the newest … security fixes …` (warning)                                                                                       | Next.js below the security floor                                   | Upgrade Next.js                                            |
| `experimental.optimizeCss is not supported on this platform` (at render)                                                                                                  | `experimental.optimizeCss` is on                                   | Turn it off                                                |
| ``@stayingupwind/adapter: `workflow` … runs workflows on `node:vm` …``                                                                                                    | Workflow SDK below 5                                               | Upgrade `workflow` to 5 or later                           |
| ``@stayingupwind/adapter: `workflow` … loads the engine it runs workflows on in a way this release of Upwind does not know, …``                                           | Workflow SDK newer than this Upwind can run                        | Install an earlier 5.x of `workflow`                       |
| ``upwind: no `next` is installed in <dir> …``                                                                                                                             | `upwind dev` or `upwind build` found no `next` in the project      | Install `next` in the project                              |
| `next … is outside the versions deployed (>=16.2.0 <17.0.0)`                                                                                                              | `upwind deploy` with a version outside the range                   | Use a 16.x release, 16.2 or later                          |

## Related

::::cards
:::card{title="How it works" href="/docs/concepts/how-it-works"}
The adapter, the patches and the audits inside `next build`.
:::

:::card{title="Build output" href="/docs/concepts/build-output"}
`nextVersion`, `dependencies.json` and the rest of `.arkor/`.
:::

:::card{title="Runtimes" href="/docs/develop/runtimes"}
The Node.js and edge runtimes, and what each route gets.
:::

:::card{title="Release status" href="/docs/resources/release-status"}
What is in the version you installed.
:::
::::
