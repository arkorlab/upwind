<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.png">
  <img src=".github/assets/banner-light.png" width="100%" alt="Upwind: The open-source Next.js adapter.">
</picture>

# Upwind

**Deploy your existing Next.js app to Cloudflare Workers or Node.js.**

Built on the official Next.js Adapter API, Upwind keeps your `next build`, Cache Components and streaming.

[![npm](https://img.shields.io/npm/v/upwind?style=flat-square&label=npm&color=0a0a0a)](https://www.npmjs.com/package/upwind)
[![Next.js](https://img.shields.io/npm/dependency-version/@stayingupwind/adapter/peer/next?style=flat-square&label=Next.js&color=0a0a0a)](#compatibility)
[![Node.js](https://img.shields.io/node/v/upwind?style=flat-square&label=Node.js&color=0a0a0a)](#compatibility)
[![License: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT_OR_Apache--2.0-0a0a0a?style=flat-square)](#license)

[Documentation](https://upwind.surf/docs) · [Try it on your app](#try-it-on-your-app) · [For coding agents](#for-coding-agents) · [Compatibility](#compatibility) · [Deploy](#deploy) · [日本語](README.ja.md)

## Why Upwind

**Tested with Next.js’s deployment suite.** In a local run on Node.js 24 and workerd, Upwind passed 4,786 of 4,905 cases and failed none. The remaining 119 were [excluded from both counts](tools/deploy-tests/REVIEWED.md).

<a href="https://upwind.surf/docs/resources/comparison#nextjss-own-tests"><img src=".github/assets/tests.png" width="100%" alt="Failed Next.js deployment tests: Upwind 0, OpenNext 1,109, vinext 1,147."></a>

One grain of sand for each failed test. The runs are public: [Upwind](https://github.com/arkorlab/upwind/actions/runs/51968340983), [OpenNext](https://github.com/arkorlab/upwind/actions/runs/51734164043) and [vinext](https://github.com/arkorlab/upwind/actions/runs/51748103096).

<sub>Next.js 16.5.3, Upwind 0.9.0, @opennextjs/cloudflare 1.21.2 and vinext 1.4.9, on 2026-12-25 and 2026-12-26. [How it was measured](https://upwind.surf/docs/resources/comparison#nextjss-own-tests) · [Run it yourself](tools/deploy-tests/README.md#to-compare-with)</sub>

- **It is your usual `next build`.** Next.js hands Upwind the output through its official Adapter API. Upwind is not a fork or a reimplementation, so your app needs no rewrite.
- **Cache Components and PPR work on Workers.** The prerendered shell comes from storage at once, and the rest streams in. Of the three, only Upwind passes [all four checks](https://upwind.surf/docs/resources/comparison#cache-components).
- **Upwind handles the Worker size limit.** From 0.11.0, an app too large for one Cloudflare Worker is split across several as you deploy it, with nothing to configure and no change to your code. [Large applications](https://upwind.surf/docs/develop/large-apps)
- **It had the shortest clean build of the three on a small app.** The median of five runs was 2.9 s with Upwind, 4.4 s with vinext and 9.0 s with OpenNext. [The report](benchmarks/build-comparison/REPORT.md)
- **The starting price is lower than Vercel Pro’s.** Upwind is free. Cloudflare's [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) starts at $5 a month, [Vercel Pro](https://vercel.com/docs/plans/pro-plan) at $20. Cloudflare does not charge for data transfer, and [its network](https://www.cloudflare.com/network/) is in more than 330 cities.
- **There is no lock-in.** Removing Upwind is one small diff. The same app builds for a Node.js server, and can go on deploying to Vercel.

## Try it on your app

In your app's directory, with Node.js 24.10 or later:

```bash
npx upwind@latest try
```

It installs, builds and checks a temporary copy, running your app’s code. It uses the current commit when available, so commit any changes you want tested first. For an app with no commit yet, it [copies files from disk](https://upwind.surf/docs/reference/cli#upwind-try). Your project stays as it is. Nothing is deployed, and no Cloudflare account is needed.

Part of what it says of a new Next.js app:

```text
run in the copy
  ✓ npm install (12 s)
  ✓ npx upwind build (4 s)
  ✓ npx upwind preview --check (2 s)
verified
  `npm install` ends well
  `npx upwind build` ends well
  56 of 56 requests for the build's routes, files and Functions are answered as deployed
  / is answered 200, whole
```

Add `--path /blog/hello` for a dynamic page, and it asks for that one too.

**With Claude Code, Cursor or another coding agent,** open your app and paste this:

```text
Set up https://upwind.surf/SKILL.md and try Upwind on this project.
```

## For coding agents

Read [SKILL.md](https://upwind.surf/SKILL.md) before the first command. It is all you need. Work on the user's Next.js app, not in this repository.

Run the one the user asked for, from an empty directory, with the absolute path of the app as `<app>`:

```bash
# Does the app fit? This reads it, runs none of its code and writes nothing.
npx --yes upwind@latest migrate <app> --dry-run --json

# Try it. This installs, builds and checks a temporary copy, which runs the app's own code.
npx --yes upwind@latest try <app> --json

# Add it to the app, then run what the output lists as `next`.
npx --yes upwind@latest migrate <app> --apply --json

# Start a new app.
npm create upwind@latest <name>
```

- **When in doubt, run only the first.** If there are several apps, ask which one.
- **Report from the JSON.** `try` gives a `verdict`, which is `works`, `fails` or `stopped`, with what it `verified` and `notVerified`. `migrate` gives the `blockers`, the `changes`, what is left to do by hand as `manual`, and the commands to run as `next`.
- **Leave these to the user:** an upgrade of Next.js, a sign-in, and any command with `deploy` in it, even with `--dry-run`.
- **Read the documentation as Markdown.** Add `.md` to the address of any page, or start from [llms.txt](https://upwind.surf/llms.txt).
- **To change Upwind itself,** read [AGENTS.md](AGENTS.md).

## Compatibility

|                      | Upwind supports                                                                                                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Next.js**          | 16.2 and every later 16.x                                                                                                                                                                                           |
| **Runs on**          | Cloudflare Workers, Node.js, and [hosts that take the bundle](https://upwind.surf/docs/deploy/hosting-providers)                                                                                                    |
| **Builds on**        | Node.js 24.10 or later, on Linux, macOS and Windows                                                                                                                                                                 |
| **Package managers** | npm, pnpm, Yarn and Bun                                                                                                                                                                                             |
| **Bundlers**         | Turbopack, and [webpack](https://upwind.surf/docs/get-started/existing-app#webpack) experimentally                                                                                                                  |
| **Rendering**        | App Router, Pages Router, Server Components, Server Actions, streaming, Partial Prerendering, Cache Components, static export                                                                                       |
| **Caching**          | `"use cache"`, ISR, `revalidateTag`, `updateTag`, cached `fetch`                                                                                                                                                    |
| **Requests**         | `proxy.ts`, `middleware.ts`, the edge runtime, i18n, Draft Mode, WebSockets                                                                                                                                         |
| **Images**           | `next/image` and `next/og`. Set `deploy.images: true` to have Cloudflare resize them                                                                                                                                |
| **Storage**          | D1, KV and R2, with [the data you already have](https://upwind.surf/docs/deploy/cloudflare#stores-you-already-have). On your laptop there is [nothing to configure](https://upwind.surf/docs/storage/overview)      |
| **Databases**        | PostgreSQL (`pg`, `postgres`, Drizzle, Prisma), MySQL (`mysql2`, Drizzle), MongoDB (`mongodb`, Mongoose) and Redis (`redis`, `ioredis`). [How to connect each](https://upwind.surf/docs/storage/external-databases) |
| **Services**         | Cron jobs, and sign-in with Better Auth                                                                                                                                                                             |
| **Languages**        | Route Handlers in [Rust](https://upwind.surf/docs/develop/rust), and experimentally in [Go](https://upwind.surf/docs/develop/go). WebAssembly                                                                       |

[Everything Upwind supports](https://upwind.surf/docs/concepts/nextjs-support) has the details. [Not served](https://upwind.surf/docs/concepts/nextjs-support#what-it-does-not-serve): revalidation of edge-runtime routes, `experimental.optimizeCss`, `experimental.runtimeServerDeploymentId`, and a custom cache handler that reads files at run time or has a top-level `await`.

## Add it to your app

```bash
npx upwind@latest migrate
```

It shows the change to each file and asks before it writes. Then it lists what to run: the install, the build, and `upwind preview --check`, which serves the build on your machine and exits 1 if anything fails. [The whole guide](https://upwind.surf/docs/get-started/existing-app) · [Moving from OpenNext](https://upwind.surf/docs/get-started/from-opennext) · [Moving from vinext](https://upwind.surf/docs/get-started/from-vinext)

From then on:

| Command           | What it does                                                                         |
| ----------------- | ------------------------------------------------------------------------------------ |
| `upwind dev`      | Your usual `next dev`, with D1, KV and R2 working on your laptop                     |
| `upwind build`    | Your usual `next build`, plus the whole deployment in `.arkor/`. It needs no account |
| `upwind preview`  | Serves the build on your machine the way a deployment would                          |
| `upwind deploy`   | Puts it on your own Cloudflare account                                               |
| `upwind rollback` | Goes back to an earlier deployment                                                   |

## Start a new app

```bash
npm create upwind@latest my-app    # or pnpm create upwind, yarn create upwind, bun create upwind
cd my-app
npm run dev
```

You get a Next.js 16 app with TypeScript and Tailwind CSS. Next.js serves the pages as usual. Open `/__upwind` at the address printed by `npm run dev` to check Upwind's status. To try the build on Workers locally, stop the dev server and run `npm run build` followed by `npm run preview`. [Quick start](https://upwind.surf/docs/get-started/quick-start)

## Deploy

**To Cloudflare Workers,** on your own account with Workers Paid:

```bash
npx wrangler login             # or an API token in CLOUDFLARE_API_TOKEN
npx upwind deploy --dry-run    # says what a deploy would make
npx upwind deploy
```

A deploy puts the new version beside the live one, asks it for the pages you name, and switches the traffic once they answer. It also binds the D1, KV and R2 stores you have, makes the new ones you name, and sets your cron jobs. [Deploy to Cloudflare](https://upwind.surf/docs/deploy/cloudflare)

**Next release** — The `--static-assets` option for `upwind deploy` will serve fully prerendered sites with one Worker and no KV or R2.

**To a Node.js server,** with no Cloudflare account:

```bash
npx upwind build --target=node
npx upwind start --port 3000
```

`.arkor/node/` is the whole server, with your app and its dependencies. Copy it to where it should run, and start it with `node server.mjs`. [Deploy on Node.js](https://upwind.surf/docs/deploy/node)

**To Vercel,** from the same commit: there, `upwind build` runs your plain `next build`. [Deploy on Vercel](https://upwind.surf/docs/deploy/vercel)

**To a host:** `.arkor/` is a documented, versioned format that any platform can serve. [Arkor](https://www.arkor.dev/hosting) hosts it for you. Building a platform? [Hosting providers](https://upwind.surf/docs/deploy/hosting-providers)

## How it works

Vercel knows how to turn a `next build` into a running site: which pages are plain files, which need a server, where the cache lives, how `proxy.ts` runs. Upwind does that job on Cloudflare Workers and Node.js, through the [Adapter API](https://nextjs.org/docs/app/api-reference/adapters) that Next.js made for it.

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#ffffff", "primaryTextColor": "#0a0a0a", "primaryBorderColor": "#0a0a0a", "lineColor": "#7a7a7a", "edgeLabelBackground": "#ffffff"}}}%%
flowchart LR
  app["your app"] --> build["next build"]
  build -- "Adapter API" --> upwind["Upwind"]
  upwind --> bundle[".arkor/"]
  bundle --> workers["Cloudflare Workers"]
  bundle --> node["Node.js"]
  bundle --> host["a host"]
```

- **A page starts at the edge.** Static files and prerendered shells come from storage, and a Function renders the rest.
- **A build that could not run fails, and says why.** Every Function is checked for its size, for imports the runtime does not have and for code it cannot run.

[How it works](https://upwind.surf/docs/concepts/how-it-works) goes through a build and a request, step by step.

## How it is tested

- **Every night,** Next.js's own deployment tests run against Upwind, on Cloudflare's runtime and on Node.js. [The runs](https://github.com/arkorlab/upwind/actions/workflows/deploy-tests.yaml)
- **Every day,** Upwind is checked against every Next.js release it supports, and against the newest canary. [How Upwind keeps up with Next.js](https://upwind.surf/docs/concepts/nextjs-support#how-upwind-keeps-up-with-nextjs)
- **Every release** is published by CI from a signed tag, with [npm provenance](https://www.npmjs.com/package/upwind#provenance). [What each one changed](https://upwind.surf/docs/resources/release-status)
- **[upwind.surf](https://upwind.surf)** is itself a Next.js app, built with the `upwind` on npm.

## Packages

An app installs the first two, and the next two when it uses them. They share one version, so upgrade them together.

| Package                                      | What it is                                                           |
| -------------------------------------------- | -------------------------------------------------------------------- |
| [`upwind`](packages/upwind)                  | The command line                                                     |
| [`@stayingupwind/adapter`](packages/adapter) | What `next build` calls: it writes the deployment                    |
| [`@stayingupwind/sdk`](packages/sdk)         | D1, KV and R2 in your code                                           |
| [`@stayingupwind/auth`](packages/auth)       | Better Auth with nothing to configure                                |
| [`create-upwind`](packages/create-upwind)    | Writes a new app                                                     |
| [`@stayingupwind/runtime`](packages/runtime) | What a deployment's Functions run. The adapter bundles it in         |
| [`@stayingupwind/core`](packages/core)       | What a host implements: the bundle's schema and the request protocol |

## Contributing

The most useful thing you can send is an app we have never seen: [tell us](https://github.com/arkorlab/upwind/issues/new) what yours does that Upwind does not serve yet. Questions and rough pull requests are welcome too, here or on [Discord](https://discord.gg/CvcmbJRmD7). [CONTRIBUTING.md](CONTRIBUTING.md) has the setup and every check, and [the community page](https://upwind.surf/community) shows who has already made Upwind better.

Found a security problem? [SECURITY.md](SECURITY.md) says where to send it.

If you like Upwind, give it a star. It helps other developers find it.

## Telemetry

`upwind` and `create-upwind` send anonymous usage data: which commands run, how long they take, whether they succeed, and on what kind of machine and project. They never send your code, or anything that names you or your project. `upwind telemetry disable` or `DO_NOT_TRACK=1` turns it off. [Every field they send](docs/telemetry.md)

## License

[MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), at your option. [NOTICE](NOTICE) says what is included from Next.js, and under which terms.

<a href="https://www.producthunt.com/products/upwind?embed=true&amp;utm_source=badge-featured&amp;utm_medium=badge&amp;utm_campaign=badge-upwind"><picture><source media="(prefers-color-scheme: dark)" srcset="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1364693&amp;theme=dark&amp;t=1797762491661"><img alt="Upwind - Open-source Next.js runtime for Cloudflare Workers | Product Hunt" width="250" height="54" src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1364693&amp;theme=light&amp;t=1797762491661"></picture></a>

<a href="https://www.arkor.dev/"><img src=".github/assets/oddphin.png" width="38" height="38" alt="Arkor"></a>

<sub>Made by <a href="https://www.arkor.dev/">Arkor</a> and contributors</sub>
