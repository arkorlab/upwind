---
title: cron ジョブ
sidebar: cron ジョブ
description: ルートを定期実行するための `upwind.config.ts` や `vercel.json` での `crons` の宣言、ビルドが受け付ける書式、`CRON_SECRET` での保護、テスト、Cloudflare Cron Triggers による実行を説明します。
---

cron ジョブは、毎晩のクリーンアップ、毎時の同期、週次ダイジェストなどのために、決まった時刻にアプリのルートに送る `GET` リクエストです。`next.config` と同じ場所に Vercel の `crons` と同じ形式でジョブを宣言すると、ビルド時に全スケジュールを検証してジョブをデプロイ用バンドルに含めます。実行はホストが担当します。`upwind deploy` は Cloudflare Cron Triggers に設定し、`upwind preview --crons` は手元のマシンで実行します。ここではジョブの宣言、スケジュールの書式、ルートの実装と保護、実行の仕組みを説明します。

```ts title="upwind.config.ts"
export default {
  crons: [{ path: '/api/nightly', schedule: '0 3 * * *' }],
};
```

## 始める前に

- **Upwind アプリ**。`next.config` でアダプターを指定してください（`adapterPath`）。ジョブの読み込みと検証はアダプターが行います。
- **各ジョブ用のルート**。`GET` に応答するようにします。通常は `app/api/` 以下の Route Handler を使います。
- **ジョブを実行する仕組み**。バンドル内のジョブをスケジュールするホストか `upwind deploy` を使います。`upwind dev` では自動実行されません。

:::prompt{title="毎晩実行する cron ジョブを追加する" description="Upwind アプリのコーディングエージェントに貼り付けてください。ジョブを宣言し、CRON_SECRET を持つリクエストだけが実行できるルートを作り、ビルドとルートの両方を確認します。"}
この Upwind（Next.js）アプリに毎晩実行する cron ジョブを追加してください。

1. `next.config` と同じ場所で `upwind.config.ts`、`upwind.jsonc`、`upwind.json`、`vercel.json` を順に探してください。最初に見つかったものだけが読み込まれるので、そのファイルにジョブを追加してください。どれもなければ `upwind.config.ts` を `export default { crons: [] }` という内容で作成してください（型注釈もインポートも不要です）。
2. `crons` に `{ "path": "/api/cron/nightly", "schedule": "0 3 * * *" }` を追加してください（毎日 UTC 03:00）。
3. `app/api/cron/nightly/route.ts` を作成し、`GET` を実装してください。`request.headers.get('authorization')` が `` `Bearer ${process.env.CRON_SECRET}` `` に等しく、かつ `process.env.CRON_SECRET` が空でない文字列の場合に限り、夜間処理（今は `request.headers.get('x-vercel-cron-schedule')` のログ出力）を行って `Response.json({ ok: true })` を返してください。それ以外は 401 を返してください。処理は二重に実行されても実行されなくても問題が起きないようにしてください。
4. `.env.local` に 32 文字以上のランダムな値を持つ `CRON_SECRET` を追加してください（ファイルがなければ作成し、`.gitignore` に `.env*.local` があることを確認してください）。
5. dev スクリプトを起動し、`http://localhost:3000/__upwind/health` が 200 を返すまで待ってください。`/api/cron/nightly` にヘッダーなしでアクセスして 401 を確認し、次に `Authorization: Bearer <the value>` と `x-vercel-cron-schedule: 0 3 * * *` を付けて 200 を確認してください。サーバーを停止してください。
6. build スクリプトを実行し、成功したことと `.arkor/bundle.json` の `crons` 配列にジョブがあることを確認してください。

他のルートや設定を変更せず、シークレットの値は出力しないでください。変更したファイルと各確認結果を報告してください。
:::

## ジョブを宣言する

アダプターは `next.config` と同じ場所で次の順にファイルを探し、最初に見つかった 1 つだけから設定を読みます。複数のファイルは統合しません。

| 順序 | ファイル           | 補足                                                                                                                                                                    |
| ---- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `upwind.config.ts` | Node.js 標準の TypeScript 型除去機能で評価するため、型を取り除ける構文だけが使えます。オブジェクト、またはオブジェクトかその Promise を返す関数をエクスポートできます。 |
| 2    | `upwind.jsonc`     | コメント付き JSON。                                                                                                                                                     |
| 3    | `upwind.json`      | JSON.                                                                                                                                                                   |
| 4    | `vercel.json`      | `crons` だけを読み取ります。Vercel から移行するプロジェクトは既存のファイルをそのまま使えます。                                                                         |

