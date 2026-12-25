---
title: Upwind
sidebar: Overview
description: Deploy the Next.js app you already have — built by your own `next build`, served on Cloudflare or Node.js, with no fork and no rewrite.
---

Upwind is the open-source adapter that plugs into Next.js's official Adapter API, and the runtime that serves what it builds. Your `next build` writes one deployment bundle, `.arkor/`, and that bundle runs on Cloudflare Workers, on a plain Node.js server, or on any host that implements its published schema. Your app stays plain Next.js: nothing in your pages imports Upwind.

:::prompt{title="Check what would change in your app" description="Paste into a coding agent working in your app. It runs the read-only diagnosis and stops: it edits nothing and needs no Cloudflare account."}
Check what would change if my existing Next.js app ran on Cloudflare Workers with Upwind, an open-source Next.js adapter (https://github.com/arkorlab/upwind). Diagnose only.

Work on my own app, not on a clone of Upwind's repository. If this workspace has more than one Next.js app, ask me which one.

1. Read https://www.stayingupwind.com/SKILL.md and do its step 1, the read-only diagnosis (`upwind migrate --dry-run --json`), on the app, with the command given there: it starts from an empty directory, not from the app's. It writes nothing to the app, installs nothing into it and runs none of its code.
2. From that output, not from memory, tell me: the Next.js and Node.js versions it found and whether Upwind supports them, what it would change in each file, and every step it leaves to me.

Do not edit a file, upgrade Next.js, sign in anywhere or deploy. Say what you could not check, and do not call the app ready because one command succeeded.

Then offer to try it in a disposable copy of the app, as steps 2 to 4 of SKILL.md say. Wait for my answer before you do.
:::

:::actions
::button[Add Upwind to an existing app]{href="/docs/get-started/existing-app" variant="primary"}
::button[Create a new app]{href="/docs/get-started/quick-start"}
:::

::pm{type="create" pkg="upwind" args="my-app"}

**Evaluating Upwind for a client?** [Review a client project](/docs/get-started/client-projects) has a read-only prompt for your agent and a one-page memo to take to the client.

**Check a build before you deploy.** Run `upwind build`, then `upwind preview --check`. It serves the build locally the way a deployment serves it, asks every prerendered route, every file of the build and every app Function, plus any paths in `deploy.checks`, and exits 1 if anything did not answer as deployed. It checks that routes and files respond; it does not check page content, cache invalidation across isolates, or your data in bindings. → [Preview a build](/docs/deploy/preview)

Don't want to run it yourself? [Try managed Arkor hosting on your own arkor.app URL →](https://www.arkor.dev/hosting)

:::prompt{title="Set up Upwind in this project" description="Paste into Claude Code, Codex, Cursor or any coding agent. It adds Upwind to the Next.js app in your working directory, or creates one if there is none."}
Set up Upwind (https://www.stayingupwind.com/docs) for the Next.js app in this directory.

1. Check the project first: it must be a Next.js app on Next.js 16.2 or a later 16.x, and Node.js must be 24.10 or later. `npm view upwind peerDependencies.next` prints the range the published version takes; say so if the installed Next.js is newer than the newest release at the time that version was published, rather than calling it supported. If there is no Next.js app here, create one with `pnpm create upwind <name>` (or `npm create upwind@latest`, `yarn create upwind`, `bun create upwind`) and stop there: it comes set up.
2. Install the CLI and the adapter as dev dependencies with the package manager this project already uses: `upwind` and `@stayingupwind/adapter`.
3. Change the `build` script to `upwind build` and the `dev` script to `upwind dev`. Leave every other script alone.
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

:::card{title="Deploy to your own Cloudflare account" href="/docs/deploy/cloudflare"}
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
