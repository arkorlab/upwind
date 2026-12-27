---
title: Storage and services
sidebar: Overview
description: What `@stayingupwind/sdk` gives an app — a D1 database, a KV namespace and an R2 bucket with nothing to configure — how it finds them locally and when deployed, and every subpath it exports.
---

Upwind gives a Next.js app its own storage without a line of configuration: a D1 database, a KV namespace and an R2 bucket. `upwind dev` and `upwind build` run them on your machine, on the same runtime a deployment uses, and keep their data in `.upwind/`. A deployed Function publishes the storage its host attached. Your code reads both the same way, through `@stayingupwind/sdk`. This page explains how that works, what the SDK reads, and every subpath it exports. Each kind of storage and each service has a page of its own.

```tsx title="app/page.tsx"
import db from '@stayingupwind/sdk/db';
import { connection } from 'next/server';
import { Suspense } from 'react';

async function Posts() {
  await connection(); // Read when a visitor asks, not while the page is built.
  const { results } = await db
    .prepare('select id, title from posts order by id desc')
    .all<{ id: number; title: string }>();

  return (
    <ul>
      {results.map((post) => (
        <li key={post.id}>{post.title}</li>
      ))}
    </ul>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Posts />
    </Suspense>
  );
}
```

There is no configuration file, no client to construct and no credentials anywhere in that code. `db` is Cloudflare's own `D1Database`, so everything Cloudflare documents for D1 works on it. `connection()` under `<Suspense>` leaves the query to the request, because the build of a deployment has no storage to read: see [Storage during a build](#storage-during-a-build).

## Before you begin

- **An app wired to Upwind.** Its `dev` script runs `upwind dev` and its `build` script runs `upwind build`. A plain `next dev` or `next build` publishes no storage. See [Quick start](/docs/get-started/quick-start) or [Add Upwind to an existing app](/docs/get-started/existing-app).
- **Node.js 24.10 or later**, as for the rest of Upwind.
- **No account.** Local storage needs no Cloudflare account, no token and no network.

Install the SDK in the app:

::pm{type="install" pkg="@stayingupwind/sdk"}

