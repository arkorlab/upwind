---
title: PostgreSQL、MySQL、MongoDB、Redis
sidebar: 外部のデータベース
description: 使っているドライバーのまま、アプリを PostgreSQL、MySQL、MongoDB、Redis に接続します。モジュールスコープに置いた 1 つのクライアントを Drizzle、Prisma、Kysely、TypeORM、Sequelize、Mongoose から使う方法、暗号化した接続、Hyperdrive を説明します。
---

データを PostgreSQL、MySQL、MongoDB、Redis に置くアプリは、使っているドライバーのまま Upwind から接続できます。ドライバーの公式ドキュメントどおりにモジュールスコープで 1 つだけ作ったプールやクライアントが、Cloudflare Workers でもすべてのリクエストに応えます。その上で動く ORM も同じです。

```ts title="db/index.ts"
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });

export const db = drizzle(pool);
```

このページでは、この書き方で動くドライバーをリリースごとに示し、それぞれの接続方法、暗号化した接続、Hyperdrive を説明します。設定なしですべてのアプリが使えるデータベースについては、[データベース（D1）](/docs/storage/database)をご覧ください。

## 始める前に

- **インターネットから接続できるデータベース。** Neon、PlanetScale、MongoDB Atlas、Amazon RDS などです。Function の接続元のアドレスは固定されていません。MongoDB Atlas のように接続元を登録するサービスでは、すべてのアドレス（`0.0.0.0/0`）を許可してください。公開できない PostgreSQL や MySQL には、[Hyperdrive](#hyperdrive) を通して接続します。
- **接続先を入れた環境変数。** `DATABASE_URL` などです。手元のマシンでは `.env.local` に書き、デプロイするときは [`deploy.secrets`](/docs/deploy/cloudflare#secrets) に名前を指定します。

:::prompt{title="アプリのデータベース接続を確認する" description="PostgreSQL、MySQL、MongoDB、Redis を使うアプリで、コーディングエージェントに貼り付けてください。接続方法を調べ、インストール済みの Upwind に必要な変更だけを行い、プレビューでアプリを試します。"}
この Next.js アプリのデータベース接続が、アプリを Cloudflare Workers で動かす Upwind で動作するようにし、それを確かめてください。

1. PostgreSQL、MySQL、MongoDB、Redis に接続している箇所をすべて探してください。それぞれについて、パッケージ、インストール済みのバージョン、クライアントをモジュールスコープで 1 回だけ作っているか関数の中で作っているかを控えてください。インストール済みの `upwind` のバージョンも控えてください。
2. `upwind` が 0.9.0 なら、モジュールスコープに置けないものを https://upwind.surf/ja/docs/storage/external-databases#with-090 のとおりに変更してください。`mysql2`（`disableEval: true` を指定）、`mongodb`、`mongoose`、`ioredis`、`redis`、BullMQ のキュー、`@neondatabase/serverless` の `Pool`、Prisma 7 のクライアントは、リクエストごとに作り、そこで閉じる必要があります。`postgres` はリリース 3、`redis` は 5.8 を使ってください。それ以外は変更しないでください。Upwind 0.10.0 以降で、これらのクライアントがモジュールスコープにあれば、そのままにしてください。
3. 接続を暗号化していて、サーバーの証明書が Amazon RDS のように提供元の独自の認証局のものである場合は、暗号化を無効にしないでください。作業を止め、Hyperdrive を通して接続するよう私に伝えてください。
4. 接続先は環境変数から読んでください。コードに書かれていれば `.env.local` に移し、そのファイルが Git の管理対象外であることを確認し、変数名を Upwind の設定の `deploy.secrets` に追加してください。値は決して表示しないでください。
5. このプロジェクトのパッケージマネージャーでビルドスクリプトを実行し、続けて `upwind preview --env-file .env.local` をバックグラウンドで起動してください。データベースを読むページかルートに、順番に 5 回、次に同時に 5 回アクセスしてください。どの応答も 200 で、データが入っている必要があります。最後にプレビューを止めてください。

マイグレーションの実行、データベースへの書き込み、スキーマの変更はしないでください。見つけたクライアント、変更した内容とその理由、得られた応答を報告してください。
:::

## 使えるクライアント

次のクライアントは、モジュールスコープで 1 回だけ作れば使えます。

| データベース    | 0.9.0                                                                                                       | 0.10.0 で追加                                                                     |
| --------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| PostgreSQL      | `pg` の `Pool`、`postgres` 3、`@neondatabase/serverless` の `neon()`、`@vercel/postgres` の `sql`、Prisma 8 | `postgres` 4、`@neondatabase/serverless` と `@vercel/postgres` のプール、Prisma 7 |
| MySQL           | `@planetscale/database`                                                                                     | `mysql2`、`mariadb`、Prisma 7                                                     |
| MongoDB         |                                                                                                             | `mongodb`、Mongoose                                                               |
| Redis           | `@upstash/redis`                                                                                            | `redis`、`ioredis`、BullMQ のキュー                                               |
| Turso の SQLite | `@libsql/client/web`、Drizzle の `drizzle-orm/libsql/web`                                                   |                                                                                   |

Drizzle、Kysely、TypeORM は、使うドライバーが動く環境ならどこでも動きます。Upwind 0.10.0 からは Sequelize も使えます。右の列のほとんどは、0.9.0 でも[別の書き方](#with-090)で使えます。

:badge[次のリリース]{tone="next"} Turso には `@libsql/client` と Drizzle の `drizzle-orm/libsql` でも接続できます。`knex` を使う場合は、[`next.config` の `serverExternalPackages`](/docs/develop/npm-packages#packages-to-name-in-nextconfig) に追加してください。Sequelize 5 で複数のリクエストを同時に処理すると、応答が戻らないことがある問題も修正されます。

## 1 つのクライアントをすべてのリクエストで使う

Workers の接続は、それを開いたリクエストだけのものです。そこで Cloudflare 向けにビルドした Function では、モジュールスコープで作ったクライアントが、渡されたオプションを使ってリクエストごとに専用の接続を開きます。コードからは、これまでどおり 1 つのクライアントに見えます。

- **1 つのリクエストの処理は、同じ接続を共有します。** クエリー、トランザクション、`after()` の処理がその接続を使い、リクエストが終わると閉じます。
- **リクエストが始めた処理は、最後まで続きます。** レスポンスを返した時点で書き込み中の行は書き込まれ、接続中のクライアントは接続を終えて、あとのリクエストでも使えます。Node.js と同じ動きです。Workers では、レスポンスのあと 30 秒まで続けられます。
- **プールの大きさは、リクエスト 1 件分で決めます。** 5 接続あれば十分です。データベース全体の接続数に上限があるときは、提供元のコネクションプーラーか [Hyperdrive](#hyperdrive) を通してください。
- **それ以外はリクエストの処理中に開き、そこで閉じてください。** `pg` の `Client` や `mysql.createConnection()` のような 1 本だけの接続と、`redis` の `createCluster()` と `createSentinel()` で作るクライアントです。
- **ドライバーを `transpilePackages` に入れないでください。** ビルドはドライバーを `serverExternalPackages` に追加し、そこから見つけます。
- **`upwind preview` は、デプロイ先と同じように接続します。** デプロイ前に、実際のデータベースで試せます。`next dev`、プリレンダリング、Node.js ターゲットでは、ドライバーをそのまま使います。

## PostgreSQL

`pg` では、冒頭の例のように `Pool` を作ります。`postgres`（postgres.js）では、クライアントを作ります。

```ts title="db/index.ts"
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

export const db = drizzle(postgres(process.env.DATABASE_URL!, { max: 5 }));
```

- **Upwind 0.10.0 では `postgres` 3 と 4 を使えます。** 0.9.0 を使い続ける場合は、`postgres@3` をインストールしてください。
- **Neon のドライバー**の `neon()` は、クエリーを HTTP で送るので、保持する接続がありません。対話型トランザクションに使う `Pool` も、モジュールスコープに置けます。

## MySQL

`mysql2` 3.13 以降か `mariadb` 3 で、プールを作ります。

```ts title="db/index.ts"
import { drizzle } from 'drizzle-orm/mysql2';
import mysql from 'mysql2/promise';

const pool = mysql.createPool({ uri: process.env.DATABASE_URL, connectionLimit: 5 });

export const db = drizzle(pool);
```

`mysql2` は、`disableEval` オプションを有効にしない限り、文字列から作ったコードで行を読みます。Workers はそのようなコードを拒否するので、ビルドがこのオプションを有効にします。

## MongoDB

`mongodb` 4 以降なら、`MongoClient` を 1 回だけ作ります。Mongoose 6 以降なら、1 回だけ接続します。

```ts title="lib/mongodb.ts"
import { MongoClient } from 'mongodb';

const client = new MongoClient(process.env.MONGODB_URI!, { maxPoolSize: 5 });

export const db = client.db('shop');
```

`mongodb://` と `mongodb+srv://` のどちらのアドレスでも接続でき、トランザクションと一括操作も使えます。

## Redis

`redis`（node-redis）では、モジュールスコープでクライアントを作り、1 回だけ接続します。

```ts title="lib/redis.ts"
import { createClient } from 'redis';

const client = createClient({ url: process.env.REDIS_URL });
client.on('error', (error) => console.error('Redis:', error));

export async function redis() {
  if (!client.isOpen) await client.connect();
  return client;
}
```

- **あるリクエストがクライアントに行った操作は、次のリクエストにも引き継がれます。** `connect()`、`close()`、`select()`、`client.on()` で追加したリスナー、自分で追加したメソッドなどです。
- **Redis が止まっていても、アプリは動き続けられます。** `client.isReady` を確かめるアプリは、停止中は Redis なしで応答し、復旧すると再び使います。
- **Pub/Sub は 1 つのリクエストの中で使えます。** チャンネルのメッセージをブラウザーにストリーミングする Route Handler などです。購読用のクライアントは、その中で `client.duplicate()` を使って作ってください。
- **対象のクライアント:** `redis` 4.1 以降または `@redis/client` の `createClient` と `createClientPool` で作るものと、それらを使うパッケージ（`@keyv/redis` など）です。接続はリクエストごとに終わるため、クライアント側キャッシュ（`clientSideCache`）は無効になります。
- **`ioredis`:** `new Redis()`、`new Cluster()`、それらを使うパッケージが動きます。BullMQ の `Queue` は、Function からジョブを追加できます。ジョブを処理する `Worker` は、[コンテナー](/docs/storage/containers)のような常駐プロセスで動かしてください。
- **pnpm と `next build --webpack` を使う場合、** `@redis/client` を使うのが `@keyv/redis` のような依存パッケージだけなら、自分の依存関係にも `@redis/client` を追加してください。

## Prisma

Prisma 8 は、`prisma orm init` が作るクライアントのまま PostgreSQL に接続できます。モジュールスコープに置いたままで、トランザクションも使えます。

Prisma 7 は、データベースごとのドライバーアダプターを通して接続します。こちらのクライアントもモジュールスコープに置けて、対話型トランザクションも使えます。

```ts title="db/index.ts"
import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '@/generated/prisma/client';

export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
```

- **MySQL で使う場合、** アダプターには `@prisma/adapter-mariadb` の `new PrismaMariaDb(process.env.DATABASE_URL!)` を渡します。Neon のドライバーなら、`@prisma/adapter-neon` の `new PrismaNeon({ connectionString: process.env.DATABASE_URL })` です。
- :badge[次のリリース]{tone="next"} **Prisma 6**（6.16 以降）では、スキーマのジェネレーターに `engineType = "client"` を指定し、Prisma 7 と同じようにドライバーアダプターを使います。
- **0.9.0 で Prisma 7 を使う場合は、** スキーマのジェネレーターに [`runtime = "workerd"`](/docs/storage/database#prisma) を加え、クライアントをリクエストごとに作ってください。複数のリクエストで共有すると、トランザクションが待ち続けたまま終わりません。

  ```ts title="db/index.ts"
  export function createPrisma() {
    return new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
    });
  }
  ```

## 暗号化した接続

ドライバーごとの書き方で、暗号化を指定します。

| ドライバー                   | 指定方法                                                                 |
| ---------------------------- | ------------------------------------------------------------------------ |
| `pg`、`postgres`、`PrismaPg` | アドレスに `?sslmode=require`                                            |
| `mysql2`                     | `ssl: {}`、またはアドレスに `?ssl={"rejectUnauthorized":true}`           |
| `mariadb`、`PrismaMariaDb`   | アドレスに `?ssl=true`                                                   |
| `mongodb`、Mongoose          | アドレスに `tls=true`（`mongodb+srv://` では指定しなくても暗号化します） |
| `redis`、`ioredis`           | `rediss://` で始まるアドレス                                             |

サーバーの証明書は Workers が確かめます。公的な認証局が、接続先のホスト名に対して発行したものでなければなりません。Neon、PlanetScale、MongoDB Atlas の証明書はこの条件を満たします。Amazon RDS と Supabase は独自の認証局を使っていて、Node.js でこの確認を通すための `ca` と `rejectUnauthorized: false` は、Workers では使えません。これらには、認証局の証明書を登録できる Hyperdrive を通して接続してください。

## Hyperdrive

[Hyperdrive](https://developers.cloudflare.com/hyperdrive/) は、PostgreSQL と MySQL のための Cloudflare のコネクションプールです。データベースへの接続を開いたままにするので、リクエストは接続を待たずに済み、データベース側の接続数も少なく保てます。[Cloudflare のアドレスだけを許可する](https://developers.cloudflare.com/hyperdrive/configuration/firewall-and-networking-configuration/)データベース、[プライベートネットワークにある](https://developers.cloudflare.com/hyperdrive/configuration/connect-to-private-database/)データベース、証明書が[独自の認証局のもの](https://developers.cloudflare.com/hyperdrive/configuration/tls-ssl-certificates-for-hyperdrive/)であるデータベースにも接続できます。

データベース用の[設定を作成し](https://developers.cloudflare.com/hyperdrive/get-started/)、その ID でバインドして、コードからアドレスを読みます。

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

`databaseUrl()` は[コードからバインディングを読む](/docs/deploy/cloudflare#read-a-binding-in-your-code)にある関数で、デプロイ後は Hyperdrive のアドレス、手元のマシンでは `DATABASE_URL` を返します。`mysql2` では `uri` に渡します。データベースへの接続は Hyperdrive が暗号化するので、ドライバーに TLS のオプションは指定しません。

## 0.9.0 で使う

0.9.0 では、次のクライアントをリクエストごとに作り、そこで閉じると使えます。

```ts title="db/index.ts"
import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2';
import mysql from 'mysql2/promise';

/** 専用の接続を `work` に渡す。 */
export async function withDatabase<T>(work: (db: MySql2Database) => Promise<T>): Promise<T> {
  const connection = await mysql.createConnection({
    uri: process.env.DATABASE_URL,
    disableEval: true, // Workers は文字列から作ったコードを実行しない。
  });
  try {
    return await work(drizzle(connection));
  } finally {
    await connection.end();
  }
}
```

| パッケージ                              | リクエストごとに作るもの                                                       | 閉じる方法                            |
| --------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------- |
| `mysql2` 3.13 以降                      | `mysql.createConnection({ uri, disableEval: true })`                           | `end()`                               |
| MySQL で使う Kysely、TypeORM、Sequelize | それぞれのインスタンス。`mysql2` のオプションに `disableEval: true` を加えます | `destroy()`。Sequelize では `close()` |
| `mongodb`                               | `new MongoClient(uri)`                                                         | `close()`                             |
| `mongoose`                              | `mongoose.createConnection(uri).asPromise()` と、その接続から作るモデル        | `close()`                             |
| `ioredis`                               | `new Redis(url)`                                                               | `disconnect()`                        |
| `redis` 5.0〜5.8                        | `createClient({ url })` のあとに `connect()`                                   | `close()`                             |
| BullMQ                                  | `new Queue(name, { connection })`                                              | `close()`                             |
| `@neondatabase/serverless`              | トランザクション用の `new Pool({ connectionString })`                          | `end()`                               |
| `@vercel/postgres`                      | トランザクション用の `createClient({ connectionString })` のあとに `connect()` | `end()`                               |
| PostgreSQL で使う Prisma 7              | `new PrismaClient({ adapter })`                                                | `$disconnect()`                       |

0.9.0 から MySQL に暗号化して接続するには、[Hyperdrive](#hyperdrive) を通してください。

## トラブルシューティング

| 表示や症状                                                                                                                                                                | 原因                                                                                                   | 対処方法                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Cannot perform I/O on behalf of a different request`                                                                                                                     | 別のリクエストが開いた接続を使いました。                                                               | 0.9.0 では、[クライアントをリクエストごとに作ってください](#with-090)。1 本だけの接続は、どのリリースでもリクエストの処理中に開いてください。                       |
| `mysql2` の `EvalError: Code generation from strings disallowed for this context`                                                                                         | `mysql2` が、文字列から作ったコードで行を読みました。                                                  | 0.9.0 では、`disableEval: true` を指定し、クライアントをリクエストごとに作ってください。`mysql2` は 3.13 以降を使ってください。                                     |
| `The options.checkServerIdentity option is not implemented`                                                                                                               | 0.9.0 で、`mysql2` が暗号化した接続を開こうとしました。                                                | [Hyperdrive](#hyperdrive) を通して接続してください。                                                                                                                |
| `The expectedServerHostname option is not currently supported in startTls.` または `Cannot call releaseLock() on a reader with outstanding read promises`                 | 0.9.0 で、`postgres` 4 が暗号化した接続を開こうとしました。                                            | `postgres@3` をインストールしてください。                                                                                                                           |
| 暗号化した接続を開くときの `internal error; reference = …`（`mysql2` では `HANDSHAKE_SSL_ERROR`）、または `proxy request failed, cannot connect to the specified address` | Workers がサーバーの証明書を受け入れませんでした。                                                     | [暗号化した接続](#encrypted-connections)を参照してください。                                                                                                        |
| Prisma のトランザクションを使うリクエストが応答しない                                                                                                                     | 0.9.0 で、モジュールスコープのクライアントが、あるリクエストのクエリーを別のリクエストから送りました。 | [クライアントをリクエストごとに作ってください](#prisma)。                                                                                                           |
| `typeorm` 0.3 の `The "path" argument must be of type string. Received undefined`                                                                                         | 0.9.0 と 0.10.0 では、Function の中でプロジェクトのディレクトリーを見つけられません。                  | デプロイの環境変数に `APP_ROOT_PATH=/bundle` を設定するか、TypeORM 1 を使ってください。:badge[次のリリース]{tone="next"} TypeORM 0.3 でもこの変数が不要になります。 |
| `dns/promises is imported but not known to be provided by the deployment runtime`                                                                                         | 0.9.0 で、`redis` 5.9 以降を使っています。                                                             | `redis@5.8` をインストールするか、`ioredis` を使ってください。                                                                                                      |

## 関連ページ

::::cards
:::card{title="データベース（D1）" href="/docs/storage/database"}
設定なしですべてのアプリが使える SQL データベース。
:::

:::card{title="アカウントにある既存のリソース" href="/docs/deploy/cloudflare#resources-already-on-your-account"}
Hyperdrive の設定をデプロイにバインドする方法。
:::

:::card{title="プレビュー" href="/docs/deploy/preview"}
自分のデータベースにつないで、ビルドをデプロイ先と同じように動かす方法。
:::

:::card{title="ランタイム" href="/docs/develop/runtimes"}
Workers でコードから使えるものと、使えないもの。
:::
::::
