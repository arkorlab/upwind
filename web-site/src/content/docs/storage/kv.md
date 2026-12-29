---
title: Key-value (KV)
sidebar: KV
description: Read and write the project's KV namespace with `@stayingupwind/sdk/kv` — get, put with expiry and metadata, list with cursors, consistency, caching, limits and deploy.
---

`@stayingupwind/sdk/kv` is the project's key-value store: a Cloudflare Workers KV namespace. It suits values you read far more often than you write — settings, feature flags, cached responses, sessions — keyed by a string. Locally, `upwind dev` and `upwind build` give every project one, kept in `.upwind/`. Deployed, it is the namespace your host attached. This page covers the whole API with examples, how KV differs from the database, and what to know before you deploy.

```ts title="lib/flags.ts"
import store from '@stayingupwind/sdk/kv';

export async function isEnabled(flag: string) {
  return (await store.get(`flag:${flag}`)) === 'on';
}
```

## Before you begin

- **An app that runs `upwind dev` and `upwind build`.** A plain `next dev` or `next build` publishes no namespace. See [Storage and services](/docs/storage/overview).
- **`@stayingupwind/sdk` installed**, at the same version as `upwind`:

  ::pm{type="install" pkg="@stayingupwind/sdk"}

- **No account, no setup.** The local namespace exists as soon as `upwind dev` starts, empty.

:::prompt{title="Store a site notice in KV" description="Paste into a coding agent in an app that runs `upwind dev` and has sign-in. It adds a notice that only administrators may set and every page reads, with an expiry."}
Add a site-wide notice to this Next.js app, stored in Upwind's built-in KV namespace. Only administrators may set or remove it.

1. Confirm `package.json` runs `upwind dev` and `upwind build`, and that `@stayingupwind/sdk` is installed at the same version as `upwind`; install it with this project's package manager if it is missing. Confirm the app has sign-in with `@stayingupwind/auth`: an `auth.ts` beside `app` that exports `auth`. If it has none, stop and tell me to add sign-in first.
2. If `lib/admin.ts` does not exist, create it exporting `adminSession(requestHeaders: Headers)`: it returns `await auth.api.getSession({ headers: requestHeaders })` only when that session is not `null`, `session.user.emailVerified` is true, and `session.user.email`, lowercased, is one of the comma-separated addresses in the `ADMIN_EMAILS` environment variable (trimmed, lowercased, empty entries ignored); otherwise `null`.
3. Create `lib/notice.ts` with `readNotice()` and `saveNotice(text, hours)`. Import the default export of `@stayingupwind/sdk/kv` as `store`. `readNotice()` returns `store.getWithMetadata<{ savedAt: string }>('site:notice', 'text')`. `saveNotice()` calls `store.put('site:notice', text, { expirationTtl: hours * 3600, metadata: { savedAt: new Date().toISOString() } })`; reject `hours` below 1.
4. Create `app/notice/page.tsx`: a page that renders, under `<Suspense>`, a Server Component that awaits `connection()` from `next/server`, reads the notice, and shows its text and `savedAt` (or "No notice") to everyone. Only when `await adminSession(await headers())` (`headers` from `next/headers`) is not `null`, it also shows a form whose Server Action (`'use server'`) reads `text` and `hours` from the form data, calls `saveNotice()`, and calls `revalidatePath('/notice')`, and a second button whose action calls `store.delete('site:notice')` and `revalidatePath('/notice')`. Each of the two actions begins by awaiting `adminSession(await headers())` itself and throwing `new Error('Not allowed')` when it is `null`, before it writes: a Server Action can be called directly, whatever the page shows.
5. Start the dev script in the background, wait for `http://localhost:3000/__upwind/health` to answer 200, and fetch `http://localhost:3000/__upwind/auth/get-session` once (in a new project, that request creates the sign-in tables). Then fetch `http://localhost:3000/notice` without signing in and confirm it answers 200 and its HTML has no `<form`. Stop the server.

Do not change any other page, layout or configuration file, and do not let either action write without the check. Report the files you created and anything the dev server printed starting with `upwind:`, and tell me to put my address in `ADMIN_EMAILS` in `.env.local` and sign in to see the form.
:::

## Get the namespace

