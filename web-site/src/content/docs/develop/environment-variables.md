---
title: Environment variables
sidebar: Environment variables
description: How environment variables reach your app in development, at build time, in a preview, on Cloudflare and on Node.js — `.env` files, `NEXT_PUBLIC_*`, secrets, bindings and `CRON_SECRET`.
---

An Upwind app is plain Next.js, so it reads its configuration from `process.env` the way any Next.js app does. What differs is where the values come from at each stage. A Cloudflare Function has no `.env` file and no shell: what it sees at request time is what the deploy gave it as secrets. This page follows a variable from your shell and your `.env` files through development, the build, a preview and a deployment.

The full list of variables Upwind itself reads is in the [environment variables reference](/docs/reference/environment-variables).

## At a glance

| Stage                        | `.env` files           | Your shell's environment              | What the app's `process.env` holds                                                     |
| ---------------------------- | ---------------------- | ------------------------------------- | -------------------------------------------------------------------------------------- |
| `upwind dev`                 | Read by Next.js        | Inherited                             | Both, as under `next dev`.                                                             |
| `upwind build`               | Read by `next build`   | Inherited                             | Both, while pages prerender. `NEXT_PUBLIC_*` values are written into the browser code. |
| `upwind preview`             | Not read for Functions | Only the names `deploy.secrets` lists | The secrets, and nothing else of this machine.                                         |
| `upwind deploy` (Cloudflare) | Not read for Functions | Only the names `deploy.secrets` lists | The secrets the deploy uploaded.                                                       |
| `upwind start` (Node.js)     | Not read               | Inherited, plus each `--env-file`     | The server's environment.                                                              |

## Before you begin

- Know which variables your server code reads at **request time** and which it reads only at **build time**. The difference decides where each one has to be set.
- Keep secrets out of variables named `NEXT_PUBLIC_*`. Next.js writes those into the JavaScript it sends to browsers.

:::prompt{title="Give a deployed app its runtime secrets" description="Paste into a coding agent in your Upwind project. It lists the server-side variables the app reads and declares them for `upwind deploy`."}
Make sure every environment variable this Next.js app reads at request time reaches its deployed Cloudflare Functions.

1. Search server code (Route Handlers, Server Components, Server Actions, `proxy.ts`/`middleware.ts`, `lib/` modules they import, and the auth config) for `process.env.NAME` and `process.env['NAME']`. Ignore `NEXT_PUBLIC_*`, `NODE_ENV` and `NEXT_RUNTIME`.
2. Find the project's Upwind config file: the first that exists of `upwind.config.ts`, `upwind.jsonc`, `upwind.json` beside `next.config.*`. If none exists, create `upwind.jsonc`, and if the project has a `vercel.json` with `crons`, copy those `crons` into it first: once an Upwind file exists, `vercel.json` is no longer read. Add each name from step 1 to `deploy.secrets` (keep any names already there). Never add a name starting with `CLOUDFLARE_` or `CF_`.
3. Add every name to `.env.example` with an empty value, creating the file if needed. Do not write any real value anywhere.
4. Run `upwind deploy --dry-run` with the package manager's exec command, and confirm it does not report `deploy.secrets names …, which neither the environment nor an --env-file sets`. If it does, list the missing names for me instead of inventing values.

Do not deploy. Do not change application code, `next.config.*` or `.env*` files other than `.env.example`. Report the names you added and where each one is read.
:::

## In development

`upwind dev` runs your project's own Next.js in the same process, so the environment works exactly as it does under `next dev`:

- **Next.js loads the `.env` files** — `.env`, `.env.local`, `.env.development`, `.env.development.local` — and reloads them when they change. A variable already set in the shell wins over the files.
- **`NODE_ENV` is `development`**, set by Next.js.
- **`NEXT_PUBLIC_*` variables** are available in browser code.

What `upwind dev` does to the environment on top of that:

