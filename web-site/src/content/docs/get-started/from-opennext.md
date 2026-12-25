---
title: Move from OpenNext
description: Move a Next.js app from `@opennextjs/cloudflare` to Upwind — what to check first, what replaces `getCloudflareContext()`, what happens to KV, R2 and D1 data, and how to test it while the current deployment keeps running.
sidebar: From OpenNext
---

You can move an app that uses `getCloudflareContext()`, but each call has to be replaced, and **your existing KV, R2 and D1 data does not come along by itself**. This page helps you decide whether to move, and then try it on a branch while your OpenNext deployment keeps serving.

## Check these first

Stay on OpenNext for now if one of these is true:

| Your app                                                                     | Why                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Is on Next.js older than 16.2                                                | Upwind takes `>=16.2.0 <17`. Upgrade Next.js on OpenNext first, as a change of its own                                                                                                              |
| Must keep using KV namespaces, R2 buckets or D1 databases that already exist | `upwind deploy` creates new, empty stores. You would have to copy the data                                                                                                                          |
| Defines its own Durable Objects or Workflows, or uses Queues                 | `upwind deploy` does not deploy them yet. It can bind a Durable Object that another Worker owns. See [Resources already on your account](/docs/deploy/cloudflare#resources-already-on-your-account) |
| Runs on Workers Free                                                         | `upwind deploy` is written for [Workers Paid](/docs/deploy/cloudflare#before-you-begin)                                                                                                             |

[Upwind, OpenNext and vinext compared](/docs/resources/comparison) covers the wider choice.

## See what would change

In the app's directory:

```sh
npx upwind@latest migrate --dry-run
```

It writes nothing. It lists the files that call `getCloudflareContext`, marks each binding in your Wrangler configuration as ready, manual, unsupported or not needed, and shows the change to each file. :badge[Next release]{tone="next"} It also names the scripts that still run OpenNext, often `preview` and `deploy`, and what to put in their place.

:::caution[Two suggestions to skip, up to 0.8.0]
- It suggests replacing `getCloudflareContext()` with `import { env } from 'cloudflare:workers'`. At the top of a Next.js route, that import fails the build. Use the SDK, as [below](#replace-getcloudflarecontext).
- It suggests keeping `WORKER_SELF_REFERENCE` in `deploy.bindings`. That binding is OpenNext's own, and Upwind does not use it.
:::

## Make the change

::::steps
1. Work on a branch

   Leave the branch your OpenNext deployment is built from alone.

2. Apply what `migrate` can write

   ```sh
   npx upwind@latest migrate --apply
   ```

   It edits `package.json`, `next.config` where it safely can, and `.gitignore`. Then install with your package manager.

3. Name your stores

   ```ts title="upwind.config.ts"
   export default {
     deploy: {
       name: 'shop',
       storage: { HITS: 'kv' },
     },
   };
   ```

   Upwind's Workers are named after it: `shop-edge`, `shop-cache` and so on. Pick a `name` that keeps them apart from your OpenNext Worker's.

4. Replace `getCloudflareContext()`

   Install `@stayingupwind/sdk` at the same version as `upwind`, then change each call as shown [below](#replace-getcloudflarecontext).

5. Remove what only OpenNext used

   Delete `open-next.config.ts`, the `initOpenNextCloudflareForDev()` call in `next.config`, the `opennextjs-cloudflare` scripts and the `@opennextjs/cloudflare` dependency. Keep `wrangler.jsonc` until you have moved everything it names.
::::

## Replace `getCloudflareContext()`

```diff title="app/api/hits/route.ts"
-import { getCloudflareContext } from '@opennextjs/cloudflare';
+import kv from '@stayingupwind/sdk/kv';

 export async function GET() {
-  const { env } = getCloudflareContext();
-  const hits = Number((await env.HITS.get('hits')) ?? 0) + 1;
-  await env.HITS.put('hits', String(hits));
+  const hits = Number((await kv.get('hits')) ?? 0) + 1;
+  await kv.put('hits', String(hits));
   return Response.json({ hits });
 }
```

We ran exactly this change on 2026-12-24, from `@opennextjs/cloudflare` 1.21.2 to Upwind 0.7.0 on Next.js 16.5.3. The route counted up under `upwind preview` and answered under `upwind dev`. With 0.8.0 we ran it under `upwind preview` again, with the same result. We tested KV only, and nothing was deployed.

| With OpenNext                       | With Upwind                                                                                                                                                                                    |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `env.MY_KV`, a KV namespace         | `import kv from '@stayingupwind/sdk/kv'` ([KV](/docs/storage/kv))                                                                                                                              |
| `env.DB`, a D1 database             | `import db from '@stayingupwind/sdk/db'` ([Database](/docs/storage/database))                                                                                                                  |
| `env.BUCKET`, an R2 bucket          | `import blob from '@stayingupwind/sdk/blob'` ([Blob](/docs/storage/blob))                                                                                                                      |
| `env.API_KEY`, a variable or secret | `process.env.API_KEY`, with a secret's name in `deploy.secrets` ([Environment variables](/docs/develop/environment-variables))                                                                 |
| Any other binding                   | `deploy.bindings`, then [read it in your code](/docs/deploy/cloudflare#read-them-in-your-code): Hyperdrive, another Worker, a Durable Object of another Worker, a Secrets Store secret, Images |
| `ctx.waitUntil(work)`               | Next.js's own `after(() => work)` from `next/server`                                                                                                                                           |

With more than one store of a kind, name the one you want: `import { kv } from '@stayingupwind/sdk/kv'`, then `kv('HITS')`. **That works once deployed and in `upwind preview`, but not in development:** `upwind dev` and `upwind build` give an app one store of each kind, under a fixed name, so `kv('HITS')` is `undefined` there. If your app has two KV namespaces, two databases or two buckets, read [Two databases in one project](/docs/storage/overview#two-databases-in-one-project) before you move it.

## Test before you switch

1. Run the `build` script, then `upwind preview --check`. It asks every prerendered route, file and Function of the build locally, and exits 1 if one fails.
2. Start `upwind preview` and open the routes you changed. A preview's storage starts empty. HTTP 200 alone does not show that a route read the right data.
3. Run `upwind deploy --dry-run` to see what a deploy would create. It builds the app, and changes nothing on your account.
4. Deploy, and test on the `workers.dev` address it prints. Your domain still points at the OpenNext Worker.
5. Copy any data you need. Then move your domain, as in [Custom domains](/docs/deploy/cloudflare#custom-domains).

To go back, point the domain at the OpenNext Worker again. Data written to the new stores since then is not in the old ones.

## Related

::::cards
:::card{title="Deploy to Cloudflare" href="/docs/deploy/cloudflare"}
The token, the settings, and what a deploy creates on your account.
:::

:::card{title="Storage and services" href="/docs/storage/overview"}
How the SDK finds a store, locally and when deployed.
:::

:::card{title="Troubleshooting" href="/docs/resources/troubleshooting"}
Every error message, with its cause and the fix.
:::
::::