| Import                                                                      | What you get                                                                                                                                                      |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import store from '@stayingupwind/sdk/kv'`                                 | The one KV namespace published in this run, whatever it is called. Throws at first use when there is none or more than one.                                       |
| `import { kv } from '@stayingupwind/sdk/kv'` or `from '@stayingupwind/sdk'` | `kv(name: string): KVNamespace \| undefined` — the namespace bound under that name, or `undefined` when nothing is, or when that name is another kind of storage. |

The default export is a stand-in that resolves on first use, so importing it never fails; the rule it follows is in [The rule for a bare `db`](/docs/storage/overview#the-rule-for-a-bare-db), and it is the same for KV. Name the import what you like — `store` here, because `kv` is the named export. The default local binding name is `UPWIND_KV`.

Both give you Cloudflare's own `KVNamespace`, unwrapped; its reference is [Cloudflare's KV documentation](https://developers.cloudflare.com/kv/).

## Read

`get` returns the value, or `null` when the key does not exist or has expired. Its second argument says what to turn the value into:

| Call                                         | Returns                                         |
| -------------------------------------------- | ----------------------------------------------- |
| `store.get(key)` or `store.get(key, 'text')` | `Promise<string \| null>`                       |
| `store.get<T>(key, 'json')`                  | `Promise<T \| null>` — the value parsed as JSON |
| `store.get(key, 'arrayBuffer')`              | `Promise<ArrayBuffer \| null>`                  |
| `store.get(key, 'stream')`                   | `Promise<ReadableStream \| null>`               |
| `store.get(key, { type, cacheTtl })`         | The same, with options                          |

```ts title="lib/settings.ts"
import store from '@stayingupwind/sdk/kv';

type Settings = { theme: 'light' | 'dark'; beta: boolean };

export async function settingsFor(userId: string): Promise<Settings> {
  return (
    (await store.get<Settings>(`settings:${userId}`, 'json')) ?? { theme: 'light', beta: false }
  );
}
```

- **`cacheTtl`** is how many seconds a deployed KV may keep the value cached at the location that read it. A longer time makes repeated reads faster and a change take longer to be seen there. It must be at least 30.
- **Several keys at once.** Pass an array of keys, with `'text'` or `'json'`, and you get a `Map` from each key to its value or `null`. At most 100 keys per call.

```ts
const values = await store.get(['flag:search', 'flag:chat', 'flag:beta'], 'text');
const searchOn = values.get('flag:search') === 'on';
```

`getWithMetadata` returns the value together with the metadata stored with it:

```ts
const { value, metadata } = await store.getWithMetadata<{ savedAt: string }>('site:notice', 'text');
// value: string | null; metadata: { savedAt: string } | null
```

It takes the same types and options as `get`, and an array of keys too.

## Write and delete

```ts title="app/settings/actions.ts"
'use server';

import store from '@stayingupwind/sdk/kv';

import { currentUser } from '@/lib/session';

// Each export is a public endpoint: the user comes from the session, and the key is built here.

export async function saveSettings(settings: { theme: string; beta: boolean }) {
  const user = await currentUser();
  const clean = {
    theme: settings.theme === 'dark' ? 'dark' : 'light',
    beta: settings.beta === true,
  };
  await store.put(`settings:${user.id}`, JSON.stringify(clean), {
    metadata: { savedAt: Date.now() },
  });
}

export async function saveDraft(text: string) {
  const user = await currentUser();
  await store.put(`draft:${user.id}`, text.slice(0, 10_000), { expirationTtl: 3600 });
}

export async function discardDraft() {
  const user = await currentUser();
  await store.delete(`draft:${user.id}`);
}
```

`currentUser()` reads the session and throws without one; it is in [Authentication](/docs/storage/auth#check-who-is-asking-where-you-write). A Server Action is a public endpoint, so a key built from what the caller sent — a `userId` argument, a key — would let anyone read or change anyone's.

`put(key, value, options?)` stores a `string`, an `ArrayBuffer`, an `ArrayBufferView` (such as a `Uint8Array`) or a `ReadableStream`. JSON is yours to serialise: `put` does not stringify an object, and throws a `TypeError` for one. It replaces whatever the key held, metadata and expiry included.

| `put` option    | Type                        | What it does                                                                                                   |
| --------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `expirationTtl` | `number`                    | Delete the key this many seconds from now. At least 60.                                                        |
| `expiration`    | `number`                    | Delete the key at this time, in seconds since the Unix epoch (not milliseconds). At least 60 seconds from now. |
| `metadata`      | any JSON-serialisable value | Stored with the value; `getWithMetadata` and `list` return it.                                                 |

`delete(key)` removes the key, and does nothing for one that does not exist.

## List keys

`list` returns keys in lexicographic order of their bytes, with each key's expiry and metadata, and a cursor for the next page:

| `list` option | Type     | What it does                                            |
| ------------- | -------- | ------------------------------------------------------- |
| `prefix`      | `string` | Only keys starting with this.                           |
| `limit`       | `number` | Keys per page. At most 1000, which is also the default. |
| `cursor`      | `string` | The `cursor` of the previous page, to continue from it. |

It returns `{ keys, list_complete, cursor }`: `keys` is an array of `{ name, expiration?, metadata? }`, and `cursor` is there while `list_complete` is `false`.

```ts title="lib/sessions.ts"
import store from '@stayingupwind/sdk/kv';

