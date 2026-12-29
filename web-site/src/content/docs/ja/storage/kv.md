---
title: キーバリューストア（KV）
sidebar: KV
description: '`@stayingupwind/sdk/kv` でプロジェクトの KV 名前空間を読み書きする方法を紹介します。値の取得、有効期限やメタデータ付きの書き込み、カーソルを使った一覧取得、整合性、キャッシュ、制限、デプロイを扱います。'
---

`@stayingupwind/sdk/kv` はプロジェクトのキーバリューストアで、Cloudflare Workers KV の名前空間です。設定、機能フラグ、キャッシュしたレスポンス、セッションなど、書き込みより読み取りが圧倒的に多い値に文字列のキーを付けて保存するのに向いています。ローカルでは `upwind dev` と `upwind build` が各プロジェクトに 1 つずつ用意し、`.upwind/` に保存します。デプロイ先ではホストが割り当てた名前空間を使います。このページでは API 全体を例とともに紹介し、データベースとの違いやデプロイ前の注意点を説明します。

```ts title="lib/flags.ts"
import store from '@stayingupwind/sdk/kv';

export async function isEnabled(flag: string) {
  return (await store.get(`flag:${flag}`)) === 'on';
}
```

## 始める前に

- **`upwind dev` と `upwind build` を実行するアプリ。** `next dev` や `next build` を直接実行しても名前空間は公開されません。[ストレージとサービス](/docs/storage/overview)を参照してください。
- **`@stayingupwind/sdk` をインストール** します。`upwind` と同じバージョンを使ってください。

  ::pm{type="install" pkg="@stayingupwind/sdk"}

- **アカウントも設定も不要です。** `upwind dev` が起動すると、すぐに空のローカル名前空間を使えます。

:::prompt{title="サイトのお知らせを KV に保存する" description="`upwind dev` を使い、サインイン機能があるアプリでコーディングエージェントに貼り付けてください。管理者だけが設定でき、すべてのページから読み取れる有効期限付きのお知らせを追加します。"}
この Next.js アプリにサイト全体のお知らせを追加し、Upwind 組み込みの KV 名前空間に保存してください。設定と削除は管理者だけが行えるようにしてください。

1. `package.json` から `upwind dev` と `upwind build` が実行され、`@stayingupwind/sdk` が `upwind` と同じバージョンでインストールされていることを確認してください。未インストールならプロジェクトのパッケージマネージャーでインストールしてください。アプリが `@stayingupwind/auth` によるサインインに対応し、`auth.ts` が `app` と同じ階層にあり `auth` をエクスポートしていることを確認してください。なければ作業を止め、先にサインイン機能を追加するよう知らせてください。
2. `lib/admin.ts` がなければ作成し、`adminSession(requestHeaders: Headers)` をエクスポートしてください。`await auth.api.getSession({ headers: requestHeaders })` の結果を返すのは、セッションが `null` ではなく、`session.user.emailVerified` が true で、かつ `session.user.email` を小文字にした値が環境変数 `ADMIN_EMAILS` にカンマ区切りで指定されたアドレスのいずれかに一致する場合だけです（前後の空白を除去し、小文字に変換して空の項目を無視）。それ以外は `null` を返してください。
3. `lib/notice.ts` に `readNotice()` と `saveNotice(text, hours)` を作成してください。`@stayingupwind/sdk/kv` のデフォルトエクスポートを `store` としてインポートします。`readNotice()` は `store.getWithMetadata<{ savedAt: string }>('site:notice', 'text')` を返します。`saveNotice()` は `store.put('site:notice', text, { expirationTtl: hours * 3600, metadata: { savedAt: new Date().toISOString() } })` を呼び出します。`hours` が 1 未満なら拒否してください。
4. `app/notice/page.tsx` にページを作成し、`<Suspense>` の内側で Server Component をレンダリングしてください。この Server Component は `connection()`（`next/server` からインポート）を await してお知らせを読み取り、本文と `savedAt`（なければ「お知らせはありません」）を全員に表示します。`await adminSession(await headers())`（`headers` は `next/headers` からインポート）が `null` でない場合だけ、フォームともう 1 つのボタンを表示します。フォームの Server Action（`'use server'`）はフォームデータから `text` と `hours` を読み取り、`saveNotice()`、`revalidatePath('/notice')` の順に呼び出します。もう一方のボタンのアクションは `store.delete('site:notice')` と `revalidatePath('/notice')` を呼び出します。各アクションの冒頭で、書き込みに先立って必ず `adminSession(await headers())` を await し、戻り値が `null` なら `new Error('Not allowed')` を投げてください。ページの表示内容にかかわらず Server Action は直接呼び出せるためです。
5. 開発スクリプトをバックグラウンドで起動し、`http://localhost:3000/__upwind/health` が 200 を返すまで待ち、`http://localhost:3000/__upwind/auth/get-session` に 1 回アクセスしてください（新規プロジェクトではこのリクエストでサインイン用テーブルが作成されます）。次にサインインせずに `http://localhost:3000/notice` にアクセスし、200 が返り HTML に `<form` が含まれないことを確認してください。サーバーを停止してください。

