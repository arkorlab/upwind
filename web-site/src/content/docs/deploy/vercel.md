---
title: Deploy on Vercel
description: Keep deploying an Upwind project to Vercel — what `upwind build` does when `VERCEL` is set, the one `next.config` change it needs, and which Upwind features a Vercel deployment does not have.
sidebar: Vercel
---

An Upwind project is a Next.js project, so Vercel can deploy it as it deploys any other. Two things make that work: `upwind build` steps aside when it sees it is running on Vercel, and your `next.config` names the adapter only when it is not. This page is for projects that deploy to Vercel — only, or beside Cloudflare from the same repository.

## Before you begin

- **An Upwind project on Vercel**, with Vercel's Next.js framework preset.
- **Know what you use from Upwind.** Upwind's storage, Durable Objects and other Cloudflare features are not on Vercel. See [What a Vercel deployment does not have](#what-a-vercel-deployment-does-not-have) before you rely on one.

## What `upwind build` does on Vercel

Vercel sets the `VERCEL` environment variable in its builds. When `VERCEL` is set to anything non-empty and `NEXT_ADAPTER_PATH` is not set, `upwind build`:

- **names no adapter.** It runs your project's own `next build` with `NEXT_ADAPTER_PATH` set to empty, so a `.env` file cannot name one either.
- **publishes no storage.** Nothing is bound for the build's prerendering to read.
- **still prepares authentication.** A project that signs users in with `@stayingupwind/auth` still gets its route written before Next.js reads `app`, so the application is the same wherever it is built.
- :badge[Next release]{tone="next"} **runs on the Node.js of your Vercel project**, 22 included. 0.9.0 stops there on a Node.js older than 24.10: [set 24.x in `package.json`](/docs/resources/troubleshooting#nodejs-is-too-old).
- **says so**, in one line:

```text nocopy
upwind: VERCEL is set, so this command names no adapter and publishes no storage — what runs is the project’s own `next build`. A `next.config` that names an adapter still names it; `NEXT_ADAPTER_PATH` names one for this build.
```

Why: an adapter named in a build takes the deployment over. On Vercel the deployment is Vercel's — it does not read `.arkor/` — and with an adapter named, `next build` stops writing file traces Vercel's own build relies on. On Next.js 16.3 and 16.4.5, `next-server.js.nft.json` and `next-minimal-server.js.nft.json` are missing from `.next/` when an adapter is named, and present when none is.

## Make `next.config` conditional

**A `next.config` that names an adapter outranks anything the environment says** — including the nothing `upwind build` says on Vercel. `create-upwind` writes an unconditional line:

```ts title="next.config.ts"
const config: NextConfig = {
  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
};
```

On Vercel, that still produces an Upwind bundle instead of a Vercel deployment. Name the adapter only when `VERCEL` is not set:

```ts title="next.config.ts" {5,8-10}
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';

const onVercel = process.env.VERCEL !== undefined && process.env.VERCEL !== '';

const config: NextConfig = {
  ...(onVercel
    ? {}
    : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),
};

export default config;
```

Keep any other options you have in the same object. With this, one `build` script — `upwind build` — serves both: on your machine and on Cloudflare it builds the Upwind bundle; on Vercel it is a plain `next build`.

:::prompt{title="Make this Upwind project deploy on Vercel" description="Paste into a coding agent in your project."}
Make this Upwind project build as a normal Next.js deployment on Vercel, without changing how it builds elsewhere.

1. Open `next.config.ts` (or `next.config.mjs`/`next.config.js`). Find `adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter')`.
2. Make it conditional: add `const onVercel = process.env.VERCEL !== undefined && process.env.VERCEL !== '';` above the config, and replace the `adapterPath` line with `...(onVercel ? {} : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),`. Keep every other option and the existing imports.
3. Keep the `build` script in package.json as `upwind build`.
4. Search the code for imports from `@stayingupwind/sdk` and its subpaths (`db`, `d1`, `kv`, `blob`, `ai`, `durableObject`) and `@stayingupwind/auth`. List each file that uses them: on Vercel no storage is published, so those calls fail there. Do not change them; tell me.
5. Verify: run the build script normally and confirm `.arkor/bundle.json` is written. Then run it with `VERCEL=1` in the environment and confirm it prints `upwind: VERCEL is set, so this command names no adapter…`, that the build succeeds, and that `.next/next-server.js.nft.json` exists.

Do not add a vercel.json unless I ask. Report the diff of next.config and the list from step 4.
:::

## Deploy

With the conditional `next.config` in place, deploy as you would any Next.js app: connect the repository in Vercel, or run `vercel deploy`. Keep your `build` script as `upwind build` and let Vercel run it, so a project that uses `@stayingupwind/auth` gets its route written before the build.

You can check the result locally before pushing:

```sh
VERCEL=1 pnpm build
```

The build prints the line above, and `.next/` holds Vercel's file traces.

## When you do want a bundle on Vercel

`NEXT_ADAPTER_PATH` still wins, for a build that means it. A job that runs on Vercel's build machines to produce an Upwind bundle rather than a Vercel deployment names the adapter in the environment, and gets one:

```sh
NEXT_ADAPTER_PATH="$(node -p "require.resolve('@stayingupwind/adapter')")" pnpm build
```

With `NEXT_ADAPTER_PATH` set to anything non-empty, `upwind build` behaves as it does off Vercel.

## One repository, Vercel and Cloudflare

The conditional `next.config` is all the code needs to deploy to both. Each platform then reads its own configuration:

|               | On Vercel                                                                               | With Upwind (Cloudflare, or another host)                                                                                                                                                                                   |
| ------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build         | `upwind build` → plain `next build`                                                     | `upwind build` → Upwind bundle in `.arkor/`                                                                                                                                                                                 |
| Deploy        | Vercel                                                                                  | [`upwind deploy`](/docs/deploy/cloudflare), or [another host](/docs/deploy/other-hosts)                                                                                                                                     |
| Cron jobs     | `crons` in `vercel.json`                                                                | `crons` in `upwind.config.ts`, `upwind.jsonc` or `upwind.json` — or in `vercel.json` when none of those exists                                                                                                              |
| Cron requests | `GET` of the path, with `Authorization: Bearer <CRON_SECRET>` when `CRON_SECRET` is set | With `upwind deploy`: a `GET` of the path, sent as Vercel sends it, with the same `Authorization` header when `CRON_SECRET` is among the deploy's secrets — so one route serves both. Another host sends them as it chooses |
| Time limits   | A route's `maxDuration`                                                                 | None on how long a request lasts: `maxDuration` is [not applied](/docs/develop/runtimes#time-limits-and-regions)                                                                                                            |
| Storage       | Not published                                                                           | Bound to every Function                                                                                                                                                                                                     |

`upwind deploy` always names the adapter, whatever `VERCEL` says — it builds a deployment of its own.

### Cron jobs in both

Upwind reads cron jobs from the **first** of `upwind.config.ts`, `upwind.jsonc`, `upwind.json` and `vercel.json` that exists, and only `crons` from `vercel.json`. So:

- **No Upwind config file:** declare the jobs once, in `vercel.json`. Vercel and Upwind both read them.
- **An Upwind config file** (you need one for the `deploy` settings, for example): Upwind no longer reads `vercel.json`, so declare the jobs in both files.

```json title="vercel.json"
{
  "crons": [{ "path": "/api/cron/digest", "schedule": "0 9 * * 1" }]
}
```

```ts title="upwind.config.ts"
export default {
  crons: [{ path: '/api/cron/digest', schedule: '0 9 * * 1' }],
};
```

Both read the schedule in UTC, in the same five-field dialect. See [Scheduled work](/docs/storage/scheduled-work).

## What a Vercel deployment does not have

On Vercel, no Upwind adapter runs and no Upwind runtime serves your app. Everything that comes from them is absent:

- **Storage.** `db`, `kv`, `blob`, `ai` and `durableObject` from `@stayingupwind/sdk` find nothing to reach, and throw — for example: `` `db` found no storage published in this run, so there is no D1 database to reach: … ``. The lookups by name, such as `d1('DB')` and `kv('SESSIONS')`, answer `undefined` instead. They work in `upwind dev` on your machine, which makes this easy to miss. See [Storage](/docs/storage/overview).
- **Auth's defaults.** `@stayingupwind/auth` stores users in "the one D1 database your deployment published" by default, and there is none on Vercel: set `database` to one Vercel's functions can reach. A deployment needs a signing key of yours: set `AUTH_SECRET` in Vercel's environment variables. See [Auth](/docs/storage/auth).
- **Cloudflare features.** [Durable Objects](/docs/storage/durable-objects), [Containers](/docs/storage/containers), [Workers AI](/docs/storage/ai), Cloudflare [Workflows](/docs/storage/workflows) and [service bindings](/docs/storage/services).
- **Upwind's serving layer.** The edge, the runtime cache, [route gates](/docs/develop/route-gates), [Go](/docs/develop/go) route handlers and the [Go proxy](/docs/develop/go-proxy). Vercel's own routing and caching serve the app instead.
- **The `deploy` section** of your Upwind config, which only `upwind deploy` reads.

Your Next.js code — pages, route handlers, Server Actions, `proxy.ts`, ISR — is Vercel's to run, as it would be without Upwind. `upwind dev` keeps working on your machine whatever you deploy to.

## Troubleshooting

| Symptom                                                         | Cause and fix                                                                                                                           |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `VERCEL=1 pnpm build` leaves no `.next/next-server.js.nft.json` | `next.config` names the adapter unconditionally, so the build is still Upwind's. Make it [conditional](#make-nextconfig-conditional).   |
| The build log has no `VERCEL is set…` line                      | Vercel ran `next build` directly rather than your `build` script, or `NEXT_ADAPTER_PATH` is set in the project's environment variables. |
| `upwind 0.9.0 runs on Node.js 24.10 and later…`                 | The Vercel project builds with an older Node.js. [Set 24.x in `package.json`](/docs/resources/troubleshooting#nodejs-is-too-old).       |
| `` `db` found no storage published in this run… `` on Vercel    | Upwind storage does not exist on Vercel. Use a database client of your own there.                                                       |
| Sign-in answers 500 on Vercel                                   | Set `AUTH_SECRET`, and `database` in your auth config.                                                                                  |
| A cron job runs on Cloudflare but not on Vercel, or the reverse | Declare it in both `vercel.json` and your Upwind config.                                                                                |

## Related

::::cards
:::card{title="Deploy to Cloudflare" href="/docs/deploy/cloudflare"}
The same repository, on your own Cloudflare account.
:::

:::card{title="Configuration" href="/docs/develop/configuration"}
`next.config`, `adapterPath` and the Upwind config files.
:::

:::card{title="Add Upwind to an existing app" href="/docs/get-started/existing-app"}
Wire Upwind into a project you already deploy.
:::
::::
