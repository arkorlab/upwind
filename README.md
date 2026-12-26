<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.png">
  <img src=".github/assets/banner-light.png" width="100%" alt="Upwind: The open-source Next.js adapter. A black field breaking into sand over wind ripples">
</picture>

# Upwind

**Run your Next.js app on your own Cloudflare account, or on any Node.js server.**

Upwind turns the `next build` you already run into one self-contained deployment, and serves it. No fork of Next.js, no rewrite of your app.

**Already have a Next.js app?** In its directory, with Node.js 24.10 or later, `npx upwind@latest try` says whether it works with Upwind. It builds and checks a temporary copy, changes nothing in your app, and needs no Cloudflare account. [Then add Upwind to it](#add-upwind-to-an-existing-app). **Starting a new one?** `pnpm create upwind`

**Working with a coding agent?** Tell it `Set up https://upwind.surf/SKILL.md and try Upwind on this project`. Agents: read [SKILL.md](skills/upwind/SKILL.md) before the first command, and work in the user's app, not in this repository. Until the user agrees to more, try it on a copy with `upwind try`, ask which app when there are several, do not upgrade Next.js, and run nothing with `deploy` in it, `--dry-run` included.

[![npm](https://img.shields.io/npm/v/upwind?logo=npm&logoColor=white&label=npm&color=0a0a0a)](https://www.npmjs.com/package/upwind)
[![Next.js](https://img.shields.io/npm/dependency-version/@stayingupwind/adapter/peer/next?logo=nextdotjs&logoColor=white&label=Next.js&color=0a0a0a)](#which-nextjs)
[![Node.js](https://img.shields.io/node/v/upwind?logo=nodedotjs&logoColor=white&label=Node.js&color=0a0a0a)](https://nodejs.org/)
[![License: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT_OR_Apache--2.0-0a0a0a)](#license)
[![CI](https://img.shields.io/github/actions/workflow/status/arkorlab/upwind/ci.yaml?branch=main&label=CI&logo=githubactions&logoColor=white)](https://github.com/arkorlab/upwind/actions/workflows/ci.yaml)
[![Next.js matrix](https://img.shields.io/github/actions/workflow/status/arkorlab/upwind/next-matrix.yaml?branch=main&label=Next.js%20matrix&logo=nextdotjs&logoColor=white)](https://github.com/arkorlab/upwind/actions/workflows/next-matrix.yaml)

<a href="https://www.producthunt.com/products/upwind?embed=true&amp;utm_source=badge-featured&amp;utm_medium=badge&amp;utm_campaign=badge-upwind" target="_blank" rel="noopener noreferrer"><img alt="Upwind - Open-source Next.js runtime for Cloudflare Workers | Product Hunt" width="250" height="54" src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1364693&amp;theme=light&amp;t=1797762491661"></a>

**[Documentation](https://upwind.surf/docs)** · [Quick start](#quick-start) · [Deploy](#deploy) · [What it serves](#what-it-serves) · [Packages](#packages) · [FAQ](#faq)

**English** · [日本語](README.ja.md)

</div>

## What is it for?

Deploying Next.js to Vercel just works, because Vercel knows how to turn a `next build` into a running site: which pages are plain files, which need a server, where the cache lives, how middleware runs. Anywhere else, something has to do that job. **Upwind is that something**, built on Next.js's own official [Adapter API](https://nextjs.org/docs/app/api-reference/adapters) rather than on a fork.

Reach for it when you want:

- **Your Next.js app on Cloudflare Workers, in your own account**, with a database (D1), a key-value store (KV) and object storage (R2) beside it that work the same on your laptop as in production.
- **Your Next.js app on a plain Node.js server** you run yourself, built as one directory you can copy anywhere.
- **To host other people's Next.js apps.** The build is one documented, versioned format, so a platform can serve it without reverse-engineering `.next/`.

What you do day to day barely changes:

| You run                                    | Instead of        | What you get                                                                                         |
| ------------------------------------------ | ----------------- | ---------------------------------------------------------------------------------------------------- |
| `pnpm create upwind`                       | `create-next-app` | A Next.js 16 app with Tailwind 4, already wired to Upwind                                            |
| `upwind dev`                               | `next dev`        | **Your own `next dev`**, same Turbopack and HMR, plus local storage and a status page at `/__upwind` |
| `upwind build`                             | `next build`      | **Your own `next build`**, plus `.arkor/`: the whole deployment in one folder                        |
| `upwind deploy`, or a host takes `.arkor/` | `vercel deploy`   | The app on your Cloudflare account, or wherever the bundle is served                                 |

Your pages import nothing from Upwind, unless you choose its storage SDK, and leaving takes one diff.

**Check a build before you deploy.** Run `upwind build`, then `upwind preview --check`. It serves the build locally the way a deployment serves it, asks every prerendered route, every file of the build and every app Function, plus any paths in `deploy.checks`, and exits 1 if anything did not answer as deployed. → [Preview a build](https://upwind.surf/docs/deploy/preview)

Don't want to run it yourself? [Try managed Arkor hosting on your own arkor.app URL →](https://www.arkor.dev/hosting)

<a id="status"></a>

> [!NOTE]
> **Upwind is before 1.0.** The deployment bundle carries a version of its own, and its shape is expected to change before it settles; no release keeps a compatibility layer for the previous minor version. **The npm release is 0.9.0**, with twelve commands: `upwind dev`, `build`, `preview`, `inspect`, `start`, `deploy`, `deployments`, `rollback`, `destroy`, `try`, `migrate` and `telemetry`. [Release status](https://upwind.surf/docs/resources/release-status) says what each release holds and how versions work before 1.0. The most useful thing you can send is a build we have never seen: [tell us](https://github.com/arkorlab/upwind/issues/new) what your app does that Upwind does not serve yet.

## How it works

Upwind is the open-source adapter on Next.js's official Adapter API, and the runtime that serves what it builds. Your own `next build` writes one deployment bundle: the routing tables, every prerender and static file named by a hash of its content, and the Functions that run your code. Your app stays plain Next.js.

In development, Upwind puts a front door in front of the dev server: a thin layer on the same port that answers Upwind's own `/__upwind` paths, the way a deployment's edge answers the platform's own paths, and hands every other request to Next.js.

- **`pnpm create upwind`** writes a Next.js 16 app with Tailwind 4, wired to Upwind, installed and committed. There is one template, so the only question it asks is where to put the app.
- **`upwind dev`** runs your own Next.js dev server — the same Turbopack, HMR and error overlay — behind the front door.
- **`upwind build`** runs your own `next build` with the adapter plugged in, and writes `.arkor/`: a `bundle.json`, every prerender and static file as a blob named by its hash, and the Functions that serve your app — `app`, plus `middleware` when the project has a `proxy.ts` or `middleware.ts`.
- **`upwind preview`** serves a build on your machine as it is deployed: an edge in front, the runtime cache behind it. It builds nothing and deploys nothing.
- **`upwind inspect /path`** asks a build served the same way for one path, and shows how it was answered: its status, Next.js's cache, and what the edge decided and why.
- **`upwind deploy`** builds the app and deploys it to [a Cloudflare account of your own](#to-cloudflare).
- **`upwind start`** serves a build made with `--target=node` as [a plain Node.js server](#on-nodejs).

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#ffffff", "primaryTextColor": "#0a0a0a", "primaryBorderColor": "#c4c4c4", "lineColor": "#7a7a7a", "secondaryColor": "#f6f6f6", "tertiaryColor": "#f6f6f6", "clusterBkg": "#f6f6f6", "clusterBorder": "#e1e1e1", "titleColor": "#0a0a0a", "edgeLabelBackground": "#ffffff"}}}%%
flowchart TB
  subgraph build ["upwind build · local or CI"]
    direction LR
    app["Your Next.js app"] --> nb["next build"]
    nb -- "Adapter API" --> ad["@stayingupwind/adapter"]
  end

  subgraph bundle [".arkor/ · one directory"]
    direction LR
    bj["bundle.json"] ~~~ bl["blobs, named by their content"] ~~~ fa["app Function"] ~~~ fm["middleware Function<br/>when there is a proxy"]
  end

  subgraph serve ["a host, at request time"]
    direction LR
    edge{{"edge"}} -- "static files · prerendered shells" --> st[("storage")]
    edge -- "proxy.ts" --> mw["middleware Function"]
    edge -- "rendering · PPR resume" --> fn["app Function"]
  end

  build --> bundle
  bundle -- "uploaded by upwind deploy, or by a host" --> serve
```

## Who it's for

- **Next.js teams who want to self-host without porting.** App Router or Pages Router, Partial Prerendering and `"use cache"`, Server Actions, `next/image`, `next/og`, WebAssembly — built by the `next build` you already run.
- **Teams who want the build to be the artifact.** CI produces one directory you can inspect, diff and keep, and that directory is what gets deployed.
- **Hosts and platform builders who want to serve Next.js.** The bundle is a versioned schema, the edge ↔ Function protocol is a set of `x-arkor-*` headers, and the Functions are built from [`@stayingupwind/runtime`](packages/runtime). There is nothing to reverse-engineer out of `.next/`. [What a hosting provider builds](https://upwind.surf/docs/deploy/hosting-providers).

<details>
<summary><b>Not a fit yet if…</b></summary>

- **You deploy somewhere `upwind deploy` does not go.** It targets a Cloudflare account of your own, schedules the declared cron jobs, and leaves attaching a custom domain to you. Elsewhere you need a host that takes the bundle and provides scheduling, or the [Node.js target](#on-nodejs), which runs no cron jobs.
- **You need 1.0 guarantees.** See [the status note](#status).

</details>

## Documentation

Everything below is covered in depth, with copyable commands and a prompt to hand each task to your coding agent, at **[upwind.surf/docs](https://upwind.surf/docs)**:

| Start here                                                                         | Go deeper                                                          | Look up                                                             |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------- |
| [What is Upwind?](https://upwind.surf/docs/get-started/what-is-upwind)             | [How it works](https://upwind.surf/docs/concepts/how-it-works)     | [CLI](https://upwind.surf/docs/reference/cli)                       |
| [Quick start](https://upwind.surf/docs/get-started/quick-start)                    | [Build output](https://upwind.surf/docs/concepts/build-output)     | [Configuration](https://upwind.surf/docs/reference/configuration)   |
| [Add Upwind to an existing app](https://upwind.surf/docs/get-started/existing-app) | [Storage and services](https://upwind.surf/docs/storage/overview)  | [SDK](https://upwind.surf/docs/reference/sdk)                       |
| [Use Upwind with coding agents](https://upwind.surf/docs/get-started/agents)       | [Deploy to Cloudflare](https://upwind.surf/docs/deploy/cloudflare) | [Release status](https://upwind.surf/docs/resources/release-status) |

Coding agents can read the whole documentation as Markdown from [`/llms.txt`](https://upwind.surf/llms.txt).

## Quick start

You need **Node.js 24.10** or later. The commands use pnpm; `create-upwind` also installs with npm, Yarn or Bun (below).

```bash
pnpm create upwind my-app
cd my-app
pnpm dev
```

```console
  upwind 0.9.0 dev
  - Local:     http://127.0.0.1:3000
  - Internal:  http://127.0.0.1:3000/__upwind

  ✓ Next.js 16.5.3 ready in 1127ms
```

Open <http://localhost:3000> and edit `app/page.tsx` — it is the Next.js dev server you already know. To build the deployment bundle:

```bash
pnpm build   # upwind build: your own next build, with the adapter plugged in → the bundle
```

To serve that bundle on your machine as it is deployed — an edge in front, the runtime cache behind it:

```bash
pnpm preview   # upwind preview: the build, at http://localhost:3000; it builds nothing
```

While `pnpm dev` runs, <http://localhost:3000/__upwind> shows what Upwind knows about the run: the versions, the address, the project directory, and the adapter it resolved. `/__upwind/health` answers `200` once Next.js is ready and `503` until then, for a script that waits for the server.

<details>
<summary><b>With npm, Yarn or Bun</b></summary>

```bash
npm create upwind@latest my-app
yarn create upwind my-app
bun create upwind my-app
```

Dependencies are installed with the package manager you ran `create upwind` with; `--use-npm`, `--use-pnpm`, `--use-yarn` or `--use-bun` picks another. `--skip-install` writes the app and installs nothing, `--no-git` makes no Git repository, and `--no-telemetry` sends no usage data for that run.

To run Upwind itself on Bun rather than on Node.js, use `bun --bun upwind dev` and `bun --bun upwind build`, with `--target=node` too. This is experimental: [the CLI's README](packages/upwind/README.md#experimental-bun-builds) has the details.

</details>

<details>
<summary><b>What <code>create-upwind</code> writes</b></summary>

```
my-app
├── .gitignore
├── AGENTS.md          # Next.js's own agent rules, word for word
├── app/
│   ├── globals.css    # @import "tailwindcss";
│   ├── layout.tsx
│   └── page.tsx
├── next.config.ts     # sets adapterPath, so a plain `next build` writes the same bundle
├── package.json       # "dev": "upwind dev", "build": "upwind build", "preview": "upwind preview"
├── pnpm-workspace.yaml  # with pnpm only: which dependencies may run install scripts
├── postcss.config.mjs
├── tsconfig.json
└── README.md
```

`next`, `react` and `react-dom` are the app's own dependencies, and `upwind` and `@stayingupwind/adapter` are asked for at `create-upwind`'s own version. There is no ESLint, no `src/` and no component library — `create-next-app --empty` is the shape — and no `start` script, [on purpose](#faq).

</details>

### Add Upwind to an existing app

Your app needs Next.js in [the supported range](#which-nextjs). To see whether it works with Upwind before you change it, run in the app's directory:

```bash
npx upwind@latest try
```

It copies your current commit to a temporary directory, sets Upwind up there, installs, builds, asks what the build lists, reports what worked, and deletes the copy. Name each dynamic page that matters with `--path /blog/hello`. To set Upwind up in the project itself:

```bash
npx upwind@latest migrate
```

It reads the project, shows the changes it would make to each file and what is left for you, and writes nothing until you answer yes. `--dry-run` only shows them, and `--apply` writes them without asking. `upwind init` is the same command.

To look at a checkout you do not trust yet, run `npx upwind@latest migrate /path/to/app --dry-run` from an empty directory outside it. It reads the app and runs none of its code.

Then install with your package manager, build, and check the build in the local Workers runtime. None of it needs a Cloudflare account:

```bash
pnpm install
pnpm upwind build
pnpm upwind preview --check   # asks every route and file of the build, and exits 1 if any fails
pnpm upwind preview           # serves it at http://localhost:3000, to look at your own pages
```

- **To have a coding agent do it**, give it [the Agent Skill](skills/upwind/SKILL.md). `npx skills add arkorlab/upwind` keeps the Skill in your project.
- **If the app stays on Vercel**, it can: on Vercel, `upwind build` runs your plain `next build`. The `adapterPath` that `migrate` adds names the adapter only where `VERCEL` is unset, as step 3 below says, and with a `vercel.json` or `.vercel/` it adds none.

To make the changes yourself instead:

1. Install the CLI and the adapter:

   ```bash
   pnpm add -D upwind @stayingupwind/adapter
   ```

2. Point the `dev` and `build` scripts at Upwind:

   ```json
   {
     "scripts": {
       "dev": "upwind dev",
       "build": "upwind build"
     }
   }
   ```

3. **Recommended:** set `adapterPath` in `next.config.ts` too, so that a plain `next build` — from CI, a script, anything that has never heard of Upwind — writes the same bundle:

   ```ts
   import { createRequire } from 'node:module';

   import type { NextConfig } from 'next';

   const config: NextConfig = {
     adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
   };

   export default config;
   ```

   In a CommonJS `next.config.js`, `require.resolve('@stayingupwind/adapter')` does the same. If the same app also deploys to Vercel, set `adapterPath` only when the `VERCEL` environment variable is unset: an adapter named in `next.config` takes over the build on Vercel too. [The CLI's README](packages/upwind/README.md#on-vercel) shows the conditional form.

4. Add `.arkor/`, which a build writes, and `.upwind/`, where local storage is kept, to `.gitignore`.

To use Webpack, configure `adapterPath` as shown above and run `pnpm exec next build --webpack`. Upwind supports static exports and offers experimental support for SSR and PPR pages on Cloudflare Workers using Next.js's default Node.js route runtime.

## Deploy

A build is one directory, `.arkor/`. Upwind can deploy it to Cloudflare, build the app as a Node.js server instead, or leave the directory to a host. [The documentation](https://upwind.surf/docs/deploy/cloudflare) has every step, setting and flag.

### To Cloudflare

`upwind deploy` deploys to a Cloudflare account of your own. It builds the app, uploads `.arkor/`, puts the edge in front of its Functions and the runtime cache behind them, and switches the site to the new deployment once it answers. It also schedules the app's [cron jobs](#scheduled-work). Attaching a custom domain is left to you.

What it can refuse without a build, such as a missing token or an adapter of another version, it refuses before one. `--dry-run` shows the plan and changes nothing, and `--json` prints the result as one JSON object. To use resources your account already has (Hyperdrive, another Worker, a Durable Object namespace another Worker owns, a Secrets Store secret, or Images), name them in [`deploy.bindings`](https://upwind.surf/docs/reference/configuration): a deploy binds them, and never creates, changes or deletes them.

- `upwind preview` serves a build the same way on your machine, and deploys nothing.
- `upwind deployments` lists what is deployed.
- `upwind rollback` goes back to an earlier deployment.
- `upwind destroy` deletes everything `deploy` made.

[The CLI's README](packages/upwind/README.md#upwind-deploy) has the details.

### On Node.js

```bash
pnpm upwind build --target=node
pnpm upwind start --port 3000
```

This opt-in target writes `.arkor/node/`: a Node server, the app's traced dependencies, its static files, and a persistent cache for one server process. It needs no Cloudflare account, Miniflare or workerd. The default build and the Cloudflare deployment still use Workers.

- **To serve it from elsewhere**, copy `.arkor/node/` to another directory and run `node server.mjs` there. Native addons keep the build machine's operating-system and architecture requirements.
- **Behind a proxy**, run `upwind start --origin https://app.example --cache-dir /var/lib/upwind`. The configured origin is trusted, and client-supplied forwarding headers are discarded.
- **Cron jobs** are not supported on this target.

See the [native server options and supported features](packages/upwind/README.md#native-nodejs).

### On another host

A host of another kind can take `.arkor/` instead, and provide the scheduling. What it implements — the bundle's schema, the manifest an edge reads, and the `x-arkor-*` headers an edge and a Function exchange — is specified in [`@stayingupwind/core`](packages/core). [Arkor](https://www.arkor.dev/) is one such host: it builds your app with Upwind, with no Arkor package and no config file.

## Why Upwind

- **It is still your Next.js.** No fork and no wrapper API: the adapter plugs into Next.js's stable Adapter API, and `upwind dev` runs your project's own Next.js in the same process as its front door. Nothing in your pages has to import Upwind.
- **Builds need no account and no credentials.** The adapter calls no service while it writes the bundle.
- **Deploys by content.** Every prerendered shell and static file is a blob named by a hash of its content. A file that did not change keeps its name from one deploy to the next, so a host need not upload it again.
- **Partial Prerendering from storage.** The edge sends a route's prerendered shell at once, and the Function sends only the dynamic part the build left for request time. No visitor is sent the shell twice.
- **Middleware that need not wake your app.** `proxy.ts` is also built as a small Function of its own, so an edge can run it first. A request it redirects, answers, or rewrites to a file in storage never starts the application.
- **WebAssembly, compiled once.** A `.wasm` ships as a module compiled at upload, so a new application instance does not recompile it on its first request.
- **Fails in the build, not after it.** Every Function is audited — over the size limit, an import the deployment runtime is not known to provide, a `vm` call left in the bundle, a load the bundler could not follow — and the build fails and says why before an upload would.
- **Held to Next.js every day.** Where the Adapter API is not enough, the adapter patches Next.js's own output, and every patch is checked daily against real Next.js releases, from the oldest supported to the canary. [How](#which-nextjs).
- **Answers when nothing else does.** `/__upwind` is answered by the front door, not by your application, so it responds while the app compiles — and while its compile fails.
- **Releases you can verify.** Every release is published by CI from a signed tag on `main`, and every package carries an [npm provenance](https://www.npmjs.com/package/upwind#provenance) attestation.
- **Storage with nothing to configure.** A D1 database, a KV namespace and an R2 bucket, run locally on the runtime a deployment uses and read with `import db from '@stayingupwind/sdk/db'`. [More below](#storage).
- **Ready for coding agents.** [An Agent Skill](skills/upwind/SKILL.md) takes one from a read-only diagnosis of your app to a checked local build. New projects get Next.js's own `AGENTS.md`, and `upwind dev` keeps it current the way `next dev` does. [More in the FAQ](#faq).

## Upwind and Next.js

**Upwind does not replace Next.js — it runs yours.** It carries no copy of the framework: `upwind dev` and `upwind build` use the Next.js your project depends on, and refuse to start without one. What changes is what surrounds your app: the front door in development, and what a build becomes in production.

|                                         | Next.js on its own                                   | Next.js with Upwind                                                                                                                                                                                                                                                       |
| --------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Your code**                           | App Router, Pages Router, `next.config`              | **The same.** Nothing to port beyond [what is not supported](#not-supported), and nothing you have to import from Upwind                                                                                                                                                  |
| **Development**                         | `next dev`                                           | `upwind dev`: the same dev server, in the same process, behind a front door that answers `/__upwind`                                                                                                                                                                      |
| **Build**                               | `next build` → `.next/`                              | `upwind build`: the same `next build`, whose adapter also writes `.arkor/`                                                                                                                                                                                                |
| **Production**                          | `next start`: one long-running Node.js server        | No server of your own: an `app` Function, and a `middleware` one when there is a proxy, behind a host's edge. Where the host splits, an app too large for one Function becomes several, split along what the routes share. With `--target=node`, a Node.js server instead |
| **Static files and prerenders**         | Served by that server                                | Blobs named by content, served from storage by the edge                                                                                                                                                                                                                   |
| **Partial Prerendering**                | The server sends the shell, then streams the rest    | The edge sends the shell from storage; the Function sends only the dynamic part                                                                                                                                                                                           |
| **Middleware / `proxy.ts`**             | Runs inside the server                               | Also a Function of its own, which an edge can run before waking the application                                                                                                                                                                                           |
| **`/_next/image`**                      | Optimized by the server                              | Optimized by the edge                                                                                                                                                                                                                                                     |
| **Cache** (ISR, `"use cache"`, `fetch`) | In memory and on disk, or a `cacheHandler` you write | Kept by the host, through a cache module named when the bundle is built ([Caching](#caching))                                                                                                                                                                             |
| **Cron jobs**                           | —                                                    | `crons` in `upwind.config.ts` or `vercel.json`, checked at build time                                                                                                                                                                                                     |
| **Local storage**                       | —                                                    | D1, KV and R2 under `.upwind/`, read through `@stayingupwind/sdk`                                                                                                                                                                                                         |
| **Bundler**                             | Turbopack or webpack                                 | Turbopack by default. Webpack supports static exports and experimental Node.js-runtime SSR and PPR on Workers.                                                                                                                                                            |

**Leaving takes one diff.** Put `next dev` and `next build` back in `package.json`, and remove the two devDependencies and the `adapterPath` line. What you would have to replace is code that reads storage through `@stayingupwind/sdk`, and any crons in `upwind.config.*`.

<details>
<summary><b>How <code>upwind dev</code> wraps <code>next dev</code></b></summary>

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#ffffff", "primaryTextColor": "#0a0a0a", "primaryBorderColor": "#c4c4c4", "lineColor": "#7a7a7a", "secondaryColor": "#f6f6f6", "tertiaryColor": "#f6f6f6", "clusterBkg": "#f6f6f6", "clusterBorder": "#e1e1e1", "titleColor": "#0a0a0a", "edgeLabelBackground": "#ffffff"}}}%%
flowchart LR
  client["browser · curl · tools"] --> door["upwind dev<br/>holds the port"]
  door -- "/__upwind<br/>/__upwind/health" --> own["answered by Upwind"]
  door -- "every other request" --> nx["your Next.js dev server<br/>same process<br/>Turbopack · HMR"]
  door -. "WebSocket upgrade" .-> nx
```

Upwind listens, and Next.js runs in the same process behind it, started the way Next.js documents a custom server — so there is no second server and no proxy hop in between. What Next.js's own parent process does, `upwind dev` does too: it prints the banner, and starts the server again when `next.config` changes or the error overlay's restart button is pressed.

Apart from `--port` and `--hostname`, `next dev`'s flags — `--experimental-https`, `--inspect`, `--turbopack`, `--webpack` — are refused rather than quietly ignored.

A request for `/__upwind/…` can also reach Next.js's router from inside — a middleware that rewrites to it, or a request Next.js makes of itself. So the adapter, when it is installed, reserves the prefix in Next.js's router too, before any of your routes are matched, and a catch-all route of yours cannot answer it. Under a plain `next dev`, with no front door to send it to, nothing is reserved.

</details>

## What it serves

| Feature                                                                   | Notes                                                                              |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| App Router: Server Components, streaming, Server Actions                  |                                                                                    |
| Partial Prerendering, Cache Components                                    | The shell from storage, the rest from the Function                                 |
| `"use cache"`, ISR, `revalidateTag` / `updateTag`, cached `fetch`         | Kept by a host's cache module, named at build time ([Caching](#caching))           |
| A `cacheHandler` / `cacheHandlers` of your own                            | Bundled into a Function (not a static export's)                                    |
| Pages Router: `getStaticProps`, `getServerSideProps`, API routes          | Including the `_next/data` outputs the client router asks for                      |
| `proxy.ts`, and the deprecated `middleware.ts`                            | Also a Function of its own                                                         |
| Routes with `export const runtime = 'edge'`                               | Served as built, or rendered in full on each request                               |
| `next/image`                                                              | Optimized at the edge                                                              |
| `next/og`                                                                 | Drawn by the build, or by the Function where the route is dynamic                  |
| WebAssembly                                                               | Compiled once, at upload                                                           |
| Rust Route Handlers                                                       | `app/**/route.rs` on Workers ([below](#rust-route-handlers))                       |
| Go Route Handlers (experimental)                                          | Compiled to WebAssembly ([below](#go-route-handlers))                              |
| Go Proxy (experimental)                                                   | Dedicated Worker, with support for conditional [matchers](#go-proxy-on-workers)    |
| Python Functions, `api/**/*.py` (experimental)                            | In a container a host runs ([below](#python-functions))                            |
| PostgreSQL clients made once, at module scope (`postgres`, `pg`'s `Pool`) | Served one per request ([PostgreSQL](#postgresql))                                 |
| Redis clients made once, at module scope (`redis`)                        | Served one per request ([Redis](#redis))                                           |
| MCP Route Handlers (`@next/mcp`)                                          | Tool schemas checked by the MCP SDK's Workers validator                            |
| `instrumentation.ts`, Draft Mode                                          |                                                                                    |
| `basePath`, `trailingSlash`, `i18n`                                       |                                                                                    |
| Static export (`output: 'export'`)                                        | The same bundle, with the server parts empty                                       |
| Cron jobs                                                                 | [Declared beside `next.config`](#scheduled-work)                                   |
| The Workflow SDK (`"use workflow"`, `workflow` 5.x)                       | Its flow route a Function of its own; the World a host's ([Workflows](#workflows)) |

### Not supported

- **Revalidating a route on the edge runtime.** Its outputs are served as built, or rendered in full on each request.
- **`experimental.optimizeCss`.** It reads built stylesheets off a disk a Function does not have; the first render that needs it fails, and says why.
- **`partialFallback`.** Recorded in the bundle, not acted on.
- **`experimental.runtimeServerDeploymentId`.**

The adapter's README lists [every field it reads from Next.js](packages/adapter/README.md) and what that field becomes in the bundle. The patches it applies to Next.js's output are listed in [`packages/adapter/src/patches/index.ts`](packages/adapter/src/patches/index.ts).

### Crawlers and link previews

**An HTML-limited bot is sent a page's metadata in its `<head>`.** It is a crawler or a link preview that reads only the HTML it is sent: one on Next.js's own list (Bingbot, Twitterbot, Slackbot, `facebookexternalhit` and others), or one your [`htmlLimitedBots`][html-limited-bots] names in its place, tested anywhere in the user agent, in any case. Every other visitor, Googlebot included — it runs a browser — is streamed the metadata after the shell. What such a bot is served depends on the Next.js you build with:

| Next.js   | An HTML-limited bot on a partially prerendered page                                                                                                                                                                                      |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 16.2      | Rendered whole by the Function, as is every crawler, Googlebot included                                                                                                                                                                  |
| 16.3–16.4 | Rendered whole by the Function; every other crawler is served the shell from storage                                                                                                                                                     |
| 16.5      | Served the stored document, the shell and the rest, like any visitor, unless that document went out without its metadata (`x-next-prelude-metadata: 0`); only then is the page rendered whole for it, and nothing of that render is kept |

A page the build finished is served from storage to every visitor on every version. On 16.5 the adapter asks for the last row (`supportsHtmlLimitedBotPrerenders`) only with Cache Components on and a list the edge can run itself; otherwise the build keeps the 16.3–16.4 behaviour. A route segment or a payload the client router fetches is never withheld from anyone.

The limits:

- **512 characters.** The edge tests a list of your own against a user agent up to 512 characters long, and takes a longer one for a bot, leaving it to the Function. Next.js's own list is tested at any length.
- **1024 characters.** The Function tests a list of your own against a user agent up to 1024 characters long. From 16.5, Next.js takes a longer one for no bot at all, and so does the Function. Before 16.5 the Function renders the page whole for a longer one, and Next.js decides by your list whether its metadata comes first.
- **4096 bytes.** On 16.5, a list longer than 4096 bytes in UTF-8 keeps the 16.3–16.4 behaviour, as does one the edge cannot run itself: one that does not compile, or whose cost the length of a user agent does not bound. Under a list the edge cannot run, the edge passes every visitor that names a user agent on to the Function, which tests the list as Next.js does: it renders the page whole for a bot the list names, and serves anyone else the stored shell and the rest. Where the Function cannot test a user agent either — one past 1024 characters, or under a list too costly to run on it, which `upwind start` alone accepts — the page is rendered whole for that visitor.

**You can see which pages this applies to.** A document whose shell went out without its metadata carries `x-next-prelude-metadata: 0` on the response, as Next.js answers with it; the metadata it is missing is streamed after the shell to every other visitor.

[html-limited-bots]: https://nextjs.org/docs/app/api-reference/config/next-config-js/htmlLimitedBots

### Caching

**The cache is the host's, and it is chosen at build time.** The runtime hands every cache read and write — except those your own handlers take (below) — to a module the host names in an adapter of its own, `createAdapter({ cacheHostModule })`. The default adapter names none. `upwind build` names Upwind's runtime cache to it through the environment, so its bundle keeps a cache wherever one is bound: under `upwind preview`, and when deployed by `upwind deploy`. Where none is bound, and in a bundle from a plain `next build`, the app serves what the build produced and revalidates nothing.

**Your own handlers run inside the Function.** A build that configures `cacheHandler` or `cacheHandlers` bundles each module into the Function, and says so in a warning. A static export has no Function to run one, so it bundles none.

- A `cacheHandler` takes the data cache: `fetch` and `unstable_cache`. On a Function, Next.js keeps no page in it, so pages stay in the host's cache.
- Each kind of `cacheHandlers` takes that kind of `"use cache"`.
- `revalidateTag`, `revalidatePath` and `updateTag` still reach the host's cache.
- A handler runs in each isolate of the Function, so what it keeps in memory is that isolate's alone. A store every isolate reaches is what makes a cache shared.
- What a host's cache module does beside the cache is not done for a handler: a write is not held to land before the response ends, and a value Next.js answers stale is revalidated behind it only as far as the request's work goes on.
- What a handler imports is bundled with it; a file it reads at run time is not carried. An ES module that awaits at its top level is refused, since the Function's bundle is CommonJS.

### Workflows

**The Workflow SDK.** A build that uses it runs its workflows and steps in a Function of their own, on the SDK's QuickJS engine, and keeps its runs in a World the host names, `createAdapter({ workflowWorldModule })`. The host delivers the SDK's queue to that Function, and nothing a visitor sends reaches it. The adapter's README says [what the host provides](packages/adapter/README.md#the-workflow-sdk).

**Cloudflare Workflows** are supported separately. The adapter produces isolated native class artifacts, the SDK exposes scoped instance controls, and `upwind dev` and `upwind preview` run the classes in Miniflare. Hosted execution and resource isolation are supplied by a supporting host; see [the adapter contract](packages/adapter/README.md#cloudflare-workflows).

### Rust Route Handlers

The [palette example](examples/next-rust) parses a hex color in Rust and returns five swatches as a downloadable SVG.

Upwind recognizes `route.rs` in the App Router. Turbopack is the default. For the experimental Webpack build on Workers, run `next build --webpack` with the default Node.js route runtime. To add a handler, create `app/api/hello/[name]/route.rs` or the same path under `src/app`.

```rust
use wasm_bindgen::prelude::*;
use web_sys::{Request, Response};

#[wasm_bindgen]
pub fn get(_request: Request, params: js_sys::Object) -> Result<Response, JsValue> {
    let name = js_sys::Reflect::get(&params, &"name".into())?
        .as_string()
        .unwrap_or_default();
    Response::new_with_opt_str(Some(&format!("Hello, {name}!")))
}
```

The single-file handler uses Rust 2024 and requires Rust 1.85 or later. The `cargo install --locked` command below needs Rust 1.88 or later to build the pinned wasm-bindgen CLI and its dependencies. Successive builds of the same route reuse compiled dependencies. Cargo 1.91 or later can also share those dependencies across routes. [Rust 2024](https://blog.rust-lang.org/releases/1.85.0/) · [Cargo build directory](https://doc.rust-lang.org/cargo/reference/config.html#buildbuild-dir)

After installing the tools, run `upwind dev` and request `/api/hello/Ada`. The same handler ships with `upwind build`.

```sh
rustup target add wasm32-unknown-unknown
cargo install --locked --version 0.2.130 wasm-bindgen-cli
```

Export the methods you implement (`get`, `head`, `options`, `post`, `put`, `patch`, `delete`). A handler can be async and receives the Fetch request and the App Router parameters. Next.js supplies the default HEAD and OPTIONS responses. To stream an upload or response, pass the body's `ReadableStream` through. For additional dependencies, place a `Cargo.toml` beside the route with `[lib]` pointing to `route.rs`, `crate-type = ["cdylib"]`, and commit the package or workspace lockfile. The single-file example uses Upwind's locked dependencies.

If you introduce the first `app/` or `src/app/` directory after starting a Pages Router project, restart `next dev` so Next.js serves the new App Router routes. Adding a Rust route to an existing App Router directory works while the server is running. [Next.js development router](https://github.com/vercel/next.js/blob/v16.5.0/packages/next/src/server/lib/router-utils/setup-dev-bundler.ts#L428-L430)

During `next dev`, saves to `route.rs`, local Cargo manifests and Cargo target sources (including build scripts) trigger a rebuild even while another route is compiling. Automatic retries are bounded when a failed build writes into the source tree. After 16 consecutive retries triggered by changes to Cargo sources during failed builds, the watcher logs a warning and pauses. Save an input once the builds stop to retry. Write build artifacts to `OUT_DIR` and declare external inputs with `cargo::rerun-if-changed`. [Cargo build scripts](https://doc.rust-lang.org/cargo/reference/build-scripts.html#outputs-of-the-build-script)

Changing the destination of a tracked symlink creates a fresh Cargo cache under `.upwind/rust-routes/<route>/linked-cargo/`, alongside caches from earlier builds.

When Upwind replaces or removes a generated route entry, it keeps the previous file under `.upwind/rust-routes/retired/<route-directory>/`. For example, entries for `app/api/hello` appear under `retired/app/api/hello/`. Sort by modification time to recover the latest editor save. If the filesystem cannot link the file into the cache, it stays beside the route as `_upwind-recovery-<uuid>`. Close editors with old entries open and recover any edits you need before deleting these files or clearing `.upwind/`.

In an existing project, add these lines to `.gitignore` to exclude compiled modules and generated entries. The last line keeps an App Router directory named `route.upwind-rust.js` under version control.

```gitignore
.upwind/
route.upwind-rust.js
!route.upwind-rust.js/
```

Each Rust handler runs at request time. The Worker receives its precompiled Wasm with the deployment and initializes it on first use. When the host and project enable route splitting, a mixed app puts its Rust routes in a separate Worker so JavaScript routes can start independently. With `functions.split: false`, both run in the same Worker. [Rust on Workers](https://developers.cloudflare.com/workers/languages/rust/) · [Next.js Route Handlers](https://nextjs.org/docs/app/getting-started/route-handlers)

### Go Route Handlers

With Next.js `16.5.3` (also tested with `16.5.2`, `16.5.1`, `16.5.0` and `16.5.0-rc.5`) and Turbopack, enable `experimental.goRoutes` and add an `app/**/route.go` ([Next.js reference][go-route-ref]). Install Go 1.24 or newer, and make the app's Go dependencies available before running `next build`. Enter some text in the [identicon example](examples/next-go) to get a PNG drawn by Go; its response headers name the Go version and the compilation target.

The adapter compiles the Go routes the Adapter API identifies for `GOOS=js GOARCH=wasm`. After middleware and rewrites, the selected handler receives the destination URL and the request body through `net/http`, and can use `http.Flusher` to start a response while it continues writing. Each request has its own Go execution state. On hosts that route to separate app Workers, a mixed app keeps its Go module in a Worker of its own, so JavaScript routes can start independently.

<details>
<summary><b>Where a Worker differs from a Go server</b></summary>

- **Files.** The route directory accepts Go source files. Keep assembly and its headers in an imported Go package, and use `go:embed` for bundled files.
- **Uploads.** `ParseMultipartForm` can spill uploads to request-local, memory-backed files in `/tmp`, which count toward Worker memory. Use `MultipartReader` to stream large uploads.
- **Headers.** Workers can combine repeated request header values. Header values use UTF-8: workerd replaces invalid incoming byte sequences with U+FFFD, and invalid UTF-8 in a Go response header fails before the Worker sends the headers.
- **Addresses.** The Worker has no listening socket, so `r.RemoteAddr` is empty and the request context has no local TCP address.
- **Startup.** Go's Wasm launcher reserves 8 KiB for arguments and the environment. The startup layout takes 32 bytes of fixed overhead, plus, for each environment entry, an 8-byte pointer and its NUL-terminated `name=value` string rounded up to 8 bytes. A layout of 8,192 bytes or more fails at startup.

</details>

[go-route-ref]: https://github.com/vercel/next.js/blob/v16.5.3/docs/01-app/03-api-reference/03-file-conventions/route-go.mdx

### Go Proxy on Workers

With Next.js `16.5.3` (also tested with `16.5.2`, `16.5.1`, `16.5.0`, `16.5.0-rc.5` and `16.5.0-rc.6`), enable `experimental.goRoutes` and place
`proxy.go` beside the App Router's `app` directory, in the project root or in `src`.
The same Turbopack and Go toolchain requirements apply. A Proxy can run on its own or
alongside Go Route Handlers. This Proxy adds a response header to account pages.

```go
package proxy

import (
	"net/http"
	"nextjs.org/go/proxy"
)

var Config = proxy.Config{Matcher: []proxy.Matcher{{Source: "/account/:path*"}}}

func Proxy(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("x-account-page", "1")
	proxy.Next(w)
}
```

Next.js 16.5.0 and earlier name the Go SDK `next/go`, so import `next/go/proxy` with those releases.

Go runs in a dedicated Worker. A path matcher limits which requests pay its startup cost.
Path matching follows the Adapter API router's case-insensitive default. For example,
the matcher above also runs on `/ACCOUNT/settings`. Next.js 16.5.3's `next start` matches pathname case.
Omitting the matcher runs the Proxy on every eligible path. For a conditional matcher,
a small JavaScript handler checks `Has` and `Missing` on candidate paths before invoking Go.
Apps without a Go Proxy keep their existing Workers and routing.

When a query key appears more than once, a matcher tests every value, as Next.js does from 16.5.2
([GHSA-v3w4-h9c5-whmh](https://github.com/vercel/next.js/security/advisories/GHSA-v3w4-h9c5-whmh)): `Has` holds when any
value matches, and `Missing` finds the key only when every value matches. An empty value never matches.
For authorization that depends on a query parameter, match the path and check all values
inside the Proxy so the authorization check runs for every request to that path.

A Go Proxy that returns `300 Multiple Choices` with a `Location` header keeps its response body,
as it does in Next.js’s native Adapter API executable. The Go transport in `next start` discards that body.

Workers can combine repeated request header fields. When a header used in a Proxy condition
has an ambiguous combined value, the request receives HTTP 400. This includes comma-separated
values in a single ordinary condition header, such as `Accept-Language: en-US, en;q=0.9`
when the matcher tests `Accept-Language`. Repeated occurrences of a condition cookie
are also rejected. In an app with both Go features, Go Route Handlers apply these checks
even when the Proxy is skipped. The Workers target supports all-Worker apps; a Go Proxy cannot
be used with app functions that require a native Node.js container.
[Next.js Go Proxy reference](https://github.com/vercel/next.js/blob/v16.5.3/docs/01-app/03-api-reference/03-file-conventions/proxy-go.mdx)
· [Cloudflare Headers](https://developers.cloudflare.com/workers/runtime-apis/headers/)

### Python Functions

A Next.js project can keep Vercel-style Python Functions beside the app (experimental). Each `.py` file under `api/` that defines a top-level `handler`, `app` or `application` answers its own path: `api/compute.py` answers `/api/compute`, and `api/v1/index.py` answers `/api/v1` and `/api/v1/index`. A file or directory whose name starts with `_` or `.` is left out, as on Vercel, and a file that defines none of the three is a module the functions import.

```python
from http.server import BaseHTTPRequestHandler


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('content-type', 'text/plain')
        self.end_headers()
        self.wfile.write(b'Hello from Python')
```

- **What a module defines is served as Vercel serves it.** `handler` is a `BaseHTTPRequestHandler` subclass, run as a standard-library server runs it (`__init__`, `setup`, `do_<METHOD>`, `finish`), and a request whose method it has no `do_<METHOD>` for answers 501. `app` or `application` is a WSGI or an ASGI application; an ASGI application's lifespan starts before its first request. A module that fails to import answers 500 and writes why to its log.
- **The functions share one environment.** The Python version is the nearest `.python-version`, else the nearest `requires-python`, else the version the nearest `Pipfile.lock` locked, each looked for from the function's directory up whichever file the dependencies come from: 3.12 by default, or 3.13 or 3.14. The dependencies are those of the nearest `pyproject.toml`, `Pipfile.lock`, `Pipfile` or `requirements.txt`. Every function must agree on both; a build where two differ says which.
- **The project's root is the working directory, and first on the module path,** so `from api._http import respond` works. The project's files go with the functions, without `node_modules`, `.next`, the root `public`, `.upwind`, version control, virtual environments, caches, Node.js lockfiles and local `.env.*.local` files.
- **A function sees the URL the client asked for.** `next.config`'s headers, redirects and rewrites, and the middleware, apply to it as to any route, and a rewrite that leads to a function hands it the original URL, as on Vercel. A function answers its path even where a dynamic route of the app would match it (`api/report.py` beside `app/api/[id]/route.ts`), as on Vercel.
- **A module is imported on its function's first request,** so a cold start imports what it serves and no more.
- **An app without a Python Function** is built as before; its Functions carry none of this.

They run in a container, so they need a host that runs Containers: the build hands it an artifact of the project with a small server written with the standard library alone, and the host builds the container, installs the dependencies and sends the app's requests to it. The adapter's README says [what the host provides](packages/adapter/README.md#python-functions). `next dev`, `upwind dev` and `upwind preview` do not run them, and `upwind deploy` and the `node` target refuse a build that has one rather than leave its routes unanswered.

A build refuses what is not supported yet: a dynamic segment (`api/users/[id].py`), `basePath`, a static export, and a path the Next.js app answers too. It refuses two functions that answer one path (`api/x.py` and `api/x/index.py`), and a function in a directory the project's files go without, naming them. WebSocket requests to an ASGI application are not served.

**This changes what a build of such a project does:** a build that ignored `api/*.py`, leaving its paths to answer 404, now carries the functions, or refuses the project where they cannot run.

## Storage

An app gets a D1 database, a KV namespace and an R2 bucket without writing a line of configuration. Locally, `upwind dev` and `upwind build` run them, keep their data in `.upwind/`, and publish them to your code. In a deployment, the Function publishes the storage the host attached. The SDK reads what was published, the same way in both.

```tsx
import db from '@stayingupwind/sdk/db';

export default async function Page() {
  const { results } = await db
    .prepare('select id, title from posts order by id desc')
    .all<{ id: number; title: string }>();

  return (
    <ul>
      {results.map((post) => (
        <li key={post.id}>{post.title}</li>
      ))}
    </ul>
  );
}
```

| Import                                       | What it is                                                |
| -------------------------------------------- | --------------------------------------------------------- |
| `import db from '@stayingupwind/sdk/db'`     | The project's D1 database, if exactly one is published    |
| `import kv from '@stayingupwind/sdk/kv'`     | The project's KV namespace, likewise                      |
| `import blob from '@stayingupwind/sdk/blob'` | The project's R2 bucket, likewise                         |
| `d1(name)`, `kv(name)`, `blob(name)`         | Storage by the name it was bound under                    |
| `published()`                                | Everything published, and the names it is published under |

- **One of a kind needs no name.** When exactly one D1 database is published, `db` is that database. With several, it throws and lists them, and `d1('ORDERS')` picks the one you mean.
- **The SDK includes the storage types** — `D1Database`, `KVNamespace`, `R2Bucket`, imported from `@cloudflare/workers-types` — so no `tsconfig` of yours needs to know about them.
- **Prerendering can read it.** In a project with the SDK installed, `upwind build` publishes the same storage while pages prerender, so `generateStaticParams` can read its slugs out of D1. One directory of storage can be open in only one runtime at a time, so pages are then prerendered by one build worker rather than several — unless the project sets `experimental.cpus` itself, in which case a page that reads storage fails in every worker but one. A build that runs on Bun uses one worker whatever that setting says. A plain `next build` publishes none, and the SDK throws an error saying so rather than guessing.
- **Delete `.upwind/` to start from empty.** It is local data, and no deployment reads it.

### Durable Objects

A host can also register Durable Object classes you write. The adapter builds each class into its own small Worker, and the SDK publishes the host's native namespace through `durableObject(name)` or `@stayingupwind/sdk/durable-object`. Class code stays outside the Next.js Functions.

- **Locally**, for `upwind dev` and `upwind build`, provide the host's exported `{ name, module, className }` registrations as `UPWIND_DURABLE_OBJECTS` JSON. SQLite data persists in `.upwind/`, and source edits restart the dev server without deleting it. No object is constructed at startup.
- **`definitionRevision`.** If the host supplies one, keep that positive safe integer in each registration. The adapter returns it unchanged for publication checks, without changing the class or namespace.

See the [SDK guide](packages/sdk/README.md#durable-objects) for class and request-handler examples.

### Containers

A host can attach a Cloudflare Container to an object's namespace, from a Dockerfile or an existing image. The class uses `ctx.container` or `@cloudflare/containers`, and Next.js reads its native namespace through the same SDK accessor, with no added serving hop. Configuration is the host's; see the [adapter contract](packages/adapter/README.md#container-enabled-objects) and the [local Docker setup](packages/upwind/README.md#local-containers).

A Container-capable host can also isolate Next.js Functions that require runtime native addons. The adapter produces Node artifacts only for their route owners, and keeps independent Functions on Workers and existing edge cache delivery unchanged. This requires a host that supports bundle versions 11 and 12; automatic image provisioning is not yet available in the standalone CLI. See [native Function classification, artifacts and limits](docs/native-functions.md).

### PostgreSQL

**A client made once, at module scope, works as it does on Node.js.** On Workers, a connection belongs to the request that opened it, and a pooled connection fails the next request that reaches it with "Cannot perform I/O on behalf of a different request". For `postgres` (postgres.js 3.x) and `pg`'s `Pool`, a Function serves each request from a client of its own, made from the options your code gave, so the module-scope client those drivers document needs no change:

```ts
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

export const db = drizzle(postgres(process.env.DATABASE_URL!, { max: 5 }));
```

- **A request's connections are its own.** Its queries, its transactions and the work `after()` runs once it has answered use them, and they close when the request is done. What postgres.js learns of the database's types on its first connection, later requests reuse rather than ask again; a request that calls `sql.reserve()` asks again for the array types on each connection it opens after the call.
- **Outside a request** — while the module is evaluated, or in a Durable Object — and in the request that made it, the client is the one your code made.
- **The drivers are their Workers builds.** postgres.js is the build it publishes for Workers, on `cloudflare:sockets`, and `pg` gets the socket module it loads there. Drizzle, and anything else over either driver, works unchanged.
- **postgres.js behaves there as on Node.js:** it reads `PGHOST`, `PGUSER`, `PGPASSWORD` and the rest of libpq's variables from the Function's environment, a connection with `sslmode=prefer` goes on without TLS where the server declines it, `sql.reserve()` gets a connection of its own, a method kept apart from the client (`const { unsafe } = sql`) still uses the request's connections, and a class hung on it (`sql.PostgresError`) can still be constructed and extended.
- **`postgres` is left out of the server chunks** (`serverExternalPackages`), as Next.js already does for `pg`, so that the Function bundles each copy the build resolves, a workspace package's own included — but not where the project lists it in `transpilePackages`. With `next build --webpack`, Next.js leaves a package out only where the project's own directory resolves the same copy: a copy that only a workspace package resolves is bundled into the chunks, and its clients are not served per request.
- **A `pg` `Client` you connect yourself** is left as it is.
- **postgres.js 4.x is left as it is.** It keeps what it learns of the database's types in each client, so a client made per request would not see the parsers an ORM such as Drizzle sets on yours. It is bundled as it resolves, and a client it makes at module scope still meets the error above: make the client inside the request instead.
- **Connections are opened per request,** so a database that limits connections is best reached through a connection pooler when many requests run at once.

Only in a Function built for Cloudflare: `next dev`, the prerendering in `next build`, and a Function on Node.js use the drivers as they are.

### Redis

**The one client `redis` (node-redis) documents works as well:** made at module scope, connected once, used by every request. A Function serves each request from a connection of its own, made from the options your code gave:

```ts
import { createClient } from 'redis';

const client = createClient({ url: process.env.REDIS_URL });
client.on('error', (error) => console.error('Redis:', error));

export async function redis() {
  if (!client.isOpen) await client.connect();
  return client;
}
```

- **A request's connection is its own.** It opens when the request first uses the client, and closes when the request and its `after()` work are done.
- **To your code it stays one client.** What one request does to it, the next ones find done: `connect()`, `close()`, `select()`, a listener, a method of your own.
- **Your app can go on without Redis:** `client.isReady` says when it is down, and when it is back.
- **What `createClient` and `createClientPool` make** is served so, from `redis` 4.1 on and from `@redis/client`, which `@keyv/redis` and other packages are made on.
- **Clusters and sentinels are left as they are:** make them inside the request.
- **`redis` and `@redis/client` are left out of the server chunks**, on the same terms as `postgres`.

## Scheduled work

```ts
// upwind.config.ts, beside next.config.ts
export default {
  crons: [{ path: '/api/nightly', schedule: '0 3 * * *' }],
};
```

The adapter looks for `upwind.config.ts`, `upwind.jsonc`, `upwind.json` and `vercel.json` beside `next.config`, in that order, and reads only the first it finds — the files are not merged — so a `vercel.json` that already declares `crons` works as it is. Every schedule is checked against [Vercel's five-field cron dialect](https://vercel.com/docs/schedules/cron-jobs), in UTC and without `@daily`. Anything it cannot run fails the build, with the file named; accepted schedules are carried into the bundle for a host to schedule.

- **On Cloudflare**, `upwind deploy` sets these schedules as [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) on the edge Worker. Each firing sends a GET to the configured path with the `x-vercel-cron-schedule` header. If `deploy.secrets` names `CRON_SECRET` and the deployment environment supplies it, or any `--env-file` sets it, Upwind also sends `Authorization: Bearer <CRON_SECRET>`. Trigger changes can take up to 15 minutes to propagate.
- **Locally**, `upwind preview --crons` fires the build's schedules while serving. Previews do not fire them by default.
- **Elsewhere**, other hosts need their own scheduler, and the native Node.js target does not support cron jobs.

## Packages

| Package                                      | Version                                                                                                                                                    | What it is                                                                                                 |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| [`upwind`](packages/upwind)                  | [![upwind](https://img.shields.io/npm/v/upwind?label=&color=0a0a0a)](https://www.npmjs.com/package/upwind)                                                 | The CLI for development, builds, previews, native Node.js serving, and Cloudflare deployment management    |
| [`create-upwind`](packages/create-upwind)    | [![create-upwind](https://img.shields.io/npm/v/create-upwind?label=&color=0a0a0a)](https://www.npmjs.com/package/create-upwind)                            | `pnpm create upwind`, and the app it writes                                                                |
| [`@stayingupwind/adapter`](packages/adapter) | [![@stayingupwind/adapter](https://img.shields.io/npm/v/@stayingupwind/adapter?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/adapter) | Runs inside `next build`, writes the bundle, and builds the Functions that serve it                        |
| [`@stayingupwind/runtime`](packages/runtime) | [![@stayingupwind/runtime](https://img.shields.io/npm/v/@stayingupwind/runtime?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/runtime) | The code a deployment's Functions run — bundled into them by the adapter, never installed by hand          |
| [`@stayingupwind/core`](packages/core)       | [![@stayingupwind/core](https://img.shields.io/npm/v/@stayingupwind/core?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/core)          | The contract: the bundle's schema, the cache's terms, request classification, the edge ↔ Function protocol |
| [`@stayingupwind/sdk`](packages/sdk)         | [![@stayingupwind/sdk](https://img.shields.io/npm/v/@stayingupwind/sdk?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/sdk)             | What an app reads its own D1, KV and R2 through, with no configuration                                     |
| [`@stayingupwind/auth`](packages/auth)       | [![@stayingupwind/auth](https://img.shields.io/npm/v/@stayingupwind/auth?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/auth)          | Better Auth with nothing to configure — including the OAuth provider, until you have one                   |

An app depends on two of them — `upwind` and `@stayingupwind/adapter` — plus the SDK once it reads storage, and the auth wrapper once it signs anybody in. All of them share one version, and `create-upwind` asks for its own version of both (`^x.y.z`), so what scaffolds a project and what runs it start out as the same generation.

## Which Next.js

The published release supports **Next.js 16.2 and later 16.x** (the Next.js badge at the top reads this range from npm). 16.2 is where Next.js's Adapter API became stable; earlier versions only have an experimental hook of a different shape, and supporting them would take a different adapter.

Where the Adapter API is not enough, the adapter patches Next.js's own output. The patches live under [`packages/adapter/src/patches/`](packages/adapter/src/patches), and each one is checked against Next.js itself rather than trusted by version number:

| Check                       | Runs                                                                       | What it answers                                                                                                            |
| --------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check:patches`        | On every pull request                                                      | The patches to Next.js's published package still find what they look for, in the Next.js this repository builds against    |
| `pnpm check:patches:range`  | Daily                                                                      | The same, for every release in the supported range                                                                         |
| `pnpm check:matrix`         | Daily, with the range's oldest and newest releases and the canary forecast | A real `next build` of [the fixtures](fixtures) — the only check that reaches the patches aimed at what the build _writes_ |
| `pnpm check:patches:canary` | Daily, and allowed to fail                                                 | The canary, as a forecast of what the next Next.js is about to change; the daily matrix builds it too                      |

## FAQ

<details>
<summary><b>Can I still run <code>next dev</code> and <code>next build</code>?</b></summary>

Yes — it is your Next.js. With `adapterPath` set in `next.config`, a plain `next build` writes the same bundle as `upwind build`, except for the runtime cache `upwind build` names through the environment (see [Caching](#caching)), and unless a page reads storage while it prerenders (see [Storage](#storage)). A plain `next dev` serves your app as it always has, just without the front door, so there is no `/__upwind`.

</details>

<details>
<summary><b>Why is there no <code>start</code> script?</b></summary>

The default Cloudflare deployment serves Functions behind an edge, and needs no start script. After `pnpm build`, `pnpm preview` (`upwind preview`) runs that bundle locally. For a native Node.js deployment, build with `upwind build --target=node` and add `"start": "upwind start"`.

</details>

<details>
<summary><b>Who can read <code>/__upwind</code>?</b></summary>

It is a dev server's front door, and it keeps four rules:

- `GET` and `HEAD` only.
- Never an `access-control-allow-origin` header, so another origin can send it a request but cannot read the response.
- `cache-control: no-store`.
- It answers only when every host name a request carries is an IP address, `localhost` or a `*.localhost` name, or the one you passed to `--hostname`. So a page on a DNS-rebinding domain cannot pass as same-origin and read where your project is on disk.

`upwind dev` listens on `127.0.0.1` unless you pass `--hostname`, so only this machine can reach it. Bind it to another interface and anyone who can reach the port can read it — `projectDir` included.

</details>

<details>
<summary><b>Why does a new project have <code>AGENTS.md</code>?</b></summary>

It is Next.js's own, word for word: the block that tells a coding agent this Next.js is newer than the one it was trained on, and to read the docs in `node_modules/next/dist/docs/` before writing code. `create-upwind` writes it the way `create-next-app` does — `AGENTS.md` alone, as Next.js 16.4 does, where earlier releases wrote a `CLAUDE.md` beside it — and from then on `upwind dev` has your Next.js keep it exactly as its own `next dev` would: on 16.3 and 16.4 when a coding agent runs it, and on every run from 16.5, which also adds a second block asking agents to follow the upgrade reminders Next.js prints.

`--no-agents-md` leaves it out of the scaffold, though `upwind dev` writes it anyway wherever `next dev` would: the first run from 16.5, the first run an agent makes before that. The switches that last are `agentRules: false` and, from 16.5, `experimental.agentUpgrade: false` in `next.config`, which `upwind dev` and `next dev` both obey.

</details>

## Telemetry

`upwind` and `create-upwind` send anonymous usage data to PostHog — which commands run, how long
they take, whether they succeed, and on what kind of machine and project — and never your code or
anything that names you or your project. Turn it off with `upwind telemetry disable`,
`UPWIND_TELEMETRY_DISABLED=1` or `DO_NOT_TRACK=1`; see exactly what is sent with
`UPWIND_TELEMETRY_DEBUG=1`. [docs/telemetry.md](docs/telemetry.md) lists every field.

## Contributing

Issues, questions and pull requests are all welcome — rough ones included. [CONTRIBUTING.md](CONTRIBUTING.md) has the layout of the repository, the style, and how a release is made.

| If you have      | What helps most                                                                                                                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **5 minutes**    | Read [what the adapter reads](packages/adapter/README.md), and [open an issue](https://github.com/arkorlab/upwind/issues/new) about anything wrong, missing, or true of your app and not of the document |
| **An afternoon** | Send a small pull request: a clearer error message, a comment that names the failure it exists for, a doc fix                                                                                            |
| **Ongoing**      | Tell us what your Next.js app does that Upwind does not serve yet                                                                                                                                        |

You need Node 26 — the repository names 26.15.1 — and pnpm, which Corepack fetches at the version the repository pins.

```bash
npm install -g corepack@latest
corepack enable        # once per machine; install Corepack separately on Node 26
git clone https://github.com/arkorlab/upwind.git
cd upwind
pnpm install

pnpm build
pnpm typecheck
pnpm lint
pnpm format
pnpm knip
pnpm check:patches
pnpm check:deploy-tests
pnpm check:agent-rules
```

This is a useful local preflight, not an exact CI transcript. CI shards lint and Vitest, splits the deploy-contract checks across jobs, and also checks vocabulary, Durable Objects, Cloudflare Workflows and AI. The Next.js range and the fixture matrix run in a separate daily workflow. CI gives lint an 8 GB heap (`NODE_OPTIONS=--max-old-space-size=8192`), and you may need to as well.

**Found a security issue?** Please do not open a public issue. Report it as [SECURITY.md](SECURITY.md) describes.

<a href="https://github.com/arkorlab/upwind/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=arkorlab/upwind" alt="Contributors to Upwind">
</a>

## License

Licensed under either of the [MIT license](LICENSE-MIT) or the [Apache License, Version 2.0](LICENSE-APACHE), at your option. The [NOTICE](NOTICE) says what is included from Next.js, and under which terms.

<div align="center">

<a href="https://www.arkor.dev/"><img src=".github/assets/oddphin.png" width="38" height="38" alt="Arkor"></a>

<sub>Made by <a href="https://www.arkor.dev/">Arkor</a> and contributors · <a href="#upwind">Back to top ↑</a></sub>

</div>
