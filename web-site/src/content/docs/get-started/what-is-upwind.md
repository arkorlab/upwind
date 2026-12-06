---
title: What is Upwind
sidebar: What is Upwind
description: What Upwind does for a Next.js app, where it sits in development, in the build and at request time, who it is for, and the words the rest of these pages use.
---

Upwind lets you run the Next.js app you already have somewhere other than Vercel, without porting it to another framework and without a fork of Next.js. This page explains the problem it solves, the three places it sits, who it is for and when it is not a fit yet. It ends with a glossary of the words the rest of the documentation uses. If you would rather start by running something, go to the [Quick start](/docs/get-started/quick-start).

## The problem it solves

`next build` writes `.next/`: compiled code, prerendered pages, and manifests that only Next.js's own server knows how to read. On Vercel, the platform knows how to turn that into a running site — which pages are plain files, which need a server, where the cache lives, how middleware runs. Anywhere else, something has to do that job.

The usual answers each cost something:

- **`next start`** is one long-running Node.js server per instance. It serves every static file and every prerendered page itself, keeps its cache in memory and on its own disk, and runs your middleware inside the same process.
- **A port to another framework** means rewriting the app.
- **A fork or a wrapper of Next.js** means you run somebody else's copy of the framework, and wait for it to catch up with every Next.js release.

Upwind is that "something" instead, built on Next.js's own official [Adapter API](https://nextjs.org/docs/app/api-reference/adapters). Next.js 16.2 made that API stable: during `next build`, Next.js hands an adapter the build's outputs and lets it adjust the configuration. Upwind's adapter, `@stayingupwind/adapter`, reads those outputs and writes one self-contained **deployment bundle**, `.arkor/`. The runtime that serves the bundle, `@stayingupwind/runtime`, runs your app's server code in small **Functions** behind an **edge** that serves files and prerendered pages straight from storage.

