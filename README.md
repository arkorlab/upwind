<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.png">
  <img src=".github/assets/banner-light.png" width="100%" alt="Upwind: The open-source Next.js adapter. A black field breaking into sand over wind ripples">
</picture>

# Upwind

**Run your Next.js app on your own Cloudflare account, or on any Node.js server.**

Upwind takes the output of the `next build` you already run, through Next.js's official Adapter API, and serves it. No fork of Next.js, no rewrite of your app.

**[Documentation](https://upwind.surf/docs)** · [Why Upwind](#why-upwind) · [Try it on your app](#try-it-on-your-app) · [Deploy](#deploy) · [What it serves](#what-it-serves) · [FAQ](https://upwind.surf/docs/resources/faq)

[![npm](https://img.shields.io/npm/v/upwind?logo=npm&logoColor=white&label=npm&color=0a0a0a)](https://www.npmjs.com/package/upwind)
[![Next.js](https://img.shields.io/npm/dependency-version/@stayingupwind/adapter/peer/next?logo=nextdotjs&logoColor=white&label=Next.js&color=0a0a0a)](#which-nextjs)
[![Node.js](https://img.shields.io/node/v/upwind?logo=nodedotjs&logoColor=white&label=Node.js&color=0a0a0a)](https://nodejs.org/)
[![License: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT_OR_Apache--2.0-0a0a0a)](#license)
[![CI](https://img.shields.io/github/actions/workflow/status/arkorlab/upwind/ci.yaml?branch=main&label=CI&logo=githubactions&logoColor=white)](https://github.com/arkorlab/upwind/actions/workflows/ci.yaml)
[![Next.js matrix](https://img.shields.io/github/actions/workflow/status/arkorlab/upwind/next-matrix.yaml?branch=main&label=Next.js%20matrix&logo=nextdotjs&logoColor=white)](https://github.com/arkorlab/upwind/actions/workflows/next-matrix.yaml)

<a href="https://www.producthunt.com/products/upwind?embed=true&amp;utm_source=badge-featured&amp;utm_medium=badge&amp;utm_campaign=badge-upwind" target="_blank" rel="noopener noreferrer"><img alt="Upwind - Open-source Next.js runtime for Cloudflare Workers | Product Hunt" width="250" height="54" src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1364693&amp;theme=light&amp;t=1797762491661"></a>

**English** · [日本語](README.ja.md)

</div>

## Why Upwind

**It behaves as Next.js does.** Next.js has its own tests for a deployment, and Upwind fails none of them. The same tests and the same apps, with each tool:

|                                        | Upwind     | OpenNext | vinext |
| -------------------------------------- | ---------- | -------- | ------ |
| Next.js's own deployment tests, failed | **0**      | 1,109    | 1,147  |
| Cache Components checks, passed        | **4 of 4** | 3 of 4   | 3 of 4 |
| Clean build of the same small app      | **2.9 s**  | 9.1 s    | 4.4 s  |

<sub>Next.js 16.5.3, Upwind 0.9.0, @opennextjs/cloudflare 1.21.2 and vinext 1.4.9, on 2026-12-25 and 2026-12-26. [How each was measured](https://upwind.surf/docs/resources/comparison)</sub>

- **It is your own `next build`.** Next.js hands the adapter what it built, through an interface it made for that. `upwind dev` runs your project's own Next.js dev server, and nothing in your pages imports Upwind.
- **Cache Components and Partial Prerendering work on Workers.** The edge sends a page's prerendered shell from storage at once, and a Function streams the rest. `"use cache"` holds, and `revalidateTag` replaces it. [Run the example](https://upwind.surf/docs/deploy/cache-components)
- **Upwind handles the Worker size limit.** An app too large for one Cloudflare Worker is split across several as you deploy it, with no setting and no change to your code, and each request goes to the one that holds its route. (Next release: in 0.9.0, such an app fails to build.) [Large applications](https://upwind.surf/docs/develop/large-apps)
- **It costs less than Vercel Pro, on a larger network.** Cloudflare's Workers Paid starts at $5 a month for the whole account and does not charge for data transfer. Vercel Pro starts at $20. Cloudflare's network is in more than 330 cities, Vercel's CDN in 94. [From Vercel to Cloudflare](https://upwind.surf/docs/resources/comparison#from-vercel-to-cloudflare)
- **You know that a build works before your visitors do.** `upwind preview --check` serves the build on your machine as a deployment serves it, and asks its routes, files and Functions. `upwind deploy` switches over once the new version answers, and `upwind rollback` goes back.
- **Storage needs no configuration.** A D1 database, a KV namespace and an R2 bucket run on your laptop, on the runtime a deployment uses, and `import db from '@stayingupwind/sdk/db'` reads them. [Storage](https://upwind.surf/docs/storage/overview)
- **It works with your coding agent.** [An Agent Skill](skills/upwind/SKILL.md) has it try Upwind on a copy of your app and report what happened, and every page of the documentation is Markdown too.
- **You can check what you install.** CI publishes every release from a signed tag on `main`, with an [npm provenance](https://www.npmjs.com/package/upwind#provenance) attestation.
- **Leaving takes one diff.** Two dev dependencies, two scripts and one line of `next.config`.

## Try it on your app

In the app's directory, with Node.js 24.10 or later:

```bash
npx upwind@latest try
```

It copies your current commit to a temporary directory, sets Upwind up there, installs, builds, asks the build's routes and files, says what worked, and deletes the copy. Add `--path /blog/hello` for each dynamic page that matters. Your app stays as it is, and no Cloudflare account is needed. It takes [Next.js 16.2 or a later 16.x](#which-nextjs).

**Working with a coding agent?** Tell it `Set up https://upwind.surf/SKILL.md and try Upwind on this project`. Agents: read [SKILL.md](skills/upwind/SKILL.md) before the first command, and work in the user's app, not in this repository. Until the user agrees to more, try it on a copy with `upwind try`, ask which app when there are several, do not upgrade Next.js, and run nothing with `deploy` in it, `--dry-run` included.

### Add Upwind to an existing app

```bash
npx upwind@latest migrate      # shows the change to each file, and asks before it writes
pnpm install
pnpm build                     # upwind build: your own next build, which also writes .arkor/
pnpm upwind preview --check    # serves the build as a deployment does, and exits 1 if anything fails
```

The app can go on deploying to Vercel from the same commit: there, `upwind build` runs your plain `next build`. [Add Upwind to an existing app](https://upwind.surf/docs/get-started/existing-app) has the same steps by hand, monorepos, webpack, and what to do when a build fails. On OpenNext today? [Move from OpenNext](https://upwind.surf/docs/get-started/from-opennext).

## Quick start

For a new app, `create-upwind` writes a Next.js 16 app with Tailwind CSS 4, wired to Upwind, installed and committed:

```bash
pnpm create upwind my-app      # or: npm create upwind@latest, yarn create upwind, bun create upwind
cd my-app
pnpm dev                       # http://localhost:3000, your own next dev
pnpm build
pnpm preview                   # the build, served on your machine as it is deployed
```

What you do day to day barely changes:

| You run          | Instead of      | What you get                                                                                           |
| ---------------- | --------------- | ------------------------------------------------------------------------------------------------------ |
| `upwind dev`     | `next dev`      | **Your own `next dev`**, same Turbopack and Fast Refresh, plus local storage and a page at `/__upwind` |
| `upwind build`   | `next build`    | **Your own `next build`**, plus `.arkor/`: the whole deployment in one directory                       |
| `upwind preview` | `next start`    | The build in the Workers runtime, with an edge in front and the cache behind it                        |
| `upwind deploy`  | `vercel deploy` | The app on a Cloudflare account of your own                                                            |

## Deploy

### To Cloudflare

```bash
npx wrangler login             # or `cf auth login`, or an API token in CLOUDFLARE_API_TOKEN
npx upwind deploy --dry-run    # builds the app and prints what a deploy would make
npx upwind deploy
```

A deploy puts the new version beside the live one, asks it for the pages you name, and switches the traffic once they answer. It makes the D1, KV and R2 stores you name, sets your cron jobs, and [binds what your account already has](https://upwind.surf/docs/deploy/cloudflare#resources-already-on-your-account), such as Hyperdrive or another Worker. `upwind deployments` lists what is deployed, `upwind rollback` goes back, and `upwind destroy` removes it all. It needs a Cloudflare account on Workers Paid. [Deploy to Cloudflare](https://upwind.surf/docs/deploy/cloudflare)

### On Node.js

```bash
npx upwind build --target=node
npx upwind start --port 3000
```

This writes `.arkor/node/`, a server with your app, its traced dependencies and the same routing and cache. Copy the directory anywhere and run `node server.mjs`. It needs no Cloudflare account. [Deploy on Node.js](https://upwind.surf/docs/deploy/node)

### On a host

`.arkor/` is a documented, versioned format, so a platform can serve it without reverse-engineering `.next/`. [Arkor](https://www.arkor.dev/hosting) hosts it for you, with no package and no config file of its own. Building a platform? Start with [Hosting providers](https://upwind.surf/docs/deploy/hosting-providers).

## What it serves

| Feature                                                                                                       | Notes                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App Router: Server Components, streaming, Server Actions                                                      |                                                                                                                                                                                                                            |
| Partial Prerendering, Cache Components                                                                        | The shell from storage, the rest from the Function                                                                                                                                                                         |
| `"use cache"`, ISR, `revalidateTag`, `updateTag`, cached `fetch`                                              | One [runtime cache](https://upwind.surf/docs/concepts/caching) for the whole deployment                                                                                                                                    |
| Pages Router: `getStaticProps`, `getServerSideProps`, API routes                                              | Including the `_next/data` outputs the client router asks for                                                                                                                                                              |
| `proxy.ts` and `middleware.ts`                                                                                | Also a small Function of its own, so a request it answers never starts the app                                                                                                                                             |
| `next/image`, `next/og`                                                                                       | Images are transformed with `deploy.images: true`                                                                                                                                                                          |
| Routes on the edge runtime, `instrumentation.ts`, Draft Mode, i18n                                            |                                                                                                                                                                                                                            |
| Static export (`output: 'export'`)                                                                            |                                                                                                                                                                                                                            |
| WebAssembly, and WebSockets                                                                                   | [WebSockets](https://upwind.surf/docs/develop/websockets) in Route Handlers                                                                                                                                                |
| Route Handlers in [Rust](https://upwind.surf/docs/develop/rust) and [Go](https://upwind.surf/docs/develop/go) | `app/**/route.rs` and `app/**/route.go`, beside your JavaScript routes. Go is experimental                                                                                                                                 |
| D1, KV, R2, cron jobs, and sign-in with Better Auth                                                           | [Storage and services](https://upwind.surf/docs/storage/overview)                                                                                                                                                          |
| PostgreSQL, through `pg`, `postgres`, Drizzle or Prisma                                                       | [A client at module scope works](https://upwind.surf/docs/storage/database#postgresql): each request has connections of its own. Prisma 7 takes [one line in its schema](https://upwind.surf/docs/storage/database#prisma) |

[What Upwind serves](https://upwind.surf/docs/concepts/nextjs-support) has the whole list, with the few features it does not serve. Something your app needs is not there? [Open an issue](https://github.com/arkorlab/upwind/issues/new).

## How it works

Vercel knows how to turn a `next build` into a running site: which pages are plain files, which need a server, where the cache lives, how middleware runs. Anywhere else, something has to do that job. Upwind does it through Next.js's own [Adapter API](https://nextjs.org/docs/app/api-reference/adapters), which Next.js made for this.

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

  subgraph serve ["a deployment, at request time"]
    direction LR
    edge{{"edge"}} -- "static files · prerendered shells" --> st[("storage")]
    edge -- "proxy.ts" --> mw["middleware Function"]
    edge -- "rendering · PPR resume" --> fn["app Function"]
  end

  build --> bundle
  bundle -- "uploaded by upwind deploy, or by a host" --> serve
```

- **Files are named by their content.** One that did not change keeps its name from one build to the next, so a deploy need not upload it again.
- **A build that could not run fails and says why.** Every Function is audited for its size, for imports the runtime does not have, and for code it cannot run.
- **Builds need no account and no credentials.** The adapter calls no service while it writes the bundle.

[How it works](https://upwind.surf/docs/concepts/how-it-works) goes through a build and a request step by step.

## Which Next.js

**Next.js 16.2 and every later 16.x.** 16.2 is where the Adapter API became stable. Where that API is not enough, the adapter patches Next.js's own output, and the patches are held to Next.js itself:

- **Every night**, Next.js's own deployment tests run against Upwind on the Workers runtime and on Node.js. [The runs](https://github.com/arkorlab/upwind/actions/workflows/deploy-tests.yaml)
- **Every day**, the patches are checked against every release in the range, and [the fixtures](fixtures) are built with the oldest, the newest and the canary.
- **On every pull request**, the patches are checked against the Next.js this repository builds with.

## Packages

An app depends on two of these, `upwind` and `@stayingupwind/adapter`, plus the SDK once it reads storage and the auth package once it signs anybody in. They share one version, so upgrade them together. Before 1.0 a minor release can change the bundle's format: [Release status](https://upwind.surf/docs/resources/release-status) says what each one changed.

| Package                                      | Version                                                                                                                                                    | What it is                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [`upwind`](packages/upwind)                  | [![upwind](https://img.shields.io/npm/v/upwind?label=&color=0a0a0a)](https://www.npmjs.com/package/upwind)                                                 | The command line: develop, build, preview, deploy                                                    |
| [`create-upwind`](packages/create-upwind)    | [![create-upwind](https://img.shields.io/npm/v/create-upwind?label=&color=0a0a0a)](https://www.npmjs.com/package/create-upwind)                            | `pnpm create upwind`, and the app it writes                                                          |
| [`@stayingupwind/adapter`](packages/adapter) | [![@stayingupwind/adapter](https://img.shields.io/npm/v/@stayingupwind/adapter?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/adapter) | Runs inside `next build`, writes the bundle, and builds the Functions that serve it                  |
| [`@stayingupwind/sdk`](packages/sdk)         | [![@stayingupwind/sdk](https://img.shields.io/npm/v/@stayingupwind/sdk?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/sdk)             | What an app reads its own D1, KV and R2 through, with no configuration                               |
| [`@stayingupwind/auth`](packages/auth)       | [![@stayingupwind/auth](https://img.shields.io/npm/v/@stayingupwind/auth?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/auth)          | Better Auth with nothing to configure, an OAuth provider for development included                    |
| [`@stayingupwind/runtime`](packages/runtime) | [![@stayingupwind/runtime](https://img.shields.io/npm/v/@stayingupwind/runtime?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/runtime) | The code a deployment's Functions run. The adapter bundles it in, so you never install it            |
| [`@stayingupwind/core`](packages/core)       | [![@stayingupwind/core](https://img.shields.io/npm/v/@stayingupwind/core?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/core)          | The contract a host implements: the bundle's schema, and the protocol between an edge and a Function |

## Documentation

| Start here                                                                         | Go deeper                                                          | Look up                                                               |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------- |
| [What is Upwind?](https://upwind.surf/docs/get-started/what-is-upwind)             | [How it works](https://upwind.surf/docs/concepts/how-it-works)     | [CLI](https://upwind.surf/docs/reference/cli)                         |
| [Quick start](https://upwind.surf/docs/get-started/quick-start)                    | [Caching](https://upwind.surf/docs/concepts/caching)               | [Configuration](https://upwind.surf/docs/reference/configuration)     |
| [Add Upwind to an existing app](https://upwind.surf/docs/get-started/existing-app) | [Deploy to Cloudflare](https://upwind.surf/docs/deploy/cloudflare) | [SDK](https://upwind.surf/docs/reference/sdk)                         |
| [Use Upwind with coding agents](https://upwind.surf/docs/get-started/agents)       | [Storage and services](https://upwind.surf/docs/storage/overview)  | [Troubleshooting](https://upwind.surf/docs/resources/troubleshooting) |

Coding agents can read it all as Markdown, from [`/llms.txt`](https://upwind.surf/llms.txt).

## Contributing

Issues, questions and pull requests are all welcome, rough ones included. The most useful thing you can send is an app we have never seen: [tell us](https://github.com/arkorlab/upwind/issues/new) what yours does that Upwind does not serve yet. [CONTRIBUTING.md](CONTRIBUTING.md) has the layout of the repository, the setup, every check, and how a release is made.

## Telemetry

`upwind` and `create-upwind` send anonymous usage data: which commands run, how long they take, whether they succeed, and on what kind of machine and project. They never send your code, or anything that names you or your project. Turn it off with `upwind telemetry disable`, `UPWIND_TELEMETRY_DISABLED=1` or `DO_NOT_TRACK=1`. [docs/telemetry.md](docs/telemetry.md) lists every field.

## License

Licensed under either of the [MIT license](LICENSE-MIT) or the [Apache License, Version 2.0](LICENSE-APACHE), at your option. The [NOTICE](NOTICE) says what is included from Next.js, and under which terms.

<div align="center">

<a href="https://www.arkor.dev/"><img src=".github/assets/oddphin.png" width="38" height="38" alt="Arkor"></a>

<sub>Made by <a href="https://www.arkor.dev/">Arkor</a> and contributors · <a href="#upwind">Back to top ↑</a></sub>

</div>
