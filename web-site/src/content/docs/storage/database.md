---
title: Database (D1)
sidebar: Database
description: Query the project's D1 database with `@stayingupwind/sdk/db` — prepared statements, batches, schema setup, Drizzle, cached pages that follow writes, and what changes when you deploy.
---

`@stayingupwind/sdk/db` is the project's SQL database: a Cloudflare D1 database, which speaks SQLite's SQL. Locally, `upwind dev` and `upwind build` give every project one, kept in `.upwind/`. Deployed, it is the D1 database your host attached. This page covers the whole API with examples, how to create your tables, how to use an ORM, how cached pages follow writes, and what to know before you deploy.

```ts title="lib/posts.ts"
import db from '@stayingupwind/sdk/db';

export async function postBySlug(slug: string) {
  return db
    .prepare('select id, title, body from posts where slug = ?')
    .bind(slug)
    .first<{ id: number; title: string; body: string }>();
}
```

## Before you begin

- **An app that runs `upwind dev` and `upwind build`.** A plain `next dev` or `next build` publishes no database. See [Storage and services](/docs/storage/overview).
- **`@stayingupwind/sdk` installed**, at the same version as `upwind`:

  ::pm{type="install" pkg="@stayingupwind/sdk"}

- **No account, no setup.** The local database exists as soon as `upwind dev` starts. It is empty: you create your tables (see [Create your tables](#create-your-tables)).

:::prompt{title="Add a database-backed list to this app" description="Paste into a coding agent in an app that runs `upwind dev` and has sign-in. It creates a table, a page that lists the signed-in user's notes and a Server Action that adds one, and checks both."}
Add a small database-backed feature to this Next.js app using Upwind's built-in D1 database: notes that each signed-in user keeps for themselves.

1. Confirm `package.json` runs `upwind dev` and `upwind build`, and that `@stayingupwind/sdk` is installed at the same version as `upwind`; install it with this project's package manager if it is missing. Confirm the app has sign-in with `@stayingupwind/auth`: an `auth.ts` beside `app` that exports `auth`. If it has none, stop and tell me to add sign-in first.
2. Create `lib/schema.ts` exporting `ensureSchema()`: a memoised promise that runs `db.batch([...])` with `create table if not exists notes (id integer primary key autoincrement, user_id text not null, body text not null, created_at text not null default (datetime('now')))` and `create index if not exists notes_user on notes (user_id, id)`. Import `db` as the default export of `@stayingupwind/sdk/db`. If the batch fails, forget the promise so the next call tries again.
3. Create `app/notes/page.tsx`: a Server Component that awaits `connection()` from `next/server` and reads the session with `await auth.api.getSession({ headers: await headers() })` (`headers` from `next/headers`). Without a session it shows only a line asking the visitor to sign in. With one, it awaits `ensureSchema()`, reads `select id, body, created_at from notes where user_id = ? order by id desc` bound to `session.user.id` with `.all<…>()`, lists the rows, and shows a form whose action is a Server Action (`'use server'`). A Server Action is a public endpoint, so the action reads the session again itself and returns without writing when it is `null`; then it trims `formData.get('body')`, ignores an empty value, keeps at most 2,000 characters, awaits `ensureSchema()`, inserts it with `db.prepare('insert into notes (user_id, body) values (?, ?)').bind(session.user.id, body).run()`, and calls `revalidatePath('/notes')`.
4. Always bind values with `.bind()`; never build SQL from user input. Take the user id from the session, never from the form.
5. Start the dev script in the background, wait for `http://localhost:3000/__upwind/health` to answer 200, fetch `http://localhost:3000/__upwind/auth/get-session` once (in a new project, that request creates the sign-in tables), then fetch `http://localhost:3000/notes` and confirm it answers 200 with no `<form` in the page. Stop the server.

Do not change any other page, layout or configuration file, and do not add an ORM. Report the files you created and anything the dev server printed starting with `upwind:`, and tell me to sign in and open `/notes` to try it.
:::

## Get the database

| Import                                                                      | What you get                                                                                                                                                    |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import db from '@stayingupwind/sdk/db'`                                    | The one D1 database published in this run, whatever it is called. Throws at first use when there is none or more than one.                                      |
| `import { d1 } from '@stayingupwind/sdk/db'` or `from '@stayingupwind/sdk'` | `d1(name: string): D1Database \| undefined` — the database bound under that name, or `undefined` when nothing is, or when that name is another kind of storage. |

The default export is a stand-in that resolves on first use, so importing it never fails. The rule it follows — exactly one of a kind, whatever it is called — is explained in [The rule for a bare `db`](/docs/storage/overview#the-rule-for-a-bare-db). Locally the database is bound as `UPWIND_D1`.

Both give you Cloudflare's own `D1Database`, unwrapped: every method below is Cloudflare's, and its full behaviour is in [Cloudflare's D1 documentation](https://developers.cloudflare.com/d1/).

## Query

Every query starts with `db.prepare(sql)`, which returns a prepared statement. Bind values to its `?` placeholders with `.bind()`, then run it with one of four methods:

| Method                           | Returns                                                          | Use it for                                                                  |
| -------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `.all<T>()`                      | `Promise<D1Result<T>>` — `{ results: T[], success: true, meta }` | Every row of a `select`.                                                    |
| `.first<T>()`                    | `Promise<T \| null>` — the first row, or `null`                  | One row.                                                                    |
| `.first<T>(column)`              | `Promise<T \| null>` — one column of the first row               | One value, such as a count.                                                 |
| `.run<T>()`                      | `Promise<D1Result<T>>`                                           | `insert`, `update`, `delete`, and anything else whose rows you do not need. |
| `.raw<T>()`                      | `Promise<T[]>` — each row as an array of values                  | Many rows, without column names.                                            |
| `.raw<T>({ columnNames: true })` | `Promise<[string[], ...T[]]>` — the column names, then the rows  | The same, with a header row.                                                |

```ts title="app/posts/actions.ts"
'use server';

import db from '@stayingupwind/sdk/db';
import { headers } from 'next/headers';

import { adminSession } from '@/lib/admin';

// Each export is a public endpoint that anyone can call, so the ones that write check who is asking.
async function requireAdmin() {
  if ((await adminSession(await headers())) === null) throw new Error('Not allowed');
}

export async function countPosts() {
  return db.prepare('select count(*) as n from posts').first<number>('n');
}

export async function createPost(title: string, slug: string) {
  await requireAdmin();
  const { meta } = await db
    .prepare('insert into posts (title, slug) values (?, ?)')
    .bind(title, slug)
    .run();
  return meta.last_row_id;
}

export async function renamePost(id: number, title: string) {
  await requireAdmin();
  const { meta } = await db
    .prepare('update posts set title = ? where id = ?')
    .bind(title, id)
    .run();
  return meta.changes; // rows changed: 0 when the id does not exist
}
```

- **Always bind values.** `.bind(a, b)` fills the `?` placeholders in order; the values are never spliced into the SQL, so user input cannot change the statement. `.bind()` returns a new statement each time, so one prepared statement can be bound to different values.
- **Check who is asking before a write.** The database answers your app, not the visitor, and a Server Action can be called by anyone who can reach the site. `adminSession()` comes from [Authentication](/docs/storage/auth#only-some-users); rows that belong to a user take that user's id from the session, as in [Check who is asking, where you write](/docs/storage/auth#check-who-is-asking-where-you-write).
- **`T` is a type you assert**, not one D1 checks. Columns come back as JavaScript values: `integer` and `real` as `number`, `text` as `string`, `null` as `null`, a `blob` as an array of bytes.
- **`.first(column)` on a missing column throws** `D1_COLUMN_NOTFOUND: Column not found (<column>)`.

`meta` carries what D1 reports about the statement:

| `meta` field                                                                           | What it is                                            |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `changes`                                                                              | Rows the statement changed.                           |
| `last_row_id`                                                                          | The rowid of the last inserted row.                   |
| `changed_db`                                                                           | Whether the statement changed the database.           |
| `rows_read`, `rows_written`                                                            | Rows D1 read and wrote.                               |
| `duration`                                                                             | How long the statement took, in milliseconds.         |
| `size_after`                                                                           | The database's size in bytes after the statement.     |
| `served_by_region`, `served_by_colo`, `served_by_primary`, `timings`, `total_attempts` | Where and how a deployed database answered. Optional. |

## Batch statements

`db.batch()` sends several prepared statements in one round trip and returns one `D1Result` per statement, in order. D1 runs a batch as one transaction: if a statement fails, none of the batch is applied.

```ts title="lib/transfer.ts"
import db from '@stayingupwind/sdk/db';

// Each update applies only when both accounts exist, so a missing one moves nothing.
const BOTH_EXIST =
  'exists (select 1 from accounts where id = ?) and exists (select 1 from accounts where id = ?)';

export async function transfer(from: number, to: number, amount: number) {
  const [debit, credit] = await db.batch([
    db
      .prepare(`update accounts set balance = balance - ? where id = ? and ${BOTH_EXIST}`)
      .bind(amount, from, from, to),
    db
      .prepare(`update accounts set balance = balance + ? where id = ? and ${BOTH_EXIST}`)
      .bind(amount, to, from, to),
  ]);
  return debit.meta.changes === 1 && credit.meta.changes === 1;
}
```

Use a batch when statements must succeed or fail together, and to save round trips when you run several. A batch rolls back when a statement fails with an error. A statement that changes no rows has not failed, though: an `update` of an account that does not exist succeeds, and the batch commits the rest. That is why each update above checks that both accounts exist.

## Run raw SQL

`db.exec(sql)` runs SQL with no placeholders and no results. Statements are separated by new lines. It returns `{ count, duration }`: how many statements ran, and how long they took.

```ts
await db.exec(`create table if not exists tags (id integer primary key, name text not null unique)
create index if not exists tags_name on tags (name)`);
```

`exec` is for schema and maintenance only. It takes no bound values, so never pass it anything a user typed. If a later statement fails, the earlier ones may already be applied.

Two other methods of Cloudflare's `D1Database` are there as Cloudflare documents them:

- **`db.withSession(constraintOrBookmark?)`** opens a session with sequential consistency over D1's read replicas: `'first-primary'`, `'first-unconstrained'`, or a bookmark from an earlier session's `getBookmark()`. A session has `prepare` and `batch`, not `exec`.
- **`db.dump()`** is deprecated by Cloudflare and applies only to its old alpha databases.

## Create your tables

Upwind has no migration runner. The local database starts empty, and a database `upwind deploy` creates starts empty too. You create the tables.

The simplest way that works in every place — `upwind dev`, `upwind build` and a deployment — is idempotent SQL your code runs before it first queries:

```ts title="lib/schema.ts"
import db from '@stayingupwind/sdk/db';

let ready: Promise<void> | undefined;

/** Create the tables once per process. Every query path awaits this first. */
export function ensureSchema(): Promise<void> {
  ready ??= db
    .batch([
      db.prepare(`create table if not exists posts (
        id integer primary key autoincrement,
        slug text not null unique,
        title text not null,
        body text not null default ''
      )`),
      db.prepare('create index if not exists posts_title on posts (title)'),
    ])
    .then(
      () => undefined,
      (error: unknown) => {
        ready = undefined; // a failure belongs to this attempt; the next call tries again
        throw error;
      },
    );
  return ready;
}
```

```tsx title="app/posts/page.tsx"
import db from '@stayingupwind/sdk/db';
import { connection } from 'next/server';

import { ensureSchema } from '@/lib/schema';

export default async function Posts() {
  await connection();
  await ensureSchema();
  const { results } = await db
    .prepare('select slug, title from posts order by id desc')
    .all<{ slug: string; title: string }>();
  return (
    <ul>
      {results.map((post) => (
        <li key={post.slug}>{post.title}</li>
      ))}
    </ul>
  );
}
```

That is enough for tables you only ever add to. Changing a table that already holds data — renaming a column, splitting a table — is a migration, and you run it deliberately, once, against each database:

- **Locally**, run it from code under `upwind dev` (a one-off Route Handler you delete afterwards, for example), or delete `.upwind/` and let `ensureSchema()` create the new shape from empty.
- **Deployed**, Upwind has no command that runs SQL against a deployed database. Use Cloudflare's own tools — the D1 console in the dashboard, or Wrangler's `d1 execute` — against the database `upwind deploy` made (its name is below), or run the migration from your app's code.

:::caution[A deployed Function does not migrate by itself]
Nothing in Upwind issues DDL against a deployed database for you, and that is deliberate: a deployment that changes its own schema on its first request does so at a moment nobody picked. Plan when a schema change reaches the deployed database, and make the code that reads it tolerate both shapes for the time in between.
:::

## Use an ORM

`db` is Cloudflare's `D1Database` binding, so a library that accepts a D1 binding takes it as it is, and its types come with the SDK. Drizzle ORM is one:

```ts title="db/schema.ts"
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const posts = sqliteTable('posts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  slug: text('slug').notNull().unique(),
  title: text('title').notNull(),
});
```

```ts title="db/index.ts"
import db from '@stayingupwind/sdk/db';
import { drizzle } from 'drizzle-orm/d1';

import * as schema from './schema';

export const orm = drizzle(db, { schema });
```

```ts title="app/posts/latest.ts"
import { desc } from 'drizzle-orm';

import { orm } from '@/db';
import { posts } from '@/db/schema';

export function latestPosts() {
  return orm.select().from(posts).orderBy(desc(posts.id)).limit(10);
}
```

- **Calling `drizzle(db)` at module level is fine.** Locally the database is published before your code is evaluated, and a deployed Function publishes its bindings as its runtime starts. Queries still run only inside a request.
- **Migrations stay yours.** Whatever SQL your ORM's tooling generates, apply it as in [Create your tables](#create-your-tables).
- **For several databases**, pass `d1('NAME')` instead of `db`, after checking it is not `undefined`.
- [`@stayingupwind/auth`](/docs/storage/auth) hands the same database to Better Auth, which reads D1 directly.

## Cached pages that read the database

When exactly one D1 database is published, Upwind ties `"use cache"` to it with no code of yours:

- **Each read inside a `"use cache"` scope** — a `prepare(…)` run, a `batch`, an `exec` — tags the cache entry being filled with `upwind:resource:d1:default`. Nested caches and prerenders carry the tag up, as Next.js carries any tag.
- **A write made in a Server Action or a Route Handler revalidates that tag**, as `revalidateTag('upwind:resource:d1:default', 'max')` would: entries that read the database are marked stale, served once more as they were, and refreshed behind that request. It does not flush the browser's router cache. A write is a statement D1 reports as having changed the database; `exec` that may write counts, even when it then fails part way.
- **A write anywhere else** — while a page renders, or in a script — revalidates nothing by itself. Call `revalidateTag('upwind:resource:d1:default', 'max')` from `next/cache` after it, or `revalidatePath` for the pages concerned. Some hosts deliver writes to their cache themselves.
- **With two or more D1 databases published**, nothing is tagged automatically. Tag and revalidate yourself with `cacheTag` and `revalidateTag`.

```tsx title="app/posts/page.tsx"
import db from '@stayingupwind/sdk/db';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { adminSession } from '@/lib/admin';

async function postTitles() {
  'use cache';
  const { results } = await db
    .prepare('select title from posts order by id desc')
    .all<{ title: string }>();
  return results.map((post) => post.title);
}

async function addPost(formData: FormData) {
  'use server';
  if ((await adminSession(await headers())) === null) throw new Error('Not allowed');
  const title = String(formData.get('title') ?? '').trim();
  if (title === '') return;
  // A write in a Server Action: postTitles() is refreshed behind the next request.
  await db
    .prepare('insert into posts (slug, title) values (?, ?)')
    .bind(crypto.randomUUID(), title)
    .run();
  redirect('/posts');
}

export default async function Posts() {
  const titles = await postTitles();
  return (
    <>
      <ul>
        {titles.map((title) => (
          <li key={title}>{title}</li>
        ))}
      </ul>
      <form action={addPost}>
        <input name="title" />
        <button type="submit">Add</button>
      </form>
    </>
  );
}
```

`"use cache"` needs `cacheComponents: true` in `next.config`. See [Caching](/docs/concepts/caching) for where cache entries live and how invalidation reaches every instance.

## Locally

- **One database, `UPWIND_D1`**, kept in `.upwind/` and shared by `upwind dev` and `upwind build`. Rows survive restarts. Delete `.upwind/` to start from empty.
- **Same engine as deployed.** The local runtime is the one Cloudflare's Workers run on, at the compatibility date the adapter builds Functions against.
- **One process at a time.** While `upwind dev` runs, an `upwind build` of the same project gets no storage, and a page that reads the database while it prerenders fails the build. Stop the dev server before building.
- **Prerendering reads it.** `generateStaticParams` and any statically rendered page read your local rows during `upwind build`, in one prerendering process. See [Storage during a build](/docs/storage/overview#storage-during-a-build).
- **A plain `next dev`, `next build` or test runner has no database.** `db` throws there: `` `db` found no storage published in this run, so there is no D1 database to reach: … ``. In unit tests, pass your functions a database of your own (a `D1Database` parameter that defaults to `db` makes that easy).

## Deploy

`upwind deploy` binds a database only when your configuration names one:

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    storage: { UPWIND_D1: 'd1' },
  },
};
```

- **It is made empty**, once, as a D1 database on your account: for the project `shop`, `UPWIND_D1` is the database `shop-d1-upwind-d1`. Every later deploy finds it again and binds it to every Function of the new deployment. Nothing of `.upwind/` is uploaded.
- **Create your tables in it** before or as the first deployment serves (see [Create your tables](#create-your-tables)).
- **The token needs D1: Edit**, besides the permissions every deploy needs. See [Deploy to Cloudflare](/docs/deploy/cloudflare).
- **Prerendering does not read it.** `upwind deploy` builds with no storage published while pages prerender, so a page that queries while it prerenders fails the deploy's build. Read at request time: `await connection()` before the query, under `<Suspense>`.
- **It outlives the project's deployments.** `upwind destroy --yes` leaves it, and deletes it with its data only with `--include-storage`.
- **`upwind preview` binds a fresh, empty database** under the same name, gone when the preview stops.

A host other than `upwind deploy` attaches its own database; the SDK reads it the same way. The native Node.js target has no D1 database, and a build for it refuses `deploy.storage`.

## PostgreSQL

An app that keeps its data in PostgreSQL uses the driver it already has. On Workers a connection belongs to the request that opened it, so a pool kept at module scope would fail the second request that reaches it. In a Function built for Cloudflare, a module-scope client of `postgres` (postgres.js 3.x) or a `Pool` of `pg` serves each request from a client of its own, made from the options your code gave. The code those drivers document needs no change:

```ts title="db/postgres.ts"
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

export const db = drizzle(postgres(process.env.DATABASE_URL!, { max: 5 }));
```

- **A request's connections are its own.** Its queries, its transactions and the work `after()` runs use them, and they close when the request is done. Where the database limits connections, reach it through a connection pooler.
- **Left as they are:** a `pg` `Client` you connect yourself, and postgres.js 4.x. Make those inside the request. :badge[Next release]{tone="next"} Up to 0.8.1, a build fails with postgres.js 4.2 or later.
- **`postgres` is added to `serverExternalPackages`** by the build. Do not list it in `transpilePackages`: its clients are then not served per request.
- **`next dev`, prerendering and the Node.js target** use the drivers as they are.
- **`upwind preview` connects too.** :badge[Next release]{tone="next"} In 0.8.1 and earlier, a preview refuses every TCP connection, so these drivers fail in it.

## Redis

:badge[Next release]{tone="next"} An app that uses `redis` (node-redis) keeps the one client its documentation describes: made at module scope, connected once, used by every request. In a Function built for Cloudflare, that client serves each request from a connection of its own, made from the options your code gave. The code needs no change:

```ts title="lib/redis.ts"
import { createClient } from 'redis';

const client = createClient({ url: process.env.REDIS_URL });
client.on('error', (error) => console.error('Redis:', error));

export async function redis() {
  if (!client.isOpen) await client.connect();
  return client;
}
```

- **A request's connection is its own.** It opens when the request first uses the client, and closes once the request and the work `after()` runs are done.
- **To your code it stays one client.** What one request does to it, the next ones find done: `connect()`, `close()`, `select()`, a listener added with `client.on()`, a method of your own.
- **Your app can go on without Redis.** One that checks `client.isReady` answers without Redis while it is down, and uses it again once it is back.
- **Pub/Sub works within a request,** such as in a Route Handler that streams a channel's messages to the browser. Make the subscriber there, with `client.duplicate()`.
- **Served this way:** what `createClient` and `createClientPool` make, from `redis` 4.1 and later or from `@redis/client`. A package that uses either, such as `@keyv/redis`, works too. Client-side caching (`clientSideCache`) is off, since each connection ends with its request.
- **Left as they are:** `createCluster` and `createSentinel`. Make those inside the request. An `ioredis` client is served per request as well; see [MySQL, MongoDB and other servers](#mysql-mongodb-and-other-servers).
- **`redis` and `@redis/client` are added to `serverExternalPackages`** by the build. Do not list them in `transpilePackages`: their clients are then not served per request. With pnpm and `next build --webpack`, add `@redis/client` to your own dependencies where only a package of yours, such as `@keyv/redis`, uses it.
- **`next dev`, prerendering and the Node.js target** use the package as it is.

With 0.9.0, make the client inside each request, with `ioredis` or with `redis` 5.8 or earlier.

## MySQL, MongoDB and other servers

:badge[Next release]{tone="next"} The clients of other servers work in the same way. Make one at module scope, as its documentation has it, and each request is served over connections of its own:

```ts title="lib/mongodb.ts"
import { MongoClient } from 'mongodb';

const client = new MongoClient(process.env.MONGODB_URI!);

export default client.connect();
```

| To reach                   | Package                                                                                                                                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| MySQL or MariaDB           | `mysql2` 3.13 or later (`createPool`), `mariadb` 3.1 or later. So Drizzle over `mysql2`, and Prisma 7's `@prisma/adapter-mariadb`. Over TLS, `mysql2`: see [Connecting over TLS](#connecting-over-tls) |
| MongoDB                    | `mongodb` 4.x to 8.x. So `mongoose`                                                                                                                                                                    |
| Redis, with `ioredis`      | `ioredis` 4.x to 6.x. So a `bullmq` queue. For `redis`, see [Redis](#redis)                                                                                                                            |
| Any of them, or PostgreSQL | `knex` 3.x, `sequelize` 6.x and `typeorm`, over one of these drivers or `pg`                                                                                                                           |
| An SMTP server             | `nodemailer` 6.x to 11.x, made with `pool: true`                                                                                                                                                       |
| Another HTTP server        | `undici` 5.x to 8.x: `request`, its `fetch`, a `Pool`, a `BalancedPool`, an `Agent`, a `Client`. The `fetch` of Workers needs none of this                                                             |

- **A request's connections are its own**, and close when it is done. Where the server limits connections, reach it through a pooler.
- **What is not a connection is shared**: options, listeners, models, and what the MongoDB driver knows of a replica set.
- **Any request may wait for the client you connect at module scope**, whether or not the request that first loaded the module waited for it.
- **`undici` uses a connection again within the request that opened it**, over `http:` and `https:`. `connections` limits what one request opens. It speaks HTTP/1.1: `allowH2` changes nothing.
- **Left as they are:** a single connection you open yourself (`mysql.createConnection()`), `ioredis`'s `Cluster`, and a client of a class you extend from `undici`'s `Client`. Make those inside the request. A `bullmq` `Worker` waits for jobs as long as it lives, which no request does: run it on a server of your own.
- **In 0.9.0 and earlier**, the first request to use such a client is answered, and later ones fail with a `502`. An `ioredis` client connects again and answers most of them, and fails some that arrive at once. Make the client inside the request there. `undici` does not run there at all; see [WebAssembly inside a package's JavaScript](/docs/develop/runtimes#webassembly-inside-a-packages-javascript).

## Connecting over TLS

On Workers, Cloudflare secures a connection, not the client. It checks the server's certificate on every connection: that a public certificate authority issued it, that it has not expired, and that it is for the name the connection was made to. A client cannot turn the check off and cannot add an authority of its own; see [Cloudflare's documentation of TCP sockets](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/). So a client's defaults work with a server whose certificate a browser would accept, and what a client would do with the certificate itself does not:

| What you give the client                                                                                                                                                                 | On Workers                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TLS and nothing else: `ssl: true`, `tls: {}`, a `rediss:` address, `tls=true`, `secure: true`                                                                                            | It connects. :badge[Next release]{tone="next"} `mysql2` too, which in 0.9.0 and earlier reaches no server over TLS (`The options.checkServerIdentity option is not implemented`).                                                                                                                                                                                                                                                                                     |
| `rejectUnauthorized: false`, `tlsAllowInvalidCertificates=true`, `ssl: 'require'` of `postgres`                                                                                          | The certificate is checked all the same, and where it passes, the client connects. `pg`, `postgres` and a request over `node:https` do in 0.9.0 too. :badge[Next release]{tone="next"} So does a client that hands the option to `node:tls`, as `mysql2`, `ioredis`, `redis`, `mongodb`, `nodemailer` and `undici` do, and the log says once that it has no effect; in 0.9.0 and earlier those fail (`The options.rejectUnauthorized option is not implemented`).     |
| A certificate authority of your own (`ca`), or a server with a self-signed certificate                                                                                                   | Refused: the `ca` is not used. Give the server a certificate from a public authority, or reach a PostgreSQL or MySQL server through [Hyperdrive](/docs/deploy/cloudflare#resources-already-on-your-account), which takes a certificate authority of yours.                                                                                                                                                                                                            |
| A check of its own: a `checkServerIdentity` of yours, `verifyIdentity: true` of `mysql2`, the `mariadb` connector 3.3 or later, and Prisma's `@prisma/adapter-mariadb`, which carries it | Not available: Workers hand a client no certificate to check. The first is refused (`The options.checkServerIdentity option is not implemented`), and the others wait until their own timeout. Leave `verifyIdentity` out, since the name is checked anyway. :badge[Next release]{tone="next"} Reach MariaDB with `mysql2`, or with the `mariadb` connector 3.2, which reads no certificate.                                                                          |
| An address, with the server's name beside it (`servername`)                                                                                                                              | The name is not used: a connection that is secured from its first byte is checked against what it was made to, the address, which the certificate of a public server does not carry. For a connection that is secured later (`STARTTLS`), `upwind preview` does check against the name, which Cloudflare's documentation lists as not supported (`startTls({ expectedServerHostname })`): it can pass in a preview and fail once deployed. Give the name as the host. |

- **A server that is refused over its certificate gives the client no reason.** `pg` and `postgres` report `internal error; reference = …`, a connection that is secured from its first byte `proxy request failed, cannot connect to the specified address`, and `ioredis` only that it reached its limit of retries. `upwind preview` prints the reason beside it, such as `invalid peer certificate: UnknownIssuer` or `certificate not valid for name "…"`.
- **`upwind preview` trusts what `NODE_EXTRA_CA_CERTS` names,** besides the public authorities. A deployment does not: a server that is reached in a preview only because of that file is refused once deployed.
- :badge[Next release]{tone="next"} **`nodemailer` connects to the name you give it.** It looks a name up itself, which on Workers asks a public resolver over HTTPS. In 0.9.0 and earlier that goes wrong in two ways. It does not find a name which that resolver does not know, such as one of your own network or of another container (`queryA ENOTFOUND …`): give the address as the host there. And `nodemailer` 10 and later connects to the address it found, with the name beside it as in the last row of the table, so with `secure: true` the server is refused.
- **The Node.js target** secures its own connections, as Node.js does: every option above works there.

## Limits

Upwind adds no limit of its own to queries: statement size, result size, database size and the number of databases are Cloudflare's D1 limits, which depend on your plan. See [Cloudflare's D1 documentation](https://developers.cloudflare.com/d1/). What Upwind does add:

| Limit                             | Value                                                                             |
| --------------------------------- | --------------------------------------------------------------------------------- |
| Local databases                   | One, `UPWIND_D1`. Additional names in `deploy.storage` are not published locally. |
| Processes using local storage     | One per project at a time.                                                        |
| Local storage start-up            | 20 seconds, after which the run publishes no storage and says so.                 |
| Binding names in `deploy.storage` | `^[A-Za-z_$][\w$]{0,63}$`.                                                        |
| D1 database name on the account   | At most 63 characters: longer names are shortened and suffixed with a hash.       |

## Troubleshooting

| You see                                                                             | Why                                                                                                                  | Fix                                                                                            |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `` `db` found no storage published in this run, … ``                                | The code runs under a plain `next dev`, `next build`, a test runner, or a deploy's build while prerendering.         | Use `upwind dev` and `upwind build`; read at request time in a deployment.                     |
| `` `db` found no D1 database among the storage published in this run, which is … `` | Storage is published, but no database.                                                                               | Add `{ <NAME>: 'd1' }` to `deploy.storage`, or ask your host for one.                          |
| `` `db` found 2 D1 databases published — … — and will not choose between them ``    | Two databases are published.                                                                                         | Use `d1('NAME')`.                                                                              |
| `no such table: posts`                                                              | The database is empty: locally after deleting `.upwind/`, or a newly deployed database.                              | Create the tables; see [Create your tables](#create-your-tables).                              |
| A page shows rows from your machine after deploying                                 | It was prerendered by `upwind build` from `.upwind/`.                                                                | Read at request time, or rebuild where the deployed data is.                                   |
| Cached pages do not update after a write                                            | The write was made outside a Server Action or Route Handler (while a page rendered), or two databases are published. | Call `revalidateTag('upwind:resource:d1:default', 'max')` or `revalidatePath` after the write. |

## Related

::::cards
:::card{title="Storage and services" href="/docs/storage/overview"}
How the SDK finds storage, `.upwind/`, storage during a build, and `deploy.storage`.
:::

:::card{title="Authentication" href="/docs/storage/auth"}
Better Auth on this database, with its tables created for you in development.
:::

:::card{title="Caching" href="/docs/concepts/caching"}
Where `"use cache"` entries live, and how tags reach every instance.
:::

:::card{title="SDK reference" href="/docs/reference/sdk"}
`d1`, `published` and every other export, with signatures.
:::
::::