Install it at the same version as `upwind`. The SDK refuses to read storage published by a different release (see [Troubleshooting](#troubleshooting)).

:::prompt{title="Add Upwind storage to this app" description="Paste into a coding agent in an app that already runs `upwind dev`. It installs the SDK, adds a temporary route that reads and writes all three stores, checks it, and removes it."}
Add Upwind's built-in storage to this Next.js app and prove it works.

1. Check that `package.json` has `"dev": "upwind dev"` and `"build": "upwind build"`, and note the installed version of `upwind`. If the scripts are different, stop and tell me.
2. Install `@stayingupwind/sdk` as a dependency, at the same version as `upwind`, with the package manager this project already uses.
3. Create a temporary `app/storage-check/route.ts` with a `GET` handler that:
   - calls `await connection()` from `next/server` first, so it runs at request time;
   - imports `db` from `@stayingupwind/sdk/db`, `kv` from `@stayingupwind/sdk/kv` and `blob` from `@stayingupwind/sdk/blob` (default imports);
   - runs `create table if not exists visits (id integer primary key, at text not null)`, inserts one row with the current ISO time using a prepared statement with `.bind()`, and reads `select count(*) as n from visits` with `.first<{ n: number }>()`;
   - writes the key `last-check` to KV and reads it back;
   - writes `storage-check.txt` to the bucket and reads it back with `.text()`;
   - returns all three results with `Response.json`.
4. Start the dev script in the background, wait for `http://localhost:3000/__upwind/health` to answer 200, then fetch `http://localhost:3000/storage-check` twice. The visit count must go up between the two answers. Stop the dev server.
5. Confirm `.upwind/` exists and is listed in `.gitignore`; add it if it is not.
6. Delete `app/storage-check/` again. Anyone who can reach it writes to all three stores on every request, so it must not reach a deployment.

Do not change any existing page, layout or configuration file. Report the files you created, changed or deleted, the two JSON answers, and any line the dev server printed that starts with `upwind:`.
:::

## What an app gets with no configuration

Locally, `upwind dev` and `upwind build` bind three stores to every project, under fixed names:

| Binding name | Kind         | Read it with                                                         |
| ------------ | ------------ | -------------------------------------------------------------------- |
| `UPWIND_D1`  | D1 database  | `import db from '@stayingupwind/sdk/db'`, or `d1('UPWIND_D1')`       |
| `UPWIND_KV`  | KV namespace | `import kv from '@stayingupwind/sdk/kv'`, or `kv('UPWIND_KV')`       |
| `UPWIND_R2`  | R2 bucket    | `import blob from '@stayingupwind/sdk/blob'`, or `blob('UPWIND_R2')` |

You rarely need the names. Each default export resolves to _the one of its kind_, whatever it is called (the next section). That is what lets the same code read the local stores in development and the stores a host attached in a deployment, whose names can be different.

:badge[Next release]{tone="next"} Name stores of your own in your configuration file, and you have those on your machine in place of these, under your names: see [Two databases in one project](#two-databases-in-one-project).

A deployment has the storage its host attached, and nothing else:

- **`upwind deploy`** binds exactly the stores your configuration file names. A project that names none is deployed with **no storage at all**. See [Storage on deploy](#storage-on-deploy).
- **Another host** that runs Upwind's bundle publishes whatever it attaches, under the names it chooses. Read its documentation for what it gives you.

Beyond the three stores, the same SDK reads storage and services a host registers: [Durable Objects](/docs/storage/durable-objects), [Workers AI](/docs/storage/ai), [Cloudflare Workflows](/docs/storage/workflows) and [private services](/docs/storage/services).

## The rule for a bare `db`

**Exactly one of a kind, whatever it is called.** With one D1 database published, `db` is that database. With none, or with more than one, `db` throws and says which of the two happened. With more than one, the error lists them, and the fix is to name the one you mean:

```ts title="lib/orders.ts"
import { d1 } from '@stayingupwind/sdk/db';

// In a function, not at the top of the file: a build loads the file too, and has no ORDERS.
export function orders() {
  const database = d1('ORDERS');
  if (database === undefined) throw new Error('ORDERS is not published in this run');
  return database;
}
```

- **No name is matched and no name is special.** The count is the whole rule. That is what lets one rule serve a project that was handed a database without asking and a project that declared a single database of its own, under a name of its choosing.
- **A named lookup never falls back.** `d1('ORDERS')` answers `undefined` when nothing is published under `ORDERS`, or when `ORDERS` is published as another kind of storage. It never quietly answers with some other database.
- **The same rule applies to every default export**: `kv`, `blob`, `durableObject`, `ai` and `workflow`.

| You have published                                      | `import db from '@stayingupwind/sdk/db'`         | `d1('NAME')`                           |
| ------------------------------------------------------- | ------------------------------------------------ | -------------------------------------- |
| One D1 database, under any name                         | That database                                    | That database, under its own name only |
| Two or more D1 databases                                | Throws, listing their names                      | The database of that name              |
| No D1 database, other storage                           | Throws, listing what is published                | `undefined`                            |
| Nothing at all (a plain `next dev`, a test runner)      | Throws, saying nothing was published in this run | `undefined`                            |
| A version of the published shape this SDK does not read | Throws, naming the version                       | Throws, naming the version             |

### Lazy default exports

The default exports are stand-ins that resolve the first time you use them. A module is evaluated before there is any storage to be, so `import db from '@stayingupwind/sdk/db'` never fails at import time. The failure, if there is one, happens at the line that wanted a database, where it can be read.

Two consequences:

- **Only property access resolves it.** `db.prepare(…)`, `'prepare' in db` and passing `db` to a library that reads its methods all resolve it. Nothing else does.
- **`console.log(db)` prints `{}`.** Inspecting an object asks for its property names, not its properties, so looking at a stand-in never starts any storage. To see what is published and under which names, call [`published()`](#see-what-is-published).

### Two databases in one project

To read several stores of a kind, look each one up by name: `d1('ORDERS')`, `kv('SESSIONS')`.

:badge[Next release]{tone="next"} **A name works the same on your machine as deployed.** `upwind dev` and `upwind build` bind a local store under each name your configuration file gives: every entry of `deploy.storage`, and each KV namespace, R2 bucket and D1 database of `deploy.bindings`. They are kept in `.upwind/`, and nothing on your account is read.

- **A kind you name has no default beside it.** With `deploy.storage: { ORDERS: 'd1' }`, the local database is `ORDERS`, and `UPWIND_D1` is not bound. The default export finds it all the same, as the one of its kind. A kind you name no store of keeps its default.
- **You keep the local data you have.** One store of each kind takes it over: the one named `UPWIND_D1`, `UPWIND_KV` or `UPWIND_R2` if there is one, or else the first of `deploy.storage`, then of `deploy.bindings`. The others start empty. Upwind remembers the choice in `.upwind/kept-stores.json`, so adding or reordering stores moves no data. A store you rename starts empty too, and its data waits under the old name.
- **A change to the configuration file restarts the dev server**, which then binds what the file names.
- **A mistake in the file does not stop the dev server.** It says what is wrong, binds the three defaults and serves the app.

With 0.9.0, only the three default stores are bound locally, and `d1('ORDERS')` is `undefined` on your machine. Two patterns work there:

- **Keep one of each kind** and use the default exports. Name the deployed store anything you like.
- **Name your deployed stores after the local ones** (`UPWIND_D1`, `UPWIND_KV`, `UPWIND_R2`) when you want to look them up by name in both places.

## What it reads

The SDK reads one thing: `globalThis[Symbol.for('upwind.resources')]`. It holds a version number and the published bindings by name. It never reads an environment variable, and it never reads a binding of the platform's that the publisher did not list, whatever your app names.

The SDK writes nothing there. Two publishers write it, by the same function and to the same rules:

- **`upwind dev` and `upwind build`** start a local runtime, bind the project's local storage to it, and publish those bindings in the process your code runs in, before any of your code is evaluated.
- **A deployment's Function** publishes the bindings its host listed, as the runtime is evaluated. A module that reads storage at its top level, such as `drizzle(db)`, finds it there too. Queries still run only inside a request, as for any Cloudflare binding.

Reading the symbol has three answers, and the SDK keeps them apart:

| What is there                        | What the SDK does                                                                                                                                                                       |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Published storage**                | Answers with Cloudflare's own object, or `undefined` from a named lookup for a name that is not there.                                                                                  |
| **Nothing published**                | No storage in this run at all. A plain `next dev`, a plain `next build` or a test runner is the usual reason. The default exports throw and say so; named lookups answer `undefined`.   |
| **A version this SDK does not read** | `upwind` and `@stayingupwind/sdk` come from different releases. Every accessor throws, naming the version. This is never reported as "nothing published", because the fix is different. |

### See what is published

```ts title="app/debug/storage/route.ts"
import { published } from '@stayingupwind/sdk';
import { connection } from 'next/server';

export async function GET() {
  await connection();
  const found = published();
  if (found === undefined) {
    return Response.json({ published: false });
  }
  return Response.json({
    version: found.version,
    resources: Object.entries(found.resources).map(([name, entry]) => [name, entry.type]),
  });
}
```

`published()` returns `undefined` when nothing is published, and throws for a version it cannot read. Otherwise it returns an object whose `resources` cannot be changed:

| Field       | Type                                                 | What it is                                                               |
| ----------- | ---------------------------------------------------- | ------------------------------------------------------------------------ |
| `version`   | `number`                                             | The shape of what is published. This SDK reads version `1`.              |
| `resources` | `Record<string, { type: string; binding: unknown }>` | Every binding by the name it was bound under. Frozen, every level of it. |

`type` is a plain string, because a newer publisher may publish a kind this SDK has never heard of. The kinds there are today:

| `type`                     | What it is                        | Read it with                                               |
| -------------------------- | --------------------------------- | ---------------------------------------------------------- |
| `d1`                       | A D1 database                     | `d1(name)`, `@stayingupwind/sdk/db`                        |
| `kv_namespace`             | A KV namespace                    | `kv(name)`, `@stayingupwind/sdk/kv`                        |
| `r2_bucket`                | An R2 bucket                      | `blob(name)`, `@stayingupwind/sdk/blob`                    |
| `durable_object_namespace` | A Durable Object namespace        | `durableObject(name)`, `@stayingupwind/sdk/durable-object` |
| `ai`                       | A Workers AI inference capability | `ai(name)`, `@stayingupwind/sdk/ai`                        |
| `workflow`                 | A Cloudflare Workflow             | `workflow(name)`, `@stayingupwind/sdk/workflow`            |
| `service`                  | A private service                 | `service(name)`, `@stayingupwind/sdk/service`              |

## Types

The SDK ships the storage types it hands out — `D1Database`, `KVNamespace`, `R2Bucket`, `DurableObjectNamespace` and the rest — imported from [`@cloudflare/workers-types`](https://www.npmjs.com/package/@cloudflare/workers-types), which it depends on. They are imported rather than assumed as globals, so your `tsconfig.json` needs no `types` entry and no reference to Cloudflare for any of it.

Use the types for your own declarations by importing them from the same package. npm hoists it beside the SDK; pnpm does not, so with pnpm add it to your own dev dependencies first:

::pm{type="install" pkg="@cloudflare/workers-types" dev}

```ts title="lib/posts.ts"
import type { D1Database } from '@cloudflare/workers-types';
import db from '@stayingupwind/sdk/db';

export async function latestPosts(database: D1Database = db) {
  const { results } = await database
    .prepare('select id, title from posts order by id desc limit 10')
    .all<{ id: number; title: string }>();
  return results;
}
```

They are Cloudflare's types, not the DOM's that the rest of a Next.js app is checked against: an R2 object's `body` is Cloudflare's `ReadableStream`, and `put` and `writeHttpMetadata` want Cloudflare's `Blob` and `Headers`. At run time they are the same objects, but where the two meet, `next build`'s type check refuses them until you cast. [Serve a file](/docs/storage/blob#serve-a-file) shows the casts.

## Local data in `.upwind/`

`upwind dev` and `upwind build` keep the project's local storage in `.upwind/`, a directory beside `.next/` and `.arkor/`. It is this machine's copy of this project and nothing else: no deployment ever reads it.

| Path                                        | What it holds                                                                                                                                                                                           |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.upwind/d1/`, `.upwind/kv/`, `.upwind/r2/` | The data of the local D1 database, KV namespace and R2 bucket, kept by the local runtime.                                                                                                               |
| Other subdirectories                        | The local runtime's own cache (`cache/`), and the data of [local Durable Objects](/docs/storage/durable-objects) (`do/`) and [local Cloudflare Workflows](/docs/storage/workflows), when you have them. |
| `.upwind/owners/`                           | One empty file per process that is using the storage, named by its process id.                                                                                                                          |
| `.upwind/kept-stores.json`                  | :badge[Next release]{tone="next"} Which of [the stores you name](#two-databases-in-one-project) holds the local data from before you named any.                                                         |
| `.upwind/auth/secret`                       | The development signing key of [`@stayingupwind/auth`](/docs/storage/auth), when the project has an auth config.                                                                                        |

- **Data survives restarts.** Stop and start `upwind dev`, and your rows, keys and objects are still there.
- **Delete `.upwind/` to start from empty.** It is local data, and nothing else depends on it. Deleting it also deletes local Durable Object data and the development auth key, which signs everybody out.
- **Keep it out of git.** `create-upwind` writes `.upwind/` into `.gitignore`. Add it to an existing app's `.gitignore` yourself.
- **One process at a time.** A directory of storage belongs to one runtime. Several can read it, but a write from a second one fails inside the runtime and leaves that query unanswered. So each run writes its process id into `.upwind/owners/`, and a run that finds another live process there publishes **no storage** and says so. In practice: do not run `upwind build` while `upwind dev` is running on the same project, and do not run two `upwind dev` servers on one project.

:::caution[A build next to a running dev server has no storage]
`upwind build` started while `upwind dev` runs on the same project publishes no storage for its prerendering. A page that reads storage while it prerenders then fails the build. Stop the dev server first.
:::

The local runtime runs at the compatibility date the adapter builds Functions against, so local storage behaves as a deployment's does rather than as whatever the installed runtime defaults to.

## Storage during a build

A page can read the project's storage while it prerenders. `generateStaticParams` reading its slugs out of D1 is the case this is for:

```tsx title="app/posts/[slug]/page.tsx"
import db from '@stayingupwind/sdk/db';

export async function generateStaticParams() {
  // Next.js's dev server calls this in a process of its own, which has no storage.
  if (process.env.NODE_ENV === 'development') return [{ slug: 'any' }];
  const { results } = await db.prepare('select slug from posts').all<{ slug: string }>();
  return results.map(({ slug }) => ({ slug }));
}

export default async function Post({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const post = await db
    .prepare('select title, body from posts where slug = ?')
    .bind(slug)
    .first<{ title: string; body: string }>();
  return post === null ? (
    <p>Not found</p>
  ) : (
    <article>
      <h1>{post.title}</h1>
      {post.body}
    </article>
  );
}
```

`upwind build` makes that possible: it hands the process that prerenders pages a runtime bound to `.upwind/`, the same storage `upwind dev` uses. What it costs, and when it does not happen:

- **Only with the SDK installed.** `upwind build` publishes storage only when `@stayingupwind/sdk` can be resolved from the project (directly, hoisted, or in a pnpm store above it). A project without it builds exactly as before.
- **Pages are prerendered in one process.** A directory of storage belongs to one runtime at a time, so `upwind build` asks the adapter to render in one process (`experimental.cpus = 1`), and the build says so: `this build has the project's local storage in it, so its pages are rendered in one process`. A large app notices. If you set `experimental.cpus` yourself, your value stands, and a page that reads storage while it prerenders then fails in every process but one.
- **`upwind dev` publishes nothing to `generateStaticParams`.** Next.js's dev server calls it in a process of its own, where a read of the storage throws and the page answers 500. Give the dev server a list that needs no storage, as above.
- **With `cacheComponents`, cache the page's read too.** Next.js refuses an uncached one outside `<Suspense>` while it prerenders: move the query into a function marked `"use cache"`.
- **A plain `next build` publishes nothing.** It still writes the same `.arkor/` bundle when `next.config` names the adapter. What it cannot do is prerender a page that reads storage, and the SDK says exactly that when it happens.
- **On Vercel** (`VERCEL` is set), `upwind build` names no adapter and publishes no storage.
- **The native Node.js target** (`upwind build --target=node`) starts no local Cloudflare storage.
- **`upwind deploy`'s own build** publishes no storage while pages prerender, on purpose: a deployment's pages are never rendered from a development database.

:::caution[Prerendered pages are built from your local data]
What `upwind build` prerenders is read from `.upwind/` on the machine that builds. If you deploy that bundle with a host that does not rebuild, its static pages show your development rows. When pages must show the deployed database's data, read it at request time: call `await connection()` from `next/server` before the first query, and put the component under `<Suspense>` so the rest of the page can still be prerendered.
:::

```tsx title="app/dashboard/orders.tsx"
import db from '@stayingupwind/sdk/db';
import { connection } from 'next/server';

export async function Orders() {
  // Request time only: the surrounding shell can still be prerendered.
  await connection();
  const { results } = await db
    .prepare('select id, total from orders')
    .all<{ id: number; total: number }>();
  return (
    <ul>
      {results.map((order) => (
        <li key={order.id}>{order.total}</li>
      ))}
    </ul>
  );
}
```

Route Handlers that serve `POST`, and Server Actions, already run at request time.

## Storage on deploy

`upwind deploy` gives an app only the storage its configuration names. Name each store in `deploy.storage`, in `upwind.config.ts` (or `upwind.jsonc`, `upwind.json`) beside `next.config`:

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    storage: {
      UPWIND_D1: 'd1',
      UPWIND_KV: 'kv',
      UPWIND_R2: 'r2',
    },
  },
};
```

| Field            | Type                                   | What it does                                                                                                                                                                                                                                               |
| ---------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deploy.storage` | `Record<string, 'd1' \| 'kv' \| 'r2'>` | Each key is a binding name, as your code reads it; each value is its kind. Every store listed is made on the account under the project's name, and bound to every Function of every deployment. A store not listed is not there, whatever your code reads. |

- **Binding names** match `^[A-Za-z_$][\w$]{0,63}$`: up to 64 letters, digits, `_` and `$`, not starting with a digit. A name the host binds in every Function itself, such as `ARKOR_RESOURCES`, is refused.
- **Any name works, on your machine and deployed.** :badge[Next release]{tone="next"} `upwind dev` and `upwind build` bind the stores listed here [under the same names](#two-databases-in-one-project). With 0.9.0, use the local names (`UPWIND_D1`, `UPWIND_KV`, `UPWIND_R2`) for a store you look up by name: the default exports work with any name.
- **What the account holds.** For a project named `shop`, `UPWIND_D1` becomes a D1 database `shop-d1-upwind-d1`, `UPWIND_R2` an R2 bucket `shop-r2-upwind-r2`, and `UPWIND_KV` a KV namespace titled `upwind:shop:kv:UPWIND_KV`. A database or bucket name longer than 63 characters is shortened and given a hash of the binding name. Two bindings that would get the same account name are refused: rename one.
- **A store you already have goes in `deploy.bindings`.** :badge[Next release]{tone="next"} It is bound with the data it holds, and this SDK finds it like the others. See [Stores you already have](/docs/deploy/cloudflare#stores-you-already-have). With 0.9.0, a D1 database, KV namespace or R2 bucket made outside this project is not bound directly, and [the FAQ](/docs/resources/faq#can-i-connect-my-existing-kv-namespace-r2-bucket-or-d1-database) has two ways to go on with its data.
- **`deploy.bindings` binds other resources too**, such as a Hyperdrive configuration or another Worker: see [Resources already on your account](/docs/deploy/cloudflare#resources-already-on-your-account).
- **The stores start empty.** Nothing of `.upwind/` is uploaded. Create your tables against the deployed database yourself; see [Database (D1)](/docs/storage/database).
- **The token needs** **D1: Edit** where `deploy.storage` names a database, besides the permissions every deploy needs. See [Deploy to Cloudflare](/docs/deploy/cloudflare).
- **Storage outlives deployments.** `upwind destroy --yes` deletes everything a deploy made but the stores `deploy.storage` names; it deletes those, with their data, only with `--include-storage`.
- **`upwind preview`** binds a fresh, empty store of each kind `deploy.storage` names, under the same names, and discards them when it stops. :badge[Next release]{tone="next"} It does the same for the stores of `deploy.bindings`. It reads nothing of `.upwind/`. See [Preview the build](/docs/deploy/preview).
- **The native Node.js target** refuses a project whose configuration names `deploy.storage`: `native Node deployments do not provide host cron jobs, route gates, Cloudflare storage bindings, or edge CSP nonces`.

## Every subpath

| Import                              | What it is                                                                                                                                                                                            | Page                                             |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `@stayingupwind/sdk`                | Every lookup by name — `d1`, `kv`, `blob`, `durableObject`, `ai`, `service`, `workflow` — and `published()`, plus the `AiInference`, `Published`, `PublishedResource` and `CloudflareWorkflow…` types | [Reference](/docs/reference/sdk)                 |
| `@stayingupwind/sdk/db`             | The one D1 database (default), and `d1(name)`                                                                                                                                                         | [Database (D1)](/docs/storage/database)          |
| `@stayingupwind/sdk/kv`             | The one KV namespace (default), and `kv(name)`                                                                                                                                                        | [Key-value (KV)](/docs/storage/kv)               |
| `@stayingupwind/sdk/blob`           | The one R2 bucket (default), and `blob(name)`                                                                                                                                                         | [Object storage (R2)](/docs/storage/blob)        |
| `@stayingupwind/sdk/ai`             | The one Workers AI binding (default), `ai(name)`, and the `AiInference` type                                                                                                                          | [Workers AI](/docs/storage/ai)                   |
| `@stayingupwind/sdk/durable-object` | The one Durable Object namespace (default), and `durableObject(name)`                                                                                                                                 | [Durable Objects](/docs/storage/durable-objects) |
| `@stayingupwind/sdk/workflow`       | The one Cloudflare Workflow (default), `workflow(name)`, and its types                                                                                                                                | [Workflows](/docs/storage/workflows)             |
| `@stayingupwind/sdk/service`        | `service(name)`: a private service binding                                                                                                                                                            | [Private services](/docs/storage/services)       |
| `@stayingupwind/sdk/logs`           | `setLogContext()`: your own identifiers on an invocation's runtime logs                                                                                                                               | [Observability](/docs/develop/observability)     |
| `@stayingupwind/sdk/errors`         | `captureException()`: a caught exception sent to the host's reporter; `setErrorFilter()`: which errors it leaves out                                                                                  | [Observability](/docs/develop/observability)     |
| `@stayingupwind/sdk/websocket`      | `handleNodeWebSocket()`: an existing Node.js WebSocket server in a Route Handler                                                                                                                      | [WebSockets](/docs/develop/websockets)           |

Every entry point is side-effect free: importing one makes no request, starts no storage and adds no request-time lookup to a host.

## Troubleshooting

Every message below is printed as written; the parts in angle brackets are filled in.

| You see                                                                                                                                                   | Why                                                                                                                                                        | Fix                                                                                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `` `db` found no storage published in this run, so there is no D1 database to reach: … ``                                                                 | Nothing published storage in this process: a plain `next dev`, a plain `next build`, a test runner, or a deploy's own build while prerendering.            | Run the app with `upwind dev` and build with `upwind build`. In tests, give the code a database yourself. For a deploy, read storage at request time (`await connection()`). |
| `` `db` found no D1 database among the storage published in this run, which is <names> ``                                                                 | Storage is published, but none of it is a D1 database. Deployed with `upwind deploy`, `deploy.storage` names no `d1`.                                      | Add a `d1` entry to `deploy.storage`, or ask your host for a database.                                                                                                       |
| `` `db` found 2 D1 databases published — A, B — and will not choose between them: name the one you mean, `d1('A')` from '@stayingupwind/sdk/db' ``        | More than one of the kind is published.                                                                                                                    | Use `d1(name)` for each.                                                                                                                                                     |
| `@stayingupwind/sdk reads version 1 of a project's published storage, and this run published <what> — …`                                                  | `upwind` and `@stayingupwind/sdk` come from different releases.                                                                                            | Install both at the same version.                                                                                                                                            |
| `upwind: another process (<pid>) is already using this project's local storage (.upwind/), so nothing is published in this run — …`                       | A dev server, or a build, already holds the storage.                                                                                                       | Stop the other process. If nothing is using it, delete `.upwind/owners/`.                                                                                                    |
| `upwind: this project's local storage did not come up within 20s, so nothing is published in this run`                                                    | The local runtime did not start, or a probe read never answered.                                                                                           | Restart. If it persists, move `.upwind/` aside and start again.                                                                                                              |
| ``upwind: could not start this project's local storage (<reason>) — nothing is published, so `db`, `kv()` and `blob()` will find nothing in this run``    | The local runtime failed to start, for the reason given.                                                                                                   | Fix the reason; the dev server keeps serving the app without storage meanwhile.                                                                                              |
| `d1('ORDERS')` is `undefined` in development                                                                                                              | :badge[Next release]{tone="next"} Your configuration file does not name `ORDERS`. With 0.9.0, only `UPWIND_D1`, `UPWIND_KV` and `UPWIND_R2` exist locally. | Name it in `deploy.storage` or `deploy.bindings`. With 0.9.0, use the default exports, or name your deployed stores after the local ones.                                    |
| `upwind: <file> could not be read, so this run binds the default stores and none under a name the file gives: <reason>` :badge[Next release]{tone="next"} | The configuration file has a mistake, or `@stayingupwind/adapter` is missing or of another version than `upwind`.                                          | Fix the reason. `upwind deploy --dry-run` reads the same file, and reports every problem in it.                                                                              |
| `upwind: the store <name> is not bound in this run, because the name is taken: …` :badge[Next release]{tone="next"}                                       | The configuration names it twice, or a Durable Object, a Workflow or an AI binding of the project has the name.                                            | Rename one of the two.                                                                                                                                                       |

## Related

::::cards
:::card{title="Database (D1)" href="/docs/storage/database"}
Queries, prepared statements, batches, schema setup, Drizzle, and how cached pages follow writes.
:::

:::card{title="PostgreSQL, MySQL, MongoDB and Redis" href="/docs/storage/external-databases"}
A database of your own, with the driver your app already uses.
:::

:::card{title="Key-value (KV)" href="/docs/storage/kv"}
`get`, `put`, `list`, expiration and metadata on the project's namespace.
:::

:::card{title="Object storage (R2)" href="/docs/storage/blob"}
Uploads from Server Actions and Route Handlers, and streaming objects back.
:::

:::card{title="SDK reference" href="/docs/reference/sdk"}
Every export of `@stayingupwind/sdk`, with its signature.
:::
::::
