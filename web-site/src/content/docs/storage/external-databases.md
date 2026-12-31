---
title: PostgreSQL, MySQL, MongoDB and Redis
sidebar: Your own database
description: Connect an app to PostgreSQL, MySQL, MongoDB or Redis with the driver it already has — one client at module scope, with Drizzle, Prisma, Kysely, TypeORM, Sequelize or Mongoose on top, encrypted connections, and Hyperdrive.
---

An app that keeps its data in PostgreSQL, MySQL, MongoDB or Redis connects from Upwind with the driver it already has. The one pool or client it makes at module scope, as the driver's documentation shows, serves every request on Cloudflare Workers too, and so does the ORM on top of it.

```ts title="db/index.ts"
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });

export const db = drizzle(pool);
```

Below are the drivers that work this way in each release, how to connect with each, encrypted connections and Hyperdrive. For the database Upwind gives every app with nothing to set up, see [Database (D1)](/docs/storage/database).

## Before you begin

- **A database that accepts connections from the internet**, such as one on Neon, PlanetScale, MongoDB Atlas or Amazon RDS. A Function connects from no fixed address, so where the provider keeps a list of allowed ones, as MongoDB Atlas does, allow any (`0.0.0.0/0`). A PostgreSQL or MySQL database that must stay closed is reached through [Hyperdrive](#hyperdrive).
- **Its address in an environment variable**, such as `DATABASE_URL`: in `.env.local` on your machine, and in [`deploy.secrets`](/docs/deploy/cloudflare#secrets) for a deployment.

:::prompt{title="Check this app's database access" description="Paste into a coding agent in an app that uses PostgreSQL, MySQL, MongoDB or Redis. It finds how the app connects, changes only what the installed release of Upwind needs, and tries the app in a preview."}
Make this Next.js app's access to its database work on Upwind, which runs it on Cloudflare Workers, and prove it.

1. Find every place that connects to PostgreSQL, MySQL, MongoDB or Redis. For each, note the package, its installed version, and whether the client is made once at module scope or inside a function. Note the installed version of `upwind` too.
2. If `upwind` is 0.9.0, change what it does not serve from module scope, as https://upwind.surf/docs/storage/external-databases#with-090 shows. `mysql2` (with `disableEval: true`), `mongodb`, `mongoose`, `ioredis`, `redis`, the queues of BullMQ, the `Pool` of `@neondatabase/serverless` and the client of Prisma 7 have to be made in each request and closed there. Keep `postgres` at release 3 and `redis` at 5.8. Leave everything else as it is. With Upwind 0.10.0 or later, keep these clients at module scope if they are already there.
3. If a connection is encrypted and the server's certificate comes from the provider's own authority, as Amazon RDS's does, do not turn the encryption off. Stop, and tell me to connect through Hyperdrive.
4. Read each address from an environment variable. If one is written in the code, move it to `.env.local`, check that Git ignores that file, and add the variable's name to `deploy.secrets` in the Upwind config. Never print the value.
5. Run the build script, then `upwind preview --env-file .env.local` in the background with this project's package manager. Fetch a page or a route that reads the database five times in turn, then five times at once. Every answer must be 200 and hold data. Stop the preview.

Do not run migrations, write to the database or change its schema. Report each client you found, what you changed and why, and the answers you got.
:::

## What works

These clients can be made once, at module scope:

| Database        | With 0.9.0                                                                                                 | Added in 0.10.0                                                                        |
| --------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| PostgreSQL      | `pg`'s `Pool`, `postgres` 3, `neon()` of `@neondatabase/serverless`, `sql` of `@vercel/postgres`, Prisma 8 | `postgres` 4, the pools of `@neondatabase/serverless` and `@vercel/postgres`, Prisma 7 |
| MySQL           | `@planetscale/database`                                                                                    | `mysql2`, `mariadb`, Prisma 7                                                          |
| MongoDB         |                                                                                                            | `mongodb`, Mongoose                                                                    |
| Redis           | `@upstash/redis`                                                                                           | `redis`, `ioredis`, the queues of BullMQ                                               |
| SQLite at Turso | `@libsql/client/web`, and Drizzle's `drizzle-orm/libsql/web`                                               |                                                                                        |

Drizzle, Kysely and TypeORM work wherever the underlying driver does. Upwind 0.10.0 adds Sequelize support. For most of the last column, 0.9.0 has [another way](#with-090).

:badge[Next release]{tone="next"} You can also connect to Turso with `@libsql/client` and Drizzle's `drizzle-orm/libsql`. To use `knex`, add it to [`serverExternalPackages` in `next.config`](/docs/develop/npm-packages#packages-to-name-in-nextconfig). The update also fixes a problem that could leave concurrent requests to Sequelize 5 waiting indefinitely.

## One client for every request

On Workers a connection belongs to the request that opened it. So in a Function built for Cloudflare, a client made at module scope serves each request over connections of that request's own, opened with the options your code gave. To your code it stays one client.

- **Everything a request does shares its connections:** its queries, its transactions and the work `after()` runs. They close when the request is done.
- **What a request has begun, it finishes.** A row still being written as your code answers is written, and a client still connecting is connected for the requests after it, as on Node.js. Workers allow 30 seconds for that.
- **A pool's size is for one request.** Five connections are plenty. Where the database limits how many it takes in all, go through its connection pooler or [Hyperdrive](#hyperdrive).
- **Open the rest inside the request**, and close it there: a single connection, such as a `Client` of `pg` or `mysql.createConnection()`, and what `createCluster()` and `createSentinel()` of `redis` make.
- **Leave the drivers out of `transpilePackages`.** The build adds them to `serverExternalPackages`, which is how it finds them.
- **`upwind preview` connects as a deployment does**, so you can test against a real database before you deploy. `next dev`, prerendering and the Node.js target use the drivers as they are.

## PostgreSQL

With `pg`, make a `Pool`, as above. With `postgres` (postgres.js), make the client:

```ts title="db/index.ts"
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

export const db = drizzle(postgres(process.env.DATABASE_URL!, { max: 5 }));
```

- **Upwind 0.10.0 supports `postgres` 3 and 4.** If you're still on 0.9.0, install `postgres@3`.
- **Neon's driver** sends the queries of `neon()` over HTTP, so there is no connection to keep. Its `Pool`, which interactive transactions need, can stay at module scope too.

## MySQL

With `mysql2` 3.13 or later, or `mariadb` 3, make a pool:

```ts title="db/index.ts"
import { drizzle } from 'drizzle-orm/mysql2';
import mysql from 'mysql2/promise';

const pool = mysql.createPool({ uri: process.env.DATABASE_URL, connectionLimit: 5 });

export const db = drizzle(pool);
```

`mysql2` reads rows with code it makes from strings, which Workers refuse, unless its `disableEval` option is on. The build turns it on for you.

## MongoDB

With `mongodb` 4 or later, make the `MongoClient` once. With Mongoose 6 or later, connect once:

```ts title="lib/mongodb.ts"
import { MongoClient } from 'mongodb';

const client = new MongoClient(process.env.MONGODB_URI!, { maxPoolSize: 5 });

export const db = client.db('shop');
```

`mongodb://` and `mongodb+srv://` addresses work, and so do transactions and bulk operations.

## Redis

With `redis` (node-redis), make the client at module scope and connect it once:

```ts title="lib/redis.ts"
import { createClient } from 'redis';

const client = createClient({ url: process.env.REDIS_URL });
client.on('error', (error) => console.error('Redis:', error));

export async function redis() {
  if (!client.isOpen) await client.connect();
  return client;
}
```

- **What one request does to the client, the next ones find done:** `connect()`, `close()`, `select()`, a listener added with `client.on()`, a method of your own.
- **Your app can go on without Redis.** One that checks `client.isReady` answers without Redis while it is down, and uses it again once it is back.
- **Pub/Sub works within a request,** such as in a Route Handler that streams a channel's messages to the browser. Make the subscriber there, with `client.duplicate()`.
- **Served this way:** what `createClient` and `createClientPool` make, from `redis` 4.1 and later or from `@redis/client`, and packages that use either, such as `@keyv/redis`. Client-side caching (`clientSideCache`) is off, since each connection ends with its request.
- **`ioredis`:** `new Redis()` and `new Cluster()`, and what is made on them. A `Queue` of BullMQ adds its jobs from a Function; run the `Worker` that takes them in a process that stays, such as [a container](/docs/storage/containers).
- **With pnpm and `next build --webpack`,** add `@redis/client` to your own dependencies where only a package of yours, such as `@keyv/redis`, uses it.

## Prisma

Prisma 8 connects to PostgreSQL with the client that `prisma orm init` writes, as it is. It stays at module scope, and its transactions work.

Prisma 7 connects through the driver adapter of its database. Its client can stay at module scope too, interactive transactions included:

```ts title="db/index.ts"
import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '@/generated/prisma/client';

export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
```

- **With MySQL,** the adapter is `new PrismaMariaDb(process.env.DATABASE_URL!)`, from `@prisma/adapter-mariadb`. With Neon's driver, it is `new PrismaNeon({ connectionString: process.env.DATABASE_URL })`, from `@prisma/adapter-neon`.
- :badge[Next release]{tone="next"} **For Prisma 6 (6.16 or later)**, set `engineType = "client"` in the generator block of your schema and use a driver adapter as for Prisma 7.
- **Prisma 7 with 0.9.0:** give the schema's generator [`runtime = "workerd"`](/docs/storage/database#prisma), and make a client in each request: one they share leaves their transactions waiting without end.

  ```ts title="db/index.ts"
  export function createPrisma() {
    return new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
    });
  }
  ```

## Encrypted connections

Ask for encryption as each driver documents it:

| Driver                       | Option                                                          |
| ---------------------------- | --------------------------------------------------------------- |
| `pg`, `postgres`, `PrismaPg` | `?sslmode=require` in the address                               |
| `mysql2`                     | `ssl: {}`, or `?ssl={"rejectUnauthorized":true}` in the address |
| `mariadb`, `PrismaMariaDb`   | `?ssl=true` in the address                                      |
| `mongodb`, Mongoose          | `tls=true` in the address, which `mongodb+srv://` implies       |
| `redis`, `ioredis`           | An address that begins with `rediss://`                         |

Workers check the server's certificate themselves: a public authority has to have issued it, for the host you connect to. Neon's, PlanetScale's and MongoDB Atlas's pass. Amazon RDS and Supabase sign with authorities of their own, and the options that get past the check on Node.js, `ca` and `rejectUnauthorized: false`, do not on Workers. Connect to those through Hyperdrive, which takes the authority's certificate.

## Hyperdrive

[Hyperdrive](https://developers.cloudflare.com/hyperdrive/) is Cloudflare's connection pool for PostgreSQL and MySQL. It keeps connections to your database open, so a request does not wait for one to be made, and the database sees few of them. It also reaches a database that [lets in only Cloudflare's addresses](https://developers.cloudflare.com/hyperdrive/configuration/firewall-and-networking-configuration/) or is [in a private network](https://developers.cloudflare.com/hyperdrive/configuration/connect-to-private-database/), and one whose certificate is [from an authority of its own](https://developers.cloudflare.com/hyperdrive/configuration/tls-ssl-certificates-for-hyperdrive/).

[Create a configuration](https://developers.cloudflare.com/hyperdrive/get-started/) for your database, bind it by its id, and read its address in your code:

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    bindings: { DB: { type: 'hyperdrive', id: '0123456789abcdef0123456789abcdef' } },
  },
};
```

```ts title="db/index.ts"
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { databaseUrl } from '@/lib/database-url';

let pool: Pool | undefined;

export async function database() {
  pool ??= new Pool({ connectionString: await databaseUrl(), max: 5 });
  return drizzle(pool);
}
```

`databaseUrl()` is the function in [Read a binding in your code](/docs/deploy/cloudflare#read-a-binding-in-your-code): it answers Hyperdrive's address once deployed, and `DATABASE_URL` on your machine. With `mysql2`, pass it as `uri`. Hyperdrive encrypts its connections to the database itself, so give the driver no TLS options.

## With 0.9.0

0.9.0 serves these clients when each request makes its own and closes it:

```ts title="db/index.ts"
import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2';
import mysql from 'mysql2/promise';

/** Gives `work` a connection of its own. */
export async function withDatabase<T>(work: (db: MySql2Database) => Promise<T>): Promise<T> {
  const connection = await mysql.createConnection({
    uri: process.env.DATABASE_URL,
    disableEval: true, // Workers run no code made from strings.
  });
  try {
    return await work(drizzle(connection));
  } finally {
    await connection.end();
  }
}
```

| Package                               | Make in each request                                                     | Close with                            |
| ------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------- |
| `mysql2` 3.13 and later               | `mysql.createConnection({ uri, disableEval: true })`                     | `end()`                               |
| Kysely, TypeORM or Sequelize on MySQL | The instance, with `disableEval: true` among the options of `mysql2`     | `destroy()`, or Sequelize's `close()` |
| `mongodb`                             | `new MongoClient(uri)`                                                   | `close()`                             |
| `mongoose`                            | `mongoose.createConnection(uri).asPromise()`, and its models on it       | `close()`                             |
| `ioredis`                             | `new Redis(url)`                                                         | `disconnect()`                        |
| `redis` 5.0 to 5.8                    | `createClient({ url })`, then `connect()`                                | `close()`                             |
| BullMQ                                | `new Queue(name, { connection })`                                        | `close()`                             |
| `@neondatabase/serverless`            | `new Pool({ connectionString })`, for transactions                       | `end()`                               |
| `@vercel/postgres`                    | `createClient({ connectionString })`, then `connect()`, for transactions | `end()`                               |
| Prisma 7 on PostgreSQL                | `new PrismaClient({ adapter })`                                          | `$disconnect()`                       |

An encrypted connection to MySQL goes through [Hyperdrive](#hyperdrive) with 0.9.0.

## Troubleshooting

| You see                                                                                                                                                                    | Why                                                                                | Fix                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `Cannot perform I/O on behalf of a different request`                                                                                                                      | A request used a connection that another one had opened.                           | With 0.9.0, [make the client in each request](#with-090). Open a single connection inside the request in any release.                          |
| `EvalError: Code generation from strings disallowed for this context`, from `mysql2`                                                                                       | `mysql2` read a row with code it made from a string.                               | With 0.9.0, give it `disableEval: true`, and make the client in each request. Use `mysql2` 3.13 or later.                                      |
| `The options.checkServerIdentity option is not implemented`                                                                                                                | `mysql2` asked for an encrypted connection, with 0.9.0.                            | Connect through [Hyperdrive](#hyperdrive).                                                                                                     |
| `The expectedServerHostname option is not currently supported in startTls.`, or `Cannot call releaseLock() on a reader with outstanding read promises`                     | `postgres` 4 asked for an encrypted connection, with 0.9.0.                        | Install `postgres@3`.                                                                                                                          |
| `internal error; reference = …` as an encrypted connection opens (`HANDSHAKE_SSL_ERROR` from `mysql2`), or `proxy request failed, cannot connect to the specified address` | Workers did not accept the server's certificate.                                   | See [Encrypted connections](#encrypted-connections).                                                                                           |
| Requests that use a Prisma transaction never answer                                                                                                                        | With 0.9.0, a client at module scope sent the queries of one request from another. | [Make the client in each request](#prisma).                                                                                                    |
| `The "path" argument must be of type string. Received undefined`, from `typeorm` 0.3                                                                                       | In 0.9.0 and 0.10.0, it cannot find the project directory in a Function.           | Set `APP_ROOT_PATH=/bundle` on the deployment or use TypeORM 1. :badge[Next release]{tone="next"} TypeORM 0.3 also runs without this variable. |
| `dns/promises is imported but not known to be provided by the deployment runtime`                                                                                          | `redis` 5.9 or later, with 0.9.0.                                                  | Install `redis@5.8`, or use `ioredis`.                                                                                                         |

## Related

::::cards
:::card{title="Database (D1)" href="/docs/storage/database"}
The SQL database every app has, with nothing to set up.
:::

:::card{title="Resources already on your account" href="/docs/deploy/cloudflare#resources-already-on-your-account"}
Bind a Hyperdrive configuration to your deployment.
:::

:::card{title="Preview" href="/docs/deploy/preview"}
Run the build as a deployment does, against your own database.
:::

:::card{title="Runtimes" href="/docs/develop/runtimes"}
What Workers give your code, and what they do not.
:::
::::
