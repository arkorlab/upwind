---
title: FAQ
description: Short answers to the questions people ask about Upwind — how it differs from OpenNext, vinext and Vercel, what it costs, moving an app and its data, caching and size on Workers, `next dev` and `next build`, Windows, Bun and local data.
---

Short answers, each with a link to the page that has the whole story.

## Choosing Upwind

### What is Upwind, in one sentence?

Upwind turns the `next build` you already run into one self-contained deployment, and serves it on Cloudflare Workers, on a Node.js server, or on a host that takes the bundle, through Next.js's official Adapter API: no fork of Next.js, and no rewrite of your app. [What is Upwind](/docs/get-started/what-is-upwind) says what that means in practice.

### How is Upwind different from OpenNext and vinext?

Upwind runs your own `next build` and gets its output directly from Next.js, through the Adapter API. OpenNext runs your `next build` too, then converts its standalone output into a Worker. vinext does not run `next build`: it reimplements the Next.js API on Vite.

The results show the difference. In Next.js's own deployment tests, Upwind had no failures, OpenNext 1,109 and vinext 1,147. [Upwind vs OpenNext vs vinext](/docs/resources/comparison) has those results, the build times, and how to choose.

### What do I gain over Vercel?

A lower price to start from, and a larger network. Cloudflare's Workers Paid starts at $5 a month for the whole account and does not charge for data transfer. Vercel Pro starts at $20 a month, and $20 more for each additional paid seat. Cloudflare's network is in more than 330 cities, Vercel's CDN in 94. [From Vercel to Cloudflare](/docs/resources/comparison#from-vercel-to-cloudflare) has the sources.

### Is Upwind ready for production?

Yes: this site is built with Upwind and runs on it. Three things stand behind a release:

