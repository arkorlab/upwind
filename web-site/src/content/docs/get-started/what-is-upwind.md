---
title: What is Upwind
sidebar: What is Upwind
description: Why Next.js teams choose Upwind, what it does in development, in the build and at request time, what it needs, and the words the rest of these pages use.
---

Next.js renders your pages. Upwind takes what Next.js builds and packages it for Cloudflare Workers or your own Node.js server. You keep writing the same Next.js app.

## What changes day to day

**Editing a page?** Use [`upwind dev`](/docs/develop/dev-server). It runs the same server as `next dev`, so saving a file still updates the page right away. Upwind adds local D1, KV and R2 storage. Open `/__upwind` on the same port to see which app is running.

**Want to see how it'll run on Workers?** [`upwind build`](/docs/concepts/build-output) runs your usual `next build` and packages the result in `.arkor/`. [`upwind preview`](/docs/deploy/preview) serves that build on your machine in Cloudflare's Workers runtime. A plain `next start` runs Next.js on Node.js. Neither preview nor build publishes your app.

**Ready to go live?** [`upwind deploy`](/docs/deploy/cloudflare) builds your app and publishes it to your Cloudflare account. Your first deployment can serve visitors before checks finish. For later updates, Upwind checks the new version before switching traffic. Want to see the plan first? `upwind deploy --dry-run` builds locally and can read your account, but leaves the account unchanged.

If you're still deciding, here's how to start.

