---
title: データベース（D1）
sidebar: データベース
description: '`@stayingupwind/sdk/db` でプロジェクトの D1 データベースにクエリーを実行します。プリペアドステートメント、バッチ、スキーマの設定、Drizzle、書き込みをキャッシュ済みページに反映する仕組み、デプロイ時の違いを説明します。'
---

`@stayingupwind/sdk/db` はプロジェクトの SQL データベースで、SQLite の SQL を使える Cloudflare D1 データベースです。ローカルでは `upwind dev` と `upwind build` が各プロジェクトに 1 つずつ用意し、`.upwind/` に保存します。デプロイ先ではホストが割り当てた D1 データベースを使います。このページでは API 全体を例とともに紹介し、テーブルの作成方法、ORM の使い方、書き込みをキャッシュ済みページに反映する仕組み、デプロイ前の注意点を説明します。

```ts title="lib/posts.ts"
import db from '@stayingupwind/sdk/db';

export async function postBySlug(slug: string) {
  return db
    .prepare('select id, title, body from posts where slug = ?')
    .bind(slug)
    .first<{ id: number; title: string; body: string }>();
}
```

## 始める前に

- **`upwind dev` と `upwind build` を実行するアプリ。** `next dev` や `next build` を直接実行してもデータベースは公開されません。[ストレージとサービス](/docs/storage/overview)を参照してください。
- **`@stayingupwind/sdk` をインストール** します。`upwind` と同じバージョンを使ってください。

  ::pm{type="install" pkg="@stayingupwind/sdk"}