ほかのページ、レイアウト、設定ファイルは変更せず、どちらのアクションでもチェックなしで書き込めないようにしてください。作成したファイルと開発サーバーの出力で `upwind:` から始まる行をすべて報告し、フォームを表示するには `.env.local` の `ADMIN_EMAILS` に自分のアドレスを入れてサインインするよう案内してください。
:::

## 名前空間を取得する

| インポート                                                                      | 取得できるもの                                                                                                                                            |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import store from '@stayingupwind/sdk/kv'`                                     | 名前にかかわらず、今回の実行で公開された唯一の KV 名前空間。0 個または複数の場合は初回使用時に例外を投げます。                                            |
| `import { kv } from '@stayingupwind/sdk/kv'` または `from '@stayingupwind/sdk'` | `kv(name: string): KVNamespace \| undefined`。指定した名前の名前空間を返します。その名前がない場合や別の種類のストレージの場合は `undefined` を返します。 |

デフォルトエクスポートは初回使用時に参照先が決まる代理オブジェクトなので、インポート自体は失敗しません。[名前を指定せずに `db` を使うときのルール](/docs/storage/overview#the-rule-for-a-bare-db)は KV にも当てはまります。インポート名は自由です。ここでは `store` を使います。`kv` は名前付きエクスポートだからです。ローカルのデフォルトのバインディング名は `UPWIND_KV` です。

どちらの方法でも、ラッパーを介さずに Cloudflare の `KVNamespace` そのものを取得できます。仕様は [Cloudflare の KV ドキュメント](https://developers.cloudflare.com/kv/)を参照してください。

## 読み取り

`get` は値を返します。キーが存在しない場合や期限切れの場合は `null` を返します。第 2 引数で値の変換先を指定します。

| 呼び出し                                         | 戻り値                                             |
| ------------------------------------------------ | -------------------------------------------------- |
| `store.get(key)` または `store.get(key, 'text')` | `Promise<string \| null>`                          |
| `store.get<T>(key, 'json')`                      | `Promise<T \| null>`。値を JSON としてパースします |
| `store.get(key, 'arrayBuffer')`                  | `Promise<ArrayBuffer \| null>`                     |
| `store.get(key, 'stream')`                       | `Promise<ReadableStream \| null>`                  |
| `store.get(key, { type, cacheTtl })`             | 同じ処理にオプションを指定                         |

```ts title="lib/settings.ts"
import store from '@stayingupwind/sdk/kv';

type Settings = { theme: 'light' | 'dark'; beta: boolean };

export async function settingsFor(userId: string): Promise<Settings> {
  return (
    (await store.get<Settings>(`settings:${userId}`, 'json')) ?? { theme: 'light', beta: false }
  );
}
```

- **`cacheTtl`** はデプロイ先の KV が読み取り地点で値をキャッシュできる秒数です。長いほど繰り返しの読み取りが速くなりますが、その地点に変更が反映されるまでの時間も長くなります。最小値は 30 です。
- **複数のキーを一度に取得できます。** キーの配列に `'text'` または `'json'` を指定すると、各キーに対応する値を格納した `Map` が返ります。値がなければ `null` です。1 回に取得できるのは最大 100 キーです。

```ts
const values = await store.get(['flag:search', 'flag:chat', 'flag:beta'], 'text');
const searchOn = values.get('flag:search') === 'on';
```

`getWithMetadata` は値と一緒に保存したメタデータも返します。

```ts
const { value, metadata } = await store.getWithMetadata<{ savedAt: string }>('site:notice', 'text');
// value: string | null; metadata: { savedAt: string } | null
```

`get` と同じ型とオプションが使え、キーの配列も渡せます。

## 書き込みと削除

```ts title="app/settings/actions.ts"
'use server';

