---
title: Durable Objects
sidebar: Durable Objects
description: Next.js アプリと一緒に Durable Object クラスを作成し、SQLite ストレージを使ってローカルで実行し、ルートから `@stayingupwind/sdk/durable-object` で呼び出す方法を紹介します。登録、ローカルでの動作、ビルド、ホストについて説明します。
---

Durable Object は、Cloudflare が世界全体で名前ごとに 1 インスタンスだけ実行する、独自に定義したクラスです。各インスタンスは強い整合性を持つ専用ストレージを備えます。カウンター、レート制限、チャットルーム、編集中の文書、キューなど、複数のリクエスト間で状態を一致させたい場合に使います。Upwind ではプロジェクト内にクラスを記述し、ホストがそれを登録します。ルートからは `@stayingupwind/sdk/durable-object` を通じて利用できます。ローカルの `upwind dev` と `upwind build` に加え、対応するデプロイ先でも同様です。このページは、対応ホストか [`upwind deploy`](#deploy-with-upwind-deploy) でクラスを実行するアプリ開発者と、対応を検討するホスト向けです。

```ts title="app/api/visits/route.ts"
import { durableObject } from '@stayingupwind/sdk';

import type { Counter } from '@/src/objects/counter';

export async function POST() {
  const counters = durableObject<Counter>('COUNTERS');
  if (counters === undefined) return new Response('Counters unavailable', { status: 503 });
  return Response.json({ visits: await counters.getByName('home').increment() });
}
```

## 始める前に

- **Durable Objects を実行できるホスト、またはローカル開発環境。** ホストが各クラスを登録し、実行します。:badge[次のリリース]{tone="next"} `upwind deploy` は、クラスを自分の Cloudflare アカウントで実行します。0.9.0 までは、独自の Durable Objects があるビルドを拒否します。ネイティブ Node.js ターゲットでは利用できません。[実行できる環境](#where-they-run)を参照してください。
- **`upwind`、`@stayingupwind/adapter`、`@stayingupwind/sdk`** をすべて同じリリースでプロジェクトにインストールします。ローカルランタイムはアダプターを使ってクラスをバンドルするため、`upwind dev` でもアダプターが必要です。

  ::pm{type="install" pkg="@stayingupwind/sdk"}

- **登録情報** としてバインディング名、モジュールパス、クラス名を用意します。ホストから受け取るか、ローカル作業用に自分で決めます。

:::prompt{title="Durable Object のカウンターを追加する" description="`upwind dev` を使うアプリでコーディングエージェントに貼り付けてください。SQLite を使う Durable Object とそれを呼び出すルートを作り、両方をローカルで実行します。"}
この Next.js アプリに Durable Object を追加し、Upwind でローカル実行してください。

1. `package.json` に `upwind`、`@stayingupwind/adapter`（ともに開発用の依存関係）、`@stayingupwind/sdk` がすべて同じバージョンであることを確認し、不足分をプロジェクトのパッケージマネージャーでインストールしてください。
2. `src/objects/counter.ts` を作成して `class Counter extends DurableObject` をエクスポートしてください（`DurableObject` は `cloudflare:workers` からインポート）。コンストラクターで `super(ctx, env)` を呼び出し、`ctx.storage.sql.exec('create table if not exists counter (value integer not null)')` でテーブルを作成し、空なら `0` の行を 1 つ挿入します。`increment(): number` メソッドを追加し、値を 1 増やして `this.ctx.storage.sql.exec<{ value: number }>('select value from counter').one().value` で新しい値を返してください。
3. `app/api/visits/route.ts` を作成してください。`POST` ハンドラーで `durableObject<Counter>('COUNTERS')` を `@stayingupwind/sdk` から取得し（`import type { Counter }` で型だけをインポート）、`undefined` なら 503 を、それ以外なら `Response.json({ visits: await counters.getByName('home').increment() })` を返してください。
4. `next build` の型チェックが通るようにしてください。`@cloudflare/workers-types` を開発用の依存関係に追加し、`src/objects/counter.ts` の冒頭に `/// <reference types="@cloudflare/workers-types" />` を置き、`tsconfig.json` の `skipLibCheck: true` は維持してください。ほかの方法を採用した場合は内容を教えてください。
5. 環境変数に登録情報を設定して開発サーバーを起動してください。開発スクリプトの前に `UPWIND_DURABLE_OBJECTS='[{"name":"COUNTERS","module":"src/objects/counter.ts","className":"Counter"}]'` を付けます（Windows では先にシェルで変数を設定）。`http://localhost:3000/__upwind/health` が 200 を返すまで待ち、`POST http://localhost:3000/api/visits` を 2 回送ってカウントが 1 増えることを確認してください。サーバーを停止してください。

登録情報を `.env` ファイルには書かず、ほかのルートや設定も変更しないでください。作成したファイル、確認したカウント、開発サーバーの出力で `upwind:` から始まる行をすべて報告してください。
:::

## クラスを作成する

プロジェクト内のモジュールで `cloudflare:workers` の `DurableObject` を継承したクラスを定義し、名前付きでエクスポートします。

```ts title="src/objects/counter.ts"
/// <reference types="@cloudflare/workers-types" />
import { DurableObject } from 'cloudflare:workers';

type Env = Record<string, unknown>; // ホストがクラスに渡すバインディング

export class Counter extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec('create table if not exists counter (value integer not null)');
    if (ctx.storage.sql.exec('select value from counter').toArray().length === 0) {
      ctx.storage.sql.exec('insert into counter (value) values (0)');
    }
  }

  /** RPC での呼び出し例 counters.getByName('home').increment() */
  increment(): number {
    this.ctx.storage.sql.exec('update counter set value = value + 1');
    return this.ctx.storage.sql.exec<{ value: number }>('select value from counter').one().value;
  }

  /** fetch での呼び出し例 counters.getByName('home').fetch(request) */
  fetch(): Response {
    return Response.json({ value: this.increment() });
  }
}
```

- **クラスは単独でバンドルされます。** Next.js のどの Function とも別の小さな Worker になります。そこに Next.js は含まれず、逆にアプリの Function にクラスのコードが含まれることもありません。
- **ストレージは SQLite です。** すべての名前空間は SQLite ストレージ付きで作成され、`this.ctx.storage.sql` とキーバリュー用のメソッド `this.ctx.storage.get`、`put` がどちらも使えます。
- **インポートできるもの。** プロジェクトでバンドルできるものに加え、`cloudflare:*` モジュールと Node.js 組み込みモジュールを使えます（クラスは `nodejs_compat` で動作し、組み込みモジュールの `require()` はインポートに変換されます）。インポートした `.wasm` ファイルはコンパイル済みの WebAssembly モジュールとして同梱されます。Next.js のサーバー用バンドルと同様、パスを付けずに指定した `server-only` はクラスのバンドル内で空のモジュールになります。
- **`env` にはホストがバインドしたものが入ります。** ローカルではアプリと同じストレージ、つまり `env.UPWIND_D1`、`env.UPWIND_KV`、`env.UPWIND_R2`、ほかの登録済み名前空間、ローカルの Workers AI バインディングが入るため、オブジェクトとルートから同じ行を読み取れます。
- **Next.js のコードからクラスを値としてインポートしないでください。** 上記のように `import type` を使います。値としてインポートすると、`cloudflare:workers` をインポートするモジュールがアプリのバンドルに入ってしまいます。

:::note[クラスの型チェック]
`next build` はアプリの型をチェックします。ルートがクラスの型をインポートすると、そのクラスもチェック対象になります。`tsconfig.json` の `exclude` では、対象ファイルがインポートするファイルを除外できないためです。Next.js プロジェクトには `cloudflare:workers`、`DurableObjectState`、`SqlStorage` の型がありません。これらを宣言する Cloudflare の [`@cloudflare/workers-types`](https://www.npmjs.com/package/@cloudflare/workers-types) を開発用の依存関係に追加し、上記のように各クラスファイルの冒頭に `/// <reference types="@cloudflare/workers-types" />` を置いてください。これで DOM に加えて Cloudflare のグローバル型もチェック対象になります。両者が競合するのは型宣言ファイル内ですが、Next.js プロジェクトでは `tsconfig.json` の `skipLibCheck: true` によってその部分のチェックが省略されます。
:::

## 登録する

1 件の登録につき 1 つのクラスを指定します。

```json
[{ "name": "COUNTERS", "module": "src/objects/counter.ts", "className": "Counter" }]
```

| フィールド           | ルール                                                                                                                                                                                                                        | 内容                                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `name`               | `^[A-Za-z_]\w*$` に一致する 64 文字以内の一意の名前。`ARKOR_RESOURCES`、`ARKOR_RESOURCE_CHANGES`、`__proto__` は使用不可。                                                                                                    | コードから指定するバインディング名。                                                                     |
| `module`             | プロジェクトディレクトリーからの相対パスで 1024 文字以内。先頭の `/`、途中の `\` や `:`、`.` と `..` のセグメント、空のセグメントは使用不可。シンボリックリンクをたどった結果がプロジェクト内のファイルである必要があります。 | クラスをエクスポートするモジュール。                                                                     |
| `className`          | `^[A-Za-z_$][\w$]*$` に一致する 128 文字以内の名前。`default` は使用不可。                                                                                                                                                    | 名前付きエクスポート。デフォルトエクスポートは指定できません。                                           |
| `definitionRevision` | 省略可。正の整数。                                                                                                                                                                                                            | ホスト独自の定義リビジョン。ビルド結果にそのままコピーされます。クラスや名前空間の動作には影響しません。 |
| `container`          | 省略可。                                                                                                                                                                                                                      | オブジェクトが実行する Container。[Containers](/docs/storage/containers)を参照してください。             |

1 プロジェクトあたり最大 10 件まで登録できます。

### `upwind dev` と `upwind build` の場合

環境変数 `UPWIND_DURABLE_OBJECTS` に登録情報を JSON で渡します。ホストがエクスポートした配列か、自分で記述した配列を使います。

```sh
UPWIND_DURABLE_OBJECTS='[{"name":"COUNTERS","module":"src/objects/counter.ts","className":"Counter"}]' pnpm dev
```

- **どちらのコマンドもこの変数を読み取ります。** `upwind dev` と `upwind build` は各クラスをローカルで実行します。`upwind build`（およびアダプターを指定した `next build`）は各クラスをビルドしてデプロイ用バンドルにも含めます。
- **`upwind deploy` は、ここに書いたクラスをデプロイします。** :badge[次のリリース]{tone="next"} [`upwind deploy` でデプロイする](#deploy-with-upwind-deploy)を参照してください。
- **`.env` には書かず、コマンドの環境変数に指定してください。** ローカルストレージは Next.js が `.env` ファイルを読み込む前に起動します。
- **登録情報を変更したら `upwind dev` を再起動してください。** クラスやそのインポート先を編集した場合は開発サーバーが自動で再起動します。

### ホストの場合

ホストはビルド時に `adapterPath` で指定するアダプターモジュール内で、同じ登録情報を `createAdapter` に渡します。プロジェクトの設定に重ねて指定するキーはありません。

```js title="adapter.mjs"
import { createAdapter } from '@stayingupwind/adapter';

export default createAdapter({
  durableObjects: [{ name: 'COUNTERS', module: 'src/objects/counter.ts', className: 'Counter' }],
});
```

登録ごとに独立した Function がバンドル内の `functions.durableObjects[name]` に作成され、そのモジュールがクラスを `UpwindDurableObject` として再エクスポートします。バンドルはバージョン 5（アプリの Function を分割する場合は 6）です。これにより Durable Objects 非対応のホストは、コードを黙って無視せずにバンドルを拒否します。ホストは登録ごとに所有者となる Worker を 1 つデプロイします。この Worker は SQLite 名前空間を持ち、`UpwindDurableObject` をエクスポートします。ホストはその名前空間を `name` でアプリの Function にバインドします。ビルド中や公開中にインスタンスは作成されません。[ビルド出力](/docs/concepts/build-output)と[アダプターリファレンス](/docs/reference/adapter)を参照してください。

## 呼び出す

| インポート                                                                                             | 取得できるもの                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import { durableObject } from '@stayingupwind/sdk'` または `from '@stayingupwind/sdk/durable-object'` | `durableObject<T>(name: string): DurableObjectNamespace<T> \| undefined`。指定した名前でバインドされた名前空間を返します。その名前がない場合や別の種類のバインディングの場合は `undefined` を返します。 |
| `import counters from '@stayingupwind/sdk/durable-object'`                                             | 名前にかかわらず、今回の実行で公開された唯一の名前空間。0 個または複数の場合は初回使用時に例外を投げます。                                                                                              |

どちらの方法でも Cloudflare の `DurableObjectNamespace` そのものが得られ、SDK がネットワーク呼び出しやプロキシーを追加することはありません。クラスを `T` として `durableObject<T>()` に渡すと、スタブのメソッドに型が付きます。

```ts title="app/rooms/[room]/actions.ts"
'use server';

import { durableObject } from '@stayingupwind/sdk';

import { currentUser } from '@/lib/session';
import type { ChatRoom } from '@/src/objects/chat-room';

export async function post(room: string, text: string) {
  const user = await currentUser(); // セッションがなければ例外を投げる
  const rooms = durableObject<ChatRoom>('ROOMS');
  if (rooms === undefined) throw new Error('ROOMS is not bound');
  return rooms.getByName(room).post(user.name, text.slice(0, 2000)); // RPC で ChatRoom のメソッドを呼ぶ
}
```

Server Action は公開エンドポイントで、オブジェクトはアプリが通したすべての相手に応答します。投稿者は引数で受け取らず、セッションから取得してください。`currentUser()` は[認証](/docs/storage/auth#check-who-is-asking-where-you-write)で紹介しているヘルパーです。

| 名前空間のメソッド                                              | 動作                                                                                                                                                                               |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getByName(name, options?)`                                     | 指定した名前のオブジェクトのスタブを返します。オブジェクトは初回使用時に作成されます。                                                                                             |
| `idFromName(name)`、`newUniqueId(options?)`、`idFromString(id)` | オブジェクト ID を作成または解析します。                                                                                                                                           |
| `get(id, options?)`                                             | 指定した ID のオブジェクトのスタブを返します。                                                                                                                                     |
| `jurisdiction(jurisdiction)`                                    | 名前空間を `'eu'`、`'fedramp'`、`'fedramp-high'`、`'us'` のいずれかに制限します。ローカルでは `Jurisdiction restrictions are not implemented in workerd.` という例外が発生します。 |

スタブには RPC で呼び出せるクラスの公開メソッドと `fetch(request)` があります。`options.locationHint` で新しいオブジェクトを指定のリージョン付近に配置できます（`'wnam'`、`'enam'`、`'sam'`、`'weur'`、`'eeur'`、`'apac'`、`'apac-ne'`、`'apac-se'`、`'oc'`、`'afr'`、`'me'`）。デフォルトでは最初のアクセス元の近くに配置されるので、必要な場合だけ指定してください。Cloudflare の[名前空間 API](https://developers.cloudflare.com/durable-objects/api/namespace/) と[データの配置場所](https://developers.cloudflare.com/durable-objects/reference/data-location/)を参照してください。

### ページから呼び出す

プリレンダリング中に Server Component からオブジェクトを呼び出しても、ホストがバインディングを一切公開していない場合があります。リクエスト時に呼び出してください。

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

`POST` に応答する Route Handler と Server Actions は、もともとリクエスト時に実行されます。

## ローカルでの動作

- **各クラスは専用のローカル Worker**（`upwind-object-<NAME>`）で実行され、SQLite 名前空間は `.upwind/` に保存されます。オブジェクトのストレージは再起動しても残り、`.upwind/` を削除すると消えます。
- **起動するだけではオブジェクトは作成されません。** 名前空間が公開され、最初の呼び出しでコンストラクターが実行されます。
- **編集すると開発サーバーが再起動します。** クラスやインポート先の変更を検知すると、保存済みデータを維持したまま `upwind dev` が再起動します。TypeScript のパスエイリアスやパッケージの `imports` / `exports` を経由するもの、まだ生成されていないものも対象です。
- **メソッドが投げたエラーはルートに届きます。** 呼び出しは、クラス自身のメッセージを持つエラーで拒否されます。0.4.0 の `upwind dev` では、代わりにローカルランタイムの `The expression evaluated to a falsy value: (typeHeader === "Promise")` というエラーになっていました。
- **あるクラスで問題が起きても、ほかは動作し続けます。** クラスのバンドルや起動に失敗すると、`upwind dev` は `upwind: could not prepare a local Durable Object; other local resources remain available:` に続けて理由を表示します。データベース、KV、バケット、ほかの正常な名前空間は維持し、問題のあるソースの監視を続けて修正時に再起動します。
- **登録名がデフォルトストアと同じ場合**（`UPWIND_KV` など）、登録名が優先されます。デフォルトストアは専用の別名に移り、データは維持され、SDK のデフォルトエクスポートから引き続き参照できます。
- **`next dev` を直接実行しても何も公開されません。** `durableObject()` は `undefined` を返し、デフォルトエクスポートは例外を投げます。

## `upwind deploy` でデプロイする :badge[次のリリース]{tone="next"}

`upwind deploy` は、アプリのほかの部分と一緒に、クラスを自分の Cloudflare アカウントにデプロイします。登録情報は `upwind dev` と同じ方法で渡します。

```sh
UPWIND_DURABLE_OBJECTS='[{"name":"COUNTERS","module":"src/objects/counter.ts","className":"Counter"}]' pnpm exec upwind deploy
```

登録情報を読み取るのはビルドなので、デプロイのたびに指定してください。ビルドとデプロイを分けている場合は、`--build-only` のビルドに指定します。

- **クラスごとに専用の Worker を 1 つ用意します。** 名前は、`<name>-do-` の後に、登録した `name` から作る 16 進数 24 桁を付けたものです。この Worker が、SQLite ストレージを使うクラスの名前空間と、その中の全オブジェクトのデータを持ちます。どのクラスがどの Worker に入るかは `upwind deploy --dry-run` で確認できます。
- **その Worker を全デプロイで共有します。** 名前空間を作るのは一度だけです。各デプロイの Function には、登録した `name` でこの名前空間をバインドするため、どのデプロイからも同じオブジェクトにアクセスします。クラス名やファイルの場所は変更できます。`name` を変えると別の名前空間になり、空の状態から始まります。
- **クラスの `env`** には、アプリの Function と同じものが入ります。シークレット、`deploy.storage`、`deploy.bindings`、登録したすべての名前空間です。

### クラスのコードが変わるとき

Function はデプロイごとに分かれていますが、クラスは全デプロイで 1 つです。新しいコードは、切り替えの前から公開中のデプロイにも応答します。

1. デプロイは、変更のあったクラスを、新しいデプロイの Function の直前にアップロードします。そのため、新しいデプロイのチェックには、一緒にビルドしたクラスが使われます。
2. チェックに失敗した場合や、エラーで止まった場合は、クラスを直前のコードに戻します。途中で強制終了した場合は新しいコードのまま残るので、もう一度デプロイしてください。

また Cloudflare は、実行中のオブジェクトが元のコードを[最大 5 分間](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/)使い続けることを認めています。したがって、どのデプロイの前後でも、古いコードと新しいコードが互いを呼び出します。

- **使う前に追加し、使うのをやめてから削除してください。** メソッドを追加したら、呼び出すのは次のデプロイからにします。削除するときは、先に呼び出しをやめたデプロイを出し、その後のデプロイで削除します。
- **データは元に戻りません。** 新しいコードが書き込んだものは、変更したテーブルも含めて、デプロイに失敗した後もロールバックした後も残ります。テーブルは、古いコードでも動く形で変更してください。
- **`upwind rollback` はクラスも戻します。** 戻り先のデプロイと一緒にデプロイしたコードになります。Cloudflare が Worker ごとに保持する 100 件のバージョンに、そのコードが残っていないデプロイには戻せません。
- **変更のないクラスは動き続けます。** 再びアップロードするのは、コード、バインディング、`deploy.logs` のいずれかが変わったときだけです。ただし、シークレットを渡しているクラスは例外です。値が変わったかどうかを Upwind は確認できないため、デプロイのたびにアップロードし、実行中のオブジェクトは再起動します。[`deploy.bindings`](/docs/deploy/cloudflare#resources-already-on-your-account) の `secrets-store-secret` なら、これは起こりません。

### クラスを削除する

ビルドに含まれなくなったクラスは、データとともにアカウントに残り、実行計画に表示されます。設定済みのアラームも動き続けます。`UPWIND_DURABLE_OBJECTS` を指定せずにデプロイした場合も同じです。`upwind destroy` もクラスを残します。`--include-storage` を付けると、プロジェクトの全クラスを**データごと**削除します。

### まだ対応していないもの

- **[Container](/docs/storage/containers) を使うクラス。** デプロイはビルドを拒否します。
- **アカウントにすでにある名前空間。** 別の Worker に同じクラスがあっても、クラスは新しい空の名前空間から始まります。その Worker の名前空間を使い続けるには、[`deploy.bindings`](/docs/deploy/cloudflare#resources-already-on-your-account) でバインドしてください。

## 実行できる環境

| 環境                           | Durable Objects                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind dev` と `upwind build` | `UPWIND_DURABLE_OBJECTS` を使ってローカルで実行します。                                                                                                                                                                                                                                                                                                                                                               |
| 登録に対応するホスト           | 登録情報に従いホストが実行します。配置、分離、保持、更新、削除はホストが管理します。デプロイやロールバックの方法はホストのドキュメントを確認してください。                                                                                                                                                                                                                                                            |
| `upwind preview`               | 拒否されます。`<deployment> has Durable Objects of its own (COUNTERS), and a local stack runs none for it`                                                                                                                                                                                                                                                                                                            |
| `upwind deploy`                | :badge[次のリリース]{tone="next"} 自分の Cloudflare アカウントで、クラスごとに専用の Worker で実行します。[`upwind deploy` でデプロイする](#deploy-with-upwind-deploy)を参照してください。0.9.0 までは拒否されます。`the build has Durable Objects of its own (COUNTERS), which a self-hosted deployment does not bind yet`。ほかの部分だけデプロイするには `UPWIND_DURABLE_OBJECTS` を指定せずにビルドしてください。 |
| `upwind deploy --dry-run`      | 実行はしません。各クラスを置く Worker を実行計画に表示します。0.8.0 から 0.9.0 では案の表示だけで、実際のデプロイは拒否されます。0.7.0 まではドライランも拒否されます。                                                                                                                                                                                                                                               |
| `upwind build --target=node`   | 拒否されます。`@stayingupwind/adapter: native Node deployments do not provide Cloudflare Durable Objects, Containers, or Workflows`                                                                                                                                                                                                                                                                                   |
| Vercel                         | 利用できません。                                                                                                                                                                                                                                                                                                                                                                                                      |

## 制限

| 制限項目                   | 値                                       |
| -------------------------- | ---------------------------------------- |
| プロジェクトごとの登録件数 | 10                                       |
| バインディング名           | 64 文字、`^[A-Za-z_]\w*$`                |
| モジュールパス             | 1024 文字、プロジェクト内                |
| クラス名                   | 128 文字、名前付きエクスポート           |
| クラスのバンドル           | 各 Function と同じアップロードサイズ上限 |
| ストレージバックエンド     | SQLite                                   |

その他の制限（オブジェクトごとのリクエスト数やストレージ容量、CPU 時間など）には、ホストのアカウントに対する Cloudflare の制限が適用されます。[Cloudflare の Durable Objects ドキュメント](https://developers.cloudflare.com/durable-objects/)を参照してください。

## トラブルシューティング

| 表示や症状                                                                                                              | 原因                                                                                                            | 対処方法                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `durableObject('COUNTERS')` が `undefined` になる                                                                       | その名前で何も公開されていません。`next dev` の直接実行、登録漏れやスペルミス、クラスの起動失敗が考えられます。 | `UPWIND_DURABLE_OBJECTS` を設定して `upwind dev` を実行し、`upwind:` で始まる出力を確認します。            |
| `upwind: could not prepare a local Durable Object; … install @stayingupwind/adapter to run local Durable Objects`       | プロジェクトにアダプターがインストールされていません。                                                          | `@stayingupwind/adapter` を開発用の依存関係に追加してください。                                            |
| `… the installed adapter does not support Durable Objects; install matching upwind packages`                            | `upwind` とアダプターのリリースが異なります。                                                                   | 両方を同じリリースでインストールしてください。                                                             |
| `upwind: could not prepare a local Durable Object; …` に続く JSON またはスキーマのエラー                                | `UPWIND_DURABLE_OBJECTS` の JSON が無効か、登録情報が上記のルールに違反しています。                             | JSON を修正してください。                                                                                  |
| `@stayingupwind/adapter: invalid Durable Object declarations in UPWIND_DURABLE_OBJECTS`                                 | 上記と同じ問題がビルド中に発生し、ビルドが失敗しました。                                                        | JSON を修正してください。                                                                                  |
| `@stayingupwind/adapter: COUNTERS: the Durable Object module … does not exist or cannot be resolved`                    | `module` がファイルを指していません。                                                                           | プロジェクトディレクトリーからの相対パスを使ってください。                                                 |
| `@stayingupwind/adapter: COUNTERS: the Durable Object module must be a file inside the project directory`               | `module` がリンクなどを経由してプロジェクト外を指しています。                                                   | クラスをプロジェクト内に移動してください。                                                                 |
| `@stayingupwind/adapter: COUNTERS: the Durable Object module … imports what cannot be resolved`                         | クラスのインポート先が見つかりません。                                                                          | インストールするかパスを修正してください。後続の行に各インポートが表示されます。                           |
| `upwind: warning: COUNTERS may still run the code this run gave it, which the live deployment was not deployed with: …` | デプロイまたはロールバックで切り替えが行われず、クラスを元のコードに戻すこともできませんでした。                | もう一度デプロイするか、表示されたバージョンに Cloudflare のダッシュボードでトラフィックを戻してください。 |
| 型チェックで `Cannot find module 'cloudflare:workers'`                                                                  | アプリの TypeScript に Cloudflare の型がありません。                                                            | [クラスの型チェック](#write-the-class)を参照してください。                                                 |

## 関連ページ

::::cards
:::card{title="Containers" href="/docs/storage/containers"}
Durable Object の背後でコンテナーイメージを実行します。
:::

:::card{title="Workflows" href="/docs/storage/workflows"}
Workflow SDK や Cloudflare Workflows で複数のステップからなる処理を永続化します。
:::

:::card{title="WebSockets" href="/docs/develop/websockets"}
接続をアップグレードする Route Handler と、オブジェクトを介して連携させる場面。
:::

:::card{title="SDK リファレンス" href="/docs/reference/sdk"}
`durableObject` をはじめとするすべてのエクスポートとシグネチャー。
:::
::::
