---
title: Upwind
sidebar: Overview
description: Deploy the Next.js app you already have — built by your own `next build`, served on Cloudflare or Node.js, with no fork and no rewrite.
---

Upwind is the open-source adapter that plugs into Next.js's official Adapter API, and the runtime that serves what it builds. Your `next build` writes one deployment bundle, `.arkor/`, and that bundle runs on Cloudflare Workers, on a plain Node.js server (from the next release), or on any host that implements its published schema. Your app stays plain Next.js: nothing in your pages imports Upwind.

::pm{type="create" pkg="upwind" args="my-app"}

:::actions
::button[Create your first app]{href="/docs/get-started/quick-start" variant="primary"}
::button[Add Upwind to an existing app]{href="/docs/get-started/existing-app"}
:::

:::prompt{title="Set up Upwind in this project" description="Paste into Claude Code, Codex, Cursor or any coding agent. It adds Upwind to the Next.js app in your working directory, or creates one if there is none."}
Set up Upwind (https://www.stayingupwind.com/docs) for the Next.js app in this directory.

1. Check the project first: it must be a Next.js app on Next.js 16.2, 16.3 or 16.4, and Node.js must be 24 or later. If the app is on Next.js 16.5, stop and tell me: the current release of Upwind, 0.4.0, cannot build 16.5. If there is no Next.js app here, create one with `pnpm create upwind <name>` (or `npm create upwind@latest`, `yarn create upwind`, `bun create upwind`), pin its `next` to exactly `16.4.5` (`"next": "16.4.5"` in package.json, with no `^`), change its `dev` script as in step 3, and stop there.
2. Install the CLI and the adapter as dev dependencies with the package manager this project already uses: `upwind` and `@stayingupwind/adapter`.
3. Change the `build` script to `upwind build`, and the `dev` script to `node --import @stayingupwind/adapter node_modules/upwind/dist/cli.js dev` — that is `upwind dev`, with the adapter loaded first, which 0.4.0 needs to start. If the installed `upwind` is newer than 0.4.0, use plain `upwind dev` instead. Leave every other script alone.
4. In `next.config.ts`, set `adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter')` (import `createRequire` from `node:module`). If the app also deploys to Vercel, set it only when `process.env.VERCEL` is unset.
5. Add `.arkor/` and `.upwind/` to `.gitignore`.
6. Run the dev script and confirm that `http://localhost:3000/__upwind/health` answers 200, then run the build script and confirm it writes `.arkor/bundle.json`.

Do not change any page, route or component: Upwind needs none of them changed. Report what you changed and anything the build printed as a warning.
:::

## What Upwind gives you

::::cards
:::card{title="Your Next.js, unchanged" href="/docs/get-started/what-is-upwind"}
No fork and no wrapper API. `upwind dev` runs your own Next.js dev server, and `upwind build` runs your own `next build` with the adapter plugged in.
:::

:::card{title="One build, one artifact" href="/docs/concepts/build-output"}
A build writes `.arkor/`: a versioned `bundle.json`, every static file and prerender as a blob named by its content, and the Functions that run your code.
:::

:::card{title="Storage with nothing to configure" href="/docs/storage/overview"}
A D1 database, a KV namespace and an R2 bucket, run locally on the runtime a deployment uses, read with `import db from '@stayingupwind/sdk/db'`.
:::

:::card{title="Deploy to your own Cloudflare account" href="/docs/deploy/cloudflare" badge="Next release"}
`upwind deploy` uploads the bundle, puts the edge in front and the runtime cache behind, and switches over once the new deployment answers.
:::
::::

## How it fits together

::diagram{name="architecture" alt="upwind build runs your next build with the adapter, which writes the .arkor/ bundle; a host's edge then serves static files and prerendered shells from storage, and sends middleware and rendering to the Functions."}

Upwind sits in three places, and nowhere else:

- **In development**, a front door on the same port as `next dev` answers Upwind's own `/__upwind` paths and hands every other request to your Next.js dev server. [The dev server](/docs/develop/dev-server)
- **At build time**, the adapter runs inside your `next build` and writes the bundle. It calls no service and needs no account. [How it works](/docs/concepts/how-it-works)
- **At request time**, an edge serves files and prerendered shells from storage, and sends what has to run to the Functions built from `@stayingupwind/runtime`. [Requests](/docs/concepts/requests)

## Where to go next

::::cards
:::card{title="Quick start" href="/docs/get-started/quick-start"}
Create an app, run it, and build its deployment bundle — in about two minutes.
:::

:::card{title="Use Upwind with a coding agent" href="/docs/get-started/agents"}
Every page has a Markdown copy, there is an `llms.txt`, and every task has a prompt to paste.
:::

:::card{title="What Upwind serves" href="/docs/concepts/nextjs-support"}
App Router, Pages Router, PPR, `"use cache"`, Server Actions, `next/image`, `proxy.ts` — and the short list of what it does not.
:::

:::card{title="CLI reference" href="/docs/reference/cli"}
Every command and every flag of `upwind`, and which of them are in the release you can install today.
:::
::::

:::note[Upwind is before 1.0]
The deployment bundle carries a version of its own, and its shape is expected to change before it settles. No release keeps a compatibility layer for the previous minor version. The most useful thing you can send is a build Upwind has never seen: [open an issue](https://github.com/arkorlab/upwind/issues/new) about what your app does that Upwind does not serve yet.
:::
