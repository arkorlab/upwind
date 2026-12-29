---
title: Other hosts
description: Take the `.arkor/` bundle to a host that serves it — how to produce and hand it over, what a host has to implement, the build options and packages meant for hosts, and Arkor as an example.
sidebar: Other hosts
---

A build is one directory, `.arkor/`: the bundle's manifest, its files and its Functions. Upwind can deploy it to Cloudflare itself, but nothing about the bundle is tied to that: any host that implements the contract in `@stayingupwind/core` can serve it, and provide what Upwind's own deploy provides — an edge in front, a runtime cache behind it, and cron scheduling. This page is for two readers: app developers taking their build to such a host, and platform builders writing one.

## Before you begin

- **A host that serves Upwind bundles**, such as [Arkor](https://www.arkor.dev/), or your own.
- **An app wired to Upwind**: `@stayingupwind/adapter` installed, and named in `next.config` (every app made with `create-upwind` is). See [Add Upwind to an existing app](/docs/get-started/existing-app).
- **Node.js 24.10 or later** where you build with `upwind build`; a plain `next build` with the adapter needs Node.js 24 or later.

## Produce the bundle

Each of these writes a bundle, because what writes it is the adapter running inside your own `next build`. `upwind build` adds a little around it: it publishes your project's local storage while pages prerender, and bundles the runtime cache's host into every Function (see [Give it a runtime cache](#give-it-a-runtime-cache)).

::::tabs
:::tab[upwind build]
::pm{type="run" script="build"}

The `build` script that `create-upwind` writes runs `upwind build`. It names the adapter to Next.js through the environment, so it needs nothing from `next.config`, and publishes your project's local storage while pages prerender.
:::

:::tab[next build]
```sh
pnpm exec next build
```

A plain `next build` writes the bundle too, as long as `next.config` names the adapter:

```ts title="next.config.ts"
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';

const config: NextConfig = {
  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
};

export default config;
```

This is what lets a host build your app with its own build step, knowing nothing about the `upwind` CLI.
:::

:::tab[NEXT_ADAPTER_PATH]
```sh
NEXT_ADAPTER_PATH="$(node -p "require.resolve('@stayingupwind/adapter')")" pnpm exec next build
```

Naming the adapter in the environment builds a bundle from a project whose `next.config` names none — the way a host builds a project it was handed. A `next.config` that names an adapter outranks the environment.
:::
::::

The result:

```text title=".arkor/"
.arkor/
├── bundle.json        # the manifest: routing, prerenders, static files, cron jobs, Functions
├── dependencies.json  # what each Function bundles and imports, for review
└── blobs/             # every file bundle.json names, by its sha256: static files, prerenders, Function code
```

See [Build output](/docs/concepts/build-output) for every field. `.arkor/` is self-contained: the Functions are already bundled, so a host needs neither your sources nor your `node_modules` to serve it.

:::prompt{title="Build this app's bundle for a host" description="Paste into a coding agent in your project."}
Build this Upwind app's deployment bundle and check it is ready to hand to a host.

1. Confirm `@stayingupwind/adapter` and `upwind` are in package.json at the same version, and that `next.config` sets `adapterPath` to `createRequire(import.meta.url).resolve('@stayingupwind/adapter')` (or that the build script is `upwind build`). If neither, stop and tell me.
2. Run the project's `build` script with its package manager.
3. Confirm `.arkor/bundle.json`, `.arkor/dependencies.json` and `.arkor/blobs/` exist. Read `bundle.json` and report: its `deploymentId`, how many entries `staticFiles` and `prerenders` have, which Functions it lists under `functions`, and its `crons` if any.
4. Make sure `.arkor/` is in .gitignore; the bundle is a build output, not source.

Do not change application code or next.config. Report the facts from step 3 and anything the build warned about.
:::

## Hand it to a host

How the bundle reaches the host is the host's to decide. Common shapes:

- **The host builds it.** It clones your repository, installs, and runs `next build` with the adapter named (or your `build` script). [Arkor](#arkor-a-host-that-builds-with-upwind) works this way.
- **You build, it uploads.** A CI job builds and uploads `.arkor/` as an artifact; the host takes the directory as it is. Upload the whole directory: `bundle.json` names every blob by its digest, and a blob that is missing is a file or a Function that cannot be served. `.arkor` starts with a dot, so some artifact tools skip it unless told otherwise (GitHub's `actions/upload-artifact` needs `include-hidden-files: true`). See [Deploy from CI](/docs/deploy/ci).

Either way, build with the same release of `upwind` and `@stayingupwind/adapter` that the host supports: a bundle carries a schema version, and a reader refuses a bundle shaped for a version it does not know rather than serve it wrong.

### Cron jobs

The cron jobs your project declares (`crons` in `upwind.config.ts`, `upwind.jsonc`, `upwind.json`, or `vercel.json`) are checked at build time and carried in `bundle.json`'s `crons`, each a path and a five-field schedule in UTC, in Vercel's dialect. **Scheduling them is the host's job**: the bundle runs nothing on its own. A host following the convention of Upwind's own deploy (`upwind deploy`) sends each job as a `GET` of its path on the site, with `user-agent: upwind-cron/1.0`, the schedule in `x-vercel-cron-schedule`, and `Authorization: Bearer <CRON_SECRET>` when the project has a `CRON_SECRET`. Ask your host how it does it. See [Scheduled work](/docs/storage/scheduled-work).

### Storage

Upwind's storage SDK reaches whatever storage the host binds and lists for the deployment's Functions. Whether a host provides D1, KV and R2 — and under which names — is the host's to say. See [Storage](/docs/storage/overview).

## What a host implements

This section is for platform builders. To see what the work comes to first, start with [Offer Next.js on your hosting platform](/docs/deploy/hosting-providers). The contract is specified in [`@stayingupwind/core`](https://github.com/arkorlab/upwind/tree/main/packages/core); the bundle fields, the manifest and the `x-arkor-*` protocol are contracts, and changes to them are discussed in an issue first (see [Contributing](/docs/resources/contributing)). The [protocol reference](/docs/reference/protocol) lists the headers.

### Read the bundle

`deploymentBundleSchema` (from `@stayingupwind/core/bundle`) is what a bundle is: a bundle that does not parse is not one. Each bundle carries the version of its shape, and a reader refuses a version it does not know. From the bundle, a host takes:

- the **Functions** — the app (possibly split across several), the middleware or proxy, and any Go handlers — as modules in `blobs/`;
- the **files** and **prerenders** the edge serves from storage;
- the **routing tables**, header rules and image configuration Next.js wrote;
- the **cron jobs** to schedule, and any **route gates**, **Durable Objects** or **Workflows** the build declares;
- the **[Python Functions](/docs/develop/runtimes#python-functions)**, if the project has any (`functions.python`): an archive to run in a container, which the host binds to the first app Function as the service `UPWIND_PYTHON`.

A host checks bundles it did not build, so limit what checking one can take:

- **Limit the size of the `bundle.json` you accept.** The more prerenders and rewrites a bundle has, the longer it may take to check.
- :badge[Next release]{tone="next"} **Expect a refusal where a bundle's routing patterns cost too much to run.** The schema runs them for a build with route gates, and `stageDeployment` for any build. Both limit how much work that may be, and refuse a bundle that needs more, with `the build exceeds the routing pattern execution budget`. The functions of `@stayingupwind/core/bundle` that run these patterns throw a `BuildPatternBudgetExceededError`. Up to 0.9.0, some of these checks run the patterns with no limit.

### Issue the deployment's id

The deployment's id names what a host keeps for it: its manifest, the scope of its runtime cache, and the token its Functions open that scope with. A bundle says its own in `deploymentId`, and that is only what its build was told. Whoever makes a bundle can write any id in it, the id of another project's deployment included.

- **Issue the id yourself, before the build**, and hand it to the build as `NEXT_DEPLOYMENT_ID`. The adapter writes it into the bundle, in the form [Build output](/docs/concepts/build-output) gives.
- **Refuse a bundle that comes back with another id.** Never take the id from an uploaded bundle.
- **Look an id up among the project's own deployments** before you act on it. The cache authority's `seedEntries`, `invalidateScope`, `retireScope` and `issueToken` take a scope by its id alone.

:badge[Next release]{tone="next"} The authority holds a seed to the scope's owner. `seedScope` answers `conflict`, with no token, where the organization or the project is not the one the scope was first seeded for, or where a preview names the scope of a production deployment. `stageDeployment` then refuses the deployment. So name the same organization and project each time you seed a deployment. A preview can be seeded again as `production`, as a host that promotes one does.

`upwind deploy` takes the id from the bundle: the build and everything a deploy writes are in one account, its own.

### Serve it

- **An edge in front.** The host turns the bundle into the manifest an edge serves by (`@stayingupwind/core/manifest`, with its own schema version: a reader that does not know the version refuses the manifest). The edge serves files, prerendered shells, optimized images and prefetch segments from storage, runs middleware where Next.js runs it, and hands the rest to the Functions. On Workers, give it `nodejs_compat`, which it compresses with, and `global_fetch_strictly_public`, for the remote images and the middleware's external rewrites it fetches itself.
- **Functions behind it.** On Workers, the runtime requires the `nodejs_compat` compatibility flag, and the adapter builds every Function to run with `global_fetch_strictly_public` too. **Upload every Function with `global_fetch_strictly_public`, even where its bundle leaves it out**: the schema limits which flags a bundle may name, and requires none. Without this one, Cloudflare sends a Function's `fetch()` to a hostname of its own zone straight to the zone's origin, past the zone's Workers, WAF and Access. `upwind deploy` adds it where a bundle leaves it out. :badge[Next release]{tone="next"} The adapter also builds each Function with `fetch_redirect_error`, so a host that runs `workerd` itself needs version 1.20261201.1 or later: an older one does not know the flag, and does not start the Worker.
- **The protocol between them.** The edge and a Function talk in headers prefixed `x-arkor-`: what the edge asks of a Function (run only the middleware, resume this shell, regenerate this entry, capture this page) and what the Function answers (which generation answered, what the cache did, which tags were invalidated, at which revision of the scope). Both sides import the names from `@stayingupwind/core/paas`. `PLATFORM_REQUEST_HEADERS` lists those that instruct the runtime; a host must never let a visitor's request carry them.
- **Split Functions.** In a bundle whose routes are split across app Functions, a Function handed a request for a route it does not hold answers `421` with `x-arkor-function` naming the Function that does, and gives the body back unread; the host sends the request, with the body of that answer, on to that Function — with `x-arkor-routed` too, when the answer carried it. The manifest says which Function a request should go to in the first place.
- **The Function's environment.** A Function is handed its own `env`, which the runtime publishes where application code can reach it without `process.env`. A project's storage is bound under the names its owner gave it, and listed in one text binding, `ARKOR_RESOURCES`, that the runtime reads back. Text variables, such as secrets, reach the application through `process.env`.

### Give it a runtime cache

Without a cache, a Function answers every cache read as a miss: the bundle is still correct and serves what the build produced, but nothing is revalidated. A host that stores generations names its own **cache host module** at build time, and the adapter bundles it into every Function.

`upwind build` names Upwind's own cache host by default; where no cache is bound it does nothing, so the bundle is what it was. A host names its own instead with the adapter's `cacheHostModule` option, or the `UPWIND_CACHE_HOST_MODULE` environment variable, which `upwind build` then leaves alone.

## Build options for hosts

A host that builds with its own adapter module calls `createAdapter(options)` from `@stayingupwind/adapter` and points `adapterPath` (or `NEXT_ADAPTER_PATH`) at that module. The default export, which apps use, takes no options in code, but reads some from the build's environment (below).

| Option                        | What it does                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `cacheHostModule`             | The module the runtime cache reads and writes through, bundled into every Function.                                                                                                                                                                                                                                                              |
| `unshippedOutputs`            | `'prefetch-segments'` leaves prefetch segments out of the Functions, for a host whose cache host module reads them from storage. Without such a reader, those prefetches answer 404 and the client navigates without them.                                                                                                                       |
| `hostConfigFiles`             | Other names the host's projects once wrote their Upwind config under, looked for after `upwind.*` and before `vercel.json`.                                                                                                                                                                                                                      |
| `durableObjects`              | Durable Object classes the host registers, built separately from the Next.js Functions.                                                                                                                                                                                                                                                          |
| `instrumentationModules`      | The host's own instrumentation, run beside the project's `instrumentation.ts`, which stays the project's.                                                                                                                                                                                                                                        |
| `clientInstrumentationSource` | Client instrumentation the host adds to production builds.                                                                                                                                                                                                                                                                                       |
| `workflowWorldModule`         | The module that stores [Workflow SDK](/docs/storage/workflow-sdk) runs and delivers their messages: the host's. :badge[Next release]{tone="next"} `upwind build` names Upwind's own, which keeps runs only where its Durable Objects are bound; name yours to replace it.                                                                        |
| `sourceMaps`                  | Whether the Functions carry source maps, and whether a map keeps only the project's own files (`'project'`).                                                                                                                                                                                                                                     |
| `functions`                   | How routes are split across Functions (`split`), for a host that can route between them. `projects: 'over-limit'` splits only an app that does not fit one :badge[Next release]{tone="next"}. See [Splitting across Functions](/docs/reference/adapter#splitting-across-functions).                                                              |
| `target`                      | `'cloudflare'` (default) or `'node'`. See [Deploy on Node.js](/docs/deploy/node).                                                                                                                                                                                                                                                                |
| `cloudflareWorkflows`         | Cloudflare Workflow classes the host registers.                                                                                                                                                                                                                                                                                                  |
| `unshippedPrerenderBodies`    | Leave prerendered bodies out of every build, or out of a Function that would exceed its size limit, for a cache host that reads them from bundle storage. Over the limit, only as many as that Function needs, the largest first — every one in the range for a build split into 32 Functions; `limitBytes` names a smaller limit of the host's. |
| `edgeInstrumentationModules`  | Host instrumentation for the edge runtime.                                                                                                                                                                                                                                                                                                       |
| `classInstrumentationModules` | Host modules evaluated in every Durable Object and Cloudflare Workflow Worker before the class; each `register` is handed the Worker's `env`.                                                                                                                                                                                                    |

Some are also read from the build's environment by the default export, so a host can set them without an adapter module of its own: `UPWIND_DURABLE_OBJECTS`, `UPWIND_CACHE_HOST_MODULE`, `UPWIND_UNSHIPPED_OUTPUTS`, `UPWIND_UNSHIPPED_PRERENDER_BODIES`, `UPWIND_FUNCTION_LIMIT_BYTES`, `UPWIND_WORKFLOW_WORLD_MODULE` (:badge[Next release]{tone="next"}), `UPWIND_CLOUDFLARE_WORKFLOWS`, `UPWIND_ROUTE_GATES` and `UPWIND_BUILD_TARGET`. Every option is in the [adapter reference](/docs/reference/adapter).

## Host-facing packages

| Package                                                                                     | On npm               | What it holds                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@stayingupwind/core`](https://github.com/arkorlab/upwind/tree/main/packages/core)         | Yes                  | The contract: the bundle's schema (`./bundle`), the manifest an edge reads (`./manifest`), the cache's terms (`./cache`), request classification (`./request`), images (`./images`), cron expressions (`./cron`), deployment fingerprints (`./deployment`), the host–Function seam (`./paas`), and the validator they are written with (`./schema`). It also has `./paas/go-proxy` and `./source-archive`. |
| [`@stayingupwind/runtime`](https://github.com/arkorlab/upwind/tree/main/packages/runtime)   | Yes                  | The code a Function runs. Never installed by hand: the adapter bundles it into each Function.                                                                                                                                                                                                                                                                                                              |
| [`@stayingupwind/adapter`](https://github.com/arkorlab/upwind/tree/main/packages/adapter)   | Yes                  | Writes the bundle inside `next build`, and builds the Functions.                                                                                                                                                                                                                                                                                                                                           |
| [`@stayingupwind/host`](https://github.com/arkorlab/upwind/tree/main/packages/host)         | No — repository only | What the parts of a host share: the delivery policy the edge serves under, the pointer that names what a site serves, the runtime cache's contracts, the names a deployment's objects are stored under.                                                                                                                                                                                                    |
| [`@stayingupwind/edge`](https://github.com/arkorlab/upwind/tree/main/packages/edge)         | No — repository only | The edge in front of a deployment, as a host runs it: shells, files, images, prefetch segments, middleware, cache reads. Its `./standalone` entry is the edge `upwind deploy` uses.                                                                                                                                                                                                                        |
| [`@stayingupwind/cache`](https://github.com/arkorlab/upwind/tree/main/packages/cache)       | No — repository only | The runtime cache: the authority that keeps each deployment's scope (one Durable Object with SQLite per scope), the gateways Functions reach it through, and the client a Function is built with.                                                                                                                                                                                                          |
| [`@stayingupwind/deploy`](https://github.com/arkorlab/upwind/tree/main/packages/deploy)     | No — repository only | What deploying a build assembles from it, for any host: the manifest, the stored shells, the seeded runtime cache, each Function's bindings, the pointer. `stageDeployment`, `publishDeployment`, `deployBundle`.                                                                                                                                                                                          |
| [`@stayingupwind/local`](https://github.com/arkorlab/upwind/tree/main/packages/local)       | No — repository only | A build served on one machine as it is deployed, under Miniflare: `startStack`, `checkStack`. What `upwind preview` runs.                                                                                                                                                                                                                                                                                  |
| [`@stayingupwind/workflow`](https://github.com/arkorlab/upwind/tree/main/packages/workflow) | No — repository only | :badge[Next release]{tone="next"} The World `upwind deploy` runs the Workflow SDK on: the Worker that keeps runs in Durable Objects, the dispatcher that hands their messages to each deployment, and the client the Functions reach them with.                                                                                                                                                            |

The private packages are TypeScript sources with no build step, and their APIs are the host's side of the contract as Upwind's own deploy uses it. Use them from a checkout of the repository; they are not versioned for outside use.

## Arkor: a host that builds with Upwind

[Arkor](https://www.arkor.dev/) is one host of this kind. It builds your app with Upwind, with no Arkor package in your project and no config file of its own: the adapter, your `next.config` and your Upwind config are all it reads.

## Troubleshooting

| Problem                                                                                                   | What to do                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| No `.arkor/` after a build                                                                                | `next.config` names no adapter and nothing named one in the environment. Use `upwind build`, set `adapterPath`, or set `NEXT_ADAPTER_PATH`. |
| `@stayingupwind/adapter is not installed in <dir>, and without it a build produces no deployment bundle…` | `upwind build` found no adapter. Install it as a dev dependency.                                                                            |
| The host refuses the bundle's version                                                                     | The host supports another release of Upwind. Build with the release it supports.                                                            |
| A blob is missing on the host                                                                             | The upload skipped files. Upload the whole `.arkor/` directory, including hidden files.                                                     |
| Cron jobs never run                                                                                       | The host does not schedule them, or reads them from somewhere else. Check its documentation.                                                |

## Related

::::cards
:::card{title="Build output" href="/docs/concepts/build-output"}
What is in `.arkor/`, field by field.
:::

:::card{title="Protocol reference" href="/docs/reference/protocol"}
The `x-arkor-*` headers between an edge and a Function.
:::

:::card{title="How it works" href="/docs/concepts/how-it-works"}
The adapter, the edge, the Functions and the runtime cache, and how they fit.
:::

:::card{title="Packages" href="/docs/reference/packages"}
Every package in the repository, and what each is for.
:::
::::