Your app stays plain Next.js. Nothing in your pages imports Upwind — unless you choose to use its storage SDK — and leaving takes [one diff](#leaving-takes-one-diff).

## What changes day to day

Very little. You keep writing the same Next.js app; what changes is which command you run:

| You run                                           | Instead of        | What you get                                                                                                  |
| ------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------- |
| `pnpm create upwind`                              | `create-next-app` | A Next.js 16 app with Tailwind CSS 4, already wired to Upwind, installed and committed                        |
| `upwind dev`                                      | `next dev`        | **Your own `next dev`** — same Turbopack, Fast Refresh and error overlay — plus local storage and `/__upwind` |
| `upwind build`                                    | `next build`      | **Your own `next build`**, plus `.arkor/`: the whole deployment in one directory                              |
| A host that takes `.arkor/`                       | `vercel deploy`   | The app served from the bundle                                                                                |
| `upwind deploy` :badge[Next release]{tone="next"} | `vercel deploy`   | The app on a Cloudflare account of your own                                                                   |

The npm release today, 0.4.0, has `upwind dev` and `upwind build`. `upwind deploy`, `upwind preview`, `upwind start` and the Node.js target are in the repository and ship with the next release. [Release status](/docs/resources/release-status) lists every feature on each side.

## Where Upwind sits

Upwind sits in three places, and nowhere else. Everything between them — your pages, your components, your `next.config` — is Next.js's.

::diagram{name="architecture" alt="upwind build runs your next build with the adapter, which writes the .arkor/ bundle; a host's edge then serves static files and prerendered shells from storage, and sends middleware and rendering to the Functions."}

### In development: the front door

`upwind dev` starts **your project's own Next.js dev server**, in the same process, and puts a thin **front door** in front of it on the same port. The front door answers Upwind's own paths, `/__upwind` and `/__upwind/health`, and hands every other request to Next.js. It is the local stand-in for a deployment's edge, which answers the platform's own paths in the same way.

- Next.js is started the way Next.js documents a custom server, so there is no second server and no proxy hop: Turbopack, Fast Refresh, the error overlay and the request log are the ones `next dev` would have used.
- `/__upwind` answers even while your app is compiling, and while its compile is failing, because the front door answers it and not your app.
- `upwind dev` also runs your project's local storage — a D1 database, a KV namespace and an R2 bucket — and publishes it to your code, which reads it through `@stayingupwind/sdk`.
- What Next.js's own parent process does, `upwind dev` does too: it prints the banner, restarts the server when `next.config` changes or the error overlay's restart button is pressed, and keeps `AGENTS.md` the way `next dev` does ([Coding agents](/docs/get-started/agents)).

[The dev server](/docs/develop/dev-server) and [The front door](/docs/concepts/front-door) have the details.

### At build time: the adapter

`upwind build` runs **your project's own `next build`**, with the adapter named. Inside the build, the adapter:

- writes `.arkor/bundle.json`, the manifest of the deployment: routing, prerenders, static files, cron jobs and Functions;
- stores every static file, every prerender and every Function's code as a **blob** named by the SHA-256 of its content;
- bundles your server code into an `app` Function, and a `middleware` Function too when the project has a `proxy.ts` or `middleware.ts`;
- audits every Function before anything is uploaded: over the size limit, an import the deployment runtime is not known to provide, a `node:vm` call left in the bundle, a load the bundler could not follow — and fails the build saying which.

The adapter calls no service and needs no account or credentials. It is the same adapter whether the build was started by `upwind build`, or by a plain `next build` with `adapterPath` set in `next.config`. [How it works](/docs/concepts/how-it-works) and [Build output](/docs/concepts/build-output) go through it step by step.

### At request time: the runtime

A **host** serves the bundle. Its **edge** answers each request first: a static file or a prerendered shell comes straight from storage, without waking any Function. What has to run — middleware, rendering, a Server Action, the dynamic part of a Partial Prerendering page — goes to a Function built from `@stayingupwind/runtime`. The edge and the Function talk over a documented set of `x-arkor-*` headers, and the cache that ISR and `"use cache"` use is the host's **runtime cache**, reached through a module named when the bundle is built.

Upwind does not ship a server you run yourself for this, in the release you can install today: a host that takes `.arkor/` does it. [Arkor](https://www.arkor.dev/) is one such host; it builds your app with Upwind, with no Arkor package and no config file. The next release adds `upwind deploy` for [your own Cloudflare account](/docs/deploy/cloudflare), `upwind preview` to [serve the bundle on your machine](/docs/deploy/preview), and a [Node.js target](/docs/deploy/node). [Requests](/docs/concepts/requests) follows a request through all of it.

## Who it is for

- **Next.js teams who want to self-host without porting.** App Router or Pages Router, Partial Prerendering and `"use cache"`, Server Actions, `next/image`, `next/og`, WebAssembly — built by the `next build` you already run. [What Upwind serves](/docs/concepts/nextjs-support) has the complete list.
- **Teams who want the build to be the artifact.** CI produces one directory you can inspect, diff and keep, and that directory is what gets deployed. Every file in it is named by its content, so two builds of the same code share every unchanged file.
- **Hosts and platform builders who want to serve Next.js.** The bundle is a versioned schema, the edge-to-Function protocol is a set of `x-arkor-*` headers, and the Functions are built from `@stayingupwind/runtime`. There is nothing to reverse-engineer out of `.next/`. [Other hosts](/docs/deploy/other-hosts) and the [protocol reference](/docs/reference/protocol) are written for you.

## When it is not a fit yet

Upwind is young, and honest about it. It is not the right tool today if any of these is true:

- **You need a deployment target the release you can install does not have.** With 0.4.0, a build is served by a host that takes `.arkor/`. `upwind deploy` (Cloudflare) and `upwind start` (Node.js) are in the next release. Even then, `upwind deploy` targets a Cloudflare account of your own and leaves attaching a custom domain to you, and the Node.js target runs no cron jobs.
- **You need 1.0 guarantees.** Upwind is before 1.0: the deployment bundle carries a version of its own and its shape is expected to change. No release keeps a compatibility layer for the previous minor version.
- **Your Next.js is older than 16.2, or newer than 16.x.** The adapter supports Next.js `>=16.2.0 <17`. 16.2 is where the Adapter API became stable; earlier versions only have an experimental hook of a different shape.
- **Your app must be on Next.js 16.5, on 0.4.0.** The 0.4.0 adapter cannot build Next.js 16.5, although its peer range allows it; keep `next` on 16.4 until the next release, which builds 16.5. See [Release status](/docs/resources/release-status#nextjs-165-and-the-040-adapter).
- **You build with webpack, on 0.4.0.** The 0.4.0 adapter builds only Turbopack output, except a static export, which it takes from any bundler. The next release adds experimental webpack support for SSR and PPR on Workers. See [Add Upwind to an existing app](/docs/get-started/existing-app#webpack).
- **You rely on one of the few things it does not serve**: `experimental.optimizeCss` (the first render that needs it fails, and says why), revalidating a route on the edge runtime (its outputs are served as built, or rendered in full on every request), `partialFallback` (recorded in the bundle, not acted on), and `experimental.runtimeServerDeploymentId`.
- **You deploy to Vercel and nowhere else.** Vercel already knows how to run a `next build`; Upwind adds nothing there. A project that deploys to both sets `adapterPath` conditionally — see [Deploy on Vercel too](/docs/get-started/existing-app#deploy-on-vercel-too).

The most useful thing you can send is an app that Upwind does not serve yet: [open an issue](https://github.com/arkorlab/upwind/issues/new) with your Next.js version, your `next.config`, and what was served instead of what you expected.

## Next.js on its own, and with Upwind

**Upwind does not replace Next.js — it runs yours.** It carries no copy of the framework: `upwind dev` and `upwind build` use the Next.js your project depends on, and refuse to start without one. What changes is what surrounds your app.

|                                         | Next.js on its own                                   | Next.js with Upwind                                                                                                                                                                                                                           |
| --------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Your code**                           | App Router, Pages Router, `next.config`              | **The same.** Nothing to port beyond [what is not supported](#when-it-is-not-a-fit-yet), and nothing you have to import from Upwind                                                                                                           |
| **Development**                         | `next dev`                                           | `upwind dev`: the same dev server, in the same process, behind a front door that answers `/__upwind`                                                                                                                                          |
| **Build**                               | `next build` → `.next/`                              | `upwind build`: the same `next build`, whose adapter also writes `.arkor/`                                                                                                                                                                    |
| **Production**                          | `next start`: one long-running Node.js server        | No server of your own: an `app` Function, and a `middleware` one when there is a proxy, behind a host's edge. Where the host splits, an app too large for one Function becomes several. With `--target=node` (next release), a Node.js server |
| **Static files and prerenders**         | Served by that server                                | Blobs named by their content, served from storage by the edge                                                                                                                                                                                 |
| **Partial Prerendering**                | The server sends the shell, then streams the rest    | The edge sends the shell from storage; the Function sends only the dynamic part                                                                                                                                                               |
| **Middleware / `proxy.ts`**             | Runs inside the server                               | Also a Function of its own, which an edge can run before waking the application                                                                                                                                                               |
| **`/_next/image`**                      | Optimized by the server                              | Optimized by the edge                                                                                                                                                                                                                         |
| **Cache** (ISR, `"use cache"`, `fetch`) | In memory and on disk, or a `cacheHandler` you write | Kept by the host, through a cache module named when the bundle is built                                                                                                                                                                       |
| **Cron jobs**                           | —                                                    | `crons` in `upwind.config.ts` or `vercel.json`, checked at build time and scheduled by the host                                                                                                                                               |
| **Local storage**                       | —                                                    | D1, KV and R2 under `.upwind/`, read through `@stayingupwind/sdk`                                                                                                                                                                             |
| **Bundler**                             | Turbopack or webpack                                 | Turbopack. Webpack for a static export; experimental webpack SSR and PPR on Workers in the next release                                                                                                                                       |

## Why Upwind

- **It is still your Next.js.** No fork and no wrapper API: the adapter plugs into Next.js's stable Adapter API, and `upwind dev` runs your project's own Next.js in the same process as its front door.
- **Builds need no account and no credentials.** The adapter calls no service while it writes the bundle, so a build runs anywhere — a laptop, a CI job with no secrets.
- **Deploys by content.** Every prerendered shell and static file is a blob named by a hash of its content. A file that did not change keeps its name from one deploy to the next, so a host need not upload it again.
- **Partial Prerendering from storage.** The edge sends a route's prerendered shell at once, and the Function sends only the dynamic part the build left for request time. No visitor is sent the shell twice.
- **Middleware that need not wake your app.** `proxy.ts` is also built as a small Function of its own, so an edge can run it first. A request it redirects, answers, or rewrites to a file in storage never starts the application.
- **WebAssembly, compiled once.** A `.wasm` ships as a module compiled at upload, so a new application instance does not recompile it on its first request.
- **Fails in the build, not after it.** Every Function is audited, and the build fails and says why before an upload would.
- **Held to Next.js every day.** Where the Adapter API is not enough, the adapter patches Next.js's own output, and every patch is checked against real Next.js releases — on every pull request, and daily from the oldest supported release to the canary.
- **Answers when nothing else does.** `/__upwind` is answered by the front door, not by your application, so it responds while the app compiles — and while its compile fails.
- **Releases you can verify.** Every release is published by CI from a signed tag on `main`, and every package carries an [npm provenance](https://www.npmjs.com/package/upwind#provenance) attestation.
- **Storage with nothing to configure.** A D1 database, a KV namespace and an R2 bucket, run locally on the same runtime a deployment uses and read with `import db from '@stayingupwind/sdk/db'`. [Storage](/docs/storage/overview)
- **Ready for coding agents.** New projects get Next.js's own `AGENTS.md`, `upwind dev` keeps it current the way `next dev` does, and every page of this documentation has a Markdown copy and a prompt. [Coding agents](/docs/get-started/agents)

## Leaving takes one diff

Upwind adds two dev dependencies, two script names and one line of `next.config`. Taking it out is the reverse:

```diff title="package.json"
   "scripts": {
-    "dev": "upwind dev",
-    "build": "upwind build"
+    "dev": "next dev",
+    "build": "next build"
   },
   "devDependencies": {
-    "@stayingupwind/adapter": "^0.4.0",
-    "upwind": "^0.4.0",
```

```diff title="next.config.ts"
-import { createRequire } from 'node:module';
-
 import type { NextConfig } from 'next';

 const config: NextConfig = {
-  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
 };
```

What you would have to replace is what you chose to build on: code that reads storage through `@stayingupwind/sdk` or signs users in through `@stayingupwind/auth`, and any `crons` you declared in `upwind.config.*` (a `vercel.json` you already had keeps working on Vercel). [Remove Upwind](/docs/get-started/existing-app#remove-upwind) has the steps.

## Glossary

The words below are used the same way on every page of this documentation, and in the code.

- **Adapter** — `@stayingupwind/adapter`: the module Next.js loads during `next build` through the Adapter API. It writes the deployment bundle and builds the Functions that serve it. Named by `adapterPath` in `next.config`, or by the `NEXT_ADAPTER_PATH` environment variable, which is how `upwind build` and `upwind dev` name it. [Adapter reference](/docs/reference/adapter)
- **Adapter API** — Next.js's official, stable (from 16.2) interface for deployment adapters: an adapter can modify the configuration (`modifyConfig`) and receives every output of the build when it completes (`onBuildComplete`). Upwind uses nothing but this, plus the patches to Next.js's output listed in [`packages/adapter/src/patches/`](https://github.com/arkorlab/upwind/blob/main/packages/adapter/src/patches/index.ts).
- **Deployment bundle** — Everything a host needs to serve one build of your app, written by the adapter into `.arkor/`. Its manifest, `bundle.json`, has a schema and a version of its own, defined in `@stayingupwind/core`. [Build output](/docs/concepts/build-output)
- **`.arkor/`** — The directory the deployment bundle is written to, beside `.next/`: `bundle.json`, `dependencies.json` (what each Function bundles and imports, for review) and `blobs/`. A build empties it first, so it only ever holds the latest build. Add it to `.gitignore`.
- **`.upwind/`** — Your machine's own copy of the project's local storage — the D1, KV and R2 data `upwind dev` and `upwind build` bind — plus a few local files such as the development auth secret. No deployment reads it. Delete it to start from empty, and add it to `.gitignore`.
- **Blob** — One file of the bundle, stored under `.arkor/blobs/` and named by the SHA-256 of its content: a static file, a prerendered page or shell, a Function's code. Because the name is the content's hash, a file that did not change keeps its name between builds, and a host need not upload it again.
- **Prerender, shell** — A page, or part of one, that `next build` rendered ahead of time. With Partial Prerendering, the **shell** is the static part of a page; the edge sends it from storage at once, and the Function streams only the dynamic part.
- **Function** — A unit of your server code that runs per request, built by the adapter from `@stayingupwind/runtime` and your app's server bundle. Every build has an `app` Function; a project with `proxy.ts` or `middleware.ts` also gets a `middleware` Function; a host can ask the adapter to split a large app into several. On Cloudflare, each Function is a Worker.
- **Edge** — What answers a request first, in front of the Functions. It serves static files and prerendered shells from storage, runs the middleware Function, optimizes `/_next/image`, and sends what has to render to the app Function. It is the host's — Upwind's own edge is what `upwind preview` and `upwind deploy` run (next release).
- **Front door** — The edge's stand-in during development: the thin HTTP server `upwind dev` puts on the dev server's port. It answers `/__upwind` itself and hands every other request to Next.js. [The front door](/docs/concepts/front-door)
- **`/__upwind`** — The path prefix the front door answers, never your app: `/__upwind` describes the run as JSON, and `/__upwind/health` answers `200` once Next.js is ready and `503` until then. It answers only `GET` and `HEAD`, always with `cache-control: no-store`, and only when the request's host name is an IP address, `localhost`, a `*.localhost` name or the `--hostname` you passed.
- **Host** — Whatever serves a deployment bundle: uploads its blobs, runs its edge and Functions, provides the runtime cache, and schedules its cron jobs. Arkor is one. Upwind's own `upwind deploy` (Cloudflare) and `upwind start` (Node.js) are two more in the next release. [Other hosts](/docs/deploy/other-hosts)
- **Runtime cache** — The host's cache behind the Functions, where ISR, `"use cache"`, cached `fetch` and `revalidateTag` keep and invalidate what they keep. The runtime hands every cache read and write to a module the host names when the bundle is built (`cacheHostModule`). A bundle with no runtime cache bound serves what the build produced and revalidates nothing. [Caching](/docs/concepts/caching)
- **Binding** — A resource attached to a Function under a name — a Cloudflare term. A D1 database, a KV namespace, an R2 bucket, a Durable Object namespace or an AI capability is bound under a name such as `UPWIND_D1`, and the Function **publishes** what it was bound to, so that `@stayingupwind/sdk` can find it. Locally, `upwind dev` binds `UPWIND_D1`, `UPWIND_KV` and `UPWIND_R2`. [Storage](/docs/storage/overview)
- **Workers, workerd, Miniflare** — Cloudflare Workers is the default runtime a Function is built for. workerd is the open-source runtime Workers run on, and Miniflare runs workerd locally — which is how `upwind dev` runs your local storage on the same runtime a deployment uses.

## Next steps

::::cards
:::card{title="Quick start" href="/docs/get-started/quick-start"}
Create an app, run it behind the front door, and build its deployment bundle.
:::

:::card{title="Add Upwind to an existing app" href="/docs/get-started/existing-app"}
Two dev dependencies, two scripts and one line of `next.config`.
:::

:::card{title="How it works" href="/docs/concepts/how-it-works"}
What the adapter does inside `next build`, and what serves the bundle afterwards.
:::

:::card{title="Release status" href="/docs/resources/release-status"}
What is in the npm release, and what ships next.
:::
::::
