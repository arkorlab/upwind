---
title: Upwind
sidebar: Overview
description: Run the Next.js app you already have on Cloudflare Workers or Node.js — built by your own `next build`, with no fork and no rewrite.
---

Upwind is the open-source Next.js adapter. It takes what your own `next build` writes, through Next.js's official Adapter API, and builds it for Cloudflare Workers or for a Node.js server.

:::actions
::button[Add Upwind to an existing app]{href="/docs/get-started/existing-app" variant="primary"}
::button[Create a new app]{href="/docs/get-started/quick-start"}
:::

Already know `next dev`? That's the dev server `upwind dev` starts. Upwind adds local storage and a [status page at `/__upwind`](/docs/develop/dev-server#how-to-tell-upwind-is-running). [See what each command changes](/docs/get-started/what-is-upwind#what-changes-day-to-day).

## Why Upwind

::::cards
:::card{title="Tested against Next.js every night" href="/docs/concepts/nextjs-support#held-to-nextjss-own-tests"}
We run Next.js's deployment tests on the Workers runtime and on Node.js. See the results for each target and which cases we leave out.
:::

:::card{title="Your own Next.js, unchanged" href="/docs/get-started/what-is-upwind"}
No fork, no wrapper API and no reimplementation. `upwind dev` runs your Next.js dev server, `upwind build` runs your `next build`, and your pages import nothing from Upwind.
:::

:::card{title="Cache Components on Workers" href="/docs/deploy/cache-components"}
The prerendered shell comes from storage at once, the rest streams after it, and `revalidateTag` replaces what `"use cache"` holds.
:::

:::card{title="From $5 a month" href="/docs/resources/comparison#from-vercel-to-cloudflare"}
That is Cloudflare's Workers Paid, for your whole account and with no charge for data transfer, on a network in more than 330 cities.
:::

:::card{title="Checked before it is live" href="/docs/deploy/preview"}
`upwind preview --check` tests the build on your machine. When updating a live app, `upwind deploy` checks the new version before switching traffic.
:::

:::card{title="Storage with nothing to configure" href="/docs/storage/overview"}
A D1 database, a KV namespace and an R2 bucket, run locally on the runtime a deployment uses, read with `import db from '@stayingupwind/sdk/db'`.
:::
::::

## How it fits together

::diagram{name="architecture" alt="upwind build runs your next build with the adapter, which writes the .arkor/ bundle; a host's edge then serves static files and prerendered shells from storage, and sends middleware and rendering to the Functions."}

- [`upwind dev`](/docs/develop/dev-server) starts local storage and reports its status at `/__upwind`. Next.js still renders your pages and serves the files under `/_next`.
- [`upwind build`](/docs/concepts/how-it-works) runs your own `next build`. The adapter writes the deployment bundle to `.arkor/`.
- [`upwind preview`](/docs/deploy/preview) serves that bundle on the Workers runtime on your machine. The edge serves static files and sends [middleware and rendering](/docs/concepts/requests) to the Functions. You can try all three commands without a Cloudflare account.

The build is one directory, `.arkor/`: a versioned `bundle.json`, every static file and prerender under a name made from its content, and the Functions that run your code. `upwind deploy` puts it on Cloudflare Workers, [`upwind build --target=node`](/docs/deploy/node) makes a Node.js server, and a host that implements the bundle's published schema can serve it too. One of them is [Arkor](https://www.arkor.dev/hosting), which hosts it for you.

## Where to go next

::::cards
:::card{title="Quick start" href="/docs/get-started/quick-start"}
Create an app, run it, and build its deployment bundle — in about two minutes.
:::

:::card{title="Use Upwind with a coding agent" href="/docs/get-started/agents"}
Every page has a Markdown copy, there is an `llms.txt`, and every task has a prompt to paste.
:::

:::card{title="Move from OpenNext" href="/docs/get-started/from-opennext"}
What replaces each binding and each `getCloudflareContext()` call, while the deployment you have stays as it is.
:::

:::card{title="Deploy to your own Cloudflare account" href="/docs/deploy/cloudflare"}
One command uploads the build, with the edge in front and the runtime cache behind.
:::

:::card{title="What Upwind serves" href="/docs/concepts/nextjs-support"}
App Router, Pages Router, PPR, `"use cache"`, Server Actions, `next/image`, `proxy.ts`, and everything else of Next.js.
:::

:::card{title="Review a client project" href="/docs/get-started/client-projects"}
A read-only prompt for your agent, and a one-page memo to take to the client.
:::
::::