```ts title="upwind.config.ts"
export default {
  crons: [
    { path: '/api/cron/nightly', schedule: '0 3 * * *' },
    { path: '/api/cron/sync', schedule: '*/15 * * * *' },
    { path: '/api/cron/digest', schedule: '0 8 * * 1' },
    { path: '/api/cron/digest', schedule: '0 8 1 * *' },
  ],
};
```

```json title="vercel.json"
{
  "crons": [{ "path": "/api/cron/nightly", "schedule": "0 3 * * *" }]
}
```

各ジョブのフィールドは次の 2 つだけです。

| フィールド | 規則                                                                                                                                                                                                                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`     | `/` で始まり、その後に空白を含まない表示可能な ASCII 文字（`!` から `~`）を使います。`//…` は不可。最大 512 文字で、クエリー文字列も使えます（`/api/cron/sync?full=1`）。送信先はホストが決めるので URL ではなくパスを指定します。クエリーより前の `\` は URL では `/` と読まれるため、使えません。 |
| `schedule` | 以下の書式の cron 式。UTC として解釈されます。                                                                                                                                                                                                                                                      |

- 1 プロジェクトにつき**最大 100 ジョブ**です。
- 上の `/api/cron/digest` のように**同じパスを複数のスケジュールで実行できます**。同じスケジュールで重複すると `/api/cron/digest is scheduled twice on "0 8 * * 1"` になります。
- **記述に誤りがあるとビルドが失敗し**、`@stayingupwind/adapter: upwind.config.ts: crons.1.schedule: invalid cron expression "*/15 * * * * *": expected 5 fields, found 6` のようにファイル名と該当箇所が表示されます。複数の誤りは `; ` で区切ってまとめて表示します。
- **他のキーは無視されます。** `vercel.json` に Vercel 用の設定が多数あっても、読み取るのは `crons` だけです。

