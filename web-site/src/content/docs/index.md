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

## Why Upwind

::::cards
:::card{title="Held to Next.js’s own tests" href="/docs/resources/comparison#nextjss-own-tests"}
Of the 4,778 deployment test cases that `next start` passes, Upwind fails 20, OpenNext 948 and vinext 1,109, each in its local preview. We develop Upwind against them.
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
`upwind preview --check` asks the whole build on your machine. `upwind deploy` switches over once the new deployment answers, and `upwind rollback` goes back.
:::

:::card{title="Storage with nothing to configure" href="/docs/storage/overview"}
A D1 database, a KV namespace and an R2 bucket, run locally on the runtime a deployment uses, read with `import db from '@stayingupwind/sdk/db'`.
:::
::::

## How it fits together

::diagram{name="architecture" alt="upwind build runs your next build with the adapter, which writes the .arkor/ bundle; a host's edge then serves static files and prerendered shells from storage, and sends middleware and rendering to the Functions."}

Upwind sits in three places, and nowhere else:

- **In development**, a front door on the same port as `next dev` answers Upwind's own `/__upwind` paths and hands every other request to your Next.js dev server. [The dev server](/docs/develop/dev-server)
- **At build time**, the adapter runs inside your `next build` and writes the bundle. It calls no service and needs no account. [How it works](/docs/concepts/how-it-works)
- **At request time**, an edge serves files and prerendered shells from storage, and sends what has to run to the Functions built from `@stayingupwind/runtime`. [Requests](/docs/concepts/requests)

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
