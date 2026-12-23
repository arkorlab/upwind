---
title: Common questions
description: How Upwind differs from OpenNext and vinext, how to check a migration, how `next/image` works on Cloudflare Images Free, whether invalidations reach other isolates, Windows, Bun, and apps too large for one Worker.
---

Answers to questions people have asked since Upwind was published. For the questions people ask first — accounts, `next dev` and `next build`, the missing start script, local data, versions — see the [FAQ](/docs/resources/faq).

## How is Upwind different from OpenNext and vinext?

Upwind plugs into Next.js's official Adapter API and writes one deployment bundle, `.arkor/`, from your own `next build`. Your app stays plain Next.js: no fork, and no port to another framework. How we describe the difference from OpenNext: OpenNext packages `.next/standalone` into a Worker; Upwind gets route data directly from Next.js through the official Adapter API. The approaches differ most where caching, middleware and image optimization are involved. We have not published behavior-by-behavior results for those yet. The most reliable check is your own app: build it, [preview it](/docs/deploy/preview), and compare it with where it runs today.

## How do I check that my app still works after moving?

Run `upwind build`, then `upwind preview --check`. It starts the built stack locally, asks every prerendered route, every file of the build and every app Function, plus the paths in `deploy.checks`, prints what failed, and exits 1 if anything did not answer as deployed. A local preview has empty storage and no Cloudflare edge in front, so check cached routes, routes behind middleware and anything that reads storage on a real deployment as well. Some builds cannot be previewed yet, such as builds that use the Workflow SDK or have Durable Objects of their own; see the [Preview page](/docs/deploy/preview#troubleshooting).

## Does `next/image` work on Cloudflare Workers?

Yes. Keep your `<Image>` components and the default Next.js loader. `upwind deploy` serves original images by default. To enable resizing and format conversion, add `images: true` to the `deploy` section of the Upwind config your project already has, and redeploy. Upwind connects the edge Worker to Cloudflare Images for you.

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop', // …and the settings you already have
    images: true,
  },
};
```

Edit the file that is already there (`upwind.config.ts`, `upwind.jsonc` or `upwind.json`) rather than adding one: [only the first of them is read](/docs/deploy/cloudflare#the-deploy-settings), so a second file is either never read or hides everything the first one sets.

### What happens if I hit the Cloudflare Images Free limit?

Suppose you’ve used your 5,000 unique transformations for the month. A 640 px version of a product photo is still in cache. Cloudflare keeps serving that version, but if a shopper’s browser requests a new 1200 px version, Cloudflare rejects the resize with error `9422`. There’s no overage charge on Free.

Upwind then fetches the original photo again. If it passes the same checks, Upwind serves it at its original size. The photo may take longer to load. If the source is gone, the request can still fail.

On Images Paid, Cloudflare charges for transformations beyond the included allowance. See [Cloudflare Images pricing](https://developers.cloudflare.com/images/pricing/).

## Do invalidations reach other isolates?

Other isolates learn of an invalidation through their reads of the tags. Busy isolates learn of one within a few seconds. An isolate that has had no requests since learns of it only from its next request, which may itself get the old page, even minutes later. If a client needs to see its own write immediately, take it from the response of the Server Action that made the write. See [Caching](/docs/concepts/caching#tags-and-invalidation).

## Does it work on Windows?

Not in the npm release: a Windows build with Upwind 0.7.0 is refused with "a use of node:vm survived bundling", because the rewrites of Next.js's own files match no Windows path (issue [#784](https://github.com/arkorlab/upwind/issues/784)). Upwind 0.6.0 stopped earlier, with "noncanonical logical path" (issue [#686](https://github.com/arkorlab/upwind/issues/686)), which 0.7.0 fixed.

:badge[Next release]{tone="next"} On `main`, the faults reported on Windows so far are fixed: the refused Function (PR [#785](https://github.com/arkorlab/upwind/pull/785)), and a build that then stopped at `pathname: Invalid string: must start with "/"`, because Next.js separates the names of static files and prefetch segments with `\` there (PR [#796](https://github.com/arkorlab/upwind/pull/796)). The repository's checks do not build an app on Windows yet, so a build there has been tried on fewer apps than one on macOS or Linux. If yours fails, [open an issue](https://github.com/arkorlab/upwind/issues/new).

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
