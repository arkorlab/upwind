---
title: How it works
description: The whole system end to end — what the adapter does inside `next build`, what the Functions run, what an edge and a host provide, and where each `upwind` command fits.
---

Upwind is two things: an **adapter** that runs inside your own `next build` and writes one deployment bundle, and a **runtime** that serves that bundle as a set of Functions behind an edge. This page follows an app from source to a served request, and names every part on the way. It is written for application developers who want to know what happens to their code, and for host and platform implementers who want to serve what Upwind builds.

::diagram{name="architecture" alt="Three panels. Build: your app goes through next build, which calls @stayingupwind/adapter through the Adapter API. The adapter writes .arkor/: bundle.json, blobs named by content hash, the app Function, and a middleware Function when there is a proxy.ts. .arkor/ is uploaded by upwind deploy or taken by a host. At request time the host's edge serves static files and prerendered shells from storage, runs the middleware Function for proxy.ts, and calls the app Function for rendering and PPR resume."}

## The parts

Every part is a package in the [Upwind repository](https://github.com/arkorlab/upwind). An app installs two of them; the rest are either bundled into what the build writes or used by the `upwind` CLI.

| Package                                                   | What it is                                                                                                                       | Where it runs                               | On npm                                                         |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------- |
| `upwind`                                                  | The CLI: `upwind dev`, `upwind build`, `preview`, `inspect`, `deploy`, `start`, `migrate` and deployment management              | Your machine, your CI                       | Yes                                                            |
| `create-upwind`                                           | `pnpm create upwind`, and the app it writes                                                                                      | Once, when you start                        | Yes                                                            |
| `@stayingupwind/adapter`                                  | Runs inside `next build`, writes `.arkor/`, and builds the Functions                                                             | Inside `next build`                         | Yes                                                            |
| `@stayingupwind/runtime`                                  | The code every Function runs. The adapter bundles it into each Function; you never install it yourself                           | Inside a Function                           | Yes                                                            |
| `@stayingupwind/core`                                     | The contract: the bundle schema, request classification, the cache's terms, the edge ↔ Function protocol                         | Imported by all of the above                | Yes                                                            |
| `@stayingupwind/sdk`                                      | What your code reads its storage through: D1, KV, R2, Workers AI, Durable Objects                                                | Your app's code                             | Yes                                                            |
| `@stayingupwind/auth`                                     | Better Auth with nothing to configure                                                                                            | Your app's code                             | Yes                                                            |
| `@stayingupwind/edge`, `cache`, `host`, `deploy`, `local` | Upwind's own edge, runtime cache, the contracts they share, the deploy assembly, and the one-machine stack                       | Inside `upwind preview` and `upwind deploy` | No — private workspace packages, bundled into the `upwind` CLI |
| `@stayingupwind/telemetry`                                | What `upwind` and `create-upwind` [report about how they are used](/docs/reference/cli#upwind-telemetry), and how to turn it off | Inside `upwind` and `create-upwind`         | No — a private workspace package, bundled into both            |

Your app depends on `upwind` and `@stayingupwind/adapter` as dev dependencies, plus `@stayingupwind/sdk` once it reads storage and `@stayingupwind/auth` once it signs anyone in. All packages share one version number. [Packages](/docs/reference/packages) lists every entry point.

## The Adapter API

Next.js 16.2 made the [Adapter API](https://nextjs.org/docs/app/api-reference/adapters) stable. An adapter is a module that `next build` loads and calls at two points:

| Hook                              | When Next.js calls it                                                          | What Upwind's adapter does there                      |
| --------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------- |
| `modifyConfig(config, { phase })` | Once per phase, before the build or dev server uses the resolved `next.config` | Adjusts the configuration the build runs with (below) |
| `onBuildComplete(context)`        | After `next build` has written `.next/`                                        | Reads what Next.js describes, and writes `.arkor/`    |

Next.js 16.5 also calls `getCapabilities` once, after `modifyConfig` and before it writes the outputs. Upwind's answer says which prerenders the deployment can serve without a condition of their own: see [What the adapter reads from Next.js](/docs/reference/adapter#what-the-adapter-reads-from-nextjs).

The context `onBuildComplete` receives describes the whole app: `routing` (every phase of the route table, already compiled to regular expressions), `outputs` (each page, route handler, API route, middleware, prerender and static file, with the files each one needs), the resolved `config`, `distDir`, `projectDir`, `repoRoot`, `buildId` and `nextVersion`. Upwind writes its bundle from that description. It does not parse `.next/` to guess the app's shape.

The adapter's name is `upwind`. Next.js loads it from one of two places:

```ts title="next.config.ts"
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';

const config: NextConfig = {
  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
};

export default config;
```

or from the environment, which is how a host builds an app without touching its config:

```sh
NEXT_ADAPTER_PATH=$(node -e "console.log(require.resolve('@stayingupwind/adapter'))") next build
```

`adapterPath` in `next.config` outranks `NEXT_ADAPTER_PATH`. An empty `NEXT_ADAPTER_PATH` means no adapter. A project made by `create-upwind` sets `adapterPath`, so a plain `next build` in a CI step that has never heard of Upwind still writes `.arkor/`.

## What the adapter does inside `next build`

### Before the build: `modifyConfig`

In `phase-production-build`, the adapter changes only what it has to. These are the main changes, and [the adapter reference](/docs/reference/adapter#what-the-adapter-changes-in-your-config) lists all of them:

- **Content-addressed assets.** It sets `supportsImmutableAssets`, so Next.js writes `/_next/static/immutable/*` files that are safe to cache forever. Next.js 16.2 ignores this setting; see [Next.js support](/docs/concepts/nextjs-support#what-a-build-before-163-does-not-carry).
- **One render process when storage is bound.** When `upwind build` has bound your project's local storage (it sets `UPWIND_LOCAL_RESOURCES=1`) and you have not set `experimental.cpus`, it sets `experimental.cpus` to `1` and says so. A directory of local storage belongs to one runtime at a time, so a page that reads storage while it prerenders would fail in every process but one. Set `experimental.cpus` yourself to decide otherwise. On Bun it is always one process, whatever you set.
- **Packages left out of the server chunks.** For the Cloudflare target, it adds `postgres` and `@modelcontextprotocol/server` to `serverExternalPackages`, unless you list them there or in `transpilePackages`. The Function's bundler then sees each import, and gives you a [PostgreSQL client that works per request](/docs/storage/database#postgresql) and an MCP server that checks schemas without generating code.
- **Source maps**, when the host asked for them: `productionBrowserSourceMaps` and `experimental.serverSourceMaps` are turned on, and every `.map` is later moved out of the static files so the deployment does not publish your source.
- **Client instrumentation** from the host, when the host passed one: written into the build and named in Next.js's `instrumentationClientInject` (Next.js 16.3 or later).
- **The Workflow SDK's World**, when the app uses the SDK: its built-in Worlds are aliased away, because a Function has neither a file system nor Vercel's queue.

It also refuses, before the build starts, a `distDir` in `public/`, where everything is served.

In `phase-development-server` it reserves `/__upwind` in the dev server's routing, when `upwind dev` is in front. See [The front door and /\_\_upwind](/docs/concepts/front-door#the-prefix-is-reserved-twice). In both phases, it sets up the bundler for [Rust Route Handlers](/docs/develop/rust) where the app has any.

### After the build: `onBuildComplete`

This is where the bundle is made. In order, the adapter:

1. **Reads the project's own declarations** beside `next.config`: the first of `upwind.config.ts`, `upwind.jsonc`, `upwind.json` (then any name a host adds) and `vercel.json` that exists, for cron jobs and the `functions.split` setting. It reads them first, so a cron job no host can run fails the build before anything is written. See [Configuration](/docs/develop/configuration).
2. **Empties `.arkor/`.** The directory is the adapter's alone. Anything you put in it is deleted on the next build.
3. **Chooses the deployment id.** It uses `NEXT_DEPLOYMENT_ID` when set, and fails the build if that is not a deployment id (`dpl_…`). Otherwise it generates one and warns that assets will not carry it.
4. **Collects the app**: every entrypoint, prerender, static file, the `public/` directory, Next.js's manifests, and the bodies of prerendered pages.
5. **Writes every file as a blob** under `.arkor/blobs/`, named by the SHA-256 of its bytes.
6. **Builds the Functions**: an `app` Function always, a `middleware` Function when the app has a `proxy.ts` or `middleware.ts`, a `workflow` Function when it uses the Workflow SDK, a `goProxy` Function when a [Go Proxy](/docs/develop/go-proxy) has a matcher with conditions, one Function per Durable Object class the host registered, and further app Functions when the host allows a large app to be split. [Python Functions](/docs/develop/runtimes#python-functions) are not bundled: they are packed into an archive for the host's container.
7. **Audits each Function** (below) and fails the build on anything a Function could not run.
8. **Writes `bundle.json`** — after checking it against the bundle schema in `@stayingupwind/core` — and `dependencies.json`.
9. **Reports** what it wrote:

```console nocopy
@stayingupwind/adapter: wrote .arkor/bundle.json (12 prerenders, 48 static files, 73 blobs)
```

The adapter needs no credentials and calls no service. The `upwind` CLI that runs the build sends anonymous usage data unless you [turn it off](/docs/reference/cli#upwind-telemetry). [Build output](/docs/concepts/build-output) describes every file it writes.

### What it patches, and why

A Function is not a Node.js server with a disk. It is a bundle of modules uploaded together, with no `.next/` directory to read from at run time. Where Next.js's output assumes a disk, the adapter rewrites it while bundling. Each rewrite is one module under [`packages/adapter/src/patches/`](https://github.com/arkorlab/upwind/blob/main/packages/adapter/src/patches/index.ts), and each records what it changed in `dependencies.json`. Some examples:

| Patch                                | What it changes                                                                                                           | Why                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `turbopack-runtime`                  | The Turbopack runtime's `require(path.resolve(RUNTIME_ROOT, chunkPath))` becomes a static table of chunks                 | A computed `require` of a file path cannot be bundled                                              |
| `load-manifest`                      | Next.js's manifest loader no longer evaluates client reference manifests with `node:vm`; they are evaluated at build time | A Function has no `vm` sandbox                                                                     |
| `wasm-loader`, `runtime-wasm-loader` | Turbopack's WebAssembly loader reads the module the Function carries                                                      | A Function cannot compile WebAssembly from a file at run time                                      |
| `vercel-og`, `vercel-og-font`        | `next/og` loads its edge build lazily, and its fallback font from the Function                                            | The Node.js build is an import no bundler can follow, and reads its WebAssembly and font from disk |
| `instrumentation`                    | The computed `require` of `instrumentation.ts` becomes the file itself, or an empty module                                | Same reason as the Turbopack runtime                                                               |
| `cache-handlers`                     | Your own `cacheHandler` and `cacheHandlers` are loaded from the Function                                                  | They are bundled in; see [Caching](/docs/concepts/caching#your-own-cache-handlers)                 |

Each patch looks for an exact piece of Next.js's code, and fails the build when it does not find it, rather than shipping a Function that breaks at run time. [Next.js support](/docs/concepts/nextjs-support#how-upwind-keeps-up-with-nextjs) explains how every patch is checked against every Next.js release in the supported range.

### Build-time audits

The adapter fails the build when a Function would fail later:

- **Code it cannot run.** A `require("vm")` or `runInNewContext`, a Node.js built-in outside the list the runtime provides under `nodejs_compat`, a module the bundler cannot resolve, or an unguarded dynamic `require` of something the bundle left out. A dynamic load inside a `try` whose `catch` handles the failure is allowed and listed as `guardedRequires`.
- **A Function that is too large.** More than 64 MiB uncompressed fails the build and names the largest modules. A build run by `upwind build` or `upwind deploy` first [leaves its largest prerendered pages out](/docs/develop/large-apps#large-prerendered-pages) of the Function. The gzip size is reported in `dependencies.json` for information.
- **Files that clash.** A file your app reads at run time under a name the Function already uses for a module of its own, such as `runtime.json`.
- **A `distDir` that cannot be deployed.** One in `public/`, which would be served with the build's server code and keys, or one that is the project directory itself or an ancestor of it. A `distDir` outside the project is fine: the Function carries it [under `.upwind-build/`](/docs/concepts/build-output).

## The Functions

A Function is a Worker: an entry module and the modules it imports, uploaded together, plus the compatibility date and flags it was built for. Every app, middleware and workflow Function has the same entry, `index.mjs`, which is `@stayingupwind/runtime` bundled for the `workerd` and `worker` conditions; a Durable Object's Function has `durable-object.mjs` instead. What makes one Function different from another is what it carries:

| Module                           | Type          | What it is                                                                           |
| -------------------------------- | ------------- | ------------------------------------------------------------------------------------ |
| `index.mjs`                      | `esm`         | The runtime: request handling, routing, the cache client, the protocol with the edge |
| `app.cjs`                        | `commonjs`    | Your app's server code and Next.js's, bundled by Rolldown with the patches applied   |
| `edge.cjs`                       | `commonjs`    | The routes on `export const runtime = 'edge'`, when there are any                    |
| `runtime.json`                   | `text`        | The bundle as the runtime needs it, without the fields only a host reads             |
| `.next/…`                        | `text`        | Next.js's manifests, mounted at `/bundle/…`                                          |
| `blobs/<sha256>`                 | `data`        | Prerendered bodies the Function answers itself                                       |
| `wasm.mjs`, `wasm/<sha256>.wasm` | `esm`, `wasm` | WebAssembly modules, compiled once at upload                                         |

Every Function is built for the compatibility date `2026-09-15` with the flags `nodejs_compat` and `global_fetch_strictly_public`. The date is pinned so that a deployment's behaviour does not change when the platform moves its default. `global_fetch_strictly_public` makes a `fetch()` to your own hostname go out the front door, as it does from `next start`: Next.js itself fetches its own pages after a Server Action redirects. :badge[Next release]{tone="next"} Two more flags do as Node.js does: `fetch_redirect_error` makes `fetch(url, { redirect: 'error' })` fail only where the server redirects, and `enable_request_signal` aborts `request.signal` when the client leaves before the answer.

The runtime routes each request with Next.js's own `@next/routing`, using the route table from the build. Then it decides how to answer: render the page, resume a prerendered shell, regenerate a stale entry, or run only the middleware. [How a request is served](/docs/concepts/requests) follows a request through it.

| Function                     | When the build makes it                                                   | What it runs                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `app`                        | Always                                                                    | Every page, route handler and API route; the middleware too, for requests the edge hands over whole |
| `middleware`                 | When there is a `proxy.ts` or `middleware.ts`                             | The middleware alone, so an edge can run it before waking the app                                   |
| `app-2`, `app-3`, …          | When the host allows splitting, and the app is past the host's budget     | A share of the routes, grouped by the code they share                                               |
| `workflow`                   | When the app uses the Workflow SDK (`workflow` 5.x)                       | The app's workflows and steps, on the SDK's QuickJS engine                                          |
| One per Durable Object class | When the host registered classes with `createAdapter({ durableObjects })` | The class, built from your source                                                                   |

## The edge

The edge is what a request reaches first. It reads the bundle's routing tables and decides, for each request, whether it can answer from storage or has to wake a Function:

- **Static files** — everything under `/_next/static/`, `public/`, and the small files Next.js emits — come from storage, under the blob named in `staticFiles`.
- **Prerendered pages** come from storage. With Partial Prerendering, the edge sends the static shell at once and splices in the Function's continuation as it streams.
- **The middleware** runs in the `middleware` Function before anything else, when the request matches its matchers.
- **`/_next/image`** is optimized at the edge, within the `images` configuration the bundle carries.
- **Everything else** goes to the `app` Function, with `x-arkor-*` headers that tell it what the edge already did.

Upwind's own edge is `@stayingupwind/edge`. It is not published on its own: it is what `upwind preview` and `upwind deploy` run. A host can write its own edge instead; the bundle schema and the `x-arkor-*` [protocol](/docs/reference/protocol) are what it has to honour.

## Storage

There are two kinds of storage, and they are not the same thing:

- **The bundle's own files** — static files, prerendered bodies, Function modules — are blobs. They are immutable, named by their content, and written once per upload. The edge reads them; your code never does.
- **Your app's data** — a D1 database, a KV namespace, an R2 bucket, Workers AI, Durable Objects — is read and written through [`@stayingupwind/sdk`](/docs/storage/overview), which finds whatever storage was bound to the process. There is nothing to configure in code.

Where that data lives depends on where the app runs:

| Where                              | Storage                                                                                                                            |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `upwind dev`                       | Local, under `.upwind/`, through Miniflare                                                                                         |
| `upwind build`                     | The same `.upwind/` storage, so a page can read it while it prerenders (for example, `generateStaticParams` reading slugs from D1) |
| `upwind preview`                   | Fresh, empty stores of the preview's own, named by `deploy.storage`; gone when it stops                                            |
| `upwind deploy`                    | The D1 databases, KV namespaces and R2 buckets `deploy.storage` names on your Cloudflare account                                   |
| A plain `next dev` or `next build` | None is bound; the SDK throws when used                                                                                            |

## The runtime cache

ISR, `"use cache"`, cached `fetch` and `revalidateTag` need a cache that outlives one request and is shared by every instance of a Function. The runtime keeps nothing itself. It hands every cache read and write to a **cache host**, a module the host names when the bundle is built (`createAdapter({ cacheHostModule })`) and that the adapter bundles into every Function. With no cache host, every read is a miss and the app serves what the build produced.

[Caching](/docs/concepts/caching) covers which builds name a cache host, how tags and keys work, and what changes with your own cache handlers.

## The host seam

A **host** is whatever takes `.arkor/` and serves it: Upwind's own `upwind deploy`, or a platform of your own. The bundle is the interface between them. A host does not read `.next/`, does not run `next start`, and does not need Next.js installed to serve an app. It needs to:

1. **Store the blobs** under their SHA-256 names, and serve static files and prerenders from them with each blob's `contentType`.
2. **Upload each Function** in `functions` as a Worker, with its `mainModule`, `modules`, `compatibilityDate` and `compatibilityFlags`.
3. **Run an edge** that routes by the bundle's `routing`, `middleware.matchers`, `prerenders` and `staticFiles`, and speaks the `x-arkor-*` protocol to the Functions.
4. **Bind storage** the app reads through the SDK, and run the declared `crons` on schedule.
5. **Name its own modules at build time**, by building with an adapter of its own:

```ts title="host-adapter.mjs"
import { createAdapter } from '@stayingupwind/adapter';

export default createAdapter({
  cacheHostModule: '/abs/path/to/cache-host.mjs',
  workflowWorldModule: '/abs/path/to/world.mjs',
});
```

and naming that file in `NEXT_ADAPTER_PATH` when it runs the app's `next build`.

| `createAdapter` option                              | What the host gives                                                                                                          |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `cacheHostModule`                                   | The module the runtime reads and writes the cache through                                                                    |
| `workflowWorldModule`                               | The World the Workflow SDK keeps its runs in                                                                                 |
| `durableObjects`                                    | Durable Object classes the host registers, each built as a Function                                                          |
| `functions.split`                                   | Permission, and budgets, to split a large app across Functions                                                               |
| `instrumentationModules`                            | Modules of the host's own whose `register` and `onRequestError` run first, beside the app's `instrumentation.ts`             |
| `clientInstrumentationSource`                       | Source run in the browser before React hydrates                                                                              |
| `hostConfigFiles`                                   | Further file names a project's configuration is read from, after `upwind.*` and before `vercel.json`                         |
| `sourceMaps`                                        | Carry source maps as blobs nothing serves (`true` or `'project'`)                                                            |
| `unshippedOutputs`                                  | Ship no bytes of prefetch segments in the Function (`'prefetch-segments'`), for a host that serves them from its own storage |
| `unshippedPrerenderBodies`                          | Leave large prerendered bodies out of the Function                                                                           |
| `target`                                            | Build for Workers (default) or a native Node.js server                                                                       |
| `cloudflareWorkflows`, `edgeInstrumentationModules` | Cloudflare Workflows classes; instrumentation for the edge runtime                                                           |
| `classInstrumentationModules`                       | Modules of the host's own whose `register` runs in every Durable Object and Workflow Worker, before the class                |

The [adapter reference](/docs/reference/adapter) documents each option. The [protocol reference](/docs/reference/protocol) lists every header between an edge and a Function. [Other hosts](/docs/deploy/other-hosts) is the guide for building a host.

## How the commands map onto this

| Command                                      | What it runs                                                                                                              | What it writes or serves                                                              |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `upwind dev`                                 | Your project's own Next.js dev server, in the same process, behind the front door                                         | Your app at `http://localhost:3000`, plus `/__upwind`; local storage under `.upwind/` |
| `upwind build`                               | Your project's own `next build`, with the adapter named, local storage bound and Upwind's cache host given to the adapter | `.next/` and `.arkor/`, with Functions that keep a cache wherever one is bound        |
| `upwind preview`                             | Upwind's edge, runtime cache and your Functions under one Miniflare                                                       | `.arkor/` served at `http://localhost:3000`, as deployed                              |
| `upwind deploy`                              | `upwind build` with a deployment id, then an upload to your Cloudflare account                                            | An edge Worker, Function Workers, the cache, KV and R2                                |
| `upwind build --target=node`, `upwind start` | A build for a native Node.js server, and that server                                                                      | `.arkor/node/`                                                                        |
| `next build` (with `adapterPath` set)        | The same build without Upwind's CLI around it                                                                             | `.arkor/`, without a runtime cache host and without local storage bound               |
| `next dev`                                   | Next.js on its own                                                                                                        | Your app, without the front door or `/__upwind`                                       |

`upwind dev` and `upwind build` carry no copy of Next.js. They use the `next` your project depends on, and refuse to start without one.

## What stays yours

Your app stays a plain Next.js app. There is nothing to import from Upwind to make a page work, and leaving takes one diff: put `next dev` and `next build` back in `package.json`, and remove the two dev dependencies and the `adapterPath` line. What you would replace is code that reads storage through `@stayingupwind/sdk`, and cron jobs declared in `upwind.config.ts`.

## Related

::::cards
:::card{title="Build output" href="/docs/concepts/build-output"}
Every file under `.arkor/`, every field of `bundle.json`, and how to inspect them.
:::

:::card{title="How a request is served" href="/docs/concepts/requests"}
A request from the edge to the Function, through middleware, prerenders and the cache.
:::

:::card{title="Caching" href="/docs/concepts/caching"}
Where ISR and `"use cache"` keep their entries, and what a build has to name.
:::

:::card{title="The front door and /__upwind" href="/docs/concepts/front-door"}
What `upwind dev` puts in front of your dev server, and why.
:::

:::card{title="Adapter reference" href="/docs/reference/adapter"}
Every `createAdapter` option, for hosts.
:::

:::card{title="Other hosts" href="/docs/deploy/other-hosts"}
Serve the bundle from a platform of your own.
:::
::::
