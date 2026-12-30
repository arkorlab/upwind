---
title: 設定リファレンス
description: '`next.config` と同じ場所で Upwind が読み込むファイル、指定できる全キーの型、デフォルト値、制限、検証時のエラーをまとめます。'
sidebar: 設定
---

Upwind が必要とする情報のほとんどは Next.js のビルドから得られます。ただし、cron のスケジュール、複数の Function へのルートの振り分け、エッジへのヒント、`upwind deploy` による Cloudflare アカウントの設定方法は、Next.js Adapter API では指定できません。これらは `next.config` と同じ場所に置く独自の設定ファイルで宣言します。ここでは各ファイルの仕様を網羅します。目的別の手順は[設定](/docs/develop/configuration)を参照してください。

## 読み込まれるファイル

プロジェクトディレクトリー直下から、次の 4 つの名前を順に探します。**最初に見つかったファイルだけで設定が決まります。** 複数のファイルで意図せず同じキーを使っていても優先順位を決めずに済むように、ファイルはマージしません。

| 順位 | ファイル           | 形式                                                         | 読み取る項目     |
| ---- | ------------------ | ------------------------------------------------------------ | ---------------- |
| 1    | `upwind.config.ts` | Node.js が評価する TypeScript。値の計算も可能                | 全キー           |
| 2    | `upwind.jsonc`     | コメントと末尾のカンマを許可する JSON                        | 全キー           |
| 3    | `upwind.json`      | 厳密な JSON                                                  | 全キー           |
| —    | ホスト独自の名前   | ホストが `createAdapter` に `hostConfigFiles` として渡すもの | 全キー           |
| 4    | `vercel.json`      | 厳密な JSON                                                  | **`crons` のみ** |

`vercel.json` からは `crons` だけを読み取ります。その他の項目は Vercel のデプロイ設定なので、意味の異なる `functions` も含めて無視します。`upwind.json` と `vercel.json` が両方ある場合は `upwind.json` だけを使用します。そのファイルに `crons` キーがなく、`vercel.json` に cron ジョブがある場合、ビルドはそれらがデプロイに含まれないことを警告します。ジョブをコピーするか、実行しない場合は `crons: []` と書いてください。

ファイルがなければ設定は空です。cron ジョブやヒントはなく、以下のデフォルト値が適用されます。

### upwind.config.ts

```ts title="upwind.config.ts"
export default {
  crons: [{ path: '/api/nightly', schedule: '0 3 * * *' }],
};
```

- **Node.js が型を取り除いて評価します。** 型、`interface`、`import type`、`satisfies` など、取り除ける TypeScript 構文だけが使えます。enum、namespace、パラメータープロパティーは使えません。ビルド工程はありません。
- **デフォルトエクスポートが必要です。** ない場合は `expected a default export` というエラーでビルドが失敗します。
- **デフォルトエクスポートには関数も使えます。** 引数を取らずに設定を返す同期関数または `async` 関数を指定できます。例外を投げるとこのファイル名を含むエラーでビルドが失敗します。
- **プロジェクトのコードを実行します。** `upwind deploy` は Cloudflare の認証情報を環境から削除した後にだけ評価します。

```ts title="upwind.config.ts"
export default async () => ({
  crons: process.env.NIGHTLY === '0' ? [] : [{ path: '/api/nightly', schedule: '0 3 * * *' }],
});
```

### ファイルの型チェック