| Variable                                        | What happens                                                                                                                                                                        |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_ADAPTER_PATH`                             | Set to the project's `@stayingupwind/adapter` while `next.config` loads, only if unset, then put back. See [The dev server](/docs/develop/dev-server#the-prefix-is-reserved-twice). |
| `UPWIND_DEV_ADDRESS`                            | This server's address, set the same way and for the same window, so the adapter can reserve `/__upwind`.                                                                            |
| `UPWIND_AUTH_SECRET`                            | Set to the local key in `.upwind/auth/secret` when the project has an auth config. See [Authentication](/docs/storage/auth).                                                        |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | With `--remote-ai`, taken out of the environment before your app runs, and used only to connect Workers AI.                                                                         |

:::note[Storage settings belong in the shell]
`upwind dev` starts local storage before Next.js reads `.env` files. So the variables that configure local resources — `UPWIND_DURABLE_OBJECTS`, `UPWIND_AI_BINDINGS` and `UPWIND_CLOUDFLARE_WORKFLOWS` — have to be set in the shell or in the `dev` script, not in `.env`.
:::

Storage is not an environment variable. The D1 database, KV namespace and R2 bucket that `upwind dev` runs are objects, published to your code through `@stayingupwind/sdk` (`import db from '@stayingupwind/sdk/db'`), not through `process.env`. See [Storage](/docs/storage/overview).

## At build time

`upwind build` runs your project's own `next build` as a child process. That child inherits the whole environment of `upwind build`, and Next.js loads `.env`, `.env.local`, `.env.production` and `.env.production.local` inside it.

What the build does with a variable depends on where it is read:

- **`NEXT_PUBLIC_*` in browser code** is replaced by its value in the JavaScript sent to browsers. The value is fixed when you build. Changing it later needs a new build.
- **The `env` key of `next.config`** is inlined the same way.
- **Any variable read while a page prerenders** — in `generateStaticParams`, a static page, a `"use cache"` function that runs at build time — is read from the build's environment, and its effect is baked into the prerendered HTML.
- **A variable read at request time** is not baked in. In a Cloudflare Function it comes from the deployment's secrets; see [At request time on Cloudflare](#at-request-time-on-cloudflare).

What `upwind build` adds to the `next build` child:

| Variable                       | Value                                  | Why                                                                                                                                                                                                                                                                                         |
| ------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_ADAPTER_PATH`            | The project's `@stayingupwind/adapter` | Next.js reads it as the default `adapterPath`. A `NEXT_ADAPTER_PATH` already in the environment is kept as it is. An `adapterPath` in `next.config` still wins. A `NEXT_ADAPTER_PATH` in a `.env` file is overridden, because the child already has the variable when Next.js loads `.env`. |
| `UPWIND_LOCAL_RESOURCES`       | `1`                                    | Only when `@stayingupwind/sdk` is reachable from the project. Prerendering can then read local storage.                                                                                                                                                                                     |
| `UPWIND_PROJECT_DIR`           | The project directory                  | With the above.                                                                                                                                                                                                                                                                             |
| `NODE_OPTIONS`                 | Yours, then `--import <storage entry>` | With the above. Appended to, never replaced, so your `--max-old-space-size` stays. Under Bun it is left as it is, and the entry goes on the command line as `--preload`.                                                                                                                    |
| `UPWIND_AUTH_SECRET`           | The local auth key                     | Only with an auth config. A build that has a real `AUTH_SECRET` never reads it.                                                                                                                                                                                                             |
| `UPWIND_CACHE_HOST_MODULE`     | A file under `.upwind/deploy/`         | Names the runtime cache for every Function.                                                                                                                                                                                                                                                 |
| `UPWIND_WORKFLOW_WORLD_MODULE` | A file of `upwind`'s own               | :badge[Next release]{tone="next"} Names what the [Workflow SDK](/docs/storage/workflow-sdk) keeps its runs through. An app that does not use the SDK carries none of it.                                                                                                                    |

Two variables change what the build does:

- **`VERCEL`.** When it is set and `NEXT_ADAPTER_PATH` is not, `upwind build` names no adapter and publishes no storage, and says so: ``upwind: VERCEL is set, so this command names no adapter and publishes no storage — what runs is the project’s own `next build`. …`` The build there is Vercel's. See [Deploy on Vercel](/docs/deploy/vercel).
- **`NEXT_DEPLOYMENT_ID`.** The deployment's id, written into the bundle. It must look like `dpl_…`, or the build fails with `@stayingupwind/adapter: NEXT_DEPLOYMENT_ID must be a deployment id (dpl_…), got <value>`. When it is unset the adapter makes one up and warns: `@stayingupwind/adapter: NEXT_DEPLOYMENT_ID is not set; using dpl_…. Assets will not carry a deployment id.` :badge[Next release]{tone="next"} A `deploymentId` in `next.config` no longer has to be a `dpl_…`. A build for Cloudflare uses an id of its own in place of any other, and says so. A [Node.js build](/docs/deploy/node) keeps your id, from `next.config` or from this variable, in any form Next.js accepts. In 0.10.0 and earlier, a `deploymentId` of another form fails the build with the first message above: remove it.

## At request time on Cloudflare

A Function is a Cloudflare Worker. It runs with the `nodejs_compat` compatibility flag and compatibility date `2026-09-15`, and on those settings the Workers runtime fills `process.env` with the Worker's **text and secret bindings**, and nothing else. See [Runtimes](/docs/develop/runtimes).

So, at request time:

