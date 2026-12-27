---
title: Move from OpenNext
description: Move a Next.js app from `@opennextjs/cloudflare` to Upwind — what to check first, what replaces `getCloudflareContext()`, what happens to KV, R2 and D1 data, and how to test it while the current deployment keeps running.
sidebar: From OpenNext
---

Move an app from OpenNext to Upwind on a branch, while your OpenNext deployment keeps serving. It is still your own `next build`, and what follows it changes: Next.js hands Upwind the output, where OpenNext converts it.

- **It stays closer to Next.js.** Of the 4,778 cases of Next.js's own deployment tests that `next start` passes, Upwind fails 20 and OpenNext 1.21.2 [948](/docs/resources/comparison#nextjss-own-tests). About half of OpenNext's are in apps with an Edge route, which it does not support yet and which stops the whole build. At least 293 of them pass once that route runs on Node.js. Both ran in a local preview, and we develop Upwind against these tests.
- **It builds in less than half the time.** On each app we tried, OpenNext took 2.3 to 3.3 times as long: [14.1 s against 4.3 s](/docs/resources/comparison#build-time-and-upload-size) for a small one.
- **A deployment is checked before it takes the traffic**, and `upwind rollback` goes back to an earlier one.

`upwind migrate` finds what has to change, the SDK replaces each `getCloudflareContext()` call, and you copy the data you want to bring.

## Check these first

| If your app                                           | Then                                                                                                                                                                                                                             |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Is on Next.js older than 16.2                         | Upgrade Next.js on OpenNext first, as a change of its own. Upwind takes `>=16.2.0 <17`                                                                                                                                           |
| Has data in KV namespaces, R2 buckets or D1 databases | [Copy it](#copy-your-data) to the stores `upwind deploy` makes. To leave a store where it is, let a Worker that has it bound answer the app, over a [service binding](/docs/deploy/cloudflare#resources-already-on-your-account) |
| Defines Durable Objects of its own                    | Deploy the classes in a Worker of their own, and bind them with [`deploy.bindings`](/docs/deploy/cloudflare#resources-already-on-your-account)                                                                                   |
| Uses Queues or Cloudflare Workflows                   | Keep them in a Worker of their own, which the app calls over a service binding                                                                                                                                                   |
| Runs on Workers Free                                  | Move to [Workers Paid](/docs/deploy/cloudflare#before-you-begin), from $5 a month, which `upwind deploy` is made for                                                                                                             |

## See what would change

In the app's directory:

```sh
npx upwind@latest migrate --dry-run
```

It writes nothing. It lists the files that call `getCloudflareContext`, marks each binding in your Wrangler configuration as ready, manual, unsupported or not needed, and shows the change to each file. It also names the scripts that still run OpenNext, often `preview` and `deploy`, and what to put in their place.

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

We ran exactly this change, from `@opennextjs/cloudflare` 1.21.2 to Upwind 0.9.0 on Next.js 16.5.3, and the route counted up under `upwind preview`.

| With OpenNext                       | With Upwind                                                                                                                                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `env.MY_KV`, a KV namespace         | `import kv from '@stayingupwind/sdk/kv'` ([KV](/docs/storage/kv))                                                                                |
| `env.DB`, a D1 database             | `import db from '@stayingupwind/sdk/db'` ([Database](/docs/storage/database))                                                                    |
| `env.BUCKET`, an R2 bucket          | `import blob from '@stayingupwind/sdk/blob'` ([Blob](/docs/storage/blob))                                                                        |
| `env.API_KEY`, a variable or secret | `process.env.API_KEY`, with a secret's name in `deploy.secrets` ([Environment variables](/docs/develop/environment-variables))                   |
| Any other binding on `env`          | The same `env`, with the binding named in `deploy.bindings` ([Read a binding in your code](/docs/deploy/cloudflare#read-a-binding-in-your-code)) |
| `ctx.waitUntil(work)`               | Next.js's own `after(() => work)` from `next/server`                                                                                             |

With more than one store of a kind, name the one you want: `import { kv } from '@stayingupwind/sdk/kv'`, then `kv('HITS')`. **That works once deployed and in `upwind preview`, but not in development:** `upwind dev` and `upwind build` give an app one store of each kind, under a fixed name, so `kv('HITS')` is `undefined` there. If your app has two KV namespaces, two databases or two buckets, read [Two databases in one project](/docs/storage/overview#two-databases-in-one-project) before you move it.

## Test before you switch

1. Run the `build` script, then `upwind preview --check`. It asks every prerendered route, file and Function of the build locally, and exits 1 if one fails.
2. Start `upwind preview` and open the routes you changed. A preview's storage starts empty.
3. Run `upwind deploy --dry-run` to see what a deploy would create. It builds the app, and changes nothing on your account.
4. Deploy, and test on the `workers.dev` address it prints. Your domain still points at the OpenNext Worker.
5. [Copy your data](#copy-your-data), then move your domain, as in [Custom domains](/docs/deploy/cloudflare#custom-domains).

To go back, point the domain at the OpenNext Worker again. Data written to the new stores since then is not in the old ones.

## Copy your data

The first `upwind deploy` makes the stores you named, empty. Every later deploy uses the same ones, so copy into them once, while the OpenNext app takes no writes. For a project named `shop`:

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