export async function sessionKeysOf(userId: string): Promise<string[]> {
  const names: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await store.list({ prefix: `session:${userId}:`, cursor });
    names.push(...page.keys.map((key) => key.name));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor !== undefined);
  return names;
}
```

Design keys for the prefixes you will list by: `session:<user>:<id>` lists one user's sessions with one prefix. `list` returns no values; read the ones you need with `get`, or keep what you need to show in the metadata.

## KV or the database

KV and [the database](/docs/storage/database) are both always there. They are good at different things:

|                                      | KV                                                   | Database (D1)                            |
| ------------------------------------ | ---------------------------------------------------- | ---------------------------------------- |
| Shape                                | A value per key                                      | Tables, queried with SQL                 |
| Reads                                | Fast and cached close to visitors                    | Every read reaches the database          |
| Writes                               | Seen everywhere within about a minute when deployed  | Seen by the next read                    |
| The same key written often           | Cloudflare allows about one write per second per key | Fine                                     |
| Several changes at once              | No transactions                                      | `batch` is one transaction               |
| Find by something other than the key | Only by prefix                                       | Any `where` clause                       |
| Cached pages follow writes           | No: revalidate yourself                              | Yes, in a Server Action or Route Handler |

Use KV for what is read everywhere and changed rarely: configuration, flags, rendered fragments, lookups, sessions. Use the database for counters, anything you query by more than its key, and anything that must be consistent the moment it is written.

:::caution[Locally, KV is consistent; deployed, it is not]
The local namespace is one store on your machine: a read always sees the write before it. A deployed KV namespace is eventually consistent — a value written at one location can take up to about a minute to be read at another, and a location that cached a key keeps serving the old value until its `cacheTtl` ends. Code that writes a key and reads it straight back in another request works in development and can fail when deployed. Keep what must be read back at once in the database.
:::

## Cached pages that read KV

Reads from KV are not tagged in `"use cache"` scopes, and writes to KV revalidate nothing. Tag the scopes that read it yourself, and revalidate after you write:

```tsx title="app/layout.tsx"
import store from '@stayingupwind/sdk/kv';
import { cacheTag } from 'next/cache';
import { connection } from 'next/server';
import { Suspense } from 'react';

async function notice() {
  'use cache';
  cacheTag('kv:site:notice');
  return store.get('site:notice');
}

async function Notice() {
  await connection(); // The build of a deployment has no KV to fill the cache from.
  const text = await notice();
  return text === null ? null : <p role="status">{text}</p>;
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Suspense>
          <Notice />
        </Suspense>
        {children}
      </body>
    </html>
  );
}
```

```ts title="app/admin/actions.ts"
'use server';

import store from '@stayingupwind/sdk/kv';
import { revalidateTag } from 'next/cache';
import { headers } from 'next/headers';

import { adminSession } from '@/lib/admin';

export async function setNotice(text: string) {
  // The whole site shows it: administrators only (see Authentication).
  if ((await adminSession(await headers())) === null) throw new Error('Not allowed');
  await store.put('site:notice', text.slice(0, 500));
  revalidateTag('kv:site:notice', 'max');
}
```

The tag name is yours; only the database's tag is set by Upwind. `"use cache"` needs `cacheComponents: true` in `next.config`. See [Caching](/docs/concepts/caching).

## Locally

- **One namespace by default, `UPWIND_KV`**, kept in `.upwind/` and shared by `upwind dev` and `upwind build`. Keys survive restarts. Delete `.upwind/` to start from empty.
- **Or the namespaces you name.** Each KV namespace of `deploy.storage` and `deploy.bindings` is bound locally under its own name, in place of `UPWIND_KV`. One of the local namespaces retains the keys from `UPWIND_KV`. See [Two databases in one project](/docs/storage/overview#two-databases-in-one-project).
- **Expiry works.** A key put with `expirationTtl` or `expiration` is gone once its time has passed.
- **The limits are enforced.** The local runtime refuses what Cloudflare refuses: a key over 512 bytes, a value over 25 MiB, metadata over 1024 bytes, an expiry under 60 seconds, a `cacheTtl` under 30.
- **One process at a time.** While `upwind dev` runs, an `upwind build` of the same project gets no storage. Stop the dev server before building.
- **A plain `next dev`, `next build` or test runner has no namespace.** The default export throws there, at first use: `` `kv` found no storage published in this run, so there is no KV namespace to reach: … ``. In unit tests, pass your functions a `KVNamespace` of your own.

## Deploy

To use an existing KV namespace, [list it in `deploy.bindings`](/docs/deploy/cloudflare#stores-you-already-have). To have `upwind deploy` create a new one, list it in `deploy.storage` as shown below.

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    storage: { UPWIND_KV: 'kv' },
  },
};
```