- [`upwind migrate --dry-run`](/docs/get-started/existing-app#let-upwind-migrate-do-it) shows the proposed edits without running your app. Use `upwind migrate --apply` to write them to your project without a confirmation prompt.
- [`upwind try`](/docs/get-started/existing-app#try-it-on-a-copy-first) installs dependencies, builds and checks a temporary copy. It runs your project's scripts, so use it with code you trust.
- [Create a new app](/docs/get-started/quick-start) for a fresh Next.js 16 project with Tailwind CSS and Upwind already set up.

[Compare Next.js with and without Upwind](#nextjs-on-its-own-and-with-upwind) for details on middleware, caching and routing.

## Why Upwind

- **It behaves as Next.js does.** Upwind fails none of Next.js's own deployment tests: all 4,786 cases it is judged on pass, on Next.js 16.5.3. In the same suite OpenNext fails 1,109 and vinext 1,147. We run it every night. [The results](/docs/resources/comparison#nextjss-own-tests)
- **It is your own `next build`.** No fork, no wrapper API and no reimplementation. Next.js hands the adapter what it built, through an interface it made for that, and `upwind dev` runs your project's own Next.js dev server.
- **Cache Components and Partial Prerendering work on Workers.** The edge sends a page's prerendered shell from storage at once, and a Function streams the rest. `"use cache"` holds, and `revalidateTag` replaces it. [Try the example](/docs/deploy/cache-components)
- **It costs less than Vercel Pro, on a larger network.** Cloudflare's Workers Paid starts at $5 a month for the whole account and does not charge for data transfer. Vercel Pro starts at $20, and each additional paid seat is $20 more. Cloudflare's network is in more than 330 cities, Vercel's CDN in 94. [From Vercel to Cloudflare](/docs/resources/comparison#from-vercel-to-cloudflare)
- **You can test a build before publishing.** `upwind preview --check` runs the build locally and checks its routes, files and Functions. Once you've deployed an update, `upwind rollback` lets you switch back.
- **Storage needs no configuration.** A D1 database, a KV namespace and an R2 bucket run on your laptop, on the runtime a deployment uses, and you read them with `import db from '@stayingupwind/sdk/db'`. [Storage](/docs/storage/overview)
- **It works with your coding agent.** One prompt has an agent try Upwind on a copy of your app and report what happened, and every page here has a Markdown copy. [Coding agents](/docs/get-started/agents)
- **Leaving takes one diff.** Two dev dependencies, two scripts and one line of `next.config` go back to what they were. [See the diff](#leaving-takes-one-diff)

See what it makes of your own app. This builds and checks a temporary copy, and leaves your project as it is:

```sh
npx upwind@latest try
```

## The problem it solves

`next build` writes `.next/`: compiled code, prerendered pages, and manifests that only Next.js's own server knows how to read. On Vercel, the platform knows how to turn that into a running site — which pages are plain files, which need a server, where the cache lives, how middleware runs. Anywhere else, something has to do that job.

The usual answers each cost something:

- **`next start`** is one long-running Node.js server per instance. It serves every static file and every prerendered page itself, keeps its cache in memory and on its own disk, and runs your middleware inside the same process.
- **A port to another framework** means rewriting the app.
- **A fork or a reimplementation of Next.js** means you run somebody else's version of the framework, and wait for it to catch up with every Next.js release.

Upwind does the job through Next.js's own [Adapter API](https://nextjs.org/docs/app/api-reference/adapters), stable since Next.js 16.2: during `next build`, Next.js hands an adapter the build's outputs and lets it adjust the configuration. Upwind's adapter, `@stayingupwind/adapter`, reads those outputs and writes one self-contained **deployment bundle**, `.arkor/`. The runtime that serves the bundle, `@stayingupwind/runtime`, runs your app's server code in small **Functions** behind an **edge** that serves files and prerendered pages straight from storage.

Your app stays plain Next.js. Nothing in your pages imports Upwind, unless you choose to use its storage SDK.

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
- audits every Function before anything is uploaded, and fails the build when one could not run where it is deployed: it is over the size limit, say, or starts by importing a module the deployment runtime does not have.

The adapter calls no service and needs no account or credentials. It is the same adapter whether the build was started by `upwind build`, or by a plain `next build` with `adapterPath` set in `next.config`. [How it works](/docs/concepts/how-it-works) and [Build output](/docs/concepts/build-output) go through it step by step.

### At request time: the runtime

A **host** serves the bundle. Its **edge** answers each request first: a static file or a prerendered shell comes straight from storage, without waking any Function. What has to run — middleware, rendering, a Server Action, the dynamic part of a Partial Prerendering page — goes to a Function built from `@stayingupwind/runtime`. The edge and the Function talk over a documented set of `x-arkor-*` headers, and the cache that ISR and `"use cache"` use is the host's **runtime cache**, reached through a module named when the bundle is built.

A host that takes `.arkor/` does this. [Arkor](https://www.arkor.dev/) is one such host; it builds your app with Upwind, with no Arkor package and no config file. Upwind itself has `upwind deploy` for [your own Cloudflare account](/docs/deploy/cloudflare), `upwind preview` to [serve the bundle on your machine](/docs/deploy/preview), and a [Node.js target](/docs/deploy/node). [Requests](/docs/concepts/requests) follows a request through all of it.

## Next.js on its own, and with Upwind

**Upwind uses the Next.js version you installed.** Both `upwind dev` and `upwind build` need it in your project. Here's what changes when you target Workers.

|                                         | Next.js on its own                                   | Next.js with Upwind                                                                                                                                                                                                                                                   |
| --------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Your code**                           | App Router, Pages Router, `next.config`              | **The same.** Nothing to port, and nothing you have to import from Upwind                                                                                                                                                                                             |
| **Development**                         | `next dev`                                           | `upwind dev`: the same dev server, in the same process, behind a front door that answers `/__upwind`                                                                                                                                                                  |
| **Build**                               | `next build` → `.next/`                              | `upwind build`: the same `next build`, whose adapter also writes `.arkor/`                                                                                                                                                                                            |
| **Production**                          | `next start`: one long-running Node.js server        | No server of your own: an `app` Function, and a `middleware` one when there is a proxy, behind a host's edge. An app too large for one Function [becomes several](/docs/develop/large-apps) :badge[Next release]{tone="next"}. With `--target=node`, a Node.js server |
| **Static files and prerenders**         | Served by that server                                | Blobs named by their content, served from storage by the edge                                                                                                                                                                                                         |
| **Partial Prerendering**                | The server sends the shell, then streams the rest    | The edge sends the shell from storage; the Function sends only the dynamic part                                                                                                                                                                                       |
| **Middleware / `proxy.ts`**             | Runs inside the server                               | Also a Function of its own, which an edge can run before waking the application                                                                                                                                                                                       |
| **`/_next/image`**                      | Optimized by the server                              | Optimized by the edge                                                                                                                                                                                                                                                 |
| **Cache** (ISR, `"use cache"`, `fetch`) | In memory and on disk, or a `cacheHandler` you write | Kept by the host, through a cache module named when the bundle is built                                                                                                                                                                                               |
| **Cron jobs**                           | —                                                    | `crons` in `upwind.config.ts` or `vercel.json`, checked at build time and scheduled by the host                                                                                                                                                                       |
| **Local storage**                       | —                                                    | D1, KV and R2 under `.upwind/`, read through `@stayingupwind/sdk`                                                                                                                                                                                                     |
| **Bundler**                             | Turbopack or webpack                                 | Turbopack. Webpack for a static export, and experimental webpack SSR and PPR on Workers                                                                                                                                                                               |

## Who it is for

- **Next.js teams who want to self-host without porting.** App Router or Pages Router, Partial Prerendering and `"use cache"`, Server Actions, `next/image`, `next/og`, WebAssembly — built by the `next build` you already run. [What Upwind serves](/docs/concepts/nextjs-support) has the complete list.
- **Teams who want the build to be the artifact.** CI produces one directory you can inspect, diff and keep, and that directory is what gets deployed. Every file in it is named by its content, so two builds of the same code share every unchanged file.
- **Hosts and platform builders who want to serve Next.js.** The bundle is a versioned schema, the edge-to-Function protocol is a set of `x-arkor-*` headers, and the Functions are built from `@stayingupwind/runtime`. There is nothing to reverse-engineer out of `.next/`. [Other hosts](/docs/deploy/other-hosts) and the [protocol reference](/docs/reference/protocol) are written for you.

## What it needs

- **Next.js 16.2 or a later 16.x.** 16.2 is where Next.js made the Adapter API stable.
- **Node.js 24.10 or later**, for development and the build.
- **A Turbopack build**, which is what Next.js 16 does by default. A static export from webpack works too, and [webpack for server-rendered routes](/docs/get-started/existing-app#webpack) is experimental.
- **To deploy with `upwind deploy`, a Cloudflare account on Workers Paid.** Building, previewing and checking need no account, and [your own Node.js server](/docs/deploy/node) needs none at all.

App Router and Pages Router are both served, in any mix. [What Upwind serves](/docs/concepts/nextjs-support) lists every Next.js feature, and the few it does not serve. If your app needs one that is not there, [open an issue](https://github.com/arkorlab/upwind/issues/new) with your Next.js version and your `next.config`.

## More that comes with it

- **Every file is named by its content.** A page or a file that did not change keeps its name from one build to the next, so a deploy need not upload it again.
- **Middleware need not wake your app.** `proxy.ts` is also built as a small Function of its own, and the edge runs it first. A request it redirects, answers, or rewrites to a file in storage never starts the application.
- **WebAssembly is compiled once.** A `.wasm` ships as a module compiled at upload, so a new application instance does not compile it again on its first request.
- **Problems stop the build, not your visitors.** Every Function is audited, and a build that could not run where it is deployed fails and says why.
- **Every Next.js release is tried.** The adapter is checked against real Next.js releases on every pull request, and daily from the oldest supported release to the canary.
- **Releases can be verified.** CI publishes every release from a signed tag on `main`, and every package carries an [npm provenance](https://www.npmjs.com/package/upwind#provenance) attestation.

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
-    "@stayingupwind/adapter": "^0.10.0",
-    "upwind": "^0.10.0",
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
- **Function** — A unit of your server code that runs per request, built by the adapter from `@stayingupwind/runtime` and your app's server bundle. Every build has an `app` Function; a project with `proxy.ts` or `middleware.ts` also gets a `middleware` Function; an app [too large for one](/docs/develop/large-apps) is split into several. On Cloudflare, each Function is a Worker.
- **Edge** — What answers a request first, in front of the Functions. It serves static files and prerendered shells from storage, runs the middleware Function, optimizes `/_next/image`, and sends what has to render to the app Function. It is the host's — Upwind's own edge is what `upwind preview` and `upwind deploy` run.
- **Front door** — The edge's stand-in during development: the thin HTTP server `upwind dev` puts on the dev server's port. It answers `/__upwind` itself and hands every other request to Next.js. [The front door](/docs/concepts/front-door)
- **`/__upwind`** — The path prefix the front door answers, never your app: `/__upwind` describes the run as JSON, and `/__upwind/health` answers `200` once Next.js is ready and `503` until then. It answers only `GET` and `HEAD`, always with `cache-control: no-store`, and only when the request's host name is an IP address, `localhost`, a `*.localhost` name or the `--hostname` you passed.
- **Host** — Whatever serves a deployment bundle: uploads its blobs, runs its edge and Functions, provides the runtime cache, and schedules its cron jobs. Arkor is one. Upwind's own `upwind deploy` (Cloudflare) and `upwind start` (Node.js) are two more. [Other hosts](/docs/deploy/other-hosts)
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
