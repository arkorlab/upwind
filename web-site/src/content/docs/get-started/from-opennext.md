---
title: Move from OpenNext
description: Move a Next.js app from `@opennextjs/cloudflare` to Upwind — what to check first, what replaces `getCloudflareContext()`, what happens to KV, R2 and D1 data, and how to test it while the current deployment keeps running.
sidebar: From OpenNext
---

Move an app from OpenNext to Upwind on a branch, while your OpenNext deployment keeps serving. It is still your own `next build`, and what follows it changes: Next.js hands Upwind the output, where OpenNext converts it.

- **It behaves as Next.js does.** Upwind fails none of Next.js's own deployment tests. OpenNext 1.21.2 [fails 1,109](/docs/resources/comparison#nextjss-own-tests), many of them in Cache Components and prefetching.
- **It builds in a third of the time.** A clean build of the same app took [2.9 s against 9.1 s](/docs/resources/comparison#build-time-and-upload-size).
- **A deployment is checked before it takes the traffic**, and `upwind rollback` goes back to an earlier one.
- **Your data stays where it is.** :badge[Next release]{tone="next"} Upwind binds [the KV namespaces, R2 buckets and D1 databases you have](#keep-your-stores), so there is nothing to copy.

`upwind migrate` finds what has to change, and the SDK replaces each `getCloudflareContext()` call. With 0.9.0, you also [copy the data](#copy-your-data) you want to bring.

## Check these first

| If your app                                           | Then                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Is on Next.js older than 16.2                         | Upgrade Next.js on OpenNext first, as a change of its own. Upwind takes `>=16.2.0 <17`                                                                                                                                                                                                                 |
| Has data in KV namespaces, R2 buckets or D1 databases | :badge[Next release]{tone="next"} [Keep the stores](#keep-your-stores). With 0.9.0, [copy the data](#copy-your-data) to the stores `upwind deploy` makes, or let a Worker that has the store bound answer the app, over a [service binding](/docs/deploy/cloudflare#resources-already-on-your-account) |
| Defines Durable Objects of its own                    | Deploy the classes in a Worker of their own, and bind them with [`deploy.bindings`](/docs/deploy/cloudflare#resources-already-on-your-account)                                                                                                                                                         |
| Uses Queues or Cloudflare Workflows                   | Keep them in a Worker of their own, which the app calls over a service binding                                                                                                                                                                                                                         |
| Runs on Workers Free                                  | Move to [Workers Paid](/docs/deploy/cloudflare#before-you-begin), from $5 a month, which `upwind deploy` is made for                                                                                                                                                                                   |

## See what would change

In the app's directory:

```sh
npx upwind@latest migrate --dry-run
```

It writes nothing. It lists the files that call `getCloudflareContext`, marks each binding in your Wrangler configuration as ready, manual, unsupported or not needed, and shows the change to each file. It also names the scripts that still run OpenNext, often `preview` and `deploy`, and what to put in their place. :badge[Next release]{tone="next"} KV namespaces, R2 buckets and D1 databases are ready too, and it prints the configuration that binds them.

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

   `storage` makes a new, empty store. :badge[Next release]{tone="next"} To go on with one you have, name it in `bindings` instead: see [Keep your stores](#keep-your-stores).

4. Replace `getCloudflareContext()`

   Install `@stayingupwind/sdk` at the same version as `upwind`, then change each call as shown [below](#replace-getcloudflarecontext).

5. Remove what only OpenNext used

   Delete `open-next.config.ts`, the `initOpenNextCloudflareForDev()` call in `next.config`, the `opennextjs-cloudflare` scripts and the `@opennextjs/cloudflare` dependency. Keep `wrangler.jsonc` until you have moved everything it names.
::::

## Keep your stores :badge[Next release]{tone="next"}

Name each store in `deploy.bindings`, by the ID or the bucket name your Wrangler configuration has for it. `upwind migrate --dry-run` prints the entries, and says where each ID is:

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    bindings: {
      HITS: { type: 'kv', id: '00112233445566778899aabbccddeeff' },
      UPLOADS: { type: 'r2', bucket: 'shop-uploads' },
      DB: { type: 'd1', id: '0a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d' },
    },
  },
};
```

Your OpenNext deployment and the Upwind one then use the same stores:

- **Nothing is copied, and nothing has to stop.** Both read and write the same data while you move your domain.
- **Going back keeps your data.** Point the domain at the OpenNext Worker again, and what was written since is there.
- **Upwind never empties or deletes them**, whatever you deploy, roll back or destroy.

D1 migrations stay with Wrangler. Go on running `wrangler d1 migrations apply`, and keep the database's entry in `wrangler.jsonc` for it. Leave out the stores OpenNext keeps for its own cache, such as `NEXT_INC_CACHE_KV`, `NEXT_INC_CACHE_R2_BUCKET` and `NEXT_TAG_CACHE_D1`: Upwind has a cache of its own.

:::caution
What you write while you test on the `workers.dev` address goes into your live data.
:::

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

We ran exactly this change, from `@opennextjs/cloudflare` 1.21.2 to Upwind 0.9.0 on Next.js 16.5.3, and the route counted up under `upwind preview`.

| With OpenNext                       | With Upwind                                                                                                                                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `env.MY_KV`, a KV namespace         | `import kv from '@stayingupwind/sdk/kv'` ([KV](/docs/storage/kv))                                                                                |
| `env.DB`, a D1 database             | `import db from '@stayingupwind/sdk/db'` ([Database](/docs/storage/database))                                                                    |
| `env.BUCKET`, an R2 bucket          | `import blob from '@stayingupwind/sdk/blob'` ([Blob](/docs/storage/blob))                                                                        |
| `env.API_KEY`, a variable or secret | `process.env.API_KEY`, with a secret's name in `deploy.secrets` ([Environment variables](/docs/develop/environment-variables))                   |
| Any other binding on `env`          | The same `env`, with the binding named in `deploy.bindings` ([Read a binding in your code](/docs/deploy/cloudflare#read-a-binding-in-your-code)) |
| `ctx.waitUntil(work)`               | Next.js's own `after(() => work)` from `next/server`                                                                                             |

With more than one store of a kind, name the one you want: `import { kv } from '@stayingupwind/sdk/kv'`, then `kv('HITS')`. :badge[Next release]{tone="next"} That works everywhere: `upwind dev` and `upwind build` bind a local store under each name your configuration gives. **With 0.9.0, it works once deployed and in `upwind preview`, but not in development:** `upwind dev` and `upwind build` give an app one store of each kind, under a fixed name, so `kv('HITS')` is `undefined` there. If your app has two KV namespaces, two databases or two buckets, read [Two databases in one project](/docs/storage/overview#two-databases-in-one-project) before you move it.

## Test before you switch

1. Run the `build` script, then `upwind preview --check`. It asks every prerendered route, file and Function of the build locally, and exits 1 if one fails.
2. Start `upwind preview` and open the routes you changed. A preview's storage starts empty.
3. Run `upwind deploy --dry-run` to see what a deploy would create. It builds the app, and changes nothing on your account.
4. Deploy, and test on the `workers.dev` address it prints. Your domain still points at the OpenNext Worker.
5. Move your domain, as in [Custom domains](/docs/deploy/cloudflare#custom-domains). [Copy your data](#copy-your-data) first into the stores `upwind deploy` made, if there are any.

To go back, point the domain at the OpenNext Worker again. What was written to new stores since then is not in the old ones.

## Copy your data

The first `upwind deploy` makes the stores you named in `deploy.storage`, empty. Every later deploy uses the same ones, so copy into them once, while the OpenNext app takes no writes. For a project named `shop`:

| In `deploy.storage` | Its name on your account | How to copy                                                                                                                                                            |
| ------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DB: 'd1'`          | `shop-d1-db`             | The two commands below                                                                                                                                                 |
| `HITS: 'kv'`        | `upwind:shop:kv:HITS`    | Wrangler's [`kv key list` and `kv bulk get`](https://developers.cloudflare.com/kv/reference/kv-commands/) read the old namespace, and `kv bulk put` writes the new one |
| `UPLOADS: 'r2'`     | `shop-r2-uploads`        | [Super Slurper](https://developers.cloudflare.com/r2/data-migration/super-slurper/), in the Cloudflare dashboard, copies from one R2 bucket to another                 |

For D1, export the old database to a file, and run the file on the new one:

```sh
npx wrangler d1 export old-db --remote --output=./old-db.sql
npx wrangler d1 execute shop-d1-db --remote --file=./old-db.sql
```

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