`@stayingupwind/adapter` は `UpwindConfig`（以下のスキーマの入力形式）と `DeployConfig`（`deploy` ブロック）の型を宣言しています。`import type { UpwindConfig } from '@stayingupwind/adapter'` と書き、エクスポートするオブジェクトの後ろに `satisfies UpwindConfig` を付けてください。例と必要な `moduleResolution` は [TypeScript でファイルをチェックする](/docs/develop/configuration#check-the-file-with-typescript)にあります。

上の例のように通常のオブジェクトをエクスポートするか、`upwind.jsonc` を使ってください。どちらでもビルドが読み取る全キーを検証し、誤りは[検証エラー](#validation-errors)に示すとおり、デプロイに進む前にビルド時点で検出されます。

### upwind.jsonc と upwind.json

```jsonc title="upwind.jsonc"
{
  // 毎日 03:00（UTC）に実行。
  "crons": [{ "path": "/api/nightly", "schedule": "0 3 * * *" }],
}
```

`upwind.jsonc` ではコメントと末尾のカンマが使えます。解析エラーは `<error code> at offset <n>` の形式で報告されます（例 `@stayingupwind/adapter: upwind.jsonc: CommaExpected at offset 42`）。`upwind.json` は `JSON.parse` で解析するため、コメントがあるとエラーになります。

## 検証エラー

ファイルを解析できない場合や、キーの値の形式が違う場合、実行できないスケジュールを指定した場合は、**ビルドが失敗**し、エラーにファイル名が表示されます。これにより、cron ジョブが一度も実行されないまま、何の通知もなくデプロイされることを防ぎます。エラーの形式は次のとおりです。

```console nocopy
@stayingupwind/adapter: <file>: <key path>: <message>; <key path>: <message>
```

表示例です。

```console nocopy
@stayingupwind/adapter: upwind.json: crons.0.path: expected a path beginning with "/"
@stayingupwind/adapter: upwind.config.ts: crons.1.schedule: invalid cron expression "0 3 * * MON": day of week: "MON" is not a number
@stayingupwind/adapter: upwind.json: crons.1: /api/nightly is scheduled twice on "0 3 * * *"
```

**以下にないキーは無視されます。** Vercel の設定を含む `vercel.json` が 2 通りの意味で解釈されることはありません。

## トップレベルのキー

| キー                   | 型                                                    | デフォルト | 制限                                                                                              |
| ---------------------- | ----------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------- |
| `crons`                | `{ path: string; schedule: string }[]`                | `[]`       | 最大 100 ジョブ。[`crons`](#crons) を参照                                                         |
| `deploy`               | object                                                | なし       | [`deploy`](#deploy) を参照                                                                        |
| `functions.split`      | `boolean \| { maxMiB?: number; maxCodeMiB?: number }` | 自動       | [`functions.split`](#functionssplit) を参照                                                       |
| `plugins`              | `readonly UpwindPlugin[]`                             | `[]`       | :badge[次のリリース]{tone="next"} [`plugins`](#plugins) を参照                                    |
| `rootRewriteHint`      | `string`                                              | なし       | [`rootRewriteHint`](#rootrewritehint) を参照                                                      |
| `documentRewriteHint`  | `{ fromPrefix: string; toPrefix: string }`            | なし       | [`documentRewriteHint`](#documentrewritehint) を参照                                              |
| `documentRewriteHints` | `{ fromPrefix: string; toPrefix: string }[]`          | なし       | `documentRewriteHint` の代わりに 1〜16 組。[`documentRewriteHints`](#documentrewritehints) を参照 |

`vercel.json` から読み取るのは `crons` だけです。

## plugins :badge[次のリリース]{tone="next"}

新しいアプリでは、`create-upwind` が `phinbel` を開発依存関係に追加し、`upwind.config.ts` に登録します。ほかの `UpwindPlugin` も同じ配列に追加できます。

```ts title="upwind.config.ts"
import type { UpwindConfig } from '@stayingupwind/adapter';
import { phinbel } from 'phinbel/upwind';

export default {
  plugins: [phinbel()],
} satisfies UpwindConfig;
```

ここで登録した [`modifyConfig` フック](/docs/reference/adapter#plugins)は、Next.js の `phase-production-build` で、コンパイル前に配列の順に呼び出されます。Next.js は複数のビルドプロセスで設定を読み込むことがあり、`next typegen` でもこのフェーズを使います。読み込みのたびに実行できるようにフックを書いてください。フックはデプロイ先の Function には含まれません。

Phinbel は npm パッケージの実装のうち Cloudflare Workers で動作するものを選びます。無効にするには、`plugins` から `phinbel()` を取り除き、インポート文も削除します。

## crons

デプロイの cron ジョブです。各ジョブは、指定したスケジュールでアプリのパスへ HTTP `GET` リクエストを送ります。Vercel の cron ジョブと同じ書式なので、既存の `vercel.json` をそのまま使えます。配信方法は[スケジュール実行](/docs/storage/scheduled-work)を参照してください。

| 項目       | 型     | 制限                                                                                                                                                     |
| ---------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`     | string | 1〜512 文字。`/` で始まり、以降は印字可能な ASCII 文字（`!`〜`~`、スペース不可）のみ。`//` から始めることは不可。クエリーより前に `\` を含めることも不可 |
| `schedule` | string | スペースで区切った 5 フィールド。UTC で指定。詳細は後述                                                                                                  |

| 規則違反                             | エラーメッセージ                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------ |
| パスが `/` で始まらない              | `expected a path beginning with "/"`                                           |
| パスが `//` で始まる                 | `expected a path, not a protocol-relative URL`                                 |
| パスのクエリーより前に `\` がある    | `expected no "\" in the path, which a URL reads as "/"`                        |
| 同じパスとスケジュールを重複して指定 | `<path> is scheduled twice on "<schedule>"`（2 件目の `crons.<index>` で発生） |
| 100 ジョブを超える                   | `Too big: expected array to have <=100 items`（`crons` で発生）                |

### スケジュールの書式

```text nocopy
┌──────── 分     0–59
│ ┌────── 時     0–23
│ │ ┌──── 日     1–31
│ │ │ ┌── 月     1–12
│ │ │ │ ┌ 曜日   0–6（日曜日は 0）
* * * * *
```

- 各フィールドに項をカンマ区切りで並べます。項には `*`、数値 `a`、範囲 `a-b`、間隔 `*/n` または `a-b/n` を指定できます。
- 名前（`MON`、`JAN`）、`@daily` 形式のマクロ、`?`、`L`、`#` は使えません。
- **日付と曜日は同時に指定できません。** どちらかを `*` にしてください。
- スケジュールは UTC で指定します。

エラーの形式は `invalid cron expression "<schedule>": <detail>` です。詳細には次のいずれかが入ります。

- `expected 5 fields, found N`
- `expected printable ASCII with spaces between the fields`
- `<field>: "x" is not a term`
- `<field>: "x" is not a value or a range`
- `<field>: "x" is not a number`
- `<field>: "x" is not a step`
- `<field>: the range a-b ends before it begins`
- `<field>: a-b is outside min-max`
- `day of month and day of week cannot both name days; one of them must be "*"`

:::note
`upwind deploy` はスケジュールを Cloudflare Cron Triggers に変換します。Cloudflare の曜日番号は日曜日が 1 ですが、設定には Vercel と同じく日曜日を 0 として記述してください。Upwind が変換します。
:::

## deploy

[`upwind deploy`](/docs/reference/cli) が Cloudflare 上でプロジェクトを設定する方法を指定します。`upwind preview` もストレージ、シークレット、ホスト名、チェックの設定を読み込みます。プレビューでは KV、R2、D1 に空のローカルストレージを使います。トップレベルと異なり、`deploy` 内に未知のキーがあるとエラーになります。

| キー         | 型                                                               | デフォルト                        | 制限                                                                                                             | 説明                                                                                                                 |
| ------------ | ---------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `name`       | string                                                           | `package.json` の `name` から取得 | 2〜24 文字。英小文字、数字、連続しないハイフンのみ。英字で始まり、末尾のハイフンは不可                           | アカウント上のプロジェクト名。すべての Worker、名前空間、バケットの名前のもとになる                                  |
| `workersDev` | boolean                                                          | `true`                            | —                                                                                                                | エッジが自身の `workers.dev` 名で応答するかどうか                                                                    |
| `hostnames`  | string[]                                                         | `[]`                              | 小文字のホスト名を最大 100 件。各ホスト名には 2 つ以上のラベルが必要                                             | ルートやカスタムドメイン経由でエッジに転送する追加のホスト名。関連付けは自分で行う                                   |
| `keep`       | 整数                                                             | `5`                               | `0`–`50`                                                                                                         | 稼働中のものより前のデプロイをロールバック用にいくつ残すか。`--keep` で上書き可能                                    |
| `storage`    | `Record<string, 'd1' \| 'kv' \| 'r2'>`                           | `{}`                              | バインディング名は `^[A-Za-z_$][\w$]{0,63}$` に一致                                                              | すべての Function にバインドするストレージをバインディング名ごとに指定                                               |
| `secrets`    | string[]                                                         | `[]`                              | 名前は最大 100 件。各名前は `^[A-Za-z_]\w{0,127}$` に一致                                                        | デプロイ環境から読み取り、すべての Function にシークレットとして渡す変数                                             |
| `images`     | boolean                                                          | `false`                           | —                                                                                                                | `next/image` が Cloudflare Images を使うかどうか                                                                     |
| `checks`     | `(string \| { path: string; expect: number[] })[]`               | `['/']`                           | 1〜20 個のパス。各パスに cron の `path` と同じ規則を適用。`expect` には `200`〜`499` のステータスを 1〜10 個指定 | 新しいデプロイに切り替える前にリクエストするパス。[チェック](#checks)を参照                                          |
| `cspNonce`   | `{ mode?: 'enforce' \| 'report-only'; strictDynamic?: boolean }` | オフ                              | 未定義のキーを許可しないオブジェクト                                                                             | 指定するとエッジがドキュメントごとに CSP nonce を生成。`mode` のデフォルトは `'enforce'`、`strictDynamic` は `false` |
| `logs`       | boolean                                                          | `false`                           | —                                                                                                                | Cloudflare が Function のログを保存するかどうか                                                                      |
| `bindings`   | `Record<string, Binding>`                                        | `{}`                              | 最大 64 件。バインディング名は `^[A-Za-z_$][\w$]{0,63}$` に一致                                                  | アカウントにすでにあるリソースを、すべての Function にバインド。[バインディング](#bindings)を参照                    |

### プロジェクト名

`deploy.name` がない場合はパッケージ名を使います。スコープを取り除いて小文字にし、英数字以外の文字が連続する箇所はそれぞれハイフン 1 つに置き換え、最初の英字から 24 文字までを切り出します。`@acme/Shop_Front` は `shop-front` になります。それでも有効な名前にならない場合はデプロイを停止します。

```console nocopy
the project's package name cannot be a name on a Cloudflare account; set `deploy.name` in upwind.config.ts — 2 to 24 lowercase letters, digits and single hyphens, from a letter
```

パッケージ名からスコープを取り除くと、`@acme/web` も `@other/web` もプロジェクト名は `web` になります。0.10.0 以降はデプロイのたびに、スコープを含むパッケージ名をアカウントに記録します。記録された名前が現在のパッケージ名と異なり、`deploy.name` が未設定の場合、`upwind deploy`、`rollback`、`destroy` は何も変更せずに停止します。

```console nocopy
the project web was last deployed by the package @acme/web, and this is the package @other/web, whose name comes to the same project name; set deploy.name in upwind.config.ts: to another name, to make this package a project of its own, or to 'web', to go on with that project, as after renaming its package
```

`deploy.name` を設定すると、対象のプロジェクトを明示できます。最後にデプロイしたのが別のパッケージなら、実行計画にその名前を表示します。Upwind 0.9.0 以前はパッケージ名の記録も確認もしていませんでした。プロジェクト名がほかのパッケージと重なる可能性がある場合は、アップグレード後の最初のデプロイ前に `deploy.name` を設定してください。

### シークレット

`secrets` に挙げたすべての名前に、デプロイ環境（優先）か `--env-file` のどちらかで値を設定する必要があります。どちらにも値がない名前があるとデプロイは停止します。

```console nocopy
deploy.secrets names STRIPE_KEY, which neither the environment nor an --env-file sets; a Function deployed without it would fail on the first request that read it
```

次のいずれかに該当するシークレットは拒否されます。

- Cloudflare の認証情報（`CLOUDFLARE_` で始まる名前、または `CF_ACCOUNT_ID`、`CF_API_KEY`、`CF_API_TOKEN`、`CF_EMAIL`、`CF_PAGES_UPLOAD_JWT`、`TUNNEL_MANAGEMENT_TOKEN`、`TUNNEL_TOKEN`、`WRANGLER_BASIN_SQL_AUTH_TOKEN`、`WRANGLER_CF_AUTHORIZATION_TOKEN` のいずれか）
- デプロイ自身がバインドする名前（`ARKOR_CACHE`、`ARKOR_CACHE_READ`、`ARKOR_CACHE_GATEWAY_URL`、`ARKOR_CACHE_READ_GATEWAY_URL`、`ARKOR_CACHE_TOKEN`、`ARKOR_RUNTIME`、`ARKOR_PREFETCH`、`ARKOR_RESOURCE_CHANGES`、`ARKOR_RESOURCES`、`NEXT_DEPLOYMENT_ID`、`NEXT_PRIVATE_RESPONSE_CACHE_TTL`、または自分で指定した `storage` か `bindings` のバインディング名）
- 有効な Worker 変数名（`^[A-Za-z_]\w{0,127}$`）ではない
- 値が 5120 バイトを超える

### バインディング

`bindings` の各項目は、アカウントにすでにあるリソースを参照します。デプロイはそのリソースをすべての Function にバインドしますが、作成、変更、削除は一切行いません。種類ごとに、Cloudflare の Workers API がその種類で受け付ける識別子だけを指定でき、それ以外のキーはエラーになります。そのため、Wrangler の設定項目をそのまま渡すことはできません。

| `type`                 | フィールド                                                                          |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `kv`                   | `id`: 小文字の 16 進数 32 桁                                                        |
| `r2`                   | `bucket`: バケット名、`jurisdiction`: `eu` など、バケットを作った管轄区域（省略可） |
| `d1`                   | `id`: 小文字の UUID                                                                 |
| `hyperdrive`           | `id`: 小文字の 16 進数 32 桁                                                        |
| `service`              | `service`: Worker 名、`entrypoint`: エクスポート名（省略可）                        |
| `durable-object`       | `className`: 別の Worker がエクスポートするクラス、`scriptName`: その Worker の名前 |
| `secrets-store-secret` | `storeId`: 小文字の 16 進数 32 桁、`secretName`: 英字、数字、`_`、`-`               |
| `images`               | なし                                                                                |

デプロイが確認する内容、必要な権限、まだ対応していないものは [Cloudflare へのデプロイ](/docs/deploy/cloudflare#resources-already-on-your-account)で説明しています。

### チェック

チェックはパスで指定します。`upwind preview --check`、`upwind deploy`、`upwind rollback` は、どれもリダイレクトをたどらずに各パスへ 1 回リクエストし、同じ基準で判定します。応答がない、エッジがデプロイなしと応答する、ステータスが 5xx である、のいずれかに当てはまるとチェックは失敗します。3xx と 4xx のステータスはすべて合格なので、文字列で書いたチェックでは 404 を返すパスも合格になります。

ステータスも確認するには、パスが返すべきステータスを指定して `{ path, expect }` と書きます。この場合はほかのステータスでもチェックが失敗し、デプロイは期待したステータスと実際のステータスを表示します。意図して返すリダイレクトや、サインインしていない訪問者に返すべき 401 の確認に使えます。5xx のステータス、デプロイなしという応答、応答なしは、`expect` の内容にかかわらず失敗します。`expect` に指定できるのは `200`〜`499` のステータスだけです。

```ts title="upwind.config.ts"
export default {
  deploy: {
    checks: [
      '/',
      { path: '/checkout', expect: [200] },
      { path: '/account', expect: [307] },
      { path: '/api/private', expect: [401] },
    ],
  },
};
```

```console nocopy
/checkout was answered with 404, and deploy.checks expects 200
```

### 設定の全体例

```ts title="upwind.config.ts"
export default {
  crons: [
    { path: '/api/nightly', schedule: '0 3 * * *' },
    { path: '/api/digest', schedule: '0 8 * * 1' },
  ],
  deploy: {
    name: 'shop',
    hostnames: ['shop.example.com'],
    keep: 10,
    storage: { DB: 'd1', SESSIONS: 'kv', UPLOADS: 'r2' },
    secrets: ['CRON_SECRET', 'AUTH_SECRET', 'STRIPE_KEY'],
    checks: ['/', '/products'],
    cspNonce: { mode: 'report-only' },
    logs: true,
  },
};
```

## functions.split

大規模なアプリのルートを複数のアプリ用 Function に分けるかどうかと、そのサイズを制御します。[大規模なアプリ](/docs/develop/large-apps)を参照してください。

| 値                         | `upwind deploy` と `upwind build` の場合 :badge[次のリリース]{tone="next"}                                                                           | 独自の `createAdapter({ functions: { split } })` を使うホストの場合                            |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 省略                       | 大きなプリレンダリング済みページを除外しても上限に収まらないアプリだけを分割。上限は 64 MiB で、`UPWIND_FUNCTION_LIMIT_BYTES` でそれより小さくできる | ホストが決定。ホストが `projects: 'opted-in'` を指定している場合、このプロジェクトは分割しない |
| `false`                    | 分割しない。Rust と Go のルートもメインのアプリ用 Function に残す                                                                                    | 同じ                                                                                           |
| `true`                     | 合計 40 MiB またはコード 20 MiB を超えたら分割                                                                                                       | ホストの上限で分割。ホストが `projects: 'opted-in'` を使う場合に必要                           |
| `{ maxMiB?, maxCodeMiB? }` | 独自のサイズを超えたら分割。省略した項目は 40 または 20 で、`maxMiB` が上限を超えることはない                                                        | プロジェクトとホストのうち小さい方の上限で分割                                                 |

| 項目         | 型     | 制限           | 説明                                                                     |
| ------------ | ------ | -------------- | ------------------------------------------------------------------------ |
| `maxMiB`     | number | 0 より大きい値 | Function の最大サイズ（MiB）                                             |
| `maxCodeMiB` | number | 0 より大きい値 | Function に含めるコード（起動時にコンパイルする部分）の最大サイズ（MiB） |

このオブジェクトでは他のキーはエラーになります。`vercel.json` から `functions.split` を読み取ることはありません。ホストが分割の上限を設定していないのに分割を指定すると、`@stayingupwind/adapter: upwind.json asks for functions.split, but this host has no size-based split budgets` という警告が出ます。0.10.0 までの `upwind build` と `upwind deploy` はこれに当たります。

ホストが `projects: 'over-limit'` を指定している場合は、どの値も表の `upwind deploy` と同じ動作になります。ただし、40 と 20 の代わりにホストのサイズを使います :badge[次のリリース]{tone="next"}。

```json title="upwind.json"
{ "functions": { "split": { "maxCodeMiB": 8 } } }
```

## rootRewriteHint

ミドルウェアが通常 `/` を部分的にプリレンダリングしたページに書き換えるアプリ向けです。対象ページを指定すると、ミドルウェアの実行中にエッジがそのページの準備を始められます。リダイレクトやほかのページへの書き換えを含め、各レスポンスは引き続きミドルウェアが決定します。

| 型     | 制限                                                                                                                                                                      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| string | 最大 1024 文字。ルート以外の具体的なパス名を、ベースパスや末尾のスラッシュも含めて公開時と同じ形で指定。エラーは `expected a concrete non-root pathname such as /welcome` |

動的ルートから生成した個別のページも対象です。ビルド結果の指定パスにレンダリングを再開できるページがなければ、デプロイにヒントは含まれません。

```json title="upwind.json"
{ "rootRewriteHint": "/welcome" }
```

## documentRewriteHint

たとえば `/guides/*` から `/en/guides/*` への書き換えのように、ミドルウェアが通常、複数のページをまとめて書き換える場合に使います。ブラウザーが `/guides/setup` を開くと、ミドルウェアの実行中に `/en/guides/setup` 向けに生成したドキュメントを読み始められます。

| 項目         | 型     | 制限                                                                                            |
| ------------ | ------ | ----------------------------------------------------------------------------------------------- |
| `fromPrefix` | string | ルート以外の具体的なパスプレフィックスをリクエスト URL と同じ表記で指定。末尾のスラッシュは省く |
| `toPrefix`   | string | 同じ規則を適用。`fromPrefix` と異なる値が必要                                                   |

エラーは `expected a concrete non-root path prefix without a trailing slash`、`expected distinct path prefixes` です。

プレフィックスはセグメント単位で照合し、パスの残りは維持します。対象は匿名の HTML `GET` ナビゲーションのみです。プリフェッチと、Cookie、`Authorization` ヘッダー、ホスト指定の認証情報ヘッダーを含むリクエストは除外します。書き換え先はビルド結果に存在し、レンダリングを再開できる具体的なページに限ります。

```json title="upwind.json"
{ "documentRewriteHint": { "fromPrefix": "/guides", "toPrefix": "/en/guides" } }
```

## documentRewriteHints

同じような書き換えが複数ある場合に使います。1〜16 組の配列で、各組には [`documentRewriteHint`](#documentrewritehint) と同じ規則が適用されます。`fromPrefix` は組ごとに異なる値にしてください。指定できるのは 2 つのキーのどちらか一方です。

```json title="upwind.json"
{
  "documentRewriteHints": [
    { "fromPrefix": "/guides", "toPrefix": "/en/guides" },
    { "fromPrefix": "/guides/api", "toPrefix": "/reference" }
  ]
}
```

試すのは一致する最も長いプレフィックスだけなので、1 回のリクエストで先読みするドキュメントは最大 1 つです。上の例では `/guides/api/auth` は `/reference/auth` とみなし、`/en/guides/api/auth` とはみなしません。

エラーは `expected distinct source prefixes`、`choose either documentRewriteHint or documentRewriteHints` と、1 組の場合と同じものです。

## ファイル以外での設定

ビルド時の入力のうち、プロジェクトではなくホストが設定するものには環境変数を使います。[環境変数リファレンス](/docs/reference/environment-variables)に一覧があります。

| 入力                            | 変数                          |
| ------------------------------- | ----------------------------- |
| Durable Object 宣言             | `UPWIND_DURABLE_OBJECTS`      |
| Cloudflare Workflow 宣言        | `UPWIND_CLOUDFLARE_WORKFLOWS` |
| ルートゲート                    | `UPWIND_ROUTE_GATES`          |
| AI バインディング名（ローカル） | `UPWIND_AI_BINDINGS`          |

ホストがアダプターに直接渡すオプションは[アダプターリファレンス](/docs/reference/adapter#createadapteroptions)を参照してください。

## 独自ツールからファイルを読み込む

`@stayingupwind/adapter/project-config` はファイルの検索機能を専用の型宣言付きで個別にエクスポートしています。検索順は同じで、`vercel.json` の前にホスト独自のファイル名を追加できます。

```ts
import {
  findProjectConfigFile,
  readProjectConfigFile,
} from '@stayingupwind/adapter/project-config';

const name = await findProjectConfigFile(projectDir); // 'upwind.json' | undefined。実行せず取得
const { file, value } = await readProjectConfigFile(projectDir, ['host.json']);
```

| 関数                                                  | 戻り値                                                   | 補足                                                                                                                                                                               |
| ----------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `findProjectConfigFile(projectDir, hostConfigFiles?)` | `Promise<string \| undefined>`                           | 選択したファイル名。評価は行わない                                                                                                                                                 |
| `readProjectConfigFile(projectDir, hostConfigFiles?)` | `Promise<{ file: string \| undefined; value: unknown }>` | 未検証の生の値。ファイルがなければ `{ file: undefined, value: {} }`。`upwind.config.ts` を評価するとプロジェクトのコードが実行されるため、ビルドと同じ分離環境と時間制限を適用する |

## 関連ページ

::::cards
:::card{title="設定" href="/docs/develop/configuration"}
設定ファイルの使い方を目的別に紹介します。
:::

:::card{title="スケジュール実行" href="/docs/storage/scheduled-work"}
cron ジョブの配信方法と保護の仕組みを説明します。
:::

:::card{title="Upwind CLI" href="/docs/reference/cli"}
`deploy` ブロックを読み取るコマンドです。
:::

:::card{title="アダプターリファレンス" href="/docs/reference/adapter"}
ホストが渡すオプションと、これらのキーとの関係を説明します。
:::
::::
