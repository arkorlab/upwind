---
title: Durable Objects
sidebar: Durable Objects
description: Write Durable Object classes beside your Next.js app, run them locally with SQLite storage, and call them from routes with `@stayingupwind/sdk/durable-object` — registrations, local behaviour, builds and hosts.
---

A Durable Object is a class of yours that Cloudflare runs as one instance per name, anywhere in the world, with its own strongly consistent storage. Use one where many requests must agree: a counter, a rate limiter, a chat room, a document being edited, a queue. With Upwind you write the class in your project, run it under `upwind dev`, and call it from your routes through `@stayingupwind/sdk/durable-object`.

**In production,** a host that registers the class runs it. On your own Cloudflare account, deploy the class with Wrangler as a Worker of its own, and [bind its namespace](/docs/deploy/cloudflare#resources-already-on-your-account) in `deploy.bindings`. Your routes then [read it from `env`](/docs/deploy/cloudflare#read-a-binding-in-your-code), :badge[Next release]{tone="next"} or by name with `durableObject()`, as below.

```ts title="app/api/visits/route.ts"
import { durableObject } from '@stayingupwind/sdk';

import type { Counter } from '@/src/objects/counter';

export async function POST() {
  const counters = durableObject<Counter>('COUNTERS');
  if (counters === undefined) return new Response('Counters unavailable', { status: 503 });
  return Response.json({ visits: await counters.getByName('home').increment() });
}
```

## Before you begin

- **`upwind`, `@stayingupwind/adapter` and `@stayingupwind/sdk`** installed in the project, all from the same release. The local runtime bundles your class with the adapter, so it must be installed even under `upwind dev`.

  ::pm{type="install" pkg="@stayingupwind/sdk"}

- **The registration** — a binding name, a module path and a class name — from your host, or chosen by you for local work.

:::prompt{title="Add a Durable Object counter" description="Paste into a coding agent in an app that runs `upwind dev`. It writes a SQLite-backed Durable Object, a route that calls it, and runs both locally."}
Add a Durable Object to this Next.js app, run locally by Upwind.

1. Confirm `package.json` has `upwind` and `@stayingupwind/adapter` (dev dependencies) and `@stayingupwind/sdk`, all at the same version; install what is missing with this project's package manager.
2. Create `src/objects/counter.ts` exporting `class Counter extends DurableObject` (import `DurableObject` from `cloudflare:workers`). In the constructor, call `super(ctx, env)` and create a table with `ctx.storage.sql.exec('create table if not exists counter (value integer not null)')`, inserting a `0` row when it is empty. Add a method `increment(): number` that adds one and returns the new value with `this.ctx.storage.sql.exec<{ value: number }>('select value from counter').one().value`.
3. Create `app/api/visits/route.ts` with a `POST` that gets `durableObject<Counter>('COUNTERS')` from `@stayingupwind/sdk` (with `import type { Counter }` — a type-only import), answers 503 when it is `undefined`, and otherwise returns `Response.json({ visits: await counters.getByName('home').increment() })`.
4. Keep `next build`'s type check passing: install `@cloudflare/workers-types` as a dev dependency and start `src/objects/counter.ts` with `/// <reference types="@cloudflare/workers-types" />`, keeping `skipLibCheck: true` in `tsconfig.json`, or tell me what you chose instead.
5. Start the dev server with the registration in its environment: `UPWIND_DURABLE_OBJECTS='[{"name":"COUNTERS","module":"src/objects/counter.ts","className":"Counter"}]'` before the dev script (on Windows, set the variable in the shell first). Wait for `http://localhost:3000/__upwind/health` to answer 200, send `POST http://localhost:3000/api/visits` twice and confirm the count goes up by one. Stop the server.

Do not put the registration in a `.env` file, and do not change other routes or configuration. Report the files you created, the counts you saw, and any line the dev server printed starting with `upwind:`.
:::

## Write the class

A class is a module of your project that exports it by name and extends `DurableObject` from `cloudflare:workers`:

```ts title="src/objects/counter.ts"
/// <reference types="@cloudflare/workers-types" />
import { DurableObject } from 'cloudflare:workers';

type Env = Record<string, unknown>; // the bindings the host gives the class

export class Counter extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec('create table if not exists counter (value integer not null)');
    if (ctx.storage.sql.exec('select value from counter').toArray().length === 0) {
      ctx.storage.sql.exec('insert into counter (value) values (0)');
    }
  }

  /** Called by RPC: counters.getByName('home').increment() */
  increment(): number {
    this.ctx.storage.sql.exec('update counter set value = value + 1');
    return this.ctx.storage.sql.exec<{ value: number }>('select value from counter').one().value;
  }

  /** Called by fetch: counters.getByName('home').fetch(request) */
  fetch(): Response {
    return Response.json({ value: this.increment() });
  }
}
```

- **It is bundled on its own**, apart from every Next.js Function, into a small Worker of its own. Nothing of Next.js is in it, and nothing of it is in your app's Functions.
- **Storage is SQLite.** Every namespace is created with SQLite storage: `this.ctx.storage.sql`, and the key-value methods `this.ctx.storage.get` and `put`, both work.
- **What it may import.** Anything your project can bundle, `cloudflare:*` modules, and Node.js built-ins (the class runs with `nodejs_compat`; a `require()` of a built-in becomes an import of it). An imported `.wasm` file travels with it as a compiled WebAssembly module. The bare specifier `server-only` is an empty module in the class's bundle, as in Next.js's server bundles.
- **Its `env`** is what the host binds. Locally, it is the same storage your app sees — `env.UPWIND_D1`, `env.UPWIND_KV`, `env.UPWIND_R2`, the other registered namespaces, and any local Workers AI binding — so an object and a route read the same rows. :badge[Next release]{tone="next"} Stores your configuration file names are there [under those names](/docs/storage/overview#two-databases-in-one-project).
- **Never import it as a value from Next.js code.** Use `import type`, as above. A value import would pull a module that imports `cloudflare:workers` into your app's bundle.

:::note[Type-checking the class]
`next build` type-checks your app, and the class is part of that check as soon as a route imports its type: an `exclude` in `tsconfig.json` does not keep out a file that an included one imports. `cloudflare:workers`, `DurableObjectState` and `SqlStorage` are not types a Next.js project knows; Cloudflare's [`@cloudflare/workers-types`](https://www.npmjs.com/package/@cloudflare/workers-types) declares them. Install it as a dev dependency, and start each class file with `/// <reference types="@cloudflare/workers-types" />`, as above. That adds Cloudflare's globals to the app's check beside the DOM's; where the two conflict is inside declaration files, which `skipLibCheck: true` (in a Next.js project's `tsconfig.json`) leaves unchecked.

One difference reaches your own code: everywhere in the app, `await response.json()` becomes `unknown` instead of `any`, and a line that reads a field of it fails the check. Name its type: `(await response.json()) as Order`.
:::

## Register it

A registration names one class:

```json
[{ "name": "COUNTERS", "module": "src/objects/counter.ts", "className": "Counter" }]
```

| Field                | Rules                                                                                                                                                                                                        | What it is                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `name`               | `^[A-Za-z_]\w*$`, at most 64 characters, unique. Not `ARKOR_RESOURCES`, `ARKOR_RESOURCE_CHANGES` or `__proto__`.                                                                                             | The binding name your code asks for.                                                                                           |
| `module`             | Relative to the project directory, at most 1024 characters: no leading `/`, no `\`, no `:`, no `.` or `..` segment, no empty segment. It must resolve to a file inside the project, symbolic links followed. | The module that exports the class.                                                                                             |
| `className`          | `^[A-Za-z_$][\w$]*$`, at most 128 characters, not `default`.                                                                                                                                                 | The named export. Default exports are not accepted.                                                                            |
| `definitionRevision` | Optional positive integer.                                                                                                                                                                                   | A host's own revision of the definition, copied into the build unchanged. It changes nothing about the class or the namespace. |
| `container`          | Optional.                                                                                                                                                                                                    | A Container the object runs. See [Containers](/docs/storage/containers).                                                       |

A project has at most 10 registrations.

### For `upwind dev` and `upwind build`

Pass the registrations as JSON in the `UPWIND_DURABLE_OBJECTS` environment variable — the array your host exports, or one you write:

```sh
UPWIND_DURABLE_OBJECTS='[{"name":"COUNTERS","module":"src/objects/counter.ts","className":"Counter"}]' pnpm dev
```

- **Both commands read it.** `upwind dev` and `upwind build` run each class locally; `upwind build` (and any `next build` with the adapter) also builds each class into the deployment bundle.
- **Put it in the command's environment, not in `.env`.** Local storage starts before Next.js loads `.env` files.
- **Changing it needs a restart** of `upwind dev`. Editing a class, or anything it imports, restarts the dev server by itself.

### For a host

A host passes the same registrations to `createAdapter`, in the adapter module its build points `adapterPath` at. No project configuration key repeats them:

```js title="adapter.mjs"
import { createAdapter } from '@stayingupwind/adapter';

export default createAdapter({
  durableObjects: [{ name: 'COUNTERS', module: 'src/objects/counter.ts', className: 'Counter' }],
});
```

Each registration becomes a Function of its own in the bundle, `functions.durableObjects[name]`, whose module re-exports the class as `UpwindDurableObject`. The bundle is version 5, or 6 when the app's Functions are split, so a host that does not know Durable Objects refuses it instead of dropping the code. The host deploys one owner Worker per registration with a SQLite namespace exporting `UpwindDurableObject`, and binds that namespace to the app's Functions under `name`. Nothing is instantiated while building or publishing. See [Build output](/docs/concepts/build-output) and the [adapter reference](/docs/reference/adapter).

## Call it

| Import                                                                                             | What you get                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import { durableObject } from '@stayingupwind/sdk'` or `from '@stayingupwind/sdk/durable-object'` | `durableObject<T>(name: string): DurableObjectNamespace<T> \| undefined` — the namespace bound under that name, or `undefined` when nothing is, or when that name is another kind of binding. |
| `import counters from '@stayingupwind/sdk/durable-object'`                                         | The one namespace published in this run, whatever it is called; throws at first use when there is none or more than one.                                                                      |

Both give you Cloudflare's own `DurableObjectNamespace`; the SDK adds no network call and no proxy. Pass the class as `T` to `durableObject<T>()` and its methods are typed on the stub:

```ts title="app/rooms/[room]/actions.ts"
'use server';

import { durableObject } from '@stayingupwind/sdk';

import { currentUser } from '@/lib/session';
import type { ChatRoom } from '@/src/objects/chat-room';

export async function post(room: string, text: string) {
  const user = await currentUser(); // throws without a session
  const rooms = durableObject<ChatRoom>('ROOMS');
  if (rooms === undefined) throw new Error('ROOMS is not bound');
  return rooms.getByName(room).post(user.name, text.slice(0, 2000)); // RPC: a method of ChatRoom
}
```

A Server Action is a public endpoint, and the object answers whoever your app lets through, so the author comes from the session, not from an argument. `currentUser()` is the helper in [Authentication](/docs/storage/auth#check-who-is-asking-where-you-write).

| Namespace method                                                | What it does                                                                                                                                               |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getByName(name, options?)`                                     | The stub of the object with this name, created on first use.                                                                                               |
| `idFromName(name)`, `newUniqueId(options?)`, `idFromString(id)` | Make or parse an object id.                                                                                                                                |
| `get(id, options?)`                                             | The stub of the object with this id.                                                                                                                       |
| `jurisdiction(jurisdiction)`                                    | The namespace restricted to `'eu'`, `'fedramp'`, `'fedramp-high'` or `'us'`. Locally it throws `Jurisdiction restrictions are not implemented in workerd.` |

A stub has your class's public methods, called over RPC, and `fetch(request)`. `options.locationHint` places a new object near a region (`'wnam'`, `'enam'`, `'sam'`, `'weur'`, `'eeur'`, `'apac'`, `'apac-ne'`, `'apac-se'`, `'oc'`, `'afr'`, `'me'`); pass one only when you need it, since by default an object is placed near whoever first reaches it. See Cloudflare's [namespace API](https://developers.cloudflare.com/durable-objects/api/namespace/) and [data location](https://developers.cloudflare.com/durable-objects/reference/data-location/).

### In a page

A Server Component that calls an object during prerendering runs where the host may publish no bindings at all. Make the call at request time:

```tsx title="app/page.tsx"
import { durableObject } from '@stayingupwind/sdk';
import { connection } from 'next/server';
import { Suspense } from 'react';

import type { Counter } from '@/src/objects/counter';

async function Visits() {
  await connection();
  const visits = await durableObject<Counter>('COUNTERS')?.getByName('home').increment();
  return <p>{visits ?? '—'} visits</p>;
}

export default function Home() {
  return (
    <Suspense fallback={<p>…</p>}>
      <Visits />
    </Suspense>
  );
}
```

Route Handlers answering `POST` and Server Actions already run at request time.

## Locally

- **Each class runs in its own local Worker**, `upwind-object-<NAME>`, with a SQLite namespace kept in `.upwind/`. Objects keep their storage across restarts; deleting `.upwind/` deletes it.
- **Starting does not construct an object.** The namespace is published; your first call runs the constructor.
- **Edits restart the dev server.** A change to the class or to anything it imports — including TypeScript path aliases and package `imports`/`exports`, even ones not generated yet — restarts `upwind dev` and keeps the stored data.
- **An error a method throws reaches your route.** The call rejects with an error that has the class's own message.
- **A broken class does not take the rest down.** If a class fails to bundle or start, `upwind dev` prints `upwind: could not prepare a local Durable Object; other local resources remain available:` with the reason, keeps the database, KV and bucket, keeps the other healthy namespaces, and keeps watching the broken source so a fix restarts it.
- **A registration named like a default store** (say `UPWIND_KV`) keeps its name. The default store moves to an alias of its own, with its data and with the SDK's default export still finding it.
- **A plain `next dev` publishes nothing**, so `durableObject()` answers `undefined` and the default export throws.

## Where they run

| Where                           | Durable Objects                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind dev` and `upwind build` | Run locally, from `UPWIND_DURABLE_OBJECTS`.                                                                                                                                                                                                                                                                                                                                   |
| A host that registers them      | Run by the host, from its registrations. Placement, isolation, retention, updates and removal are the host's: read its documentation for deploys and rollbacks.                                                                                                                                                                                                               |
| `upwind preview`                | Refused: `<deployment> has Durable Objects of its own (COUNTERS), and a local stack runs none for it`.                                                                                                                                                                                                                                                                        |
| `upwind deploy`                 | Bound from a Worker of its own, [in `deploy.bindings`](/docs/deploy/cloudflare#resources-already-on-your-account). A build that registers the class itself is refused: `the build has Durable Objects of its own (COUNTERS), which a self-hosted deployment does not bind yet`. `--dry-run` proposes the Worker each class would live in, and the SQLite setup it would need. |
| `upwind build --target=node`    | Refused: `@stayingupwind/adapter: native Node deployments do not provide Cloudflare Durable Objects, Containers, or Workflows`. :badge[Next release]{tone="next"} The classes in `UPWIND_DURABLE_OBJECTS` are refused as well: up to 0.10.0 the build takes them, and a route that uses one answers 503.                                                                       |
| Vercel                          | Not available.                                                                                                                                                                                                                                                                                                                                                                |

## Limits

| Limit                     | Value                                        |
| ------------------------- | -------------------------------------------- |
| Registrations per project | 10                                           |
| Binding name              | 64 characters, `^[A-Za-z_]\w*$`              |
| Module path               | 1024 characters, inside the project          |
| Class name                | 128 characters, a named export               |
| Class bundle              | The same upload size bound as every Function |
| Storage backend           | SQLite                                       |

Everything else — requests per object, storage per object, CPU time — is Cloudflare's, under the host's account. See [Cloudflare's Durable Objects documentation](https://developers.cloudflare.com/durable-objects/).

## Troubleshooting

| You see                                                                                                           | Why                                                                                                                           | Fix                                                                                      |
| ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `durableObject('COUNTERS')` is `undefined`                                                                        | Nothing is published under that name: a plain `next dev`, a missing or misspelled registration, or the class failed to start. | Run `upwind dev` with `UPWIND_DURABLE_OBJECTS` set; read the `upwind:` lines it printed. |
| `upwind: could not prepare a local Durable Object; … install @stayingupwind/adapter to run local Durable Objects` | The adapter is not installed in the project.                                                                                  | Install `@stayingupwind/adapter` as a dev dependency.                                    |
| `… the installed adapter does not support Durable Objects; install matching upwind packages`                      | `upwind` and the adapter are from different releases.                                                                         | Install both from the same release.                                                      |
| `upwind: could not prepare a local Durable Object; …` followed by a JSON or schema error                          | `UPWIND_DURABLE_OBJECTS` is not valid JSON, or a registration breaks the rules above.                                         | Fix the JSON.                                                                            |
| `@stayingupwind/adapter: invalid Durable Object declarations in UPWIND_DURABLE_OBJECTS`                           | The same, during a build: the build fails.                                                                                    | Fix the JSON.                                                                            |
| `@stayingupwind/adapter: COUNTERS: the Durable Object module … does not exist or cannot be resolved`              | `module` names no file.                                                                                                       | Use a path relative to the project directory.                                            |
| `@stayingupwind/adapter: COUNTERS: the Durable Object module must be a file inside the project directory`         | `module` resolves outside the project, through a link for example.                                                            | Move the class into the project.                                                         |
| `@stayingupwind/adapter: COUNTERS: the Durable Object module … imports what cannot be resolved`                   | An import of the class cannot be found.                                                                                       | Install it, or fix the path; the lines below name each import.                           |
| `Cannot find module 'cloudflare:workers'` from the type check                                                     | The app's TypeScript has no Cloudflare types.                                                                                 | See [Type-checking the class](#write-the-class).                                         |

## Related

::::cards
:::card{title="Containers" href="/docs/storage/containers"}
Run a container image behind a Durable Object.
:::

:::card{title="Workflows" href="/docs/storage/workflows"}
Durable multi-step work, with the Workflow SDK or Cloudflare Workflows.
:::

:::card{title="WebSockets" href="/docs/develop/websockets"}
Route Handlers that upgrade, and when to coordinate them through an object.
:::

:::card{title="SDK reference" href="/docs/reference/sdk"}
`durableObject` and every other export, with signatures.
:::
::::