import store from '@stayingupwind/sdk/kv';

import { currentUser } from '@/lib/session';

// 各エクスポートは公開エンドポイント。セッションからユーザーを取得し、ここでキーを組み立てる。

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

`currentUser()` はセッションを読み取り、なければ例外を投げます。[認証](/docs/storage/auth#check-who-is-asking-where-you-write)に実装例があります。Server Action は公開エンドポイントです。呼び出し元から受け取った値（`userId` 引数やキー）でキーを組み立てると、誰でもほかの人のデータを読み取ったり変更したりできてしまいます。

`put(key, value, options?)` が保存できるのは `string`、`ArrayBuffer`、`ArrayBufferView`（`Uint8Array` など）、`ReadableStream` です。JSON は自分でシリアライズしてください。`put` はオブジェクトを文字列に変換せず、オブジェクトを渡すと `TypeError` を投げます。そのキーの既存の内容はメタデータや有効期限も含めてすべて置き換わります。

| `put` のオプション | 型                                | 動作                                                                                                                              |
| ------------------ | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `expirationTtl`    | `number`                          | 現在から指定した秒数後にキーを削除します。最小値は 60 です。                                                                      |
| `expiration`       | `number`                          | 指定時刻にキーを削除します。Unix エポックからの経過秒数で指定します（ミリ秒は使いません）。現在から 60 秒以上先の時刻が必要です。 |
| `metadata`         | JSON にシリアライズできる任意の値 | 値と一緒に保存され、`getWithMetadata` と `list` で取得できます。                                                                  |

`delete(key)` はキーを削除します。存在しない場合は何もしません。

## キーを一覧表示する

`list` はキーをバイト列の辞書順で返します。各キーの有効期限とメタデータ、次のページのカーソルも返します。

| `list` のオプション | 型       | 動作                                                     |
| ------------------- | -------- | -------------------------------------------------------- |
| `prefix`            | `string` | 指定した文字列で始まるキーだけを取得します。             |
| `limit`             | `number` | 1 ページのキー数。上限とデフォルトはどちらも 1000 です。 |
| `cursor`            | `string` | 前のページの `cursor` を指定して続きを取得します。       |

戻り値は `{ keys, list_complete, cursor }` です。`keys` は `{ name, expiration?, metadata? }` の配列です。`cursor` は `list_complete` が `false` の間だけ含まれます。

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

一覧取得に使うプレフィックスを考慮してキーを設計してください。たとえば `session:<user>:<id>` なら、1 つのプレフィックスで特定ユーザーのセッションを列挙できます。`list` は値を返さないので、必要な値を `get` で読むか、表示に必要な情報をメタデータに入れておきます。

## KV とデータベースの使い分け

KV と[データベース](/docs/storage/database)はどちらも標準で使えます。それぞれ得意な用途が異なります。

|                                      | KV                                       | データベース（D1）                                          |
| ------------------------------------ | ---------------------------------------- | ----------------------------------------------------------- |
| データの構造                         | キーごとに 1 つの値                      | SQL で問い合わせるテーブル                                  |
| 読み取り                             | 利用者の近くでキャッシュされ、高速       | 毎回データベースにアクセス                                  |
| 書き込み                             | デプロイ先では約 1 分以内に全地点に反映  | 次の読み取りに反映                                          |
| 同じキーへの頻繁な書き込み           | Cloudflare ではキーごとに毎秒約 1 回まで | 問題なし                                                    |
| 複数の変更をまとめる                 | トランザクションなし                     | `batch` が 1 トランザクション                               |
| キー以外での検索                     | プレフィックスのみ                       | 任意の `where` 句                                           |
| 書き込みをキャッシュ済みページに反映 | 自分で再検証が必要                       | Server Action または Route Handler からの書き込みで自動反映 |

設定、フラグ、レンダリング済みの断片、検索用データ、セッションなど、多くの場所で読み取られ、変更の少ないデータには KV を使います。カウンター、キー以外でも検索するデータ、書き込み直後の整合性が必要なデータにはデータベースを使ってください。

:::caution[ローカルとデプロイ先で KV の整合性が異なります]
ローカルの名前空間は手元にある 1 つのストアなので、常に直前の書き込みを読み取れます。デプロイ先の KV 名前空間は結果整合性モデルです。ある地点で書き込んだ値を別の地点で読み取れるまでに最長で約 1 分かかることがあり、キーをキャッシュした地点では `cacheTtl` が切れるまで古い値を返し続けます。あるキーに書き込んだ直後に別のリクエストで読み戻すコードは、開発中に動いてもデプロイ先では失敗することがあります。すぐに読み戻す必要があるデータはデータベースに保存してください。
:::

## KV を読み取るページのキャッシュ

`"use cache"` スコープで KV を読み取ってもタグは付かず、KV に書き込んでも再検証は行われません。読み取るスコープに自分でタグを付け、書き込み後に再検証してください。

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
  await connection(); // デプロイのためのビルドには KV がなく、キャッシュを作れない。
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
  // サイト全体に表示するため、管理者だけが変更できる（「認証」を参照）。
  if ((await adminSession(await headers())) === null) throw new Error('Not allowed');
  await store.put('site:notice', text.slice(0, 500));
  revalidateTag('kv:site:notice', 'max');
}
```

タグ名は自由に決められます。Upwind が設定するのはデータベース用のタグだけです。`"use cache"` には `next.config` で `cacheComponents: true` を指定する必要があります。[キャッシュ](/docs/concepts/caching)を参照してください。

## ローカルでの動作

- **デフォルトの名前空間は `UPWIND_KV` です。** `.upwind/` に保存され、`upwind dev` と `upwind build` で共有されます。再起動してもキーは残ります。空の状態からやり直すには `.upwind/` を削除します。
- **設定ファイルに書いた名前空間も使えます。** `deploy.storage` と `deploy.bindings` の KV 名前空間は、`UPWIND_KV` の代わりに、それぞれの名前でローカルにバインドされます。そのうち 1 つが `UPWIND_KV` のキーを引き継ぎます。[1 つのプロジェクトで 2 つのデータベースを使う](/docs/storage/overview#two-databases-in-one-project)を参照してください。
- **有効期限が適用されます。** `expirationTtl` または `expiration` で保存したキーは期限を過ぎると消えます。
- **制限が適用されます。** ローカルランタイムも Cloudflare と同様に、512 バイトを超えるキー、25 MiB を超える値、1024 バイトを超えるメタデータ、60 秒未満の有効期限、30 未満の `cacheTtl` を拒否します。
- **一度に使えるのは 1 プロセスだけです。** `upwind dev` の実行中に同じプロジェクトで `upwind build` を実行すると、ストレージは使えません。ビルド前に開発サーバーを停止してください。
- **`next dev` や `next build` の直接実行、テストランナーでは名前空間が使えません。** デフォルトエクスポートを初めて使うと `` `kv` found no storage published in this run, so there is no KV namespace to reach: … `` という例外が発生します。単体テストでは自分で用意した `KVNamespace` を関数に渡してください。

## デプロイ

既存の KV 名前空間を使う場合は、[`deploy.bindings` に指定します](/docs/deploy/cloudflare#stores-you-already-have)。`upwind deploy` で新しく作る場合は、次の例のように `deploy.storage` に指定します。

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    storage: { UPWIND_KV: 'kv' },
  },
};
```