- **アカウントも設定も不要です。** `upwind dev` が起動すると、すぐにローカルデータベースを使えます。最初は空なので、自分でテーブルを作成します（[テーブルを作成する](#create-your-tables)を参照）。

:::prompt{title="データベースを使った一覧をアプリに追加する" description="`upwind dev` を使い、サインイン機能があるアプリでコーディングエージェントに貼り付けてください。テーブルと、サインイン中のユーザーのメモを一覧表示するページ、メモを追加する Server Action を作成し、表示と追加の動作を確認します。"}
この Next.js アプリに、Upwind 組み込みの D1 データベースを使って、サインインしたユーザーが自分専用のメモを保存できる小さな機能を追加してください。

1. `package.json` から `upwind dev` と `upwind build` が実行され、`@stayingupwind/sdk` が `upwind` と同じバージョンでインストールされていることを確認してください。未インストールならプロジェクトのパッケージマネージャーでインストールしてください。アプリが `@stayingupwind/auth` によるサインインに対応し、`auth.ts` が `app` と同じ階層にあり `auth` をエクスポートしていることを確認してください。なければ作業を止め、先にサインイン機能を追加するよう知らせてください。
2. `lib/schema.ts` を作成して `ensureSchema()` をエクスポートしてください。`db.batch([...])` に `create table if not exists notes (id integer primary key autoincrement, user_id text not null, body text not null, created_at text not null default (datetime('now')))` と `create index if not exists notes_user on notes (user_id, id)` を渡して実行する Promise をメモ化します。`db` は `@stayingupwind/sdk/db` のデフォルトエクスポートとしてインポートします。バッチが失敗したら Promise を破棄し、次の呼び出しで再試行するようにしてください。
3. `app/notes/page.tsx` に Server Component を作成してください。`connection()`（`next/server` からインポート）を await し、`await auth.api.getSession({ headers: await headers() })` でセッションを取得します（`headers` は `next/headers` からインポート）。セッションがなければサインインを促す 1 行だけを表示します。あれば `ensureSchema()` を await し、`select id, body, created_at from notes where user_id = ? order by id desc` に `session.user.id` をバインドして `.all<…>()` で読み取り、行の一覧と Server Action（`'use server'`）で処理するフォームを表示します。Server Action は公開エンドポイントなので、アクション内でセッションを再取得し、`null` の場合は書き込まずに終了してください。次に `formData.get('body')` の前後の空白を取り除き、空なら無視し、最大 2,000 文字に切り詰めます。`ensureSchema()` を await し、`db.prepare('insert into notes (user_id, body) values (?, ?)').bind(session.user.id, body).run()` で挿入し、`revalidatePath('/notes')` を呼び出してください。
4. 値は必ず `.bind()` でバインドし、ユーザー入力から SQL を組み立てないでください。ユーザー ID はフォームから受け取らず、セッションから取得してください。
5. 開発スクリプトをバックグラウンドで起動し、`http://localhost:3000/__upwind/health` が 200 を返すまで待ち、`http://localhost:3000/__upwind/auth/get-session` に 1 回アクセスしてください（新規プロジェクトではこのリクエストでサインイン用テーブルが作成されます）。その後 `http://localhost:3000/notes` にアクセスし、200 が返りページに `<form` が含まれないことを確認してください。サーバーを停止してください。

ほかのページ、レイアウト、設定ファイルを変更せず、ORM も追加しないでください。作成したファイルと開発サーバーの出力で `upwind:` から始まる行をすべて報告し、サインインして `/notes` を開くと試せることを案内してください。
:::

## データベースを取得する

| インポート                                                                      | 取得できるもの                                                                                                                                               |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `import db from '@stayingupwind/sdk/db'`                                        | 名前にかかわらず、今回の実行で公開された唯一の D1 データベース。0 個または複数の場合は初回使用時に例外を投げます。                                           |
| `import { d1 } from '@stayingupwind/sdk/db'` または `from '@stayingupwind/sdk'` | `d1(name: string): D1Database \| undefined`。指定した名前のデータベースを返します。その名前がない場合や別の種類のストレージの場合は `undefined` を返します。 |

デフォルトエクスポートは初回使用時に参照先が決まる代理オブジェクトなので、インポート自体は失敗しません。名前にかかわらずその種類のものが 1 つだけという条件については、[名前を指定せずに `db` を使うときのルール](/docs/storage/overview#the-rule-for-a-bare-db)を参照してください。ローカルでは `UPWIND_D1` という名前でバインドされます。

どちらの方法でも、ラッパーを介さずに Cloudflare の `D1Database` そのものを取得できます。以下のメソッドはすべて Cloudflare が提供しています。詳しい動作は [Cloudflare の D1 ドキュメント](https://developers.cloudflare.com/d1/)を参照してください。

## クエリー

クエリーはすべて `db.prepare(sql)` でプリペアドステートメントを取得するところから始まります。`?` のプレースホルダーに `.bind()` で値をバインドし、次の 4 つのメソッドのいずれかで実行します。

| メソッド                         | 戻り値                                                            | 用途                                                    |
| -------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------- |
| `.all<T>()`                      | `Promise<D1Result<T>>`（`{ results: T[], success: true, meta }`） | `select` の全行                                         |
| `.first<T>()`                    | `Promise<T \| null>`（最初の行または `null`）                     | 1 行                                                    |
| `.first<T>(column)`              | `Promise<T \| null>`（最初の行の 1 列）                           | 件数などの単一の値                                      |
| `.run<T>()`                      | `Promise<D1Result<T>>`                                            | `insert`、`update`、`delete` など、結果の行が不要な処理 |
| `.raw<T>()`                      | `Promise<T[]>`（各行が値の配列）                                  | 列名なしの複数行                                        |
| `.raw<T>({ columnNames: true })` | `Promise<[string[], ...T[]]>`（列名に続いて各行）                 | ヘッダー行付きの複数行                                  |

```ts title="app/posts/actions.ts"
'use server';

import db from '@stayingupwind/sdk/db';
import { headers } from 'next/headers';

import { adminSession } from '@/lib/admin';

// 各エクスポートは誰でも呼び出せる公開エンドポイントなので、書き込むものは呼び出し元を確認する。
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
  return meta.changes; // 変更した行数。id が存在しなければ 0
}
```

- **必ず値をバインドします。** `.bind(a, b)` は `?` のプレースホルダーに順番に値を割り当てます。値は SQL に直接埋め込まれないため、ユーザー入力で SQL 文が書き換わることはありません。`.bind()` は毎回新しいステートメントを返すので、1 つのプリペアドステートメントに異なる値をバインドできます。
- **書き込む前に呼び出し元を確認します。** データベースが応答する相手はアプリであり、サイトにアクセスできる人なら誰でも Server Action を呼び出せます。`adminSession()` は[認証](/docs/storage/auth#only-some-users)で紹介しています。ユーザーごとの行には、[書き込む場所で呼び出し元を確認する](/docs/storage/auth#check-who-is-asking-where-you-write)のようにセッションから取得したユーザー ID を使います。
- **`T` は自分で指定する型です。** D1 はこの型を検証しません。列は JavaScript の値として返されます。`integer` と `real` は `number`、`text` は `string`、`null` は `null`、`blob` はバイトの配列になります。
- **存在しない列に `.first(column)` を使うと** `D1_COLUMN_NOTFOUND: Column not found (<column>)` という例外が発生します。

`meta` にはステートメントの実行について D1 が報告する情報が入ります。

| `meta` のフィールド                                                                    | 内容                                                                           |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `changes`                                                                              | 変更された行数                                                                 |
| `last_row_id`                                                                          | 最後に挿入した行の rowid                                                       |
| `changed_db`                                                                           | データベースが変更されたかどうか                                               |
| `rows_read`、`rows_written`                                                            | D1 が読み取った行数と書き込んだ行数                                            |
| `duration`                                                                             | ステートメントの実行時間（ミリ秒）                                             |
| `size_after`                                                                           | 実行後のデータベースサイズ（バイト）                                           |
| `served_by_region`、`served_by_colo`、`served_by_primary`、`timings`、`total_attempts` | デプロイ先のデータベースが応答した場所と処理の詳細。省略される場合があります。 |

## 複数のステートメントをバッチ実行する

`db.batch()` は複数のプリペアドステートメントを 1 往復で送信し、ステートメントごとに 1 つの `D1Result` を順番に返します。D1 はバッチを 1 つのトランザクションとして実行するので、1 つでも失敗するとバッチ全体が適用されません。

```ts title="lib/transfer.ts"
import db from '@stayingupwind/sdk/db';

// 各更新は両方の口座が存在する場合だけ適用する。どちらかの口座がなければ送金しない。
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

複数のステートメントを一括で成功または失敗させたい場合や、通信の往復を減らしたい場合にバッチを使います。ステートメントがエラーになるとバッチはロールバックされます。ただし、変更された行が 0 件でも失敗扱いにはなりません。存在しない口座への `update` は成功し、バッチのほかの変更はコミットされます。上の例で各更新時に両方の口座の存在を確認するのはこのためです。

## SQL を直接実行する

`db.exec(sql)` はプレースホルダーを使わず、結果の行を返さない SQL を実行します。ステートメントは改行で区切ります。戻り値の `{ count, duration }` は実行したステートメントの数と所要時間を示します。

```ts
await db.exec(`create table if not exists tags (id integer primary key, name text not null unique)
create index if not exists tags_name on tags (name)`);
```

`exec` はスキーマの設定とメンテナンス専用です。値をバインドできないため、ユーザーの入力は決して渡さないでください。後のステートメントが失敗しても、先のステートメントはすでに適用されている場合があります。

Cloudflare の `D1Database` には、Cloudflare のドキュメントどおりに動作するメソッドがほかに 2 つあります。

- **`db.withSession(constraintOrBookmark?)`** は D1 の読み取りレプリカ間で逐次整合性を保つセッションを開きます。`'first-primary'`、`'first-unconstrained'`、または以前のセッションの `getBookmark()` で得たブックマークを指定します。セッションには `prepare` と `batch` がありますが、`exec` はありません。
- **`db.dump()`** は Cloudflare が非推奨としているメソッドで、古いアルファ版のデータベースにしか使えません。

## テーブルを作成する

Upwind にはマイグレーションを実行する機能がありません。ローカルデータベースも `upwind deploy` が作成するデータベースも最初は空です。テーブルは自分で作成します。

`upwind dev`、`upwind build`、デプロイ先のすべてで使える最も簡単な方法は、初回クエリーの前に何度実行しても結果が変わらない SQL をアプリから実行することです。

```ts title="lib/schema.ts"
import db from '@stayingupwind/sdk/db';

let ready: Promise<void> | undefined;

/** プロセスごとに 1 回テーブルを作成する。すべてのクエリーで先にこの処理の完了を待つ。 */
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
        ready = undefined; // 今回の失敗は持ち越さず、次の呼び出しで再試行する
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

テーブルを追加するだけならこれで十分です。列名の変更やテーブルの分割など、データが入ったテーブルの変更にはマイグレーションが必要です。データベースごとにタイミングを決めて 1 回ずつ実行してください。

- **ローカルでは** `upwind dev` で動くコード（実行後に削除する一時的な Route Handler など）から実行します。または `.upwind/` を削除して `ensureSchema()` で空の状態から新しい構造を作成します。
- **デプロイ先の** データベースに対して SQL を実行するコマンドは Upwind にはありません。Cloudflare のツール（ダッシュボードの D1 コンソールまたは Wrangler の `d1 execute`）を使い、`upwind deploy` が作成したデータベース（名前は後述）に対して実行するか、アプリのコードからマイグレーションを実行してください。

:::caution[デプロイした Function はマイグレーションを自動実行しません]
Upwind は意図的にデプロイ先のデータベースに DDL を自動発行しません。最初のリクエストでスキーマを変更する仕様では、変更のタイミングを制御できないためです。デプロイ先のデータベースにいつスキーマ変更を適用するかを計画し、移行期間中は読み取り側のコードが新旧両方の構造に対応できるようにしてください。
:::

## ORM を使う

`db` は Cloudflare の `D1Database` バインディングなので、D1 バインディングに対応するライブラリーにそのまま渡せます。型も SDK に含まれます。Drizzle ORM を使う例を示します。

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

- **モジュールのトップレベルで `drizzle(db)` を呼び出せます。** ローカルではコードの評価前にデータベースが公開され、デプロイ先の Function はランタイムの起動時にバインディングを公開します。ただし、クエリーはリクエストの処理中だけ実行できます。
- **マイグレーションは自分で実行します。** ORM のツールが生成した SQL を[テーブルを作成する](#create-your-tables)と同じ方法で適用してください。
- **データベースが複数ある場合** は、`d1('NAME')` が `undefined` でないことを確認したうえで、`db` の代わりに渡してください。
- [`@stayingupwind/auth`](/docs/storage/auth) は同じデータベースを Better Auth に渡します。Better Auth は D1 を直接読み取ります。

## データベースを読み取るページのキャッシュ

D1 データベースが 1 つだけ公開されている場合、Upwind は自動で `"use cache"` をそのデータベースと関連付けます。追加のコードは不要です。

- **`"use cache"` スコープ内で読み取るたびに**（`prepare(…)` の実行、`batch`、`exec`）、作成中のキャッシュエントリーに `upwind:resource:d1:default` タグが付きます。ほかの Next.js のタグと同様、ネストしたキャッシュやプリレンダリングから上位にもタグが引き継がれます。
- **Server Action または Route Handler で書き込むと、このタグが再検証されます。** `revalidateTag('upwind:resource:d1:default', 'max')` と同じ動作です。データベースを読み取ったエントリーは古いとマークされ、もう一度だけそのまま配信され、そのリクエストの裏で更新されます。ブラウザーのルーターキャッシュは消去されません。D1 がデータベースを変更したと報告するステートメントを書き込みとみなします。書き込む可能性がある `exec` は途中で失敗しても対象です。
- **それ以外の場所での書き込み**（ページのレンダリング中やスクリプト内など）では、自動で再検証されません。書き込み後に `revalidateTag('upwind:resource:d1:default', 'max')`（`next/cache` からインポート）を呼ぶか、対象ページに対して `revalidatePath` を呼び出します。書き込みを独自にキャッシュに通知するホストもあります。
- **D1 データベースが 2 つ以上公開されている場合** はタグが自動で付きません。`cacheTag` と `revalidateTag` を使って自分でタグ付けと再検証を行います。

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
  // Server Action 内での書き込み。次のリクエストの裏で postTitles() が更新される。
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
        <button type="submit">追加</button>
      </form>
    </>
  );
}
```

`"use cache"` を使うには `next.config` に `cacheComponents: true` が必要です。キャッシュエントリーの保存先と、無効化が全インスタンスに伝わる仕組みについては[キャッシュ](/docs/concepts/caching)を参照してください。

## ローカルでの動作

- **データベースは `UPWIND_D1` の 1 つだけです。** `.upwind/` に保存され、`upwind dev` と `upwind build` で共有されます。再起動しても行は残ります。空の状態からやり直すには `.upwind/` を削除します。
- **デプロイ先と同じエンジンを使います。** ローカルでは Cloudflare Workers と同じランタイムが、アダプターが Function のビルドに使う互換性日付で動作します。
- **一度に使えるのは 1 プロセスだけです。** `upwind dev` の実行中に同じプロジェクトで `upwind build` を実行するとストレージを使えず、プリレンダリング中にデータベースを読み取るページがあるとビルドが失敗します。ビルド前に開発サーバーを停止してください。
- **プリレンダリング中に読み取れます。** `generateStaticParams` と静的にレンダリングされるページは、`upwind build` の実行中に 1 つのプリレンダリング用プロセスでローカルの行を読み取ります。[ビルド時のストレージ](/docs/storage/overview#storage-during-a-build)を参照してください。
- **`next dev` や `next build` の直接実行、テストランナーではデータベースが使えません。** `db` は `` `db` found no storage published in this run, so there is no D1 database to reach: … `` という例外を投げます。単体テストでは自分で用意したデータベースを関数に渡してください（`D1Database` 型の引数を用意し、デフォルト値を `db` にすると簡単です）。

## デプロイ

`upwind deploy` は設定で指定した場合だけデータベースをバインドします。

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    storage: { UPWIND_D1: 'd1' },
  },
};
```

- **初回に空の D1 データベースがアカウント内に作成されます。** プロジェクト名が `shop` なら、`UPWIND_D1` はデータベース `shop-d1-upwind-d1` に対応します。以降のデプロイでは毎回このデータベースを見つけ、新しいデプロイのすべての Function にバインドします。`.upwind/` は一切アップロードされません。
- **テーブルは初回デプロイで配信を開始するまでに、または配信開始時に作成してください**（[テーブルを作成する](#create-your-tables)を参照）。
- **トークンには D1: Edit 権限も必要です。** すべてのデプロイに共通の権限に加えて必要になります。[Cloudflare にデプロイする](/docs/deploy/cloudflare)を参照してください。
- **プリレンダリング中には読み取れません。** `upwind deploy` によるビルドではプリレンダリング中にストレージが公開されないため、その時点でクエリーを実行するページがあるとデプロイ時のビルドが失敗します。`<Suspense>` の配下でクエリーの前に `await connection()` を呼び出し、リクエスト時に読み取ってください。
- **プロジェクトのデプロイを削除しても残ります。** `upwind destroy --yes` でデータごと削除されるのは `--include-storage` を付けた場合だけです。
- **`upwind preview` は同じ名前で新しい空のデータベースをバインドします。** プレビューを停止すると消えます。

`upwind deploy` 以外のホストは独自のデータベースを割り当て、SDK はそれを同じ方法で読み取ります。ネイティブ Node.js ターゲットには D1 データベースがなく、`deploy.storage` を指定するとビルドが拒否されます。

## PostgreSQL

データを PostgreSQL に置くアプリでは、使っているドライバーをそのまま使えます。Workers の接続は、それを開いたリクエストだけのものです。モジュールスコープにプールを置くと、本来は 2 つ目のリクエストで失敗します。Cloudflare 向けにビルドした Function では、モジュールスコープで作った `postgres`（postgres.js 3.x）のクライアントと `pg` の `Pool` が、渡されたオプションを使ってリクエストごとに専用のクライアントを用意します。ドライバーの公式ドキュメントどおりのコードを変更する必要はありません。

```ts title="db/postgres.ts"
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

export const db = drizzle(postgres(process.env.DATABASE_URL!, { max: 5 }));
```

- **接続はリクエストごとに独立しています。** クエリー、トランザクション、`after()` の処理がその接続を使い、リクエストの完了時に閉じます。接続数に上限があるデータベースには、コネクションプーラーを経由して接続してください。
- **次のものは対象外です。** 自分で接続する `pg` の `Client` と、postgres.js 4.x です。リクエストの処理中に作ってください。:badge[次のリリース]{tone="next"} 0.8.1 までは、postgres.js 4.2 以降を使うとビルドに失敗します。
- **`postgres` はビルド時に `serverExternalPackages` に追加されます。** `transpilePackages` には指定しないでください。指定すると、リクエストごとのクライアントは用意されません。
- **`next dev`、プリレンダリング、Node.js ターゲット**では、ドライバーをそのまま使います。
- **`upwind preview` からも接続できます。** :badge[次のリリース]{tone="next"} 0.8.1 以前のプレビューは TCP 接続をすべて拒否するため、これらのドライバーは失敗します。

## Redis

:badge[次のリリース]{tone="next"} `redis`（node-redis）は、公式ドキュメントのとおり、モジュールスコープで作って一度だけ接続した 1 つのクライアントを、すべてのリクエストで使い回せます。Cloudflare 向けにビルドした Function では、そのクライアントが、渡されたオプションを使ってリクエストごとに専用の接続を用意します。コードを変更する必要はありません。

```ts title="lib/redis.ts"
import { createClient } from 'redis';

const client = createClient({ url: process.env.REDIS_URL });
client.on('error', (error) => console.error('Redis:', error));

export async function redis() {
  if (!client.isOpen) await client.connect();
  return client;
}
```

- **接続はリクエストごとに独立しています。** リクエストが初めてクライアントを使うときに開き、リクエストと `after()` の処理が終わると閉じます。
- **コードから見ると、クライアントは 1 つのままです。** `connect()`、`close()`、`select()`、`client.on()` でのリスナーの登録、独自のメソッドの追加など、あるリクエストで行ったことは、以降のリクエストにも引き継がれます。
- **Redis が止まっていても、アプリは応答を続けられます。** `client.isReady` を確かめるアプリは、Redis が止まっている間は Redis なしで応答し、復旧すると再び使います。
- **Pub/Sub はリクエストの処理中に使えます。** チャンネルのメッセージをブラウザーにストリーミングする Route Handler などです。購読用のクライアントは、その中で `client.duplicate()` を使って作ってください。
- **対象は `createClient` と `createClientPool` で作ったものです。** `redis` 4.1 以降と `@redis/client` に対応しています。`@keyv/redis` のように、これらを使うパッケージも動きます。クライアントサイドキャッシュ（`clientSideCache`）は、接続がリクエストごとに閉じるため、オフになります。
- **次のものは対象外です。** `createCluster` と `createSentinel` は、リクエストの処理中に作ってください。`ioredis` のクライアントも、リクエストごとに用意されます。[MySQL、MongoDB、そのほかのサーバー](#mysql-mongodb-and-other-servers)をご覧ください。
- **`redis` と `@redis/client` はビルド時に `serverExternalPackages` に追加されます。** `transpilePackages` には指定しないでください。指定すると、リクエストごとのクライアントは用意されません。pnpm と `next build --webpack` を使っていて、`@redis/client` を `@keyv/redis` などのパッケージだけが使う場合は、`@redis/client` をプロジェクト自身の依存関係にも追加してください。
- **`next dev`、プリレンダリング、Node.js ターゲット**では、パッケージをそのまま使います。

0.9.0 では、リクエストの処理中にクライアントを作ってください。`ioredis` でも、`redis` 5.8 以前でも動きます。

## MySQL、MongoDB、そのほかのサーバー

:badge[次のリリース]{tone="next"} ほかのサーバーのクライアントも同じように動作します。公式ドキュメントどおりモジュールスコープで作ると、リクエストごとに専用の接続を使います。

```ts title="lib/mongodb.ts"
import { MongoClient } from 'mongodb';

const client = new MongoClient(process.env.MONGODB_URI!);

export default client.connect();
```

| 接続先                     | パッケージ                                                                                                                                                                                                                     |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| MySQL、MariaDB             | `mysql2` 3.13 以降（`createPool`）、`mariadb` 3.1 以降。`mysql2` を使う Drizzle と、Prisma 7 の `@prisma/adapter-mariadb` も含みます。TLS で接続する場合は `mysql2` を使ってください（[TLS で接続する](#connecting-over-tls)） |
| MongoDB                    | `mongodb` 4.x から 8.x。`mongoose` も含みます                                                                                                                                                                                  |
| Redis（`ioredis`）         | `ioredis` 4.x から 6.x。`bullmq` のキューも含みます。`redis` は [Redis](#redis) をご覧ください                                                                                                                                 |
| 上記のいずれか、PostgreSQL | これらのドライバーか `pg` を使う `knex` 3.x、`sequelize` 6.x、`typeorm`                                                                                                                                                        |
| SMTP サーバー              | `pool: true` で作る `nodemailer` 6.x から 11.x                                                                                                                                                                                 |
| 別の HTTP サーバー         | `undici` 5.x から 8.x の `request`、`fetch`、`Pool`、`BalancedPool`、`Agent`、`Client`。Workers の `fetch` には何も必要ありません                                                                                              |

- **接続はリクエストごとに独立しており**、リクエストの完了時に閉じます。接続数に上限があるサーバーには、プーラーを経由して接続してください。
- **接続以外は共有します。** オプション、リスナー、モデル、MongoDB ドライバーが把握しているレプリカセットの状態です。
- **モジュールスコープで接続したクライアントは、どのリクエストからも待てます。** そのモジュールを最初に読み込んだリクエストが、接続を待たずに終わっていても構いません。
- **`undici` は、接続を開いたリクエストの中でその接続を使い回します。** `http:` でも `https:` でも同じです。`connections` は 1 つのリクエストが開く接続数の上限になります。通信は HTTP/1.1 で、`allowH2` を指定しても変わりません。
- **次のものは対象外です。** 自分で開く単独の接続（`mysql.createConnection()`）、`ioredis` の `Cluster`、`undici` の `Client` を継承して作ったクラスのクライアントです。リクエストの処理中に作ってください。`bullmq` の `Worker` はジョブを待ち続けるため、リクエストの中では使えません。自分のサーバーで動かしてください。
- **0.9.0 以前**では、このようなクライアントを最初に使うリクエストだけが成功し、その後のリクエストは `502` で失敗します。`ioredis` のクライアントは接続し直すため多くは成功しますが、同時に届いたリクエストの一部が失敗します。リクエストの処理中にクライアントを作ってください。`undici` は 0.9.0 以前では動きません。[パッケージの JavaScript に埋め込まれた WebAssembly](/docs/develop/runtimes#webassembly-inside-a-packages-javascript) をご覧ください。

## TLS で接続する

Workers では、接続を暗号化するのはクライアントではなく Cloudflare です。Cloudflare は接続のたびにサーバーの証明書を検証します。公開の認証局が発行したものか、有効期限内か、接続先の名前に対するものかを確かめます。クライアントからこの検証を無効にすることも、独自の認証局を追加することもできません（[Cloudflare の TCP ソケットのドキュメント](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/)）。そのため、ブラウザーが受け入れる証明書を持つサーバーにはクライアントの既定の設定で接続でき、クライアントが証明書そのものを扱う設定は使えません。

| クライアントに渡す設定                                                                                                                                                                  | Workers での動作                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TLS の指定だけ（`ssl: true`、`tls: {}`、`rediss:` のアドレス、`tls=true`、`secure: true`）                                                                                              | 接続できます。:badge[次のリリース]{tone="next"} `mysql2` も接続できます。0.9.0 以前の `mysql2` は TLS ではどのサーバーにも接続できません（`The options.checkServerIdentity option is not implemented`）。                                                                                                                                                                                                                                                                    |
| `rejectUnauthorized: false`、`tlsAllowInvalidCertificates=true`、`postgres` の `ssl: 'require'`                                                                                         | 指定しても証明書は検証され、検証に通れば接続できます。`pg`、`postgres`、`node:https` のリクエストは 0.9.0 でも同じです。:badge[次のリリース]{tone="next"} この設定を `node:tls` に渡すクライアント（`mysql2`、`ioredis`、`redis`、`mongodb`、`nodemailer`、`undici`）も接続でき、設定に効果がないことをログに 1 度だけ出力します。0.9.0 以前では、これらのクライアントは失敗します（`The options.rejectUnauthorized option is not implemented`）。                           |
| 独自の認証局（`ca`）、または自己署名証明書のサーバー                                                                                                                                    | 拒否されます。`ca` は使われません。サーバーに公開の認証局の証明書を設定するか、PostgreSQL と MySQL であれば、独自の認証局を登録できる [Hyperdrive](/docs/deploy/cloudflare#resources-already-on-your-account) を経由して接続してください。                                                                                                                                                                                                                                   |
| クライアント自身による確認（独自の `checkServerIdentity`、`mysql2` の `verifyIdentity: true`、`mariadb` コネクター 3.3 以降、このコネクターを使う Prisma の `@prisma/adapter-mariadb`） | 使えません。Workers はクライアントに証明書を渡さないためです。独自の `checkServerIdentity` は拒否され（`The options.checkServerIdentity option is not implemented`）、それ以外はそれぞれのタイムアウトまで待ちます。名前はいずれにせよ検証されるので、`verifyIdentity` は指定しないでください。:badge[次のリリース]{tone="next"} MariaDB には、`mysql2` か、証明書を読まない `mariadb` コネクター 3.2 で接続してください。                                                   |
| アドレスと、サーバーの名前（`servername`）の組み合わせ                                                                                                                                  | 名前は使われません。最初のバイトから暗号化する接続では、証明書は接続先、つまりアドレスに対して検証されますが、公開サーバーの証明書にアドレスは含まれません。あとから暗号化する接続（`STARTTLS`）では、`upwind preview` は名前に対して検証しますが、Cloudflare のドキュメントはこの指定（`startTls({ expectedServerHostname })`）をサポート対象外としています。そのため、プレビューでは接続できても、デプロイすると失敗することがあります。ホストには名前を指定してください。 |

- **証明書が原因で拒否されても、クライアントには理由が伝わりません。** `pg` と `postgres` は `internal error; reference = …` を、最初のバイトから暗号化する接続は `proxy request failed, cannot connect to the specified address` を報告します。`ioredis` は再試行の上限に達したことだけを報告します。`upwind preview` は、その近くに `invalid peer certificate: UnknownIssuer` や `certificate not valid for name "…"` のような理由を出力します。
- **`upwind preview` は、公開の認証局に加えて `NODE_EXTRA_CA_CERTS` が指すファイルの認証局も信頼します。** デプロイ先は信頼しません。このファイルのおかげでプレビューでは接続できていたサーバーは、デプロイすると拒否されます。
- :badge[次のリリース]{tone="next"} **`nodemailer` は、指定した名前のまま接続します。** `nodemailer` は名前を自分で解決します。Workers では、この解決は公開のリゾルバーへの HTTPS のリクエストになります。0.9.0 以前では、これが 2 つの問題を起こします。自分のネットワーク内だけの名前や別のコンテナーの名前のように、そのリゾルバーが知らない名前は解決できません（`queryA ENOTFOUND …`）。この場合は、ホストにアドレスを指定してください。また、`nodemailer` 10 以降は、解決したアドレスに、表の最後の行のように名前を添えて接続するため、`secure: true` ではサーバーが拒否されます。
- **Node.js ターゲット**では、Node.js と同じくアプリ自身が接続を暗号化するため、上記の設定はすべて使えます。

## 制限

Upwind 独自のクエリー制限はありません。ステートメント、結果、データベースのサイズやデータベース数には、プランに応じた Cloudflare D1 の制限が適用されます。[Cloudflare の D1 ドキュメント](https://developers.cloudflare.com/d1/)を参照してください。Upwind が追加する制限は次のとおりです。

| 制限項目                            | 値                                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------ |
| ローカルデータベース                | `UPWIND_D1` の 1 つだけ。`deploy.storage` に追加した名前はローカルで公開されません。 |
| ローカルストレージを使うプロセス数  | プロジェクトごとに同時に 1 つまで。                                                  |
| ローカルストレージの起動時間        | 20 秒。超えると今回の実行ではストレージを公開せず、その旨を表示します。              |
| `deploy.storage` のバインディング名 | `^[A-Za-z_$][\w$]{0,63}$`                                                            |
| アカウント上の D1 データベース名    | 最大 63 文字。超える場合は短縮して末尾にハッシュを付けます。                         |

## トラブルシューティング

| 表示や症状                                                                          | 原因                                                                                                                        | 対処方法                                                                                                         |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `` `db` found no storage published in this run, … ``                                | `next dev` や `next build` の直接実行、テストランナー、またはデプロイ時のビルドによるプリレンダリング中に実行されています。 | `upwind dev` と `upwind build` を使い、デプロイ先ではリクエスト時に読み取ってください。                          |
| `` `db` found no D1 database among the storage published in this run, which is … `` | ストレージは公開されていますが、データベースがありません。                                                                  | `{ <NAME>: 'd1' }` を `deploy.storage` に追加するか、ホストにデータベースを依頼してください。                    |
| `` `db` found 2 D1 databases published — … — and will not choose between them ``    | データベースが 2 つ公開されています。                                                                                       | `d1('NAME')` を使ってください。                                                                                  |
| `no such table: posts`                                                              | データベースが空です。ローカルで `.upwind/` を削除した直後か、新しくデプロイしたデータベースです。                          | テーブルを作成してください。[テーブルを作成する](#create-your-tables)を参照してください。                        |
| デプロイ後のページに手元のマシンの行が表示される                                    | `upwind build` が `.upwind/` のデータを使ってプリレンダリングしました。                                                     | リクエスト時に読み取るか、デプロイ先のデータがある場所で再ビルドしてください。                                   |
| 書き込み後にキャッシュ済みページが更新されない                                      | Server Action や Route Handler の外（ページのレンダリング中など）で書き込んだか、データベースが 2 つ公開されています。      | 書き込み後に `revalidateTag('upwind:resource:d1:default', 'max')` または `revalidatePath` を呼び出してください。 |

## 関連ページ

::::cards
:::card{title="ストレージとサービス" href="/docs/storage/overview"}
SDK がストレージを見つける仕組み、`.upwind/`、ビルド時のストレージ、`deploy.storage`。
:::

:::card{title="認証" href="/docs/storage/auth"}
このデータベースで Better Auth を使う方法。開発時はテーブルが自動作成されます。
:::

:::card{title="キャッシュ" href="/docs/concepts/caching"}
`"use cache"` のエントリーの保存先と、タグが全インスタンスに伝わる仕組み。
:::

:::card{title="SDK リファレンス" href="/docs/reference/sdk"}
`d1`、`published` をはじめとするすべてのエクスポートとシグネチャー。
:::
::::
