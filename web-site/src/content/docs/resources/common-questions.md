---
title: Common questions
description: How Upwind differs from OpenNext and vinext, what a deployment adapter is, trying Workers without leaving Vercel, Workers Paid, how to check an app after moving it, whether invalidations reach other isolates, Windows, Bun, and apps too large for one Worker.
---

Answers to questions people have asked since Upwind was published. For the questions people ask first — accounts, `next dev` and `next build`, the missing start script, local data, versions — see the [FAQ](/docs/resources/faq).

## How is Upwind different from OpenNext and vinext?

Upwind runs your own `next build` and gets its output directly from Next.js, through the Adapter API. OpenNext runs your `next build` too, then converts its standalone output into a Worker. vinext does not run `next build`: it reimplements the Next.js API on Vite. In Next.js's own deployment tests, Upwind had no failures, OpenNext 1,109 and vinext 1,147. [Upwind, OpenNext and vinext compared](/docs/resources/comparison) has those results, the versions each takes, and how to choose.

## What is a Next.js deployment adapter?

A module that Next.js loads during `next build`, to turn the build's output into what a platform can serve. Next.js 16.2 made the [Adapter API](https://nextjs.org/docs/app/api-reference/adapters) stable, and anyone can write an adapter with it. Upwind's is `@stayingupwind/adapter`: it writes a bundle for Cloudflare Workers, or a Node.js server.