- **`process.env.MY_SECRET` works** for every secret the deploy uploaded. Read it inside the request, as you would on Node.js.
- **`.env` files are not read.** There is no file system with your `.env` in it. A value that is only in `.env.production` was seen by the build and by nothing that runs afterwards. Put it in `deploy.secrets`.
- **`NEXT_PUBLIC_*` values are already in the code.** Browser code got them at build time. Server code that reads one at request time needs it as a secret too.
- **`NODE_ENV` is `production`**, even when a secret of that name says something else. :badge[Next release]{tone="next"} The variable itself is set, in the Workers of your Durable Object and Workflow classes too, as well as the expression `process.env.NODE_ENV`, which the build replaces with its value. In 0.9.0 only the expression is, so a package that looks the variable up another way, as Better Auth does, finds nothing and does not run as in production.
- **Storage and services are bindings, not variables.** A D1 database, a KV namespace, an R2 bucket, a Durable Object namespace or a service binding is an object. It never appears in `process.env`. Read it through `@stayingupwind/sdk`, which finds it by name.
- **What `deploy.bindings` names** is read from `cloudflare:workers` instead. See [Read a binding in your code](/docs/deploy/cloudflare#read-a-binding-in-your-code).

An edge-runtime route (`export const runtime = 'edge'`) also gets the constants Next.js recorded for it at build time — such as the build id and the Server Actions encryption key — assigned onto `process.env` when the route first loads, over any binding of the same name.

## Secrets on Cloudflare

`upwind deploy` gives every Function of a deployment the same secrets, read afresh on every deploy. Each deployment's Functions are new Workers, so nothing set on an earlier one carries over. There are two sources:

1. **Each `--env-file`**, every variable in it. A later file's value wins over an earlier one's.
2. **Each name `deploy.secrets` lists**, read from the deploy's own environment — the way a CI job holds a secret. The environment wins over the files.

```jsonc title="upwind.jsonc"
{
  "deploy": {
    "secrets": ["AUTH_SECRET", "CRON_SECRET", "STRIPE_SECRET_KEY"],
  },
}
```

::::tabs
:::tab[From the environment (CI)]
```sh
AUTH_SECRET=… CRON_SECRET=… STRIPE_SECRET_KEY=… pnpm exec upwind deploy
```
:::

:::tab[From a file]
```sh
pnpm exec upwind deploy --env-file .env.production.secrets
```
:::
::::

Files are parsed with Node.js's own `.env` parser (`util.parseEnv`). Each value is uploaded as a Cloudflare secret (`secret_text`), so it is never shown in the dashboard or printed by the deploy.

The deploy refuses, before it uploads anything:

| Refusal                                                                                                                                                     | When                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `deploy.secrets names X, which neither the environment nor an --env-file sets; a Function deployed without it would fail on the first request that read it` | A listed name has no value anywhere.                                                            |
| `X is not a name a Worker's variable can have`                                                                                                              | The name is not letters, digits and `_`, starting with a letter or `_`, at most 128 characters. |
| `X is a Cloudflare credential, and a deploy never hands one to a Function — rename it if the application needs it`                                          | `CLOUDFLARE_*`, `CF_ACCOUNT_ID`, `CF_API_KEY`, `CF_API_TOKEN`, `CF_EMAIL`, or another below.    |
| `X is a name the deployment binds for itself, so a secret cannot be called that`                                                                            | A name the host binds in every Function, or a `deploy.storage` binding name.                    |
| `X is over the 5120 bytes a Worker's variable may hold`                                                                                                     | The value is larger than 5 KiB.                                                                 |
| `each Function would hold N variables and secrets, over the 128 a Worker may on Workers Paid`                                                               | Too many: 4 are the host's own, and 1 more when `deploy.storage` is set.                        |

And it warns:

- When the project signs users in and none of `AUTH_SECRET`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_SECRETS` has a value.
- When the project declares cron jobs and `CRON_SECRET` has no value: the jobs are then sent with no `Authorization` header.
- :badge[Next release]{tone="next"} When the project declares cron jobs and `CRON_SECRET` holds what a header does not carry as it is written, such as a line break after it: the route then compares two different values.

The Cloudflare credentials themselves (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_KEY`, `CLOUDFLARE_EMAIL`, `CLOUDFLARE_API_USER_SERVICE_KEY` and the four `CF_` names above) are [taken out of the environment](/docs/deploy/cloudflare#what-happens-to-your-credentials) before the deploy reads `upwind.config.ts` or runs the build. :badge[Next release]{tone="next"} So are the others Cloudflare's own tools read one from, and a secret cannot have their names either: `CF_PAGES_UPLOAD_JWT`, `CLOUDFLARE_ACCESS_CLIENT_ID`, `CLOUDFLARE_ACCESS_CLIENT_SECRET`, `CLOUDFLARE_API_HEADERS`, `CLOUDFLARE_CUSTOM_HEADERS`, `TUNNEL_MANAGEMENT_TOKEN`, `TUNNEL_TOKEN`, `WRANGLER_BASIN_SQL_AUTH_TOKEN` and `WRANGLER_CF_AUTHORIZATION_TOKEN`. In CI you can also [build where no token is set](/docs/deploy/ci#build-without-credentials-deploy-with-them).

:::caution[A new value needs a new deploy]
Secrets belong to a deployment. Changing a secret's value in your CI does nothing to the live site until you run `upwind deploy` again.
:::

## In a preview

`upwind preview` reads secrets exactly as a deploy does: the names `deploy.secrets` lists, from the environment, plus each `--env-file`, refused where a deploy would refuse them. The preview's Functions get those secrets **and nothing else** of your machine's environment. No `.env` file is read for them.

So a preview tells you, before you deploy, whether a variable your app reads at request time is missing. When `.env` files are newer than the build, the preview says the build is stale and names them.

## On the Node.js target

`upwind start` serves the `--target=node` build as an ordinary Node.js process:

- **The server's environment** is your shell's, plus each `--env-file`. A variable already in the environment wins over the files, and a later file wins over an earlier one.
- **`.env` files are not copied into the artifact** in `.arkor/node/`. Pass the values with `--env-file`, or set them in the environment of the process that runs `server.mjs`.
- **The server reads** `PORT`, `UPWIND_NODE_HOSTNAME` (default `0.0.0.0`), `UPWIND_NODE_ORIGIN`, `UPWIND_NODE_CACHE_DIR` (default `.upwind/node-cache/`) and `UPWIND_NODE_KEEP_ALIVE_TIMEOUT`. The matching flags win over them.

```sh
pnpm exec upwind start --env-file .env.production
```

See [Deploy on Node.js](/docs/deploy/node).

## `CRON_SECRET`

Cron jobs are plain `GET` requests to a path of your app, so anybody who knows the path can send one. `CRON_SECRET` is how the route tells a real firing from a stranger:

```ts title="app/api/nightly/route.ts"
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  // Without a secret, `Bearer ${secret}` would be `Bearer undefined`, which anyone can send.
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401 });
  }
  // … the job
  return Response.json({ ok: true });
}
```

| Where                    | What is sent                                                                                                                                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind deploy`          | `Authorization: Bearer <CRON_SECRET>` when `deploy.secrets` names `CRON_SECRET` and the environment supplies it, or an `--env-file` sets it. Also `x-vercel-cron-schedule: <schedule>` and `user-agent: upwind-cron/1.0`. |
| `upwind preview --crons` | The same, from the preview's secrets. Without `--crons`, no job fires.                                                                                                                                                    |
| `upwind rollback`        | Reads `CRON_SECRET` as a deploy does — from the environment when `deploy.secrets` names it, else from an `--env-file` — for the jobs of the deployment it goes back to.                                                   |
| `upwind dev`             | Fires no cron jobs. Call the route yourself, with the header.                                                                                                                                                             |

The function reads `process.env.CRON_SECRET` at request time, so it must be a secret of the deployment, not only a `.env` value. [Scheduled work](/docs/storage/scheduled-work) has the whole setup.

## Troubleshooting

:::details[A variable is `undefined` in production but set locally]
It is probably in a `.env` file. Functions do not read `.env`. Add its name to `deploy.secrets` and supply it to `upwind deploy` from the environment or an `--env-file`. Check with `upwind preview`, which gives Functions only those secrets.
:::

:::details[A `NEXT_PUBLIC_*` value is stale after changing it]
It was written into the browser code when you built. Build and deploy again.
:::

:::details[`UPWIND_DURABLE_OBJECTS` in `.env` has no effect]
Local resources start before Next.js reads `.env`. Set it in the shell or the `dev` script.
:::

:::details[`process.env.UPWIND_D1` is undefined]
Storage is a binding, not a variable. Use `import db from '@stayingupwind/sdk/db'`, or `d1('UPWIND_D1')`.
:::

## Related

::::cards
:::card{title="Environment variables reference" href="/docs/reference/environment-variables"}
Every variable Upwind reads or sets, in one table.
:::

:::card{title="Project configuration" href="/docs/develop/configuration"}
Where `deploy.secrets` and the other settings go.
:::

:::card{title="Deploy to Cloudflare" href="/docs/deploy/cloudflare"}
Run `upwind deploy` with your secrets.
:::

:::card{title="Scheduled work" href="/docs/storage/scheduled-work"}
Cron routes and `CRON_SECRET`.
:::
::::