- **初回に空の名前空間が作成されます。** プロジェクト名が `shop` ならアカウント内の KV 名前空間のタイトルは `upwind:shop:kv:UPWIND_KV` です。以降のデプロイでは毎回このタイトルで名前空間を見つけ、新しいデプロイのすべての Function にバインドします。`.upwind/` は一切アップロードされないので、必要なキーは使う前に書き込んでください。
- **トークンには Workers KV Storage: Edit 権限が必要です。** これはすべてのデプロイに必要な権限です。[Cloudflare にデプロイする](/docs/deploy/cloudflare)を参照してください。
- **プリレンダリング中には読み取れません。** `upwind deploy` によるビルドではページのプリレンダリング中にストレージが公開されません。リクエスト時に KV を読み取ってください。
- **プロジェクトのデプロイを削除しても残ります。** `upwind destroy --yes` で削除されるのは `--include-storage` を付けた場合だけです。
- **`upwind preview` は同じ名前で新しい空の名前空間をバインドします。** プレビューを停止すると消えます。

`upwind deploy` 以外のホストは独自の名前空間を割り当て、SDK はそれを同じ方法で読み取ります。ネイティブ Node.js ターゲットには KV 名前空間がなく、`deploy.storage` を指定するとビルドが拒否されます。

## 制限