- **It is made empty**, once, as a KV namespace on your account titled `upwind:shop:kv:UPWIND_KV` for the project `shop`. Every later deploy finds it again by that title and binds it to every Function of the new deployment. Nothing of `.upwind/` is uploaded: put the keys you need before you rely on them.
- **The token needs Workers KV Storage: Edit**, which every deploy needs anyway. See [Deploy to Cloudflare](/docs/deploy/cloudflare).
- **Prerendering does not read it.** `upwind deploy` builds with no storage published while pages prerender. Read KV at request time.
- **It outlives the project's deployments.** `upwind destroy --yes` leaves it, and deletes it only with `--include-storage`.
- **`upwind preview` binds a fresh, empty namespace** under the same name, gone when the preview stops.

A host other than `upwind deploy` attaches its own namespace; the SDK reads it the same way. The native Node.js target has no KV namespace, and a build for it refuses `deploy.storage`.

## Limits

These are Cloudflare's limits for KV, and the local namespace enforces the same ones. Plans change them over time; [Cloudflare's KV limits](https://developers.cloudflare.com/kv/platform/limits/) are the authority.

| Limit                                                     | Value                          |
| --------------------------------------------------------- | ------------------------------ |
| Key size                                                  | 512 bytes                      |
| Value size                                                | 25 MiB                         |
| Metadata size                                             | 1024 bytes, serialised as JSON |
| Minimum `expirationTtl`, and minimum time to `expiration` | 60 seconds                     |
| Minimum `cacheTtl`                                        | 30 seconds                     |
| Keys per `list` page                                      | 1000                           |
| Keys per bulk `get`                                       | 100                            |
| Writes to one key, deployed                               | About one per second           |

Upwind provides `UPWIND_KV` by default. If you name KV namespaces in the configuration file, each gets its own local namespace. Binding names in `deploy.storage` must match `^[A-Za-z_$][\w$]{0,63}$`.

## Troubleshooting

| You see                                                                                                    | Why                                                                                                          | Fix                                                                        |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `` `kv` found no storage published in this run, … ``                                                       | The code runs under a plain `next dev`, `next build`, a test runner, or a deploy's build while prerendering. | Use `upwind dev` and `upwind build`; read at request time in a deployment. |
| `` `kv` found no KV namespace among the storage published in this run, which is … ``                       | Storage is published, but no KV namespace.                                                                   | Add `{ <NAME>: 'kv' }` to `deploy.storage`, or ask your host for one.      |
| `` `kv` found 2 KV namespaces published — … — and will not choose between them ``                          | Two namespaces are published.                                                                                | Use `kv('NAME')`.                                                          |
| `get` returns `null` right after a `put`, only when deployed                                               | KV is eventually consistent.                                                                                 | Read back from the request that wrote, or keep the value in the database.  |
| `TypeError: KV put() accepts only strings, ArrayBuffers, ArrayBufferViews, and ReadableStreams as values.` | An object was passed to `put` without `JSON.stringify`.                                                      | Stringify on `put`, read with `'json'`.                                    |
| A cached page still shows the old value                                                                    | KV writes revalidate nothing.                                                                                | `cacheTag` the reading scope and `revalidateTag` after the write.          |

## Related

::::cards
:::card{title="Database (D1)" href="/docs/storage/database"}
SQL tables, transactions, and cached pages that follow writes.
:::

:::card{title="Object storage (R2)" href="/docs/storage/blob"}
Files and large values, streamed.
:::

:::card{title="Storage and services" href="/docs/storage/overview"}
How the SDK finds storage, `.upwind/`, storage during a build, and `deploy.storage`.
:::

:::card{title="SDK reference" href="/docs/reference/sdk"}
`kv`, `published` and every other export, with signatures.
:::
::::
