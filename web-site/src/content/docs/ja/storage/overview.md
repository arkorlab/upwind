---
title: ストレージとサービス
sidebar: 概要
description: '`@stayingupwind/sdk` で設定なしに使える D1 データベース、KV 名前空間、R2 バケットと、ローカルやデプロイ先でそれらを見つける仕組み、SDK が公開するすべてのサブパスを紹介します。'
---

Upwind を使うと、設定を 1 行も書かずに Next.js アプリ専用の D1 データベース、KV 名前空間、R2 バケットを利用できます。`upwind dev` と `upwind build` はデプロイ先と同じランタイムでこれらを手元のマシン上で動かし、データを `.upwind/` に保存します。デプロイ先では、ホストが割り当てたストレージを Function がアプリに公開します。どちらも `@stayingupwind/sdk` を通じて同じコードで読み取れます。このページでは、その仕組みと SDK が読み取る情報、公開しているすべてのサブパスについて説明します。ストレージとサービスには種類ごとに個別のページもあります。

```tsx title="app/page.tsx"
import db from '@stayingupwind/sdk/db';
import { connection } from 'next/server';
import { Suspense } from 'react';

async function Posts() {
  await connection(); // ページのビルド中ではなく、閲覧者のリクエスト時に読み取る。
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
    <Suspense fallback={<p>読み込み中…</p>}>
      <Posts />
    </Suspense>
  );
}
```