- **Next.js's own tests, every night.** We run the suite Next.js tests deployments with on both of Upwind's targets, the Workers runtime and Node.js. On 0.9.0, nothing failed on [Workers](https://github.com/arkorlab/upwind/actions/runs/51968340983) or on [Node.js](https://github.com/arkorlab/upwind/actions/runs/51972299688).
- **A new version proves itself before it takes the traffic.** `upwind deploy` puts it beside the live one, asks it for the pages you name in [`deploy.checks`](/docs/reference/configuration#checks), and switches only once they answer. `upwind rollback` goes back, to any of the last five by default.
- **Packages you can verify.** Every release on npm is built and published by the public repository's CI, with [provenance](https://docs.npmjs.com/generating-provenance-statements).

Upwind is at 0.x, so pin its version and upgrade its packages together. [Release status](/docs/resources/release-status) says what each release changed.

### What does it cost?

Upwind is free and open source, under your choice of the MIT License or the Apache License 2.0. You pay for where it runs:

- **Installing, building and previewing** need no account, and cost nothing.
- **On your own Cloudflare account**, Workers Paid [starts at $5 a month](https://developers.cloudflare.com/workers/platform/pricing/) for the whole account. That includes 10 million requests a month, and there is no charge for data transfer. A deployment's files are kept in R2, which has [a free tier of its own](https://developers.cloudflare.com/r2/pricing/).
- **On the [Node.js target](/docs/deploy/node)**, you pay for your server.

### Do I need a Cloudflare account?

**Not to develop, build or preview.** `upwind dev` and `upwind preview` run D1, KV and R2 on your machine, and `upwind build` writes `.arkor/` there. None of them asks for an account or a token.

You need one to deploy to Cloudflare yourself, with [`upwind deploy`](/docs/deploy/cloudflare), and to call [Workers AI](/docs/storage/ai) in development, because its models run on Cloudflare. The Node.js target, and a host that takes the bundle such as [Arkor](https://www.arkor.dev/), need no Cloudflare account of yours.

### Does Upwind need Cloudflare Workers Paid?

To deploy to your own account with `upwind deploy`, yes: a deployment is several Workers, made for Workers Paid's limits. Nothing before the deploy needs a plan, and neither does the [Node.js target](/docs/deploy/node).

### Which Next.js versions does it support?

Next.js 16.2 and every later 16.x: `>=16.2.0 <17`. 16.2 is where Next.js's Adapter API became stable. Upwind's patches are checked against each release in that range every day. [Next.js support](/docs/concepts/nextjs-support) says what each release brings.

### Does it support the Pages Router?

Yes, beside the App Router or on its own: `getStaticProps`, `getServerSideProps`, API routes, and the `_next/data` outputs the client-side router asks for. The App Router's features are supported too, from Server Components and Server Actions to Partial Prerendering and Cache Components. See [Next.js support](/docs/concepts/nextjs-support).

### Does it work with webpack?

Yes. Set `adapterPath` in `next.config` and run `next build --webpack`: Upwind takes a static export from it, and, experimentally, server-rendered pages for Cloudflare Workers. `upwind dev` and `upwind build` use Turbopack, Next.js 16's default. :badge[Next release]{tone="next"} `upwind build --webpack` and `upwind deploy --webpack` build with webpack. See [Add Upwind to an existing app](/docs/get-started/existing-app#webpack).

### Does it work on Windows?

Yes. On 2026-12-25 we built a new app and the [Cache Components example](/docs/deploy/cache-components) with 0.9.0 [on Windows](https://github.com/arkorlab/upwind/actions/runs/51794038648), and both passed every check of `upwind preview --check`.

### Who makes Upwind?

[Arkor](https://www.arkor.dev/) and contributors, in the open at [github.com/arkorlab/upwind](https://github.com/arkorlab/upwind). Arkor is one host that serves Upwind bundles, and Upwind does not depend on it: the bundle's format, and the protocol between an edge and a Function, are [documented](/docs/reference/protocol), so any host can serve one.

## Moving an app

### Can I try Cloudflare Workers without leaving Vercel?

Yes. `npx upwind@latest try` builds and checks a temporary copy, and changes nothing in your app or in your Vercel project. Then add Upwind on a branch, and run `upwind build` and `upwind preview` to serve your app in the Workers runtime on your machine, with no Cloudflare account.

### Can I deploy the same app to Vercel?

Yes, from the same commit, as this site does. On Vercel, `upwind build` lets Vercel's own build run. Your `next.config` does the same by naming the adapter only where `VERCEL` is not set: [Deploy on Vercel](/docs/deploy/vercel#make-nextconfig-conditional) shows the line.

### Do my pages have to import anything from Upwind?

No. Your pages, layouts and Route Handlers import nothing from Upwind. The adapter is named once in `next.config`, and the scripts run `upwind`. The only Upwind code in your app is what you choose to use: `@stayingupwind/sdk` to reach storage, and `@stayingupwind/auth` for sign-in. That is also why [removing Upwind](/docs/get-started/existing-app#remove-upwind) is one diff.

### How do I check that my app still works after moving?

Run `upwind build`, then `upwind preview --check`. It serves the build in the Workers runtime on your machine and asks for every prerendered route, every file and every app Function, plus the paths you name in `deploy.checks`. It prints what failed, and exits 1 if anything did. A preview's storage starts empty, so open the pages that depend on your data, such as signed-in ones, on the `workers.dev` address of your first deploy, before you point your domain at it.

### Can I connect my existing KV namespace, R2 bucket or D1 database?

Yes. Name it in `deploy.bindings`, by its ID or its bucket name, and your app reads and writes it with the data it holds. The Workers that use it today go on using it. See [Stores you already have](/docs/deploy/cloudflare#stores-you-already-have).

With 0.9.0, there are two ways to keep the data you have:

- **Copy it in.** `upwind deploy` makes the stores that `deploy.storage` names, and every later deployment of the project uses the same ones. [Copy your data](/docs/get-started/from-opennext#copy-your-data) has the commands for D1, KV and R2.
- **Leave it where it is.** A Worker that has the store bound can answer your app over a service binding, which you name in [`deploy.bindings`](/docs/deploy/cloudflare#resources-already-on-your-account).

`deploy.storage` takes a name and a kind, not the ID of a store you already have. If the account holds a store of the same name that this project did not make, the deploy stops and leaves it as it is.

### Can I keep my PostgreSQL, MySQL, MongoDB or Redis?

Yes, with the driver your app uses now. [PostgreSQL, MySQL, MongoDB and Redis](/docs/storage/external-databases) says which clients work as they are, and how to connect with each.

### Do my npm packages run on Cloudflare Workers?

Most do, as you install them: PDF and Office files, e-mail, AI SDKs, sign-in, Markdown. A package that is nothing without a native addon, such as `bcrypt` or `better-sqlite3`, needs another in its place, and most have one. [npm packages](/docs/develop/npm-packages) lists the ones that were checked and each replacement. For any other, `upwind preview` runs your build on the Workers runtime, on your machine.

### Can I keep my Hyperdrive connection and service bindings?

Yes. Name them in `deploy.bindings`, and [read them from `env`](/docs/deploy/cloudflare#read-a-binding-in-your-code) in your code. Durable Objects of another Worker, Secrets Store secrets and Cloudflare Images are bound the same way: see [Resources already on your account](/docs/deploy/cloudflare#resources-already-on-your-account).

### What about Hono, or other code that runs in front of Next.js?

Upwind makes the Worker from your Next.js app, so what a Worker entry of your own did moves to one of three places:

- **`proxy.ts`**, for what has to happen before a page.
- **A Route Handler**, for what answers requests itself.
- **A Worker of its own**, which the app reaches over a service binding, or your domain by path.

### Can I deploy my own Durable Object classes?

Yes, in a Worker of their own: deploy the class there, and bind its namespace to the app in `deploy.bindings`, with `type: 'durable-object'`. A class that the app itself exports runs in `upwind dev` and on a host that binds it, and `upwind deploy` refuses the build before it changes anything. See [Durable Objects](/docs/storage/durable-objects).

### How do I remove Upwind?

Take `adapterPath` out of `next.config`, put the scripts back to `next dev` and `next build`, and uninstall the packages. If your code imports `@stayingupwind/sdk` or `@stayingupwind/auth`, replace those first. See [Remove Upwind](/docs/get-started/existing-app#remove-upwind).

## In a deployment

### Do invalidations reach other isolates?

Yes. One call of `revalidateTag`, `revalidatePath` or `updateTag` invalidates the entry for the whole deployment, whichever isolate ran it. Busy isolates learn of it within a few seconds, and an idle one from its next request, which may still get the page as it was. A client that needs its own write back at once takes it from the response of the Server Action that made it. See [Caching](/docs/concepts/caching#tags-and-invalidation).

### Does `next/image` optimize images out of the box?

Set `deploy.images` to `true`, and `next/image` transforms images through Cloudflare Images, where [5,000 unique transformations a month are free](https://developers.cloudflare.com/images/pricing/). Without the setting, each image is served as it is. On the Node.js target, images are optimized with `sharp` and need no setting.

### What happens if my app is too large for one Worker?

Upwind splits it across several Workers, and you configure nothing :badge[Next release]{tone="next"}. Few apps get there: a Worker may hold 64 MiB. When a build would go past that, Upwind first leaves the largest prerendered pages out of the Worker, as many as it takes, and serves them from storage. If the app is still too large, `upwind deploy` puts some of its routes in each of several Workers and sends every request to the right one. Where a split does not help, such as when one route needs more than a Worker holds, the build fails and [says what is too large](/docs/develop/large-apps#when-an-app-cannot-be-split).

Up to 0.10.0, an app that is still too large fails the build, which names its five largest modules. See [Large applications](/docs/develop/large-apps).

### Why does my build pass, but the app fail on Workers?

Because `next build` runs on Node.js, and Workers is a different runtime: there is no disk to read at request time, `node:vm` cannot evaluate code, and native addons do not load. A prerendered page never shows this, since it was rendered on Node.js.

Upwind looks for these while it builds, and fails the build with the reason and a fix: see [If the build fails](/docs/get-started/existing-app#if-the-build-fails). :badge[Next release]{tone="next"} Where the rest of the app runs without that code, the build goes on and names the package: see [What the build tells you](/docs/develop/npm-packages#what-the-build-tells-you).

`upwind preview --check` then finds what only shows when a request is answered. [Troubleshooting](/docs/resources/troubleshooting) lists the messages.

### Do I need Arkor Hosting, and can I run several Node.js servers?

You do not need Arkor Hosting. Deploy to your own Cloudflare account, or run the [Node.js build](/docs/deploy/node) on a server or container you choose. Arkor hosts this site, for those who want no account to run.

You can run several Node.js servers behind a load balancer. Each server keeps a cache of its own, as with `next start`, so a tag invalidated on one is not invalidated on the others. On Cloudflare Workers, one cache serves the whole deployment.

## Working on your app

### Can I still run `next dev` and `next build`?

Yes. It is your Next.js, and Upwind does not replace it.

- **`next dev`** serves your app as it always has, without `/__upwind` and without local storage: `@stayingupwind/sdk` throws when it reads storage, and says that a plain `next dev` is the likely reason.
- **`next build`**, with `adapterPath` set in `next.config`, writes an `.arkor/` bundle as `upwind build` does. It publishes no local storage to pages that read it while they prerender, and it does not build Upwind's runtime cache in.

`upwind dev` and `upwind build` are what the scripts of a new project run. See [The dev server](/docs/develop/dev-server) and [Build output](/docs/concepts/build-output).

### Why is there no start script?

Because the default deployment has nothing to start. `upwind build` writes `.arkor/` for Cloudflare Workers, whose Functions run on demand, so a project made by `create-upwind` has `dev`, `build` and `preview` scripts, and no `start`.

| You want                               | Do this                                                                                        |
| -------------------------------------- | ---------------------------------------------------------------------------------------------- |
| To run the built app locally           | `pnpm preview`: `upwind preview` serves `.arkor/` as a deployment serves it                    |
| To serve the app from a Node.js server | Build with `upwind build --target=node`, and add `"start": "upwind start"` to your scripts     |
| To deploy it                           | `upwind deploy` to your Cloudflare account, or hand `.arkor/` to a host that serves the bundle |

`next start` still serves `.next/` with Next.js's own server, not the bundle Upwind built. See [Preview](/docs/deploy/preview) and [Node.js](/docs/deploy/node).

### Can I use npm, Yarn or Bun instead of pnpm?

Yes. `create-upwind` uses the package manager you ran it with (`npm create upwind`, `yarn create upwind`, `bun create upwind`), or the one you ask for with `--use-npm`, `--use-pnpm`, `--use-yarn` or `--use-bun`. Every command in this documentation shows all four.

### Does it work with Bun?

Yes, as a [package manager](#can-i-use-npm-yarn-or-bun-instead-of-pnpm), and experimentally as the runtime that develops and builds. We test development and builds with Bun 1.4.5. Put `bun --bun` before the command:

```sh
bun --bun upwind dev
bun --bun upwind build
bun --bun upwind build --target=node   # then: bun --bun upwind start
```

A deployment on Cloudflare runs on the Workers runtime either way. What differs under Bun:

- **A build renders pages in one worker**, whatever `experimental.cpus` says. A custom adapter that turns on worker threads has to set `experimental.cpus` to `1` and `experimental.memoryBasedWorkersCount` to `false` itself, or the build stops and says so.
- **On the Node.js target**, an app whose dependencies are raw TypeScript has to be built with Node.js, which checks that they run with their types stripped.

The [CLI's README](https://github.com/arkorlab/upwind/blob/main/packages/upwind/README.md#experimental-bun-builds) has the details.

### Does it work in a monorepo?

Yes. Run `upwind dev` and `upwind build` from the app's directory, or pass it: `upwind dev apps/web`. Next.js and the adapter are resolved from the app's directory, so install them where the app can resolve them. See [Monorepos and pnpm](/docs/get-started/existing-app#monorepos-and-pnpm).

### How do I upgrade Upwind?

Upgrade every Upwind package in the project at once, to the same version, then build again. They are `upwind`, `@stayingupwind/adapter`, and `@stayingupwind/sdk` and `@stayingupwind/auth` if you use them:

::pm{type="install" pkg="upwind@latest @stayingupwind/adapter@latest" dev}

The packages share one version, and talk to each other in formats that change between releases. See [Versioning](/docs/resources/release-status#versioning).

### What is a Next.js deployment adapter?

A module that Next.js loads during `next build`, to turn the build's output into what a platform can serve. Next.js 16.2 made the [Adapter API](https://nextjs.org/docs/app/api-reference/adapters) stable, and anyone can write an adapter with it. Upwind's is `@stayingupwind/adapter`: it writes a bundle for Cloudflare Workers, or a Node.js server.

### Why does `next.config` use `createRequire` instead of the package name?

Next.js resolves `adapterPath` from its own location, not your project's. With a strict `node_modules`, which is pnpm's default, a bare `'@stayingupwind/adapter'` is looked for beside Next.js, where it is not. Resolving it from `next.config` names the copy your project installed. See [Add Upwind to an existing app](/docs/get-started/existing-app#why-createrequire-and-not-the-package-name).

### What is in `.arkor/`, and do I commit it?

`.arkor/` is the whole deployment: `bundle.json`, which describes the build; every prerendered page and static file, named by its hash; and the Functions that serve the rest. A build writes it from scratch every time.

Do not commit it: a project made by `create-upwind` lists it in `.gitignore`. It is what your CI builds and your host deploys, so keep it as a CI artifact if you want to inspect or keep a build. See [Build output](/docs/concepts/build-output).

### Where is my local data, and how do I reset it?

In `.upwind/` at the project root:

| Path                  | What it holds                                                                          |
| --------------------- | -------------------------------------------------------------------------------------- |
| `.upwind/d1/`         | The local D1 database                                                                  |
| `.upwind/kv/`         | The local KV namespace                                                                 |
| `.upwind/r2/`         | The local R2 bucket                                                                    |
| `.upwind/owners/`     | Which process holds the storage now, one at a time                                     |
| `.upwind/auth/secret` | The development signing secret of `@stayingupwind/auth`, so sessions survive a restart |

It is your machine's own copy, separate from any deployment's storage, and a project made by `create-upwind` lists it in `.gitignore`. To start over with empty storage, stop the dev server and delete `.upwind/`; the next `upwind dev` creates it again.

:::caution
Deleting `.upwind/` deletes your local data, and nothing brings it back. To clear a stale lock after a crash, delete only `.upwind/owners/`.
:::

See [Storage](/docs/storage/overview).

### Why does a new project have `AGENTS.md`?

It is Next.js's own file, word for word: a block that tells a coding agent this Next.js is newer than the one it was trained on, and to read the documentation in `node_modules/next/dist/docs/` before writing code. `create-upwind` writes it the way `create-next-app` does, and `upwind dev` has your own Next.js keep it current the way `next dev` would.

To keep it out, use Next.js's own switches in `next.config`: `agentRules: false`, and on Next.js 16.5 `experimental.agentUpgrade: false`. See [Coding agents](/docs/get-started/agents).

### Who can read `/__upwind`?

Only your machine, by default: `upwind dev` listens on `127.0.0.1`. `/__upwind` is the dev server's own page. It reports the versions, the address, the project's directory on disk, and whether Next.js is ready, and it follows four rules:

- **`GET` and `HEAD` only.**
- **Never an `access-control-allow-origin` header**, so a page on another origin can send it a request but cannot read the answer.
- **`cache-control: no-store`**, so nothing keeps a copy.
- **It answers only when every host name the request carries** (`Host` and each `X-Forwarded-Host`) is an IP address, `localhost`, a `*.localhost` name, or the name you passed to `--hostname`. A page on a DNS-rebinding domain cannot pass as same-origin and read where your project is on disk.

With `--hostname`, anyone on your network who can reach the port can read `/__upwind`, `projectDir` included. See [The front door](/docs/concepts/front-door).

### Why does `upwind dev` run two processes?

The process you start is a supervisor, and it starts the dev server as a child. When the server must restart, because `next.config` or another watched file changed or because you pressed "restart" in Next.js's dev overlay, the child exits and the supervisor starts a fresh one. Node.js cannot unload the modules a running Next.js has loaded, so a restart has to be a new process. `next dev` is two processes for the same reason.

Ctrl-C, or `SIGINT` or `SIGTERM` to the process you started, stops both.

### Does Upwind collect data about how I use it?

Yes: the `upwind` and `create-upwind` commands report anonymous usage data, such as which command ran, the names of its options, how long it took, whether it succeeded, and the versions of Node.js, Next.js and Upwind. They never send your code, file names or paths, environment variables, option values or error messages. The first run on a machine that sends anything says so.

`upwind telemetry disable` turns it off on your machine. `UPWIND_TELEMETRY_DISABLED=1` or `DO_NOT_TRACK=1` turns it off wherever it is set, such as a CI job. [What is collected](https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md) lists it all, and [Environment variables](/docs/reference/environment-variables#telemetry) has every setting.

### Where do I report a bug or ask a question?

[Open an issue](https://github.com/arkorlab/upwind/issues/new) on GitHub, with your Upwind and Next.js versions and the complete output. [Troubleshooting](/docs/resources/troubleshooting) may already have the message you see. Report security issues privately, as [`SECURITY.md`](https://github.com/arkorlab/upwind/blob/main/SECURITY.md) describes.

## Related

::::cards
:::card{title="What is Upwind" href="/docs/get-started/what-is-upwind"}
Why people choose it, what it does, and who it is for.
:::

:::card{title="Upwind vs OpenNext vs vinext" href="/docs/resources/comparison"}
Test results, build times and prices, with their sources.
:::

:::card{title="Troubleshooting" href="/docs/resources/troubleshooting"}
Every message, its cause and its fix.
:::

:::card{title="Deploy to Cloudflare" href="/docs/deploy/cloudflare"}
What a deploy needs, and what it makes on your account.
:::
::::
