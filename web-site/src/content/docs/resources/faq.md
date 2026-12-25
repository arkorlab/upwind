---
title: FAQ
description: Short answers to the questions people ask about Upwind first — accounts, `next dev` and `next build`, the missing start script, `/__upwind`, `AGENTS.md`, local data, versions, and what is released.
---

Short answers, each with a link to the page that has the whole story. They describe the npm release, 0.8.0; [Release status](/docs/resources/release-status#what-changed-from-070) says what changed from 0.7.0.

For how Upwind differs from OpenNext and vinext, how to check an app after moving it, and whether invalidations reach other isolates, see [Common questions](/docs/resources/common-questions).

## What is Upwind, in one sentence?

Upwind turns the `next build` you already run into one self-contained deployment, `.arkor/`, and serves it — on Cloudflare Workers, on a Node.js server, or on a host that takes the bundle — using Next.js's official Adapter API, with no fork of Next.js and no rewrite of your app. [What is Upwind](/docs/get-started/what-is-upwind) says what that means in practice.

## Do I need a Cloudflare account?

**Not to develop or to build.** `upwind dev` runs a D1 database, a KV namespace, an R2 bucket and any Durable Objects on your machine, in `.upwind/`, and `upwind build` writes `.arkor/` locally. Neither asks for an account or a token.

You need an account for two things:

- **Workers AI in development.** Inference runs on Cloudflare, so `upwind dev --remote-ai` reaches it with your `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. Without the flag, `ai.run()` throws, and every other kind of storage still works. See [Workers AI](/docs/storage/ai).
- **Deploying to your own account**, with `upwind deploy`. See [Deploy to Cloudflare](/docs/deploy/cloudflare).

A host that takes the bundle, such as [Arkor](https://www.arkor.dev/), needs no Cloudflare account of yours. The Node.js target needs none either.

## Can I still run `next dev` and `next build`?

Yes — it is your Next.js, and Upwind does not replace it.

- **`next dev`** serves your app as it always has, without the front door: there is no `/__upwind`, no local storage, and `@stayingupwind/sdk` throws when it reads storage, saying that a plain `next dev` is the likely reason. If your app uses no storage, nothing else changes.
- **`next build`**, with `adapterPath` set in `next.config`, writes the same `.arkor/` bundle as `upwind build`, with two exceptions. It publishes no local storage, so a page that reads storage while it prerenders fails. And `upwind build` names Upwind's runtime cache to the adapter through the environment, which a plain `next build` does not.

`upwind dev` and `upwind build` are what the scripts of a new project run. See [The dev server](/docs/develop/dev-server) and [Build output](/docs/concepts/build-output).

## Why is there no start script?

Because the default deployment has nothing to start. `upwind build` writes `.arkor/` for Cloudflare Workers: Functions that run behind an edge, on demand. There is no long-running server process of yours, so a project made by `create-upwind` has `dev`, `build` and `preview` scripts, and no `start`.

What you can do instead:

| You want                               | Do this                                                                                                   |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| To run the built app locally           | `pnpm preview` — `upwind preview` serves `.arkor/` as a deployment serves it. New projects get the script |
| To serve the app from a Node.js server | Build with `upwind build --target=node`, and add `"start": "upwind start"` to your scripts                |
| To deploy it                           | `upwind deploy` to your Cloudflare account, or hand `.arkor/` to a host that serves the bundle            |

`next start` still works as it always does: it serves `.next/` with Next.js's own server, not the bundle Upwind built. See [Preview](/docs/deploy/preview) and [Node.js](/docs/deploy/node).

## Is Upwind ready for production?

Upwind is **before 1.0**, and says so. The deployment bundle carries a version of its own and is expected to change shape before it settles, and no release keeps a compatibility layer for the minor version before it. A release can break what the one before wrote.

What that means for you: pin your Upwind version, upgrade every Upwind package together and on purpose, read the release notes, and rebuild after upgrading. What it does not mean: the adapter's patches are checked against every Next.js release in the supported range every day, and known gaps are documented in [What Upwind serves](/docs/concepts/nextjs-support). If you need 1.0 guarantees — a stable bundle format, a deprecation period — wait for them. See [Release status](/docs/resources/release-status).

## Which Next.js versions does it support?

The peer range of `upwind`, `@stayingupwind/adapter` and `@stayingupwind/auth` is **Next.js 16.2 and later 16.x** — `>=16.2.0 <17`. 16.2 is where Next.js's Adapter API became stable.

- **16.2 to 16.5 build.** A project made by `create-upwind` asks for `^16.5.3`. A project still on Upwind 0.4.0 cannot build 16.5 — see [Upgrading from 0.4.0](/docs/resources/release-status#upgrading-from-040).
- **16.2** works, with one thing missing: it does not classify its prerenders, so the build turns `/_next/static/immutable/*` off and says so.
- **16.3** is the first with agent rules in `AGENTS.md`, and with client instrumentation for hosts.
- **Upwind warns** when your Next.js is older than the newest security release it knows of: 16.5.2 in 0.8.0. The warning does not stop anything.

Where the Adapter API is not enough, the adapter patches Next.js's output, and every patch is checked against each Next.js release in the range daily. See [Next.js support](/docs/concepts/nextjs-support).

## Does it support the Pages Router?

Yes. Both routers are built the same way: `getStaticProps`, `getServerSideProps`, API routes, and the `_next/data` outputs the client-side router asks for. The App Router features — Server Components, streaming, Server Actions, Partial Prerendering, Cache Components — are supported too. See [Next.js support](/docs/concepts/nextjs-support).

## Do my pages have to import anything from Upwind?

No. Your pages, layouts and Route Handlers import nothing from Upwind. The adapter is named once in `next.config`, and the scripts run `upwind`. The only Upwind code in your app is what you choose to use: `@stayingupwind/sdk` to reach storage, and `@stayingupwind/auth` for sign-in. That is also why [removing Upwind](/docs/get-started/existing-app#remove-upwind) is one diff.

## Can I use npm, Yarn or Bun instead of pnpm?

Yes. `create-upwind` uses the package manager you ran it with — `npm create upwind`, `yarn create upwind`, `bun create upwind` — or the one you ask for with `--use-npm`, `--use-pnpm`, `--use-yarn` or `--use-bun`. It falls back to npm when it cannot tell. Every command in this documentation shows all four.

One difference: with Yarn Plug'n'Play, packages stay zipped, so `create-upwind` cannot ask the installed Next.js to write `AGENTS.md`, and keeps its own copy. It says so, and the file is still complete.

That is about installing packages. Running Upwind itself on Bun is [experimental](/docs/resources/common-questions#does-it-work-with-bun).

## Does it work with webpack?

`upwind dev` uses Turbopack, Next.js 16's default, and refuses `--webpack`. The build supports Turbopack, webpack for a static export, and experimental webpack builds of server-rendered pages on Workers. See [Add Upwind to an existing app](/docs/get-started/existing-app#webpack).

## Who can read `/__upwind`?

`/__upwind` is the dev server's front door. It reports the versions, the address, the project's directory on disk, and whether Next.js is ready. It follows four rules:

- **`GET` and `HEAD` only.**
- **Never an `access-control-allow-origin` header**, so a page on another origin can send it a request but cannot read the answer.
- **`cache-control: no-store`**, so nothing keeps a copy.
- **It answers only when every host name the request carries** — `Host` and each `X-Forwarded-Host` — is an IP address, `localhost`, a `*.localhost` name, or the name you passed to `--hostname`. A page on a DNS-rebinding domain cannot pass as same-origin and read where your project is on disk.

Who can reach the port is the other half. **`upwind dev` listens on `127.0.0.1` by default**, so only your machine can. Pass `--hostname` to listen elsewhere, and anyone on your network who can reach the port can read `/__upwind`, `projectDir` included. See [The front door](/docs/concepts/front-door).

## Why does a new project have `AGENTS.md`?

It is Next.js's own file, word for word: a block that tells a coding agent this Next.js is newer than the one it was trained on, and to read the documentation in `node_modules/next/dist/docs/` before writing code. `create-upwind` writes it the way `create-next-app` does, and `upwind dev` has your own Next.js keep it current the way `next dev` would.

`--no-agents-md` leaves it out of the new project, but `upwind dev` writes it anyway, as `next dev` would: on every run from Next.js 16.5, and before that when a coding agent runs it. The switches that last are Next.js's own, in `next.config`: `agentRules: false`, and on Next.js 16.5 `experimental.agentUpgrade: false`. Both `upwind dev` and `next dev` obey them. See [Coding agents](/docs/get-started/agents) for what each Next.js version does.

## Where is my local data, and how do I reset it?

In `.upwind/` at the project root:

| Path                  | What it holds                                                                          |
| --------------------- | -------------------------------------------------------------------------------------- |
| `.upwind/d1/`         | The local D1 database                                                                  |
| `.upwind/kv/`         | The local KV namespace                                                                 |
| `.upwind/r2/`         | The local R2 bucket                                                                    |
| `.upwind/owners/`     | Which process holds the storage now — one at a time                                    |
| `.upwind/auth/secret` | The development signing secret of `@stayingupwind/auth`, so sessions survive a restart |

It is your machine's own copy, separate from any deployment's storage, and a project made by `create-upwind` lists it in `.gitignore`. To start over with empty storage, stop the dev server and delete `.upwind/`; the next `upwind dev` creates it again.

:::caution
Deleting `.upwind/` deletes your local data, and nothing brings it back. To clear a stale lock after a crash, delete only `.upwind/owners/`.
:::

See [Storage](/docs/storage/overview).

## What is in `.arkor/`, and do I commit it?

`.arkor/` is the whole deployment: `bundle.json`, which describes the build; every prerendered page and static file as a blob named by its hash; and the Functions that serve the rest — `app`, plus `middleware` when the project has a `proxy.ts` or `middleware.ts`. A build writes it from scratch every time.

Do not commit it. A project made by `create-upwind` lists it in `.gitignore`. It is the artifact your CI builds and your host deploys, so keep it as a CI artifact if you want to inspect or keep a build. See [Build output](/docs/concepts/build-output).

## Why does `upwind dev` run two processes?

The process you start is a supervisor; it starts the dev server as a child. When the server must restart — `next.config` or another watched file changed, or you pressed "restart" in Next.js's dev overlay — the child exits and the supervisor starts a fresh one. A restart has to be a new process, because Node.js cannot unload the modules a running Next.js has loaded. `next dev` is two processes for the same reason.

Ctrl-C, or `SIGINT` or `SIGTERM` to the process you started, stops both.

## Why does `next.config` use `createRequire` instead of the package name?

Next.js resolves `adapterPath` from its own location, not your project's. With a strict `node_modules` — pnpm's default — a bare `'@stayingupwind/adapter'` is looked for beside Next.js, where it is not. Resolving it from `next.config` names the copy your project installed. See [Add Upwind to an existing app](/docs/get-started/existing-app#why-createrequire-and-not-the-package-name).

## Can I deploy the same app to Vercel?

Yes. On Vercel, `upwind build` names no adapter and lets Vercel's own build run. Your `next.config` must do the same, by leaving `adapterPath` out when `VERCEL` is set, because an adapter named in `next.config` takes the build over. This website deploys to both from one commit. See [Deploy on Vercel](/docs/deploy/vercel).

## Does it work in a monorepo?

Yes. Run `upwind dev` and `upwind build` from the app's directory, or pass it: `upwind dev apps/web`. Next.js and the adapter are resolved from the app's directory, so install them where the app can resolve them. See [Monorepos and pnpm](/docs/get-started/existing-app#monorepos-and-pnpm).

## Does it work on Windows?

A build needs Upwind 0.8.0 or later: with 0.7.0 it fails. 0.8.0 fixes the faults reported so far, and has had little testing on Windows. See [Common questions](/docs/resources/common-questions#does-it-work-on-windows).

`create-upwind` handles Windows: it starts package managers through the shell there, quotes paths for it, and prints PowerShell's `Set-Location -LiteralPath` in the next steps. The repository's checks run on Linux. Only the tests of the Node.js target's HTTP server also run on Windows, and none builds an app there.

## How do I upgrade Upwind?

Upgrade every Upwind package in the project at once, to the same version — `upwind`, `@stayingupwind/adapter`, and `@stayingupwind/sdk` and `@stayingupwind/auth` if you use them — then build again:

::pm{type="install" pkg="upwind@latest @stayingupwind/adapter@latest" dev}

The packages share one version and talk to each other in formats that change between releases. A project with mixed versions fails in ways no single message can name. See [Versioning](/docs/resources/release-status#versioning).

## How do I remove Upwind?

Take `adapterPath` out of `next.config`, put the scripts back to `next dev` and `next build`, and uninstall the packages. If your code imports `@stayingupwind/sdk` or `@stayingupwind/auth`, replace those first. See [Remove Upwind](/docs/get-started/existing-app#remove-upwind).

## Does Upwind collect data about how I use it?

Yes: the `upwind` and `create-upwind` commands report anonymous usage data, such as which command ran, the names of its options, how long it took, whether it succeeded, and the versions of Node.js, Next.js and Upwind. They never send your code, file names or paths, environment variables, option values or error messages. The first run on a machine that sends anything says so.

`upwind telemetry disable` turns it off on your machine. `UPWIND_TELEMETRY_DISABLED=1` or `DO_NOT_TRACK=1` turns it off wherever it is set, such as a CI job. [What is collected](https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md) lists it all, and [Environment variables](/docs/reference/environment-variables#telemetry) has every setting.

## What does it cost?

Upwind is open source, under your choice of the MIT License or the Apache License 2.0, and costs nothing. What you pay for is where it runs: your Cloudflare account's usage, your own server, or a host's pricing.

- **Installing, building and previewing** need no account, and cost nothing.
- **`upwind deploy` to your own Cloudflare account** is written for Workers Paid, with R2 turned on for the account: a deploy keeps its files in an R2 bucket. On 2026-12-25 Cloudflare's [pricing](https://developers.cloudflare.com/workers/platform/pricing/) gave the plan a minimum charge of 5 US dollars a month for an account, with usage on top. It is not tested on the Free plan. See [what a deploy needs](/docs/deploy/cloudflare#before-you-begin).
- **The [Node.js target](/docs/deploy/node)** needs no Cloudflare account: you pay for the server it runs on.

[Does Upwind need Cloudflare Workers Paid?](/docs/resources/common-questions#does-upwind-need-cloudflare-workers-paid) has the longer answer.

## Can I connect my existing KV namespace, R2 bucket or D1 database?

The standard `upwind deploy` cannot bind a store that was made outside this Upwind project. On first use, `deploy.storage` makes a new, empty store. Later deployments of the same project with the same configuration reuse it. Upwind does not copy existing data.

This is about one case: a store made by another setup, bound directly by the standard CLI. It does not mean an app with KV, R2 or D1 cannot use Upwind.

| Your case                                                                         | What happens                                                                                                                                         |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| A D1 database run under OpenNext, kept under the same database ID                 | `deploy.storage` takes a binding name and a kind. It has no setting that names an existing ID.                                                       |
| A new project with `storage: { DB: 'd1' }`                                        | An empty D1 database is made for the app. Nothing is copied from the old one: plan how the data moves, or how the app reaches it, before you switch. |
| The same Upwind project, deployed again with the same configuration               | The stores that project made are reused. Rolling back code does not roll back data.                                                                  |
| A KV namespace, R2 bucket or D1 database of the same name, made by something else | The deploy stops where it cannot tell the store is this project's own. Giving a store the same name does not bring it in.                            |
| An existing Hyperdrive configuration, or a service binding to another Worker      | Use `deploy.bindings`. Reaching a store through an API of your own is a different setup again: check each one.                                       |

See [what a deploy makes on your account](/docs/deploy/cloudflare) and [Move from OpenNext](/docs/get-started/from-opennext).

## When should I hold off on migrating?

Wait if any of these holds:

- **You need to stay on Next.js 15, 16.0 or 16.1.** Upwind takes Next.js 16.2 or a later 16.x. See [Next.js support](/docs/concepts/nextjs-support).
- **Your host must read older deployment bundles after an upgrade.** Before 1.0 the bundle format can change between minor releases. See [release status](/docs/resources/release-status).
- **Your app must connect directly to a KV namespace, R2 bucket or D1 database created outside this Upwind project.** Check [the storage limits above](#can-i-connect-my-existing-kv-namespace-r2-bucket-or-d1-database) before switching.

You can keep your current host while you evaluate: the [read-only check](/docs/get-started/existing-app) changes nothing in your app.

## Who makes Upwind?

Arkor and contributors, in the open at [github.com/arkorlab/upwind](https://github.com/arkorlab/upwind). [Arkor](https://www.arkor.dev/) is also one host that serves Upwind bundles, but Upwind does not depend on it: the bundle format and the protocol between an edge and a Function are documented in [`@stayingupwind/core`](/docs/reference/protocol), so any host can serve them.

## Where do I report a bug or ask a question?

[Open an issue](https://github.com/arkorlab/upwind/issues/new) on GitHub, with your Upwind and Next.js versions and the complete output. A build Upwind has never seen is the most useful report there is. Report security issues privately, as [`SECURITY.md`](https://github.com/arkorlab/upwind/blob/main/SECURITY.md) describes. Before you open one, [Troubleshooting](/docs/resources/troubleshooting) may already have the message you see.

## Related

::::cards
:::card{title="What is Upwind" href="/docs/get-started/what-is-upwind"}
What it does, who it is for, and when it is not a fit.
:::

:::card{title="Troubleshooting" href="/docs/resources/troubleshooting"}
Every message, its cause and its fix.
:::

:::card{title="Release status" href="/docs/resources/release-status"}
What is in the current release, and what changed from 0.4.0.
:::

:::card{title="Contributing" href="/docs/resources/contributing"}
Report a problem, or send a change.
:::
::::