このコードに設定ファイルやクライアントの初期化、認証情報は必要ありません。`db` は Cloudflare の `D1Database` そのものなので、Cloudflare のドキュメントにある D1 の機能をすべて使えます。デプロイのためのビルドでは読み取れるストレージがないので、`<Suspense>` の内側で `connection()` を呼び出し、リクエスト時にクエリーを実行しています。[ビルド時のストレージ](#storage-during-a-build)を参照してください。

## 始める前に

- **Upwind を設定済みのアプリ。** `dev` スクリプトが `upwind dev` を、`build` スクリプトが `upwind build` を実行するようにします。`next dev` や `next build` を直接実行してもストレージは公開されません。[クイックスタート](/docs/get-started/quick-start)または[既存のアプリに Upwind を追加する](/docs/get-started/existing-app)を参照してください。
- **Node.js 24.10 以降。** Upwind のほかの機能と同じ要件です。
- **アカウントは不要です。** ローカルのストレージには Cloudflare アカウントもトークンもネットワーク接続も必要ありません。

アプリに SDK をインストールします。

::pm{type="install" pkg="@stayingupwind/sdk"}

`upwind` と同じバージョンをインストールしてください。SDK は別のリリースが公開したストレージの読み取りを拒否します（[トラブルシューティング](#troubleshooting)を参照）。

:::prompt{title="このアプリに Upwind のストレージを追加する" description="すでに `upwind dev` を使っているアプリで、コーディングエージェントに貼り付けてください。SDK をインストールし、3 種類のストレージすべてを読み書きするルートを一時的に追加して、動作確認後に削除します。"}
この Next.js アプリに Upwind 組み込みのストレージを追加し、動作を確認してください。

1. `package.json` に `"dev": "upwind dev"` と `"build": "upwind build"` があることを確認し、インストール済みの `upwind` のバージョンを控えてください。スクリプトが異なる場合は作業を止めて知らせてください。
2. このプロジェクトで使っているパッケージマネージャーで、`@stayingupwind/sdk` を `upwind` と同じバージョンで依存関係に追加してください。
3. 一時的に `app/storage-check/route.ts` を作成し、次の処理を行う `GET` ハンドラーを実装してください。
   - まず `await connection()`（`next/server` からインポート）を呼び出し、リクエスト時に実行されるようにする。
   - `db` を `@stayingupwind/sdk/db` から、`kv` を `@stayingupwind/sdk/kv` から、`blob` を `@stayingupwind/sdk/blob` からそれぞれデフォルトインポートする。
   - `create table if not exists visits (id integer primary key, at text not null)` を実行し、`.bind()` を使ったプリペアドステートメントで現在時刻を ISO 形式で 1 行挿入し、`select count(*) as n from visits` の結果を `.first<{ n: number }>()` で読み取る。
   - KV にキー `last-check` を書き込んで読み戻す。
   - バケットに `storage-check.txt` を書き込んで `.text()` で読み戻す。
   - 3 つの結果をまとめて `Response.json` で返す。
4. 開発スクリプトをバックグラウンドで起動し、`http://localhost:3000/__upwind/health` が 200 を返すまで待ってから、`http://localhost:3000/storage-check` に 2 回アクセスしてください。2 回目のレスポンスで訪問回数が増えていることを確認し、開発サーバーを停止してください。
5. `.upwind/` が存在し、`.gitignore` に記載されていることを確認してください。記載がなければ追加してください。
6. `app/storage-check/` を削除してください。誰がアクセスしてもリクエストごとに 3 種類すべてのストレージに書き込むので、デプロイに含めてはいけません。

既存のページ、レイアウト、設定ファイルは変更しないでください。作成、変更、削除したファイル、2 回の JSON レスポンス、開発サーバーの出力で `upwind:` から始まる行をすべて報告してください。
:::

## 設定なしで使えるストレージ

ローカルでは、`upwind dev` と `upwind build` がすべてのプロジェクトに次の 3 種類のストレージを固定の名前でバインドします。

| バインディング名 | 種類            | 読み取り方法                                                            |
| ---------------- | --------------- | ----------------------------------------------------------------------- |
| `UPWIND_D1`      | D1 データベース | `import db from '@stayingupwind/sdk/db'` または `d1('UPWIND_D1')`       |
| `UPWIND_KV`      | KV 名前空間     | `import kv from '@stayingupwind/sdk/kv'` または `kv('UPWIND_KV')`       |
| `UPWIND_R2`      | R2 バケット     | `import blob from '@stayingupwind/sdk/blob'` または `blob('UPWIND_R2')` |

通常、名前を意識する必要はありません。各デフォルトエクスポートは名前にかかわらず、その種類のストレージが _1 つだけ_ あればそれを参照します（次の節を参照）。そのため、開発中のローカルストレージとデプロイ先のホストが割り当てたストレージで名前が違っても、同じコードで読み取れます。

:badge[次のリリース]{tone="next"} 設定ファイルに自分のストアを書くと、手元でもこの 3 つの代わりに、その名前のストアを使えます。[1 つのプロジェクトで 2 つのデータベースを使う](#two-databases-in-one-project)を参照してください。

デプロイ先で使えるのはホストが割り当てたストレージだけです。

- **`upwind deploy`** は、設定ファイルに指定したストレージだけをバインドします。指定のないプロジェクトは **ストレージが 1 つもない状態** でデプロイされます。[デプロイ時のストレージ](#storage-on-deploy)を参照してください。
- **ほかのホスト** で Upwind のバンドルを動かす場合、ホストが割り当てたものをホストが決めた名前で公開します。利用できるものは各ホストのドキュメントで確認してください。

同じ SDK で、この 3 種類に加えてホストが登録したストレージやサービスも利用できます。[Durable Objects](/docs/storage/durable-objects)、[Workers AI](/docs/storage/ai)、[Cloudflare Workflows](/docs/storage/workflows)、[プライベートサービス](/docs/storage/services)に対応しています。

## 名前を指定せずに `db` を使うときのルール

**名前に関係なく、その種類のものが 1 つだけあることが条件です。** 公開されている D1 データベースが 1 つなら、`db` はそのデータベースを参照します。0 個または複数の場合、`db` はどちらのケースかを示す例外を投げます。複数の場合はエラーに一覧が出るので、使いたいものを名前で指定してください。

```ts title="lib/orders.ts"
import { d1 } from '@stayingupwind/sdk/db';

// ファイルの先頭ではなく関数の中で探す。ビルドもこのファイルを読み込むが、ORDERS はない。
export function orders() {
  const database = d1('ORDERS');
  if (database === undefined) throw new Error('ORDERS is not published in this run');
  return database;
}
```

- **名前の照合はなく、特別扱いされる名前もありません。** 判断基準は個数だけです。これなら、データベースを自動で割り当てられたプロジェクトでも、好きな名前で 1 つだけデータベースを宣言したプロジェクトでも、同じルールが使えます。
- **名前で検索したときに代わりのものを返すことはありません。** `d1('ORDERS')` が `undefined` を返すのは、`ORDERS` という名前で何も公開されていない場合か、`ORDERS` が別の種類のストレージの場合です。暗黙にほかのデータベースを返すことはありません。
- **すべてのデフォルトエクスポートに同じルールが適用されます。** `kv`、`blob`、`durableObject`、`ai`、`workflow` も同様です。

| 公開されているもの                                            | `import db from '@stayingupwind/sdk/db'`         | `d1('NAME')`                           |
| ------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------- |
| 任意の名前の D1 データベースが 1 つ                           | そのデータベース                                 | 名前が一致した場合だけそのデータベース |
| D1 データベースが 2 つ以上                                    | 名前の一覧を含む例外                             | 指定した名前のデータベース             |
| D1 データベースはなく、ほかのストレージはある                 | 公開されたものの一覧を含む例外                   | `undefined`                            |
| 何もない（`next dev` を直接実行した場合やテストランナーなど） | 今回の実行では何も公開されていないことを示す例外 | `undefined`                            |
| 公開されたデータの形式がこの SDK で読めないバージョン         | バージョンを示す例外                             | バージョンを示す例外                   |

### デフォルトエクスポートの遅延解決

デフォルトエクスポートは、初めて使うときに参照先が決まる代理オブジェクトです。モジュールの評価時点ではまだストレージが用意されていないため、`import db from '@stayingupwind/sdk/db'` がインポート時に失敗することはありません。エラーが起きるとすれば、原因を特定しやすいように、実際にデータベースを必要とした行で起きます。

この仕組みには次の 2 つの特徴があります。

- **プロパティーにアクセスしたときだけ参照先が決まります。** `db.prepare(…)` や `'prepare' in db` を実行したとき、あるいは `db` をライブラリーに渡し、そのライブラリーがメソッドを読み取ったときです。
- **`console.log(db)` の出力は `{}` です。** オブジェクトの検査で取得するのはプロパティー名だけで、値にはアクセスしないため、代理オブジェクトを表示するだけでストレージが起動することはありません。何がどの名前で公開されているかを確認するには [`published()`](#see-what-is-published) を呼び出してください。

### 1 つのプロジェクトで 2 つのデータベースを使う

同じ種類のストレージを複数使うには、`d1('ORDERS')` や `kv('SESSIONS')` のように、それぞれを名前で検索します。

:badge[次のリリース]{tone="next"} **名前は、手元でもデプロイ先でも同じように使えます。** `upwind dev` と `upwind build` は、設定ファイルにある名前ごとにローカルのストアをバインドします。対象は `deploy.storage` のすべてと、`deploy.bindings` の KV 名前空間、R2 バケット、D1 データベースです。データは `.upwind/` に保存され、アカウントからは何も読みません。

- **名前を書いた種類には、デフォルトのストアは付きません。** `deploy.storage: { ORDERS: 'd1' }` なら、ローカルのデータベースは `ORDERS` で、`UPWIND_D1` はバインドされません。その種類のストアは 1 つなので、デフォルトエクスポートからも使えます。名前を書いていない種類は、デフォルトのままです。
- **手元にあるデータはそのまま残ります。** 種類ごとに 1 つのストアが引き継ぎます。`UPWIND_D1`、`UPWIND_KV`、`UPWIND_R2` という名前のストアがあればそれが、なければ `deploy.storage`、`deploy.bindings` の順で最初のストアが引き継ぎます。ほかのストアは空の状態で始まります。どのストアが引き継いだかは `.upwind/kept-stores.json` に記録するので、ストアを追加したり順番を変えたりしてもデータは移りません。名前を変えたストアも空の状態で始まり、元の名前に戻せばデータも戻ります。
- **設定ファイルを変更すると、開発サーバーが再起動し**、新しい内容でバインドします。
- **設定ファイルに誤りがあっても、開発サーバーは止まりません。** 何が誤っているかを表示し、デフォルトの 3 つをバインドしてアプリを配信します。

0.9.0 では、ローカルでバインドされるのはデフォルトの 3 つだけで、手元の `d1('ORDERS')` は `undefined` になります。その場合に使える方法は 2 つあります。

- **種類ごとに 1 つずつにして** デフォルトエクスポートを使います。デプロイ先のストレージには好きな名前を付けられます。
- 両方の環境で名前を指定するなら、**デプロイ先のストレージにローカルと同じ名前を付けます**（`UPWIND_D1`、`UPWIND_KV`、`UPWIND_R2`）。

## SDK が読み取るもの

SDK が読み取るのは `globalThis[Symbol.for('upwind.resources')]` だけです。ここにはバージョン番号と、名前ごとに公開されたバインディングが入っています。環境変数を読み取ることはありません。アプリがどの名前を指定しても、公開元が一覧に含めなかったプラットフォームのバインディングにはアクセスしません。

SDK 自身はここに何も書き込みません。次の 2 つの公開元が、同じ関数とルールで書き込みます。

- **`upwind dev` と `upwind build`** はローカルランタイムを起動し、プロジェクトのローカルストレージをバインドします。アプリのコードが評価される前に、そのコードを実行するプロセスでバインディングを公開します。
- **デプロイ先の Function** はランタイムの評価時に、ホストが一覧に含めたバインディングを公開します。`drizzle(db)` など、モジュールのトップレベルでストレージを参照するコードでも取得できます。ただし、ほかの Cloudflare バインディングと同様、クエリーを実行できるのはリクエストの処理中だけです。

このシンボルを読み取るとき、SDK は次の 3 つの状態を区別します。

| 状態                              | SDK の動作                                                                                                                                                                                                           |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **ストレージが公開されている**    | Cloudflare のオブジェクトそのものを返します。指定した名前が見つからない場合は `undefined` を返します。                                                                                                               |
| **何も公開されていない**          | 今回の実行ではストレージが 1 つもありません。通常は `next dev` や `next build` を直接実行した場合やテストランナーで起きます。デフォルトエクスポートはその旨を示す例外を投げ、名前での検索は `undefined` を返します。 |
| **この SDK で読めないバージョン** | `upwind` と `@stayingupwind/sdk` のリリースが異なります。すべてのアクセサーがバージョンを示す例外を投げます。対応方法が異なるため、「何も公開されていない」とは報告しません。                                        |

### 公開されているものを確認する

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

`published()` は何も公開されていなければ `undefined` を返し、読み取れないバージョンであれば例外を投げます。それ以外の場合は、`resources` が変更できない次のオブジェクトを返します。

| フィールド  | 型                                                   | 内容                                                                                 |
| ----------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `version`   | `number`                                             | 公開されたデータの形式。この SDK はバージョン `1` に対応しています。                 |
| `resources` | `Record<string, { type: string; binding: unknown }>` | バインド時の名前をキーにしたすべてのバインディング。すべての階層が凍結されています。 |

`type` は通常の文字列です。新しいバージョンの公開元が、この SDK がまだ知らない種類を公開する可能性があるためです。現在の種類は次のとおりです。

| `type`                     | 内容                    | 読み取り方法                                               |
| -------------------------- | ----------------------- | ---------------------------------------------------------- |
| `d1`                       | D1 データベース         | `d1(name)`、`@stayingupwind/sdk/db`                        |
| `kv_namespace`             | KV 名前空間             | `kv(name)`、`@stayingupwind/sdk/kv`                        |
| `r2_bucket`                | R2 バケット             | `blob(name)`、`@stayingupwind/sdk/blob`                    |
| `durable_object_namespace` | Durable Object 名前空間 | `durableObject(name)`、`@stayingupwind/sdk/durable-object` |
| `ai`                       | Workers AI の推論機能   | `ai(name)`、`@stayingupwind/sdk/ai`                        |
| `workflow`                 | Cloudflare Workflow     | `workflow(name)`、`@stayingupwind/sdk/workflow`            |
| `service`                  | プライベートサービス    | `service(name)`、`@stayingupwind/sdk/service`              |

## 型

SDK は、返り値に使うストレージの型（`D1Database`、`KVNamespace`、`R2Bucket`、`DurableObjectNamespace` など）を依存パッケージの [`@cloudflare/workers-types`](https://www.npmjs.com/package/@cloudflare/workers-types) からインポートして提供します。グローバルな型を前提にせずインポートするため、`tsconfig.json` に `types` エントリーや Cloudflare への参照を追加する必要はありません。

自分で型を宣言するときも、同じパッケージからインポートしてください。npm は SDK と同じ階層までこのパッケージを引き上げますが、pnpm はそうしないので、pnpm では先に開発用の依存関係に追加してください。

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

これらは Cloudflare の型で、Next.js アプリのほかの部分の型チェックで使われる DOM の型とは異なります。R2 オブジェクトの `body` は Cloudflare の `ReadableStream` で、`put` と `writeHttpMetadata` はそれぞれ Cloudflare の `Blob` と `Headers` を受け取ります。実行時には同じオブジェクトですが、両者を受け渡す箇所ではキャストしないと `next build` の型チェックに通りません。[ファイルを配信する](/docs/storage/blob#serve-a-file)にキャストの例があります。

## `.upwind/` に保存されるローカルデータ

`upwind dev` と `upwind build` は、プロジェクトのローカルストレージを `.upwind/` に保存します。`.next/` や `.arkor/` と同じ階層にあるディレクトリーです。このマシンのこのプロジェクトだけのデータで、デプロイ先から読み取られることはありません。

| パス                                        | 保存されるもの                                                                                                                                                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.upwind/d1/`、`.upwind/kv/`、`.upwind/r2/` | ローカルランタイムが管理する D1 データベース、KV 名前空間、R2 バケットのデータ。                                                                                                                                    |
| その他のサブディレクトリー                  | ローカルランタイムのキャッシュ（`cache/`）。利用している場合は[ローカルの Durable Objects](/docs/storage/durable-objects)（`do/`）や[ローカルの Cloudflare Workflows](/docs/storage/workflows) のデータも入ります。 |
| `.upwind/owners/`                           | ストレージを使用中のプロセスごとに、プロセス ID を名前とする空のファイルが 1 つ。                                                                                                                                   |
| `.upwind/kept-stores.json`                  | :badge[次のリリース]{tone="next"} 名前を付ける前からあるローカルデータを、[設定ファイルに書いたストア](#two-databases-in-one-project)のどれが持っているか。                                                         |
| `.upwind/auth/secret`                       | 認証設定があるプロジェクトで使う [`@stayingupwind/auth`](/docs/storage/auth) の開発用署名鍵。                                                                                                                       |

- **再起動してもデータは残ります。** `upwind dev` を停止してから再び起動しても、行、キー、オブジェクトはそのままです。
- **空の状態からやり直すには `.upwind/` を削除します。** 中身はローカルデータだけで、ほかに依存するものはありません。ローカルの Durable Object のデータと開発用の認証鍵も削除されるため、全員がサインアウトします。
- **Git の管理対象から外してください。** `create-upwind` は `.upwind/` を `.gitignore` に追加します。既存のアプリでは `.gitignore` に自分で追加してください。
- **一度に使えるのは 1 プロセスだけです。** ストレージのディレクトリーは 1 つのランタイムが占有します。複数のランタイムから読み取れますが、2 つ目から書き込むとランタイム内部で失敗し、クエリーに応答が返りません。そこで、実行のたびに `.upwind/owners/` にプロセス ID を記録し、別のプロセスが稼働中なら **ストレージを一切公開せず**、その旨を表示します。同じプロジェクトで `upwind build` と `upwind dev` を同時に実行したり、`upwind dev` を 2 つ起動したりしないでください。

:::caution[開発サーバーの起動中にビルドするとストレージは使えません]
`upwind build` の開始時に同じプロジェクトで `upwind dev` が動作していると、プリレンダリング用のストレージが公開されません。プリレンダリング時にストレージを読み取るページがあるとビルドが失敗します。先に開発サーバーを停止してください。
:::

ローカルランタイムは、アダプターが Function のビルドに使う互換性日付で動作します。そのため、インストール済みランタイムのデフォルト設定にかかわらず、ローカルのストレージはデプロイ先と同じように動作します。

## ビルド時のストレージ

ページのプリレンダリング中に、プロジェクトのストレージを読み取れます。たとえば `generateStaticParams` でスラッグを D1 から取得できます。

```tsx title="app/posts/[slug]/page.tsx"
import db from '@stayingupwind/sdk/db';

export async function generateStaticParams() {
  // Next.js の開発サーバーは、ストレージのない別のプロセスでこれを呼び出す。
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
    <p>見つかりません</p>
  ) : (
    <article>
      <h1>{post.title}</h1>
      {post.body}
    </article>
  );
}
```

`upwind build` は、ページをプリレンダリングするプロセスに、`.upwind/` をバインドしたランタイムを渡します。これは `upwind dev` が使うものと同じストレージです。この仕組みには次の制約や適用条件があります。

- **SDK がインストールされている場合だけです。** `upwind build` がストレージを公開するのは、プロジェクトから `@stayingupwind/sdk` を解決できる場合だけです（直接、上位階層に引き上げられたもの、または上位の pnpm ストアにあるもの）。SDK がないプロジェクトのビルドは従来どおりです。
- **ページは 1 プロセスでプリレンダリングされます。** ストレージのディレクトリーを一度に使えるランタイムは 1 つだけなので、`upwind build` はアダプターに 1 プロセスでのレンダリングを指示し（`experimental.cpus = 1`）、ビルド時に `this build has the project's local storage in it, so its pages are rendered in one process` と表示します。大きなアプリでは処理時間に影響します。`experimental.cpus` を自分で指定している場合はその値が優先され、プリレンダリング中にストレージを読み取るページは 1 つを除くすべてのプロセスで失敗します。
- **`upwind dev` では `generateStaticParams` にストレージが公開されません。** Next.js の開発サーバーはこの関数を別のプロセスで呼び出すため、ストレージを読み取ると例外が発生し、ページは 500 を返します。上の例のように、開発サーバーにはストレージを使わない一覧を返してください。
- **`cacheComponents` を使う場合は、ページでの読み取りもキャッシュしてください。** `<Suspense>` の外にあるキャッシュされない読み取りは、プリレンダリング中に Next.js が拒否します。クエリーを `"use cache"` を付けた関数に移してください。
- **`next build` を直接実行しても何も公開されません。** アダプターが設定されていれば同じ `.arkor/` バンドルが書き出されます（設定箇所は `next.config`）。ただし、ストレージを読み取るページはプリレンダリングできず、その場合は SDK が理由を明示します。
- **Vercel 上では**（`VERCEL` が設定されている場合）、`upwind build` はアダプターを指定せず、ストレージも公開しません。
- **ネイティブ Node.js ターゲット**（`upwind build --target=node`）は Cloudflare のローカルストレージを起動しません。
- **`upwind deploy` が行うビルド** では、意図的にプリレンダリング中のストレージを公開しません。デプロイ先のページが開発用データベースを使ってレンダリングされるのを防ぐためです。

:::caution[プリレンダリングしたページにはローカルデータが使われます]
`upwind build` がプリレンダリングに使うのは、ビルドを実行するマシンの `.upwind/` から読み取ったデータです。再ビルドしないホストにそのバンドルをデプロイすると、静的ページに開発用のデータが表示されます。デプロイ先のデータベースの内容を表示する必要がある場合は、リクエスト時に読み取ってください。最初のクエリーの前に `await connection()`（`next/server` からインポート）を呼び出し、コンポーネントを `<Suspense>` で囲めば、ページのほかの部分は引き続きプリレンダリングできます。
:::

```tsx title="app/dashboard/orders.tsx"
import db from '@stayingupwind/sdk/db';
import { connection } from 'next/server';

export async function Orders() {
  // リクエスト時のみ実行。周囲のシェルはプリレンダリングできる。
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

`POST` を処理する Route Handler と Server Actions は、もともとリクエスト時に実行されます。

## デプロイ時のストレージ

`upwind deploy` は設定で指定されたストレージだけをアプリに割り当てます。各ストレージの名前を `deploy.storage` に指定してください。設定ファイルは `upwind.config.ts`（または `upwind.jsonc`、`upwind.json`）で、`next.config` と同じ階層に置きます。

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

| フィールド       | 型                                     | 動作                                                                                                                                                                                                                                             |
| ---------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `deploy.storage` | `Record<string, 'd1' \| 'kv' \| 'r2'>` | キーはコードから参照するバインディング名、値はその種類です。指定したストレージはすべてアカウント内にプロジェクト名を使って作成され、各デプロイのすべての Function にバインドされます。コードで参照しても、指定していないストレージは使えません。 |

- **バインディング名** は `^[A-Za-z_$][\w$]{0,63}$` に一致する必要があります。英数字、`_`、`$` からなる 64 文字以内の名前で、数字から始めることはできません。`ARKOR_RESOURCES` など、ホスト自身がすべての Function にバインドする名前は使用できません。
- **どんな名前でも、手元とデプロイ先の両方で使えます。** :badge[次のリリース]{tone="next"} `upwind dev` と `upwind build` が、ここに書いたストアを[同じ名前で](#two-databases-in-one-project)バインドします。0.9.0 では、名前で検索するストアにはローカルと同じ名前（`UPWIND_D1`、`UPWIND_KV`、`UPWIND_R2`）を使ってください。デフォルトエクスポートは任意の名前で動作します。
- **アカウントに作成されるもの。** プロジェクト名が `shop` なら、`UPWIND_D1` は D1 データベース `shop-d1-upwind-d1`、`UPWIND_R2` は R2 バケット `shop-r2-upwind-r2`、`UPWIND_KV` は KV 名前空間 `upwind:shop:kv:UPWIND_KV` になります。データベース名かバケット名が 63 文字を超える場合は短縮され、バインディング名のハッシュが付きます。アカウント上で同名になる 2 つのバインディングは拒否されるので、どちらかの名前を変更してください。
- **すでにあるストアは `deploy.bindings` に書きます。** :badge[次のリリース]{tone="next"} データごとバインドされ、この SDK からほかのストアと同じように使えます。[すでにあるストアを使う](/docs/deploy/cloudflare#stores-you-already-have)を参照してください。0.9.0 では、このプロジェクトの外で作った D1 データベース、KV 名前空間、R2 バケットは直接バインドできません。データを使い続ける 2 つの方法を[よくある質問](/docs/resources/faq#can-i-connect-my-existing-kv-namespace-r2-bucket-or-d1-database)にまとめています。
- **`deploy.bindings` では、ほかのリソースもバインドできます。** Hyperdrive の設定や別の Worker などです。[アカウントにある既存のリソース](/docs/deploy/cloudflare#resources-already-on-your-account)を参照してください。
- **ストレージは空の状態で作成されます。** `.upwind/` の中身は一切アップロードされません。デプロイ先のデータベースに自分でテーブルを作成してください。[データベース（D1）](/docs/storage/database)を参照してください。
- **トークンには** **D1: Edit** 権限も必要です。 `deploy.storage` にデータベースを指定する場合、すべてのデプロイに共通の権限に加えて必要になります。[Cloudflare にデプロイする](/docs/deploy/cloudflare)を参照してください。
- **ストレージはデプロイを削除しても残ります。** `upwind destroy --yes` は、デプロイ時に作成したもののうち `deploy.storage` に指定したストレージ以外をすべて削除します。ストレージがデータごと削除されるのは `--include-storage` を付けた場合だけです。
- **`upwind preview`** は、`deploy.storage` に指定した各種類のストレージを同じ名前で新規に空の状態でバインドし、停止時に破棄します。:badge[次のリリース]{tone="next"} `deploy.bindings` のストアも同じです。`.upwind/` は一切読み取りません。[ビルド結果をプレビューする](/docs/deploy/preview)を参照してください。
- **ネイティブ Node.js ターゲット** では、設定に `deploy.storage` があるプロジェクトは次のエラーで拒否されます。`native Node deployments do not provide host cron jobs, route gates, Cloudflare storage bindings, or edge CSP nonces`

## サブパス一覧

| インポート                          | 内容                                                                                                                                                                                                 | ページ                                              |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `@stayingupwind/sdk`                | 名前で検索するすべての関数（`d1`、`kv`、`blob`、`durableObject`、`ai`、`service`、`workflow`）と `published()`、および `AiInference`、`Published`、`PublishedResource`、`CloudflareWorkflow…` の各型 | [リファレンス](/docs/reference/sdk)                 |
| `@stayingupwind/sdk/db`             | 唯一の D1 データベース（デフォルト）と `d1(name)`                                                                                                                                                    | [データベース（D1）](/docs/storage/database)        |
| `@stayingupwind/sdk/kv`             | 唯一の KV 名前空間（デフォルト）と `kv(name)`                                                                                                                                                        | [キーバリューストア（KV）](/docs/storage/kv)        |
| `@stayingupwind/sdk/blob`           | 唯一の R2 バケット（デフォルト）と `blob(name)`                                                                                                                                                      | [オブジェクトストレージ（R2）](/docs/storage/blob)  |
| `@stayingupwind/sdk/ai`             | 唯一の Workers AI バインディング（デフォルト）、`ai(name)`、`AiInference` 型                                                                                                                         | [Workers AI](/docs/storage/ai)                      |
| `@stayingupwind/sdk/durable-object` | 唯一の Durable Object 名前空間（デフォルト）と `durableObject(name)`                                                                                                                                 | [Durable Objects](/docs/storage/durable-objects)    |
| `@stayingupwind/sdk/workflow`       | 唯一の Cloudflare Workflow（デフォルト）、`workflow(name)` と関連する型                                                                                                                              | [Workflows](/docs/storage/workflows)                |
| `@stayingupwind/sdk/service`        | `service(name)` でプライベートサービスにバインド                                                                                                                                                     | [プライベートサービス](/docs/storage/services)      |
| `@stayingupwind/sdk/logs`           | `setLogContext()` で呼び出しごとのランタイムログに独自の識別子を追加                                                                                                                                 | [オブザーバビリティー](/docs/develop/observability) |
| `@stayingupwind/sdk/errors`         | `captureException()` でキャッチした例外をホストのレポーターに送信し、`setErrorFilter()` で除外するエラーを指定                                                                                       | [オブザーバビリティー](/docs/develop/observability) |
| `@stayingupwind/sdk/websocket`      | `handleNodeWebSocket()` で既存の Node.js WebSocket サーバーを Route Handler から利用                                                                                                                 | [WebSockets](/docs/develop/websockets)              |

どのエントリーポイントにも副作用はありません。インポートしただけでリクエストを送信したり、ストレージを起動したり、リクエスト時にホストへの問い合わせが増えたりすることはありません。

## トラブルシューティング

以下は実際に表示されるメッセージです。山かっこ内には具体的な値が入ります。

| 表示される内容                                                                                                                                            | 原因                                                                                                                                                              | 対処方法                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `` `db` found no storage published in this run, so there is no D1 database to reach: … ``                                                                 | このプロセスではストレージが公開されていません。`next dev` や `next build` の直接実行、テストランナー、デプロイ時のビルドによるプリレンダリングなどが該当します。 | `upwind dev` でアプリを起動し、`upwind build` でビルドしてください。テストでは自分でデータベースを渡してください。デプロイ先ではリクエスト時にストレージを読み取ります（`await connection()`）。 |
| `` `db` found no D1 database among the storage published in this run, which is <names> ``                                                                 | 公開されたストレージに D1 データベースがありません。`upwind deploy` でデプロイした場合は、`deploy.storage` に `d1` が指定されていません。                         | `d1` のエントリーを `deploy.storage` に追加するか、ホストにデータベースを依頼してください。                                                                                                      |
| `` `db` found 2 D1 databases published — A, B — and will not choose between them: name the one you mean, `d1('A')` from '@stayingupwind/sdk/db' ``        | 同じ種類のものが複数公開されています。                                                                                                                            | それぞれ `d1(name)` で指定してください。                                                                                                                                                         |
| `@stayingupwind/sdk reads version 1 of a project's published storage, and this run published <what> — …`                                                  | `upwind` と `@stayingupwind/sdk` のリリースが異なります。                                                                                                         | 両方を同じバージョンでインストールしてください。                                                                                                                                                 |
| `upwind: another process (<pid>) is already using this project's local storage (.upwind/), so nothing is published in this run — …`                       | 開発サーバーかビルドがすでにストレージを使用しています。                                                                                                          | ほかのプロセスを停止してください。誰も使用していない場合は `.upwind/owners/` を削除してください。                                                                                                |
| `upwind: this project's local storage did not come up within 20s, so nothing is published in this run`                                                    | ローカルランタイムが起動しなかったか、動作確認の読み取りに応答がありませんでした。                                                                                | 再起動してください。解決しなければ `.upwind/` を別の場所に移して再度起動してください。                                                                                                           |
| ``upwind: could not start this project's local storage (<reason>) — nothing is published, so `db`, `kv()` and `blob()` will find nothing in this run``    | 表示された理由でローカルランタイムの起動に失敗しました。                                                                                                          | 表示された原因を解消してください。その間も開発サーバーはストレージなしでアプリの配信を続けます。                                                                                                 |
| 開発中に `d1('ORDERS')` が `undefined` になる                                                                                                             | :badge[次のリリース]{tone="next"} 設定ファイルに `ORDERS` がありません。0.9.0 では、ローカルには `UPWIND_D1`、`UPWIND_KV`、`UPWIND_R2` しかありません。           | `deploy.storage` か `deploy.bindings` に書いてください。0.9.0 では、デフォルトエクスポートを使うか、デプロイ先のストレージにローカルと同じ名前を付けてください。                                 |
| `upwind: <file> could not be read, so this run binds the default stores and none under a name the file gives: <reason>` :badge[次のリリース]{tone="next"} | 設定ファイルに誤りがあるか、`@stayingupwind/adapter` がないか、`upwind` とバージョンが異なります。                                                                | 表示された原因を解消してください。`upwind deploy --dry-run` は同じファイルを読み、すべての問題を報告します。                                                                                     |
| `upwind: the store <name> is not bound in this run, because the name is taken: …` :badge[次のリリース]{tone="next"}                                       | 設定に同じ名前が 2 つあるか、プロジェクトの Durable Object、Workflow、AI バインディングがその名前を使っています。                                                 | どちらかの名前を変更してください。                                                                                                                                                               |

## 関連ページ

::::cards
:::card{title="データベース（D1）" href="/docs/storage/database"}
クエリー、プリペアドステートメント、バッチ、スキーマの設定、Drizzle、書き込みをキャッシュ済みページに反映する仕組み。
:::

:::card{title="PostgreSQL、MySQL、MongoDB、Redis" href="/docs/storage/external-databases"}
自分で用意したデータベースに、使っているドライバーのまま接続する方法。
:::

:::card{title="キーバリューストア（KV）" href="/docs/storage/kv"}
プロジェクトの名前空間での `get`、`put`、`list`、有効期限、メタデータ。
:::

:::card{title="オブジェクトストレージ（R2）" href="/docs/storage/blob"}
Server Actions と Route Handler からのアップロードと、オブジェクトのストリーミング配信。
:::

:::card{title="SDK リファレンス" href="/docs/reference/sdk"}
`@stayingupwind/sdk` のすべてのエクスポートとシグネチャー。
:::
::::