以下は Cloudflare の KV の制限です。ローカルの名前空間にも同じ制限が適用されます。プランや時期により変わるため、最新の情報は [Cloudflare の KV の制限](https://developers.cloudflare.com/kv/platform/limits/)で確認してください。

| 制限項目                                               | 値                                  |
| ------------------------------------------------------ | ----------------------------------- |
| キーのサイズ                                           | 512 バイト                          |
| 値のサイズ                                             | 25 MiB                              |
| メタデータのサイズ                                     | JSON にシリアライズして 1024 バイト |
| `expirationTtl` の最小値と `expiration` までの最短時間 | 60 秒                               |
| `cacheTtl` の最小値                                    | 30 秒                               |
| `list` の 1 ページのキー数                             | 1000                                |
| `get` の一括取得でのキー数                             | 100                                 |
| デプロイ先での 1 キーへの書き込み                      | 毎秒約 1 回                         |

ローカルではデフォルトで `UPWIND_KV` を使います。設定ファイルに KV 名前空間を指定すると、それぞれに専用のローカル名前空間が割り当てられます。`deploy.storage` のバインディング名は `^[A-Za-z_$][\w$]{0,63}$` に一致する必要があります。

## トラブルシューティング

| 表示や症状                                                                                                 | 原因                                                                                                                        | 対処方法                                                                                  |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `` `kv` found no storage published in this run, … ``                                                       | `next dev` や `next build` の直接実行、テストランナー、またはデプロイ時のビルドによるプリレンダリング中に実行されています。 | `upwind dev` と `upwind build` を使い、デプロイ先ではリクエスト時に読み取ってください。   |
| `` `kv` found no KV namespace among the storage published in this run, which is … ``                       | ストレージは公開されていますが、KV 名前空間がありません。                                                                   | `{ <NAME>: 'kv' }` を `deploy.storage` に追加するか、ホストに名前空間を依頼してください。 |
| `` `kv` found 2 KV namespaces published — … — and will not choose between them ``                          | 名前空間が 2 つ公開されています。                                                                                           | `kv('NAME')` を使ってください。                                                           |
| デプロイ先でのみ、`put` の直後に `get` が `null` を返す                                                    | KV は結果整合性モデルです。                                                                                                 | 書き込んだリクエスト内で読み戻すか、データベースに保存してください。                      |
| `TypeError: KV put() accepts only strings, ArrayBuffers, ArrayBufferViews, and ReadableStreams as values.` | `put` にオブジェクトを渡す前に `JSON.stringify` を使っていません。                                                          | `put` で書き込むときに文字列に変換し、`'json'` で読み取ってください。                     |
| キャッシュ済みページが古い値を表示する                                                                     | KV への書き込みでは再検証されません。                                                                                       | 読み取るスコープで `cacheTag` を使い、書き込み後に `revalidateTag` を呼び出します。       |

## 関連ページ

::::cards
:::card{title="データベース（D1）" href="/docs/storage/database"}
SQL テーブル、トランザクション、書き込みをキャッシュ済みページに反映する仕組み。
:::

:::card{title="オブジェクトストレージ（R2）" href="/docs/storage/blob"}
ファイルや大きな値のストリーミング。
:::

:::card{title="ストレージとサービス" href="/docs/storage/overview"}
SDK がストレージを見つける仕組み、`.upwind/`、ビルド時のストレージ、`deploy.storage`。
:::

:::card{title="SDK リファレンス" href="/docs/reference/sdk"}
`kv`、`published` をはじめとするすべてのエクスポートとシグネチャー。
:::
::::
