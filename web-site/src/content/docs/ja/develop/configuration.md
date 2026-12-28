---
title: プロジェクトの設定
sidebar: 設定
description: '`next.config` と同じ場所に `upwind.jsonc` または `upwind.config.ts` を置き、cron ジョブ、Function へのルートの振り分け、リライトのヒント、デプロイの設定を Upwind に伝えます。'
---

Upwind の動作の大半は、`next.config` とアプリのコードで決まります。cron のスケジュール、デプロイで使うストレージ、アカウント上の名前など、Next.js が扱わない設定は、`next.config` と同じ場所に置く 1 つのファイルにまとめます。主に使うキーは 2 つです。[`crons`](#crons) で定期実行するジョブを宣言し、[`deploy`](#deploy) で `upwind deploy` が Cloudflare アカウントにアプリを置く方法を指定します。

各フィールドの型や制限を網羅した一覧は、[設定リファレンス](/docs/reference/configuration)にあります。

## 始める前に

- **必須の設定はありません。** 設定ファイルがなくてもプロジェクトをビルドして実行できます。以下のキーが必要になったら追加してください。
- **ファイルを読むのは `@stayingupwind/adapter` です。** `next build` の最後に読み込みます。`upwind dev` はこのファイルを読まず、変更しても再起動しません。

:::prompt{title="cron ジョブを指定した Upwind 設定ファイルを追加する" description="Next.js プロジェクトで作業中のコーディングエージェントに貼り付けてください。cron ジョブを 1 つ指定した upwind.jsonc と、CRON_SECRET を含むリクエストのみ実行できるルートを追加し、ビルドとルートの動作を確認します。"}
この Next.js プロジェクトに cron ジョブを 1 つ指定した Upwind のプロジェクト設定ファイルを追加し、ビルドが通ることと、そのジョブだけがルートを実行できることを確認してください。

1. プロジェクトディレクトリー直下（`next.config.*` と同じ場所）で `upwind.config.ts`、`upwind.jsonc`、`upwind.json`、`vercel.json` を探してください。Upwind はこの順で最初に見つかったファイルだけを読み、マージはしません。既存のファイルがあれば、新規作成せずにそのファイルを編集し、どのファイルを使ったか教えてください。
2. どれもなければ、`next.config.*` と同じ場所に次の内容で `upwind.jsonc` を作ってください。
   ```jsonc
   {
     // cron ジョブ。UTC の 5 フィールドのスケジュールに従って `path` に GET を送る
     "crons": [{ "path": "/api/nightly", "schedule": "0 3 * * *" }],
   }
   ```
3. `app/api/nightly/route.ts` がなければ、そこに `GET` をエクスポートする Route Handler を作ってください。公開パスなので、`process.env.CRON_SECRET` が空でない文字列で、かつ `request.headers.get('authorization')` が `` `Bearer ${process.env.CRON_SECRET}` `` と一致する場合に限り `Response.json({ ok: true })` を返し、それ以外は 401 を返すようにしてください。すでにルートがあり、この方法で `CRON_SECRET` を検証していない場合は、変更せずに報告してください。
4. `.env.local` に `CRON_SECRET` を追加し、32 文字以上のランダムな値を設定してください。ファイルがなければ作成し、`.gitignore` に `.env*.local` が含まれていることを確認してください。
5. プロジェクトで使っているパッケージマネージャーで `build` スクリプトを実行してください。成功したことと、`.arkor/bundle.json` の `crons` に `/api/nightly` のエントリーがあることを確認してください。
6. dev スクリプトをバックグラウンドで起動し、`http://localhost:3000/__upwind/health` が 200 を返すまで待ってください。`/api/nightly` にアクセスし、ヘッダーなしでは 401、`Authorization: Bearer <the value>` を付けると 200 が返ることを確認してください。最後にサーバーを停止してください。

`next.config.*` やほかのルートは変更せず、シークレットの値は表示しないでください。作成・編集したファイル、ビルド出力の末尾数行、2 回の応答を報告し、デプロイ先にも別途 `CRON_SECRET` が必要なことを伝えてください（Upwind ドキュメントの「定期実行」を参照）。
:::

## ファイルの置き場所

Upwind は **プロジェクトディレクトリー直下**（`next.config` と同じ場所）で、次の 4 つのファイル名を順に探します。

| 順位 | ファイル           | 形式                                                  |
| ---- | ------------------ | ----------------------------------------------------- |
| 1    | `upwind.config.ts` | Node.js が評価する TypeScript。設定値を計算できます。 |
| 2    | `upwind.jsonc`     | コメントと末尾のカンマを使える JSON。                 |
| 3    | `upwind.json`      | 通常の JSON。                                         |
| 4    | `vercel.json`      | Vercel の設定ファイル。`crons` だけを読みます。       |

**最初に見つかったファイルだけを読みます。** ファイルはマージしません。`upwind.jsonc` と `vercel.json` の両方がある場合は `upwind.jsonc` の設定だけを使い、`vercel.json` の `crons` は無視します。マージすると、共有を想定していないキーが重複したときに、どちらを優先するかを Upwind が推測することになるためです。

Vercel から移行する場合は `vercel.json` を残しておけます。`crons` はそのまま読み込まれます。リライト、ヘッダー、リダイレクト、リージョン、`functions` など、ほかの設定は Vercel 固有のもので、Upwind は読みません。ルーティングには Next.js が `next.config` から解決した設定を使います。

## 形式の選び方

値を計算する必要がなければ **`upwind.jsonc` を使います。** コメントを書けて、追加のインストールは不要で、コードが実行されることもありません。

値が環境変数などに依存する場合は **`upwind.config.ts` を使います。** Upwind の型で注釈を付けず、通常のオブジェクトをエクスポートします。

### `upwind.config.ts`

Node.js が組み込みの型除去機能でファイルを直接評価します。ビルド工程はありません。プロジェクトからインポートできるものはすべて使えます。

- **消去できる構文だけを使えます。** 型、インターフェース、`satisfies` は除去されます。`enum`、名前空間、コンストラクターのパラメータープロパティーを使うと、Node.js がエラーを出してビルドが止まります。
- **デフォルトエクスポートが必要です。** ない場合は `expected a default export` でビルドが失敗します。
- **デフォルトエクスポートには引数なしの関数も使えます。** 同期関数でも `async` 関数でも、戻り値が設定になります。例外を投げると、このファイルのエラーとしてビルドが失敗します。
- **`package.json` に `"type": "module"` がないプロジェクト**（`create-upwind` で作ったアプリも該当）では、Node.js はファイルを読むときに `[MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///…/upwind.config.ts is not specified and it doesn't parse as CommonJS.` と表示し、ES モジュールとして読み直します。この警告は無視できます。:badge[次のリリース]{tone="next"} Upwind が最初から ES モジュールとして読むので、警告は表示されません。
- **ビルド時に実行され**、`upwind deploy` が設定を読むときにも実行されます。デプロイ時は、[Cloudflare の認証情報を環境変数から取り除いた](/docs/deploy/cloudflare#what-happens-to-your-credentials)後に実行します。:badge[次のリリース]{tone="next"} `upwind dev` も、[設定ファイルに書いたストア](/docs/storage/overview#two-databases-in-one-project)をバインドするために実行します。
- **`deploy` で使う環境変数は、シェルか CI で設定してください。** `deploy` の設定は、Next.js が `.env` ファイルを読み込む前に読まれます。

```ts title="upwind.config.ts"
// 通常のオブジェクト。Upwind からのインポートは不要
export default {
  crons: [{ path: '/api/nightly', schedule: '0 3 * * *' }],
};
```

```ts title="upwind.config.ts"
// 関数にすると、ビルドがファイルを読む時点で値を計算できる
export default async function config() {
  const staging = process.env.STAGE === 'staging';
  return {
    crons: staging ? [] : [{ path: '/api/nightly', schedule: '0 3 * * *' }],
  };
}
```

### TypeScript でファイルをチェックする

`@stayingupwind/adapter` は、このファイルの型 `UpwindConfig` をエクスポートしています。`satisfies UpwindConfig` を付けると、つづりを間違えたキーを入力中にエディターが指摘します。`tsconfig.json` の対象ファイルであれば、`next build` の型チェックでも見つかります。

```ts title="upwind.config.ts"
import type { UpwindConfig } from '@stayingupwind/adapter';

export default {
  crons: [{ path: '/api/nightly', schedule: '0 3 * * *' }],
} satisfies UpwindConfig;
```

`moduleResolution` は `bundler`（Next.js が新しいプロジェクトの `tsconfig.json` に書く値）か `nodenext` にしてください。どちらもパッケージの `exports` にある `types` 条件を読みます。`node16` も読みますが、`"type": "module"` のないプロジェクトではこのインポートが `TS1541` で失敗します。`node10`（`node`）では、インポートが `TS2307` で失敗します。その場合は、型を付けずに通常のオブジェクトをエクスポートしてください。

### `upwind.jsonc` と `upwind.json`

`upwind.jsonc` は `//` と `/* */` のコメント、末尾のカンマに対応します。`upwind.json` には厳密な JSON を使います。パースに失敗すると `@stayingupwind/adapter: upwind.jsonc: CommaExpected at offset 57` のように位置を示してビルドが失敗します。

```jsonc title="upwind.jsonc"
{
  // 毎日 03:00（UTC）にクリーンアップ
  "crons": [{ "path": "/api/nightly", "schedule": "0 3 * * *" }],
}
```

## エラーの表示

アダプターは `next build` でコンパイルが終わり、`.arkor/` を書き出す前にファイルを読みます。読み込めない設定や適用できない設定があると、ファイル名を示して **ビルドが失敗します。** 実行できないスケジュールもここで検出するため、デプロイしたのにジョブが一度も動かず、気づかないままになるのを防げます。

```text nocopy
@stayingupwind/adapter: upwind.jsonc: crons.0.schedule: invalid cron expression "0 3 * *": expected 5 fields, found 4
```

- 先頭には必ず `@stayingupwind/adapter: <file>: ` が付きます。
- 問題ごとにファイル内の位置をドット区切りのパス（`crons.0.schedule`、`deploy.name`）で示します。複数ある場合は `; ` でつなぎます。
- **未知のトップレベルキーは無視します。** Vercel 固有の設定が多数入った `vercel.json` や、新しいバージョン向けのファイルでもビルドは失敗しません。そのためトップレベルキーのスペルを間違えても警告はなく、設定は使われません。
- **`functions.split` と `deploy` の中に未知のキーがあるとビルドは失敗します。** `deploy.cspNonce`、`deploy.bindings` の各項目、`{ path, expect }` 形式のチェックの中も同じです。 これらの設定がスペルミスで適用されないままになるのを防ぐためです。

## 設定キー

| キー                                            | 読み込む処理                      | `vercel.json` からの読み込み |
| ----------------------------------------------- | --------------------------------- | ---------------------------- |
| [`crons`](#crons)                               | ビルド                            | あり                         |
| [`deploy`](#deploy)                             | `upwind deploy`、`upwind preview` | なし                         |
| [`functions.split`](#functionssplit)            | ビルド                            | なし                         |
| [`rootRewriteHint`](#rootrewritehint)           | ビルド                            | なし                         |
| [`documentRewriteHint`](#documentrewritehint)   | ビルド                            | なし                         |
| [`documentRewriteHints`](#documentrewritehints) | ビルド                            | なし                         |

### `crons`

cron ジョブを最大 100 件の配列で指定します。実行のたびに `path` に `GET` リクエストを送ります。

| フィールド | 型     | 条件                                                                                                                                                               |
| ---------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `path`     | string | 1〜512 文字の印字可能な ASCII 文字列。空白を含まず、`/` で始まり、`//` では始まらないこと。:badge[次のリリース]{tone="next"} クエリーより前に `\` を含まないこと。 |
| `schedule` | string | UTC で 5 フィールド（分、時、日、月、曜日）。                                                                                                                      |

::::tabs{sync="config-format"}
:::tab[upwind.jsonc]
```jsonc title="upwind.jsonc"
{
  "crons": [
    { "path": "/api/nightly", "schedule": "0 3 * * *" },
    { "path": "/api/reports?kind=weekly", "schedule": "30 6 * * 1" },
  ],
}
```
:::

:::tab[upwind.config.ts]
```ts title="upwind.config.ts"
export default {
  crons: [
    { path: '/api/nightly', schedule: '0 3 * * *' },
    { path: '/api/reports?kind=weekly', schedule: '30 6 * * 1' },
  ],
};
```
:::
::::

スケジュールは [Vercel の cron 形式](https://vercel.com/docs/cron-jobs)に従い、ビルド時に検証されます。

- **数値、`*`、範囲（`1-5`）、間隔（`*/15`、`0-30/10`）、リスト（`1,15`）を使えます。** 曜日は日曜を `0` とし、土曜の `6` までを指定できます。
- **名前や省略形は使えません。** `MON`、`JAN`、`@daily` はエラーになります。
- **日と曜日を同時に指定できません。** どちらか一方は `*` にしてください。
- **同じパスに同じスケジュールを 2 回指定する**と `/api/nightly is scheduled twice on "0 3 * * *"` で失敗します。同じパスに違うスケジュールを指定することはできます。どちらが実行されたかはリクエストの `x-vercel-cron-schedule` ヘッダーでわかります。

ジョブを実行する仕組みは環境によって異なります。`upwind deploy` は Cloudflare Cron Triggers に登録し、`upwind preview --crons` はローカルで実行します。ネイティブ Node.js ターゲットでは指定できず、`upwind dev` では一度も実行されません。`CRON_SECRET` でルートを保護する方法は[定期実行](/docs/storage/scheduled-work)を参照してください。

### `deploy`

`upwind deploy` がプロジェクトを自分の Cloudflare アカウントにデプロイする方法と、`upwind preview` がバインドするリソースを指定します。:badge[次のリリース]{tone="next"} `upwind dev` と `upwind build` は、[ローカルのストアの名前](/docs/storage/overview#two-databases-in-one-project)をここから読みます。すべてのフィールドが省略可能で、未知のフィールドはエラーになります。

| フィールド   | 型             | デフォルト                                | 説明                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------ | -------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`       | string         | `package.json` の名前を規則に合わせて変換 | アカウントで使うプロジェクト名。すべての Worker、名前空間、バケットのプレフィックスです。英小文字、数字、連続しないハイフンの 2〜24 文字で、先頭は英字、末尾は英数字です。                                                                                                                                                                                                                                                                                                  |
| `workersDev` | boolean        | `true`                                    | エッジが `workers.dev` のホスト名で応答するかどうか。                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `hostnames`  | string[]       | `[]`                                      | 自分で設定したルートやカスタムドメインを通じてエッジに到達するほかのホスト名。小文字で 2 ラベル以上、最大 100 件。                                                                                                                                                                                                                                                                                                                                                          |
| `keep`       | 整数 `0`〜`50` | `5`                                       | ロールバックに備えて残すデプロイ数。`--keep` で上書きできます。                                                                                                                                                                                                                                                                                                                                                                                                             |
| `storage`    | object         | `{}`                                      | すべての Function にバインドするストレージ。バインディング名ごとに `"d1"`、`"kv"`、`"r2"` のいずれかを指定します。名前は `[A-Za-z_$][A-Za-z0-9_$]*` に一致する 64 文字以内の文字列です。                                                                                                                                                                                                                                                                                    |
| `secrets`    | string[]       | `[]`                                      | デプロイのたびに環境または `--env-file` から読み、シークレットとしてすべての Function に渡す変数の名前。最大 100 件。                                                                                                                                                                                                                                                                                                                                                       |
| `images`     | boolean        | `false`                                   | `next/image` で Cloudflare Images を使います。                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `checks`     | array          | `["/"]`                                   | 新しいデプロイが公開前に応答しなければならないパス。1〜20 件を、cron のパスと同じ形式か、期待するステータス（`200`〜`499` を 1〜10 個）を添えた `{ path, expect }` で指定します。[チェック](/docs/reference/configuration#checks)を参照してください。                                                                                                                                                                                                                       |
| `cspNonce`   | object         | なし                                      | エッジが HTML ドキュメントごとに発行する nonce。`mode` は `"enforce"`（デフォルト）または `"report-only"`。`strictDynamic` は真偽値で、デフォルトは `false`。                                                                                                                                                                                                                                                                                                               |
| `logs`       | boolean        | `false`                                   | Function の Cloudflare Workers Logs を有効にします。                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `bindings`   | object         | `{}`                                      | アカウントにすでにあるリソースを、バインディング名ごとにすべての Function にバインドします。対象は Hyperdrive の設定、別の Worker、別の Worker が所有する Durable Object 名前空間、Secrets Store のシークレット、Images です。:badge[次のリリース]{tone="next"} [今ある KV 名前空間、R2 バケット、D1 データベース](/docs/deploy/cloudflare#stores-you-already-have)も指定できます。最大 64 件。[バインディング](/docs/reference/configuration#bindings)を参照してください。 |

::::tabs{sync="config-format"}
:::tab[upwind.jsonc]
```jsonc title="upwind.jsonc"
{
  "deploy": {
    "name": "shop",
    "hostnames": ["shop.example.com"],
    "storage": { "UPWIND_D1": "d1", "UPWIND_KV": "kv", "UPWIND_R2": "r2" },
    "secrets": ["AUTH_SECRET", "CRON_SECRET"],
    "checks": ["/", "/api/health"],
    "keep": 5,
    "logs": true,
    "cspNonce": { "mode": "report-only" },
  },
}
```
:::

:::tab[upwind.config.ts]
```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    hostnames: ['shop.example.com'],
    storage: { UPWIND_D1: 'd1', UPWIND_KV: 'kv', UPWIND_R2: 'r2' },
    secrets: ['AUTH_SECRET', 'CRON_SECRET'],
    checks: ['/', '/api/health'],
    keep: 5,
    logs: true,
    cspNonce: { mode: 'report-only' },
  },
};
```
:::
::::

- **`name` のデフォルト値**はパッケージ名からスコープを除き、小文字にし、英数字以外の連続した文字を 1 つのハイフンに置き換え、最初の英字から 24 文字までを取り、末尾のハイフンを除いたものです。`@acme/Shop_Web` は `shop-web` になります。スコープを除くので、`@acme/web` と `@other/web` は同じ名前になります。名前が重なるパッケージには、それぞれ `name` を設定してください（[プロジェクト名](/docs/reference/configuration#the-project-name)）。有効な名前にならなければ ``the project's package name cannot be a name on a Cloudflare account; set `deploy.name` in upwind.jsonc — 2 to 24 lowercase letters, digits and single hyphens, from a letter`` でデプロイが止まります。
- **ストレージは名前で明示します。** `storage` に列挙したバインディングはアカウント上に作成され、すべての Function にバインドされます。コードで参照していても、ここにないものは作成されません。
- **`upwind deploy` はプロジェクト自身のアダプターを通してファイルを読みます。** アダプターと `upwind` のバージョンが異なると `@stayingupwind/adapter 0.8.1 is installed in <dir>, and this is upwind 0.9.0 — install the same version of both` と表示されます。

各設定の詳細は [Cloudflare へのデプロイ](/docs/deploy/cloudflare)、`secrets` については[環境変数](/docs/develop/environment-variables#secrets-on-cloudflare)を参照してください。

### `functions.split`

アプリのルートをいつ、どのサイズで複数の Function に分割するかを指定します。**ほとんどのプロジェクトでは省略します。** `upwind deploy` は、1 つの Function に収まらないアプリを指定なしで分割します :badge[次のリリース]{tone="next"}。起動の速い小さな Function にしたいときや、分割を無効にしたいときに指定します。分割の仕組みは[大規模なアプリ](/docs/develop/large-apps)で説明します。

| 値                                 | 動作                                                                                                                                           |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 指定なし                           | 1 つの Function に収まらないアプリだけを分割します。                                                                                           |
| `false`                            | 分割しません。サイズにかかわらず、すべてのルートを 1 つの Function にまとめます。                                                              |
| `true`                             | アプリが合計 40 MiB、またはコード 20 MiB を超えた時点で分割します。                                                                            |
| `{ "maxMiB": n, "maxCodeMiB": n }` | 同じ動作を独自のサイズで行います。MiB 単位の正の数で指定します。両フィールドとも省略できます。ほかのフィールドを指定するとビルドが失敗します。 |

0.10.0 までの `upwind deploy` は、この設定にかかわらずサイズによる分割を行いません。独自のアダプター設定でビルドするホストでは、[ホストがサイズを決め](/docs/develop/large-apps#splitting-on-another-host)、プロジェクト側ではそれより小さくすることだけができます。ただし、ホストが `upwind deploy` と同じ方法（`projects: 'over-limit'`）で分割する場合は、上の表の 40 と 20 をホストのサイズに置き換えたとおりに動作します :badge[次のリリース]{tone="next"}。

::::tabs{sync="config-format"}
:::tab[upwind.jsonc]
```jsonc title="upwind.jsonc"
{
  "functions": {
    "split": { "maxMiB": 24, "maxCodeMiB": 16 },
  },
}
```
:::

:::tab[upwind.config.ts]
```ts title="upwind.config.ts"
export default {
  functions: {
    split: { maxMiB: 24, maxCodeMiB: 16 },
  },
};
```
:::
::::

`vercel.json` の `functions` は Vercel のファイルごとの設定（メモリー、実行時間、リージョン）で意味が異なるため、Upwind は読みません。

### `rootRewriteHint`

ミドルウェアや `proxy.ts` が `/` を部分的にプリレンダリングした特定のページにリライトすることが多い場合、そのページを指定します。エッジはミドルウェアの終了を待たずに、実行中からそのページのプリレンダリング済みドキュメントを読み始めます。リダイレクトやほかのページへのリライトも含め、すべてのレスポンスは引き続きミドルウェアが決定します。

- **ルート以外の具体的なパス名を 1 つ**、`/welcome` のように 1,024 文字以内で指定します。`/` は指定できず、`//`、`?`、`#`、`[`、`]`、`*`、`:` も使えません。
- **公開ページと完全に一致する必要があります。** `basePath` や末尾のスラッシュも含めます。動的ルートから生成した具体的なページも指定できます。
- **そのパスにレンダリングを再開できるページがビルドされていなければ、デプロイ時にヒントを除外します。** バンドルには記録されますが、公開時に除かれます。

::::tabs{sync="config-format"}
:::tab[upwind.jsonc]
```jsonc title="upwind.jsonc"
{
  "rootRewriteHint": "/welcome",
}
```
:::

:::tab[upwind.config.ts]
```ts title="upwind.config.ts"
export default {
  rootRewriteHint: '/welcome',
};
```
:::
::::

値が不正な場合は `expected a concrete non-root pathname such as /welcome` で失敗します。

### `documentRewriteHint`

ミドルウェアが `/guides/*` から `/en/guides/*` など、複数のページをまとめてリライトすることが多い場合に、両方のプレフィックスを指定します。ブラウザーで `/guides/setup` を開くと、ミドルウェアの実行中から `/en/guides/setup` の生成済みドキュメントを読み始められます。

- **ルート以外の異なる具体的なパスプレフィックスを 2 つ**、`fromPrefix` と `toPrefix` に指定します。末尾のスラッシュを除き、リクエスト URL と同じ表記にします。
- **セグメント単位で照合し**、残りのパスはそのまま維持します。
- **匿名の HTML `GET` によるページ遷移だけが対象です。** エッジはプリフェッチと、Cookie、`authorization` ヘッダー、ホスト定義の認証情報ヘッダーのいずれかを含むリクエストを除外します。
- **リライト先はビルドに含まれる、レンダリングを再開できる具体的なページである必要があります。**

::::tabs{sync="config-format"}
:::tab[upwind.jsonc]
```jsonc title="upwind.jsonc"
{
  "documentRewriteHint": { "fromPrefix": "/guides", "toPrefix": "/en/guides" },
}
```
:::

:::tab[upwind.config.ts]
```ts title="upwind.config.ts"
export default {
  documentRewriteHint: { fromPrefix: '/guides', toPrefix: '/en/guides' },
};
```
:::
::::

不正な値のエラーは `expected a concrete non-root path prefix without a trailing slash` または `expected distinct path prefixes` です。

### `documentRewriteHints`

対象のページのまとまりが複数ある場合は、`documentRewriteHint` の代わりに `documentRewriteHints` を使います。1〜16 組を指定でき、各組には上記と同じ規則が適用されます。`fromPrefix` は組ごとに異なる値にします。

- **試すのは一致する最も長いプレフィックスだけです。** 1 回のリクエストで先読みするドキュメントは最大 1 つです。下の例では `/guides/api/auth` を `/reference/auth` とみなします。リライト先に該当するページがビルドにない組は使われません。
- **指定できるのはどちらか一方のキーだけです。** 両方を指定すると `choose either documentRewriteHint or documentRewriteHints`、`fromPrefix` が重複すると `expected distinct source prefixes` で失敗します。

::::tabs{sync="config-format"}
:::tab[upwind.jsonc]
```jsonc title="upwind.jsonc"
{
  "documentRewriteHints": [
    { "fromPrefix": "/guides", "toPrefix": "/en/guides" },
    { "fromPrefix": "/guides/api", "toPrefix": "/reference" },
  ],
}
```
:::

:::tab[upwind.config.ts]
```ts title="upwind.config.ts"
export default {
  documentRewriteHints: [
    { fromPrefix: '/guides', toPrefix: '/en/guides' },
    { fromPrefix: '/guides/api', toPrefix: '/reference' },
  ],
};
```
:::
::::

## ネイティブ Node.js ターゲットで使えないキー

`upwind build --target=node` がビルドする Node.js サーバーには、ホストのスケジューラー、ルートゲート、Cloudflare ストレージのバインディング、エッジがありません。設定で `crons`、ルートゲート、`deploy.storage`、`deploy.cspNonce` を宣言すると、`@stayingupwind/adapter: native Node deployments do not provide host cron jobs, route gates, Cloudflare storage bindings, or edge CSP nonces` でビルドが失敗します。`deploy.bindings` でも `native Node deployments do not provide the Cloudflare resources named in deploy.bindings (<names>)` で失敗します。[Node.js へのデプロイ](/docs/deploy/node)を参照してください。

## 自作ツールからファイルを読む

`@stayingupwind/adapter/project-config` はアダプター自身が使う読み込み関数を型宣言付きでエクスポートします。

```ts title="scripts/show-config.ts"
import {
  findProjectConfigFile,
  readProjectConfigFile,
} from '@stayingupwind/adapter/project-config';

const name = await findProjectConfigFile(process.cwd()); // 'upwind.jsonc' または undefined
const { file, value } = await readProjectConfigFile(process.cwd());
console.log(file, value); // value は unknown なので自分で検証する
```

- どちらも同じ順でファイルを探します。`vercel.json` よりも先に探すホスト独自のファイル名も追加できます。
- `findProjectConfigFile` はファイルを実行せずに名前を返します。
- `readProjectConfigFile` は `{ file, value }` を返します。`value` は未検証です。ファイルがない場合は `{ file: undefined, value: {} }` を返します。
- `upwind.config.ts` の読み込みではプロジェクトのコードが実行されます。ビルド時と同様に環境を隔離し、実行時間を制限してください。

## トラブルシューティング

:::details[キーが効かない]
どのファイルが読まれるか確認してください。`upwind.config.ts`、`upwind.jsonc`、`upwind.json`、`vercel.json` の順に最初に見つかったものだけが使われ、残りは無視されます。未知のトップレベルキーも無視されるので、スペルも確認してください。
:::

:::details[`expected a default export`]
`upwind.config.ts` ではオブジェクトまたは関数を `export default` する必要があります。名前付きエクスポートだけでは読み込まれません。
:::

:::details[`TS2307: Cannot find module '@stayingupwind/adapter'`]
パッケージをインストール済みなら、`moduleResolution` が、パッケージの `exports` を読まない `node10` になっています。`bundler` に変えるか、型を付けずに通常のオブジェクトをエクスポートしてください（[TypeScript でファイルをチェックする](#check-the-file-with-typescript)）。
:::

:::details[Node.js が `upwind.config.ts` の構文を受け付けない]
ファイルを実行する Node.js の型除去機能は、消去できる TypeScript 構文だけに対応します。`enum` はオブジェクトとユニオン型に、コンストラクターのパラメータープロパティーは通常のフィールドに置き換えてください。
:::

## 関連ページ

::::cards
:::card{title="設定リファレンス" href="/docs/reference/configuration"}
すべてのフィールド、型、デフォルト値、制限を一覧にまとめました。
:::

:::card{title="定期実行" href="/docs/storage/scheduled-work"}
cron 用のルートを作成し、`CRON_SECRET` で保護します。
:::

:::card{title="大規模なアプリ" href="/docs/develop/large-apps"}
どのような場合に、どうやってルートを複数の Function に分けるかを説明します。
:::

:::card{title="Cloudflare へのデプロイ" href="/docs/deploy/cloudflare"}
`deploy` の設定が自分のアカウントにどう反映されるかを説明します。
:::
::::
