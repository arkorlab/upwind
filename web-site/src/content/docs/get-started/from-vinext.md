---
title: Move from vinext
description: Move a Next.js app from vinext to Upwind — back to your own `next build`, what replaces `cloudflare:workers` bindings and `cloudflare.config.ts`, and how to test it while the vinext deployment keeps running.
sidebar: From vinext
---

Move an app from vinext to Upwind on a branch, while your vinext deployment keeps serving. Your pages stay as they are. What changes is the build: Next.js itself builds the app again, where vinext rebuilds the Next.js API on Vite.

- **It behaves as Next.js does.** Upwind fails none of Next.js's own deployment tests. vinext 1.4.9 [fails 1,147](/docs/resources/comparison#nextjss-own-tests), many of them in Cache Components and prefetching.
- **It builds faster.** A clean build of the same app took [2.9 s against 4.4 s](/docs/resources/comparison#build-time-and-upload-size).
- **Partial Prerendering comes from the build.** The static shell is made once and sent from storage, where vinext [renders it on request](/docs/resources/comparison#cache-components).
- **A deployment is checked before it takes the traffic**, and `upwind rollback` goes back to an earlier one.

## Try it first

If `next` is in your `package.json`, one command answers whether the app works with Upwind. An app set up with `vinext init` still has it:

```sh
npx upwind@latest try
```

It builds and checks a temporary copy, and changes nothing in the app. vinext can stay installed for this: we ran it on a Next.js 16.5.3 app right after `vinext init`, and all 58 requests for the routes, files and Functions of the build were answered as they should be.

An app made with `create-vinext-app` does not have `next` yet. Do the first two steps below on a branch, and commit them before you run `upwind try`.

## Make the change

::::steps
1. Add Next.js, if it is not there

   ```sh
   npm install next@16
   ```

   Upwind takes Next.js `>=16.2.0 <17`.

2. Give the scripts back to Next.js

   ```diff title="package.json"
    "scripts": {
   -  "dev": "vite dev",
   -  "build": "vite build",
   -  "start": "vite preview",
   -  "deploy": "vinext-cloudflare deploy"
   +  "dev": "next dev",
   +  "build": "next build"
    }
   ```

   `vinext init` leaves `dev` and `build` alone and adds `dev:vinext`, `build:vinext`, `start:vinext` and `deploy:vinext` beside them. Delete those four in step 5.

3. Apply what `migrate` can write

   ```sh
   npx upwind@latest migrate --apply
   ```

   It points `dev` and `build` at Upwind, and edits `next.config` and `.gitignore`. Then install with your package manager.

4. Name your stores, and replace the bindings

   Install `@stayingupwind/sdk` at the same version as `upwind`, name each store in `upwind.config.ts`, and change the code that reads one as shown [below](#replace-cloudflareworkers).

   ```ts title="upwind.config.ts"
   export default {
     deploy: {
       name: 'shop',
       bindings: {
         HITS: { type: 'kv', id: '00112233445566778899aabbccddeeff' },
       },
     },
   };
   ```

   Pick a `name` that keeps Upwind's Workers apart from your vinext Worker. `bindings` keeps a store you have, with [its data](#your-data). For a new, empty store, write `storage: { HITS: 'kv' }` instead.

5. Remove what only vinext used

   Delete `vite.config.ts`, and uninstall `vinext`, `@vinext/cloudflare`, `vite`, `@cloudflare/vite-plugin`, `@vitejs/plugin-react`, `@vitejs/plugin-rsc`, `react-server-dom-webpack`, `cf` and, where they are there for vinext alone, `vite-css-modules` and `postcss`. Take `vinext/types` and `.cloudflare/types` out of `tsconfig.json`. Keep `cloudflare.config.ts` until you have moved everything it names.
::::

## Replace `cloudflare:workers`

```diff title="app/api/hits/route.ts"
-import { env } from 'cloudflare:workers';
+import kv from '@stayingupwind/sdk/kv';

 export async function POST() {
-  const hits = Number((await env.HITS.get('hits')) ?? 0) + 1;
-  await env.HITS.put('hits', String(hits));
+  const hits = Number((await kv.get('hits')) ?? 0) + 1;
+  await kv.put('hits', String(hits));
   return Response.json({ hits });
 }
```

We moved an app made with `create-vinext-app` to Upwind 0.10.0 with the steps on this page, and this route counted up under `upwind preview`.

| With vinext                         | With Upwind                                                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `env.MY_KV`, a KV namespace         | `import kv from '@stayingupwind/sdk/kv'` ([KV](/docs/storage/kv))                                                              |
| `env.DB`, a D1 database             | `import db from '@stayingupwind/sdk/db'` ([Database](/docs/storage/database))                                                  |
| `env.BUCKET`, an R2 bucket          | `import blob from '@stayingupwind/sdk/blob'` ([Blob](/docs/storage/blob))                                                      |
| `env.API_KEY`, a variable or secret | `process.env.API_KEY`, with a secret's name in `deploy.secrets` ([Environment variables](/docs/develop/environment-variables)) |
| Any other binding on `env`          | A binding named in `deploy.bindings` ([Read a binding in your code](/docs/deploy/cloudflare#read-a-binding-in-your-code))      |
| `VINEXT_KV_CACHE`                   | Nothing. The [runtime cache](/docs/concepts/caching) comes with every deployment                                               |
| `imagesOptimizer()`                 | [`deploy.images: true`](/docs/deploy/cloudflare)                                                                               |

With more than one store of a kind, name the one you want: `import { kv } from '@stayingupwind/sdk/kv'`, then `kv('HITS')`. That works everywhere: `upwind dev` and `upwind build` bind [a local store under each name](/docs/storage/overview#two-databases-in-one-project) your configuration gives.

## Your data

Bind [the KV namespaces, R2 buckets and D1 databases you have](/docs/deploy/cloudflare#stores-you-already-have), and both deployments use the same data. Nothing is copied, and what is written after the switch is there if you go back. A store's ID, or a bucket's name, is in `cloudflare.config.ts` or in the Cloudflare dashboard.

:::caution
What you write while you test on the `workers.dev` address goes into your live data. That address is also open to anyone: Cloudflare Access and firewall rules on your domain do not cover it. If they are all that protects your app, give it a sign-in of its own before you deploy.
:::

A store in `deploy.storage` is new and starts empty: [copy the data](/docs/get-started/from-opennext#copy-your-data) you want in it.

## Test before you switch

1. Run the `build` script, then `upwind preview --check`. It asks every prerendered route, file and Function of the build locally, and exits 1 if one fails.
2. Start `upwind preview` and open the routes you changed.
3. Run `upwind deploy --dry-run` to see what a deploy would create. It changes nothing on your account.
4. Deploy, and test on the `workers.dev` address it prints. Your domain still points at the vinext Worker.
5. Move your domain, as in [Custom domains](/docs/deploy/cloudflare#custom-domains). To go back, point it at the vinext Worker again.

## Related

::::cards
:::card{title="Upwind vs OpenNext vs vinext" href="/docs/resources/comparison"}
Next.js's own tests, Cache Components and build times for all three.
:::

:::card{title="Deploy to Cloudflare" href="/docs/deploy/cloudflare"}
The token, the settings, and what a deploy creates on your account.
:::

:::card{title="Cache Components on Workers" href="/docs/deploy/cache-components"}
An example to run, with a static shell, streaming and revalidation.
:::
::::