Next.js also keeps a list of [verified adapters](https://nextjs.org/docs/app/getting-started/deploying#verified-adapters), which run its full test suite and live in its GitHub organization. Upwind is not on that list.

## Can I try Cloudflare Workers without leaving Vercel?

Yes. Nothing about trying Upwind touches your Vercel project. Start with `npx upwind@latest migrate --dry-run`, which changes no file in your app. Then add Upwind on a branch, and run `upwind build` and `upwind preview` to serve your app locally in the Workers runtime, with no Cloudflare account.

One repository can also keep deploying to both. Name the adapter in `next.config` only when `VERCEL` is not set, as [Deploy on Vercel](/docs/deploy/vercel#make-nextconfig-conditional) shows. If you name it unconditionally, Vercel's build writes an Upwind bundle instead of a Vercel deployment.

## Does Upwind need Cloudflare Workers Paid?

To deploy to your own account with `upwind deploy`, yes: it is written for Workers Paid's limits, and a deployment is several Workers. To build and preview, no: that needs no account at all. The [Node.js target](/docs/deploy/node) needs none either. Upwind itself is free and open source. Workers Paid [starts at $5 a month](https://developers.cloudflare.com/workers/platform/pricing/) for the whole account, with no charge for data transfer.

## Why does my build pass, but the app fail on Workers?

Because `next build` runs on Node.js, and Workers is a different runtime. There is no disk to read at request time, `node:vm` cannot evaluate code, and native addons do not load. A page that is prerendered never shows this in the build, since it was rendered on Node.js.

Upwind looks for these while it builds, and fails the build with the reason: see [If the build fails](/docs/get-started/existing-app#if-the-build-fails). It cannot see everything your code does at request time, so run `upwind preview --check` as well, and open the routes that read files, use native packages or call other services. [Troubleshooting](/docs/resources/troubleshooting) lists the messages.

## How do I check that my app still works after moving?

Run `upwind build`, then `upwind preview --check`. It starts the built stack locally, asks every prerendered route, every file of the build and every app Function, plus the paths in `deploy.checks`, prints what failed, and exits 1 if anything did not answer as deployed. A local preview has empty storage and no Cloudflare edge in front, so check cached routes, routes behind middleware and anything that reads storage on a real deployment as well. Some builds cannot be previewed yet, such as builds that use the Workflow SDK or have Durable Objects of their own; see the [Preview page](/docs/deploy/preview#troubleshooting).

## Do invalidations reach other isolates?

Other isolates learn of an invalidation through their reads of the tags. Busy isolates learn of one within a few seconds. An isolate that has had no requests since learns of it only from its next request, which may itself get the old page, even minutes later. If a client needs to see its own write immediately, take it from the response of the Server Action that made the write. See [Caching](/docs/concepts/caching#tags-and-invalidation).

## Does it work on Windows?

Yes, from Upwind 0.8.0. On 2026-12-25 we ran Upwind 0.9.0 on [Windows](https://github.com/arkorlab/upwind/actions/runs/51794038648): a new app from `create-upwind` and the [Cache Components example](/docs/deploy/cache-components) both built, and passed every check of `upwind preview --check`.

Upwind 0.7.0 and older do not build there. 0.8.0 fixed two faults: a build refused with "a use of node:vm survived bundling" (issue [#784](https://github.com/arkorlab/upwind/issues/784)), and one that then stopped at `pathname: Invalid string: must start with "/"` (PR [#796](https://github.com/arkorlab/upwind/pull/796)).

If a build fails on Windows, [open an issue](https://github.com/arkorlab/upwind/issues/new).

## Does it work with Bun?

Bun works as a [package manager](/docs/resources/faq#can-i-use-npm-yarn-or-bun-instead-of-pnpm) (`bun create upwind`).

Running Upwind itself on Bun instead of Node.js is experimental, from 0.7.0. Put `bun --bun` before the command:

```sh
bun --bun upwind dev
bun --bun upwind build
bun --bun upwind build --target=node   # then: bun --bun upwind start
```

- **What was tested.** Development and builds were tested with Bun 1.4.5.
- **Local storage in a build.** The adapter renders pages in one worker, whatever `experimental.cpus` says. A custom adapter that turns on worker threads has to set `experimental.cpus` to `1` and `experimental.memoryBasedWorkersCount` to `false` itself; the build stops and says so otherwise.
- **The Node.js target.** Use Node.js to build an app whose dependencies are raw TypeScript that needs Node.js's strip-only syntax check.

A deployment on Cloudflare runs on the Workers runtime either way, so this changes only the machine that develops and builds. The [CLI's README](https://github.com/arkorlab/upwind/blob/main/packages/upwind/README.md#experimental-bun-builds) has the details.

## What happens if my app is too large for one Worker?

Cloudflare limits the size of a Worker. The default `upwind build` / `upwind deploy` does not split routes by size. Splitting by size happens only on a host that can route between Functions and sets size budgets in its adapter:

```js title="host-adapter.mjs"
import { createAdapter } from '@stayingupwind/adapter';

export default createAdapter({
  functions: { split: { maxMiB: 24, maxCodeMiB: 16 } },
});
```

See [Large applications](/docs/develop/large-apps#what-the-host-sets).

## Can I keep my Hyperdrive connection and service bindings?

Yes. Name an existing Hyperdrive configuration, or a service binding to another Worker, in `deploy.bindings`. Existing KV namespaces, R2 buckets and D1 databases follow different rules: see [Can I connect my existing KV namespace, R2 bucket or D1 database?](/docs/resources/faq#can-i-connect-my-existing-kv-namespace-r2-bucket-or-d1-database) before you switch. [Resources already on your account](/docs/deploy/cloudflare#resources-already-on-your-account) lists what can be bound.

## What about Hono, or other code that runs in front of Next.js?

Do not assume that a Worker entry of your own carries over: Upwind builds the Worker from your Next.js app. Sort what that code does into what can run in a Route Handler or in `proxy.ts`, and what needs a Worker of its own on its own paths. Test streaming responses and large uploads in [the preview](/docs/deploy/preview) before you switch.

## Can I deploy my own Durable Object classes?

:badge[Next release]{tone="next"} Yes: `upwind deploy` puts each class in a Worker of its own on your account, and every deployment shares its data. See [Deploy with `upwind deploy`](/docs/storage/durable-objects#deploy-with-upwind-deploy).

Up to 0.9.0, no: for classes your app defines, the deploy stops and says so. A namespace that another Worker owns can be bound with `deploy.bindings`. See [the Cloudflare guide](/docs/deploy/cloudflare).

## Does `next/image` optimize images out of the box?

Not by default: `upwind deploy` serves the original image. Set `deploy.images` to `true` to transform images through Cloudflare Images, and check what your Images plan includes. See [the deploy settings](/docs/deploy/cloudflare).

## Do I need Arkor Hosting, and can I run several Node.js servers?

You do not need Arkor Hosting: deploy to your own Cloudflare account, or run the [Node.js build](/docs/deploy/node) on a server or container you choose. This site is one example, built with Upwind and served by Arkor.

With several Node.js servers behind a load balancer, each keeps its own cache, and a tag invalidated on one is not invalidated on the others. Check that first if your app needs an update to show everywhere at once.

## Related

::::cards
:::card{title="FAQ" href="/docs/resources/faq"}
Short answers to the questions people ask first.
:::

:::card{title="Preview a build" href="/docs/deploy/preview"}
Serve `.arkor/` the way a deployment serves it, and check it with `upwind preview --check`.
:::

:::card{title="Caching" href="/docs/concepts/caching"}
Where the cache is kept, and how an invalidation reaches each isolate.
:::

:::card{title="Large applications" href="/docs/develop/large-apps"}
What happens when an app outgrows one Function.
:::
::::