`@stayingupwind/adapter` がエクスポートする型を使って `satisfies UpwindConfig` と書くと、オブジェクトの内容をチェックできます（[TypeScript でファイルをチェックする](/docs/develop/configuration#check-the-file-with-typescript)）。

## スケジュールの書式

Vercel とまったく同じ書式です。UTC で、5 つのフィールドをスペースで区切ります。

| フィールド | 値                     |
| ---------- | ---------------------- |
| 分         | `0`〜`59`              |
| 時         | `0`〜`23`              |
| 日         | `1`〜`31`              |
| 月         | `1`〜`12`              |
| 曜日       | `0`〜`6`、日曜日は `0` |

各フィールドには次のいずれかの項をカンマ区切りで指定します。

| 項      | 意味                       | 例                                               |
| ------- | -------------------------- | ------------------------------------------------ |
| `*`     | すべての値                 | `* * * * *` は毎分                               |
| `a`     | 単一の値                   | `30 * * * *` は毎時 30 分                        |
| `a-b`   | 範囲指定。`b` は `a` 以上  | `0 9-17 * * *` は 09:00 から 17:00 まで毎正時    |
| `*/n`   | 最小値から `n` ごと        | `*/15 * * * *` は 15 分ごと                      |
| `a-b/n` | `a` から `b` まで `n` ごと | `0 8-18/2 * * *` は 08:00、10:00、…、18:00       |
| `x,y,…` | 列挙した項のいずれか       | `0 9,13 * * 1-5` は月曜から金曜の 09:00 と 13:00 |

:badge[次のリリース]{tone="next"} `a/n` は `a` からフィールドの最大値まで `n` ごとの値を表します。`0/5 * * * *` は 5 分ごとです。0.10.0 までは `a` だけと解釈されるため、`0/5 * * * *` は受理されますが 1 時間に 1 回しか動きません。0.10.0 までは `*/5` と書き、途中の分から始める場合は `5-59/20` のように書いてください。

次の指定は受け付けません。

- **フィールドが 5 つでない。** `@daily`、`@hourly`、秒や年のフィールドは使えません。`expected 5 fields, found <n>` と表示されます。
- **名前。** `MON` や `JAN` などの名前は数値ではないので `day of week: "MON" is not a number` になります。数値は 1 桁か 2 桁の十進数です。
- **その他の特殊文字。** `L`、`W`、`#`、`?` も同様に拒否されます。
- **範囲外の値。** `day of week: 7-7 is outside 0-6` となるのは、日曜日が `0` だけだからです。分なら `minute: 60-60 is outside 0-59` などです。
- **大小が逆の範囲。** `hour: the range 17-9 ends before it begins` と表示されます。
- **間隔が `0` または数値以外。** `minute: "0" is not a step` と表示されます。
- **日と曜日の両方を制限する指定。** 日を指定したら曜日は `*` にし、逆も同様です。両方を指定すると `day of month and day of week cannot both name days; one of them must be "*"` になります。通常の cron ではどちらかに一致すれば動きますが、この書式では曖昧さを避けるため拒否します。間隔指定（`*/2`）も全範囲の指定（`0-6`）も制限として扱います。ただし `*/1` は `*` と同じです。毎月 1 日と毎週月曜日に動かすにはジョブを 2 つ宣言します。
- **タブ、改行、ASCII 以外の文字。** `expected printable ASCII with spaces between the fields` と表示されます。フィールドの間や前後に余分なスペースがあってもかまいません。

どのメッセージも `invalid cron expression "<schedule>": ` で始まります。`0 0 30 2 *` のような存在しない日付は受理されますが、一度も実行されません。

## ルートを実装する

ジョブは指定したパスへの通常の `GET` です。Route Handler として書きます。

```ts title="app/api/cron/nightly/route.ts"
import db from '@stayingupwind/sdk/db';

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401 });
  }

  const schedule = request.headers.get('x-vercel-cron-schedule'); // "0 3 * * *"
  const { meta } = await db
    .prepare("delete from sessions where expires_at < datetime('now')")
    .run();
  console.log(`nightly (${schedule}): removed ${meta.changes} expired sessions`);
  return Response.json({ removed: meta.changes });
}
```

- **`CRON_SECRET` を確認してください。** パスは公開されており、誰でもリクエストできます。デプロイ先にシークレットがあれば実行時に `Authorization: Bearer <CRON_SECRET>` が送られます。ルートではそれ以外をすべて拒否してください。
- **重複や実行漏れに備えてください。** 実行の試行は 1 回だけで再試行はなく、実行されないこともあります。前回の処理が長引けば重なることもあります。2 回実行されても、実行されなくても問題が起きないようにしてください。
- **リクエスト内で処理を終えてください。** 実行側は応答を最後まで読み、応答が終わるとジョブも完了します。応答を返す前に処理を終えてください。
- 1 つのパスに複数のスケジュールがある場合は、設定どおりの値が入る `x-vercel-cron-schedule` で**スケジュールを区別します**。
- **キャッシュしないでください。** この例のようにリクエストヘッダーを読む Route Handler は毎回実行されます。

## 実行時に送信される内容

`upwind deploy` と `upwind preview --crons` は Vercel と同じように各ジョブを送信します。

| 項目                     | 値                                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| メソッド                 | `GET`                                                                                                      |
| URL                      | サイト上のジョブのパス。デプロイ時は最初のホスト名、プレビュー時はプレビューのアドレスを使用               |
| `user-agent`             | `upwind-cron/1.0`                                                                                          |
| `x-vercel-cron-schedule` | 設定に書いたとおりのスケジュール                                                                           |
| `authorization`          | デプロイ先のシークレットに値のある `CRON_SECRET` があれば `Bearer <CRON_SECRET>`。それ以外ではヘッダーなし |

通常の閲覧者のリクエストと同様にエッジを通り、応答は最後まで読み取られ、`upwind cron: GET /api/cron/nightly on "0 3 * * *" answered 200` または `… failed: <reason>` と記録されます。リダイレクトには従いません。

`upwind deploy` 以外のホストは独自の方法でバンドルのジョブを実行します。各ホストのドキュメントをご覧ください。

## ジョブをテストする

`upwind dev` では自動実行されません。実行時と同じリクエストを自分でルートに送ってください。

```console
$ curl -i -H "Authorization: Bearer $CRON_SECRET" -H 'x-vercel-cron-schedule: 0 3 * * *' http://localhost:3000/api/cron/nightly
HTTP/1.1 200 OK
…
```

スケジュールどおりにジョブが動くのを確認するには、`upwind preview --crons` でビルド結果を配信します。

```console
$ upwind build
$ upwind preview --crons
upwind: firing 4 cron jobs on their schedules, in UTC — the first on "*/15 * * * *", at 2026-12-05T10:15:00.000Z
```

- **実行は `--crons` 指定時だけです。** 同じプロジェクトのプレビューとデプロイ先で各ジョブが二重に動くのを防ぎます。ジョブがあるビルドで指定を省くと `the build declares 4 cron jobs, which a preview fires only with --crons` という警告が出ます。
- **プレビューの配信中、UTC でスケジュールどおりに実行します。** スリープなどで実行を逃しても後から補いません。再試行もありません。
- **`CRON_SECRET`** はプレビューのシークレットから取得します。`deploy.secrets` に指定した環境変数、または `--env-file` を使います。
- **`--crons` と `--check` は併用できません。** 一方は配信を行い、もう一方は配信しないためです。

## Cloudflare での `upwind deploy`

`upwind deploy` は各スケジュールをプロジェクトのエッジ Worker の [Cron Trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/) に設定します。

- **指定した時刻に動くトリガーに変換します。** Cloudflare は曜日を 1 から数えるため、`0 9 * * 1`（月曜日）は `0 9 * * 2` になります。実行時刻が分単位ですべて一致するスケジュールは、トリガーを共有します。
- **デプロイ前に検証します。** Cloudflare が受け付けないトリガーや、スケジュールと異なる時刻にも実行されるトリガーがあると、`the cron job of <path> on "<schedule>" would be the Cron Trigger "<trigger>", which Cloudflare fires at other times` でデプロイに失敗します。エッジに収まらない長さの場合も `… is over the 5000 bytes the edge holds of one job; shorten its path or its schedule` で失敗します。
- **トラフィックの切り替え時に設定します。** デプロイに対応するエッジのバージョンがジョブを保持し、そのバージョンが稼働するとトリガーが設定されます。ロールバックすると戻り先のデプロイの設定に戻ります。
- **ジョブの失敗はイベントの失敗として記録されます。** :badge[次のリリース]{tone="next"} ジョブへの応答が 400 以上の場合や、応答が途中で途切れた場合、同じトリガーのほかのジョブがすべて終わってから、Cloudflare の[過去の Cron Events](https://developers.cloudflare.com/workers/configuration/cron-triggers/#view-past-events) に失敗として記録されます。0.10.0 までは成功として記録され、ジョブへの応答はエッジのログでしか確認できません。どちらの場合も再試行はしません。
- **Cloudflare の反映時間と上限。** Cloudflare の説明では、新しいトリガーが動き始めるまでに最大 15 分かかります。1 アカウントの全 Worker を合わせた Cron Triggers の上限は Workers Free で 5 個、Workers Paid で 1,000 個です。`upwind deploy` の出力にも両方の情報が表示されます。
- **トリガーを設定できなかった場合**、デプロイは稼働したまま、その旨を表示してコマンドは失敗します。稼働中のデプロイを再デプロイすると設定できます。

### `CRON_SECRET`

`deploy.secrets` に名前を指定し、`upwind deploy` を実行する環境か `--env-file` で値を設定します。

```ts title="upwind.config.ts"
export default {
  crons: [{ path: '/api/cron/nightly', schedule: '0 3 * * *' }],
  deploy: {
    name: 'shop',
    secrets: ['CRON_SECRET'],
  },
};
```

```console
$ CRON_SECRET=… CLOUDFLARE_API_TOKEN=… upwind deploy
```

同じシークレットが Function に届き、ルートで照合されます。ジョブがあるのに `CRON_SECRET` がないプロジェクトをデプロイすると、`the project declares cron jobs, and CRON_SECRET is not among the secrets with a value, so they are sent with no Authorization header; a route that checks it answers them 401 — name CRON_SECRET in deploy.secrets` と警告されます。

値には英数字だけを使ってください。ジョブはこの値をヘッダーで受け取ります。ヘッダーに改行は入れられず、ASCII 以外の文字を送れるかどうかはホストによって異なります。末尾の空白や改行は送信時に取り除かれるため、ルートでの照合が一致せず 401 になります。ジョブのあるプロジェクトの値がこれに当てはまると、デプロイとロールバックでは警告が出て、`upwind preview --crons` は停止します。どちらも値は表示しません。

ロールバック時も同じ方法で `CRON_SECRET` を読みます。環境にも `--env-file` にも設定がなければ、エッジの最新バージョンが持つ値を維持し、その旨を表示します。`CRON_SECRET` の変更をまたいで以前のデプロイに戻すと、戻り先はデプロイ当時の値でジョブを照合するため、再デプロイするまでジョブを拒否します。

## その他の環境

| 環境                                     | cron ジョブの扱い                                                                                                                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `upwind dev`                             | 自動実行しません。                                                                                                                                                                                                 |
| `upwind build`                           | 検証し、`.arkor/bundle.json` の `crons` に格納します。                                                                                                                                                             |
| バンドルのジョブをスケジュールするホスト | ホストが実行します。                                                                                                                                                                                               |
| Vercel                                   | `vercel.json` から Vercel 自身の cron ジョブを実行します。Vercel のビルドではアダプターを使いません。                                                                                                              |
| `upwind build --target=node`             | `@stayingupwind/adapter: native Node deployments do not provide host cron jobs, route gates, Cloudflare storage bindings, or edge CSP nonces` で拒否されます。サーバーへの定期リクエストは自分で設定してください。 |

## 制限

| 項目                                           | 値                                                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------ |
| プロジェクトあたりのジョブ数                   | 100                                                                                        |
| パス                                           | 空白を除く表示可能な ASCII 文字で 512 文字                                                 |
| エッジが保持するジョブ 1 件（`upwind deploy`） | 5000 バイト                                                                                |
| Cloudflare アカウントあたりの Cron Triggers    | 全 Worker 合計で Workers Free は 5 個、Workers Paid は 1,000 個（Cloudflare の記載による） |
| 新しいトリガーの実行開始まで                   | 最大 15 分（Cloudflare の記載による）                                                      |
| 再試行                                         | なし                                                                                       |
| タイムゾーン                                   | UTC のみ                                                                                   |

## トラブルシューティング

| 症状                                                                                                              | 原因                                                                                                                                             | 対処方法                                                                                       |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `@stayingupwind/adapter: <file>: crons.<n>.schedule: invalid cron expression …`                                   | スケジュールが対応する書式から外れています。                                                                                                     | 上記の書式に直します。日と曜日の両方を指定する場合はジョブを 2 つ宣言します。                  |
| `@stayingupwind/adapter: <file>: crons.<n>.path: expected a path beginning with "/"`                              | パスが URL または相対パスか、空白や ASCII 以外の文字を含んでいます。                                                                             | パスだけをパーセントエンコードして指定します。                                                 |
| `@stayingupwind/adapter: <file>: crons.<n>.path: expected no "\" in the path, which a URL reads as "/"`           | パスにバックスラッシュが含まれています。                                                                                                         | 区切りなら `/`、名前に含まれるバックスラッシュなら `%5C` と書きます。                          |
| ビルド中に `[MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///…/upwind.config.ts is not specified …` | プロジェクトの `package.json` に `"type"` がないため、Node.js が `export` を見つけると `upwind.config.ts` を ES モジュールとして解析し直します。 | 対応不要です。ジョブは通常どおり読み込まれます。Upwind 0.10.0 からはこの警告が表示されません。 |
| `vercel.json` のジョブが無視される                                                                                | `upwind.config.ts`、`upwind.jsonc`、`upwind.json` のいずれかがあり、最初に見つかったファイルだけが読み込まれています。                           | ジョブをそのファイルに移します。                                                               |
| 実行のたびにルートが 401 を返す                                                                                   | `deploy.secrets` に `CRON_SECRET` がないか、デプロイ時に値がありません。                                                                         | `deploy.secrets` に名前を指定し、値を設定します。                                              |
| デプロイ直後にジョブが動かない                                                                                    | Cloudflare で新しいトリガーが動き始めるまで最大 15 分かかります。                                                                                | 少し待ち、`wrangler tail <project>-edge` で `upwind cron:` の行を確認します。                  |
| `upwind deploy` がアカウントの Cron Triggers で失敗する                                                           | アカウントの上限に達しています。                                                                                                                 | 他の Worker のトリガーを削除するか、スケジュールをまとめるか、Workers Paid に移行します。      |

## 関連ページ

::::cards
:::card{title="設定" href="/docs/develop/configuration"}
`upwind.config.ts` など、`next.config` と同じ場所に置くファイルを紹介します。
:::

:::card{title="Cloudflare へのデプロイ" href="/docs/deploy/cloudflare"}
`upwind deploy`、`deploy.secrets`、ジョブを実行するエッジを説明します。
:::

:::card{title="ビルド結果のプレビュー" href="/docs/deploy/preview"}
`upwind preview --crons` とローカル環境の構成を説明します。
:::

:::card{title="Workflows" href="/docs/storage/workflows"}
多くのステップやスリープ、待機を含む処理を 1 回のリクエストを超えて実行します。
:::
::::
