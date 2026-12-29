---
title: ビルドをプレビューする
description: Miniflare でエッジ、ランタイムキャッシュ、Function を動かし、デプロイ先と同じ仕組みで `.arkor/` のビルドを手元で配信します。CI では `upwind preview --check` で検証できます。
sidebar: プレビュー
---

`upwind preview` は、デプロイ後の動きを、デプロイする前に手元で確かめるコマンドです。`.arkor/` のビルドを、Cloudflare 自身のランタイムである `workerd` の上で、デプロイ先と同じエッジ、ランタイムキャッシュ、Function を使って配信します。`upwind preview --check` は、ビルドのルート、ファイル、Function にリクエストを送り、結果を表示して終了します。CI のテストステップにそのまま使えます。どちらも Cloudflare アカウントは不要です。

## 始める前に

- **Node.js 24.10 以降**が必要です。
- **ビルド済みであること**。先に `upwind build` を実行してください。プレビューは `.arkor/` の内容を配信するだけで、ビルドは行いません。
- デプロイ時と同様、**`upwind` と `@stayingupwind/adapter` のバージョンをそろえてください**。

:::prompt{title="本番ビルドをローカルでプレビューする" description="プロジェクトで作業するコーディングエージェントに貼り付けてください。"}
この Upwind アプリをビルドし、`upwind preview` で Cloudflare にデプロイしたときと同じようにローカルで配信してください。

1. プロジェクトの `build` スクリプト（`upwind build` を実行します）を実行し、今回のビルドが成功し、`wrote .arkor/bundle.json` と表示された場合だけ次に進んでください。Node.js 向けのビルドでは以前の Workers 用バンドルが残ることがあります。
2. プロジェクトの Upwind 設定（`upwind.config.ts`、`upwind.jsonc`、`upwind.json` のいずれか）に `deploy.secrets` がある場合、各項目が環境変数に設定されていることを確認するか、それらを含む env ファイルを `--env-file <file>` で渡してください。シークレットの値は決して表示せず、バージョン管理対象のファイルにも書き込まないでください。
3. `upwind preview --check` を実行してください。空きポートでビルドを配信し、プリレンダリング済みのルートとファイル、Route Handler の読み込み、`deploy.checks` の各 URL を確認します。
4. 終了コードが 1 なら、失敗した各パスと横に表示された理由を報告してください。依頼がない限り、チェックを通すためにアプリのコードを変更しないでください。
5. 私がブラウザーで確認したい場合は `upwind preview` をバックグラウンドで起動し、表示された URL を教えてください。確認が終わったら Ctrl-C（SIGINT）で停止してください。

デプロイは行わず、Upwind の設定も変更しないでください。成功、失敗、スキップしたチェックの件数、未検証のパス、すべての警告を報告してください。
:::

## ビルドを配信する

:::steps
1. ビルドする

   ::pm{type="run" script="build"}

2. 配信する

   ::pm{type="exec" cmd="upwind preview"}

   ```console nocopy
   upwind: serving dpl_4fJq8ZrT2mKx9WbN3cYhV at http://localhost:3000/ (Ctrl-C to stop)
   ```

   :badge[次のリリース]{tone="next"} ターミナルでは **Local** に開く URL、**Build** にビルド ID が表示されます。出力をパイプに渡すと、上の 1 行形式のままです。

3. サイトを開く

   [http://localhost:3000](http://localhost:3000) を開きます。プレビューはビルド結果を配信するので、ソースの変更を反映するにはビルドを再実行してください。

4. 停止する

   Ctrl-C を押します。プレビューは 10 秒以内に停止し、もう一度 Ctrl-C を押すとすぐに停止します。`SIGHUP` と `SIGTERM` でも同じように停止します。バックグラウンドで起動した場合は、起動に使った `npx` や `pnpm exec` が終了したときにも停止します（Windows を除く）。
:::

`upwind preview [directory]` は指定したディレクトリーのプロジェクトを配信します。省略時はカレントディレクトリーです。`create-upwind` で作成したアプリでは `preview` スクリプトで実行できます。

## プレビューで配信するもの

プレビューはデプロイと同じ `.arkor/` から、同じ構成要素を起動します。

| 構成要素                                                                                    | デプロイ時                                    | プレビュー時                                 |
| ------------------------------------------------------------------------------------------- | --------------------------------------------- | -------------------------------------------- |
| エッジ                                                                                      | `<name>-edge` Worker                          | Miniflare 上の Worker                        |
| ランタイムキャッシュ                                                                        | `<name>-cache`、`<name>-cache-read`           | Miniflare 上の管理元と読み取りゲートウェイ   |
| プリフェッチ用 Worker                                                                       | `<name>-prefetch`                             | Miniflare 上で実行                           |
| Function                                                                                    | 各 1 個の Worker                              | Miniflare 上で各 1 個の Worker               |
| :badge[次のリリース]{tone="next"} [Workflow SDK](/docs/storage/workflow-sdk) の実行の保存先 | `<name>-workflow`、`<name>-workflow-dispatch` | Miniflare 上で**空**の状態から開始           |
| 設定ファイルに書いたストア                                                                  | アカウント上の D1、KV、R2                     | プレビュー専用の**空**のストア               |
| Cloudflare Images（`deploy.images`）                                                        | `IMAGES` バインディング                       | Miniflare の Images バインディング           |
| ネイティブの Cloudflare Workflows                                                           | `upwind deploy` の対象外                      | 専用の実行 Worker を使い、ビルド結果から起動 |

エッジ、キャッシュ、Function は、デプロイ先と同じコードを `workerd` 上で実行します。ヒットするはずのキャッシュがミスになる、エッジでヘッダーが落ちる、Worker 内で Function が失敗するといった問題に、訪問者より先に気づけます。

## プレビューが読み取る `deploy` の設定

プレビューではプロジェクトの指定どおりにビルドを配信するため、デプロイ時と同じ方法で `deploy` セクションを読み取ります。各フィールドについては [Cloudflare にデプロイする](/docs/deploy/cloudflare#the-deploy-settings) を参照してください。

| 設定                                 | プレビューでの扱い                                                                                                                                                                       |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `secrets`                            | デプロイ時と同様に各項目を環境から読み取り、同じ条件で拒否します。未設定の名前があるとプレビューが停止します。                                                                           |
| `cspNonce`                           | デプロイ先と同様にエッジが nonce を発行します。                                                                                                                                          |
| `hostnames`                          | サイト自身のホスト名として扱います。Function がこれらの名前で自サイトにアクセスすると、デプロイ先ではなくプレビューに届きます。                                                          |
| `checks`                             | 配信開始後、各パスにアクセスし、`expect` の指定も含めてデプロイ時と同じ基準で判定します。失敗すると `<failure>, which a deploy would not switch to` と警告します。                       |
| `storage`                            | 各ストアを指定の名前でプレビュー専用の D1 データベース、KV 名前空間、R2 バケットとしてバインドします。起動時は空で、停止時に消えます。                                                   |
| `bindings`                           | バインドしません。プレビューはアカウントにアクセスせず、代わりのものも用意しません。デプロイ後にしかバインドされないことを警告します。                                                   |
| `images`                             | エッジが Miniflare の Images バインディングで `next/image` へのリクエストを処理します。幅と形式はデプロイ先と同じで、エンコードは Miniflare が行います。無効なら画像をそのまま返します。 |
| `name`、`workersDev`、`keep`、`logs` | プレビューはアカウントにアクセスしないため読み取りません。プロジェクトをデプロイできるかは `upwind deploy --dry-run` で確認してください。                                                |

### シークレットと環境変数

手元の環境から Function に渡るのはシークレットだけです。**`.env` ファイルを自動で読み込むことはありません**。プレビューにシークレットを渡すには次のようにします。

```sh
AUTH_SECRET=dev-only-secret pnpm exec upwind preview
# または
pnpm exec upwind preview --env-file .env.local
```

`--env-file` はデプロイ時と同様にファイル内の全変数を追加します。複数ファイルを指定するときは繰り返し使い、後のファイルが優先されます。`deploy.secrets` に列挙した名前に環境変数が設定されていれば、ファイルよりそちらが優先されます。シークレットに `PORT` があると警告して無視し、Function にはプレビューの配信ポートを渡します。

Cloudflare の認証情報（`CLOUDFLARE_API_TOKEN` など）はデプロイ時と同様、設定ファイルの実行前にプレビューの環境から取り除きます。認証情報を設定する env ファイルは拒否します。プレビューにトークンは不要なので、トークンが設定されていない環境で実行してください。

### ストレージ

プレビューでは、`deploy.storage` と `deploy.bindings` に指定した KV 名前空間、R2 バケット、D1 データベースごとに、**専用の空のストア**を使います。`upwind dev` が開発データを保持する `.upwind/` は読み書きしません。`deploy.storage` に指定があると、プレビューは起動時に次のように表示します。

```text nocopy
upwind: the storage deploy.storage names — DB (d1) — is bound to stores of the preview's own, empty as it starts and gone when it stops
```

**[PostgreSQL など、自分で用意したデータベース](/docs/storage/external-databases)**には、手元のマシンから接続します。ドライバーは、接続文字列が指すデータベースに接続します。`localhost` のデータベースも使えます。デプロイした Function には、[ネットワーク上の](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/#troubleshooting)データベースのアドレスを渡してください。

## フラグ

| フラグ                | 既定値                                               | 役割                                                                                                          |
| --------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `-p`、`--port <port>` | `$PORT`、未設定なら `3000`。`--check` では空きポート | 待ち受けポート。0～65535 の整数で指定します。`0` は空きポートを選びます。                                     |
| `--check`             | 無効                                                 | 配信を続けず、一度ビルドをチェックして停止します。[ビルドをチェックする](#check-a-build) を参照してください。 |
| `--json`              | 無効                                                 | `--check` と併用すると、結果を 1 つの JSON として標準出力に出力し、それ以外はすべて標準エラー出力に送ります。 |
| `--crons`             | 無効                                                 | 配信中、ビルドの cron ジョブを予定どおり実行します。[cron ジョブ](#cron-jobs) を参照してください。            |
| `--env-file <file>`   | なし                                                 | ファイル内の全変数をシークレットとして Function に渡します。複数回指定できます。                              |
| `-h`、`--help`        |                                                      | `upwind preview` のヘルプを、よく使うフラグとともに表示します。                                               |
| `--help-all`          |                                                      | すべてのフラグを含むヘルプを表示します。                                                                      |
| `-v`、`--version`     |                                                      | Upwind のバージョンを表示します。                                                                             |

`--check` と `--crons` は併用できません。併用すると `--crons fires the cron jobs of a preview that serves, and --check serves nothing: give one or the other` と表示されます。`--json` には `--check` が必要で、ないと `--json prints the result of a check, and a preview that serves has none: give --check with it` と表示されます。

### 待ち受けアドレス

プレビューは**ループバックだけで待ち受け**（`127.0.0.1` と `::1`）、`http://localhost:<port>/` として配信します。ネットワーク上の他の機器からはアクセスできません。`--hostname` フラグもありません。指定ポートがすでに使われている場合は `next start` と同じく起動を拒否します。`upwind dev` のように別のポートに移ることはありません。

```text nocopy
upwind: something answers on port 3000 already; serve on another with --port
```

`PORT` が空ならポートの指定なしとして扱います。0～65535 の整数以外の値は ``a port has to be a whole number from 0 to 65535, and `…` is not`` と表示して拒否します。

## ビルドをチェックする

`upwind preview --check` は空きポートで一連のサービスを起動してリクエストを送り、失敗した内容を表示して終了します。すべてがデプロイ先で期待する応答を返せば `0`、それ以外は `1` です。CI のテストステップで使えます。

::pm{type="exec" cmd="upwind preview --check"}

```console nocopy
upwind: dpl_4fJq8ZrT2mKx9WbN3cYhV: 24 of 24 answered as deployed; 1 of 1 deploy.checks answered
  the build's routes, files and Functions: 24 requests judged — 24 passed, 0 failed; 0 not judged
  deploy.checks: / 200, expected below 500 — passed
  what the build lists was asked, in 1 s; no link was followed
```

チェック対象は 3 つです。

1. **ビルド全体**。プリレンダリング済みの全ルート、ビルドの全ファイル、アプリの全 Function について、デプロイ先のエッジが返すべき応答を確認します。判定できないパスは `<path>: not judged, <reason>` と表示し、失敗には数えません。
2. **`deploy.checks` の各項目**。デプロイの切り替え前と同じチェックです。5xx が返る、エッジがデプロイなしと応答する、15 秒以内に応答がない、のいずれかで失敗します。リダイレクトはたどらず、3xx と 4xx は合格です。`{ path, expect }` の形で書いたチェックは、指定にないステータスでも失敗します。
3. **Route Handler を読み込めるかどうか**。`next build` は Route Handler を Node.js で読み込みます。そのため、Workers で動かないパッケージを使っていてもビルドは成功し、どのリクエストにも 500 を返すことになります。チェックでは各 Route Handler に `OPTIONS` リクエストを送ります。Next.js はコードの読み込みが終わると自ら応答するため、`GET` や `POST` の処理は実行されません。ファイルが `OPTIONS` をエクスポートしていれば、それは実行されます。5xx が返ると失敗とし、ログに出たエラーを表示します。変数がないために読み込み中にエラーになる Route Handler も失敗します。その変数は `deploy.secrets` か `--env-file` で渡してください。

失敗ごとにパスと理由を表示し、続いて結果の要約を表示します。サービス側でチェックを完了できなかった場合は `<deployment>: the check could not finish: …` と表示します。どちらの場合も終了コード 1 を返し、最後に Issue にそのまま貼り付けられる[失敗時の要約](/docs/reference/cli#global-behaviour)を表示します。

**実行中**は、現在の段階とそれまでの経過時間を標準エラー出力に表示します。段階は、ビルドの読み取り、一連のサービスの起動、`deploy.checks` へのリクエスト、そしてビルドのルート、ファイル、Function の確認で、最後の段階ではそれまでに判定したリクエストの数も示します。ターミナルでは 1 行をその場で書き換えて表示します。CI、パイプ、ファイルへの出力では、段階ごとに 1 行、時間のかかる段階では 30 秒ごとに 1 行を、制御文字なしで出力します。

**終了時**には要約行に続けて、ビルドのリクエストのうち判定した数、合格した数、失敗した数、判定しなかったもの、`deploy.checks` の各項目のステータスと期待値を表示します。リクエストを送るのはビルドに含まれるもの（ルート、ファイル、Function、ブラウザーと同じ形で再度リクエストする一部のルート）だけです。サイトをクロールしたり、リンクをたどったりはしません。リクエストごとに実行されるページと Route Handler は、名前を表示します。[チェックに追加する](#add-your-dynamic-pages)か、[`upwind inspect`](/docs/reference/cli#upwind-inspect) で個別に確かめてください。

**リクエストの送り方。** 1 人の訪問者として、最大 8 件のページまたはファイルに同時にリクエストを送ります。ページは、ブラウザーと同じ形での再リクエストと、クライアントルーターが取得するパーツも確認します。ファイルは、範囲を指定したリクエストとエンティティタグ付きのリクエストも確認します。

**リクエストを作れないもの** :badge[次のリリース]{tone="next"} ビルドの内容には、確認用のリクエストを作れないものがあります。`has` が求める値をパターン（`[0-9]{4}` など）から割り出せない `headers()` のルールや、ブラウザーでの残り方の組み合わせが多すぎる Cookie です。その部分は判定しなかったものとして表示し、パスの残りの部分は判定します。0.10.0 以前では、このようなパスは失敗になります。`has` や `missing` の異なる `headers()` のルールが 2 つ以上当てはまるパスも、すべて失敗になります。

**終わらないリダイレクト** :badge[次のリリース]{tone="next"} ブラウザーが永遠に回り続けるリダイレクトは失敗になります。`redirects()` のルールがリダイレクト先にも一致する場合、2 つのルールが互いにリダイレクトする場合、ミドルウェアがページやファイルをその URL 自身にリダイレクトする場合です。Next.js はルールの `source` の大文字と小文字を区別しません。そのため `/About` から `/about` へのルールも回り続けますが、`next build` は警告しません。Cookie を設定して一度だけ戻ってくるリダイレクトは合格です。`host` を条件にしたルールがある場合は、サイトのホスト名を `deploy.hostnames` に指定してください。それ以外のホストで回り続けるルールは、判定しなかったものとして表示します。

**`i18n` のあるプロジェクト** `next.config` に `i18n` があるプロジェクトも、ほかのプロジェクトと同じように判定します。0.9.0 では、エッジが正しく応答していても、`_next/static` 以下の全ファイルが `Cache-Control` の違いを理由に失敗になります。

`--check` と併用した **`--json`** は、標準出力に JSON オブジェクトを 1 つ出力します。内容は `command`、`ok`、`exitCode`、`deploymentId`、`elapsedMs`、`build`（`judged`、`passed`、`failed`、`notJudged`）、`failures`、`notJudged`、`deployChecks`（`path`、`expect`、`status`、`ok`、失敗した項目では `reason` も）です。チェックに失敗した場合は `diagnostics` も含まれます。`warnings` には[警告](#warnings)が、`notAsked` にはリクエストごとに実行されるページと Route Handler が、それぞれ配列で入ります。`notAsked` の各要素は `path` と `reason` を持ちます。進行状況とその他の行はすべて標準エラー出力に送ります。

**CI では**、終了コードが `0` でも `notJudged` と `notAsked` を確認してください。0.10.0 までは、未接続のバインディングがあると、無関係な `OPTIONS` の失敗も `notJudged` に入る場合があります。:badge[次のリリース]{tone="next"} バインディングの警告と失敗を別に扱います。`OPTIONS` が 5xx を返すと必ず `failures` に入り、終了コードは `1` です。ハンドラーの処理と必要な変数やバインディングを確認してください。

200 が必須の GET エンドポイントは、実際の URL と `expect: [200]` を `deploy.checks` に指定します。ほかのメソッドは別途テストしてください。`build.judged` は判定の件数です。ファイル 1 件の判定で複数の HTTP リクエストを送ることがあります。

**ビルドが失敗した後。** アプリのコードのエラーなどで、`upwind build` が何も書き出さないうちに失敗すると、`.arkor/` には 1 つ前のビルドが残ります。この場合、`--check` と `upwind inspect` は古いビルドの結果を報告せず、ビルドし直すよう示して終了コード `1` で停止します。配信するプレビューは、警告を表示したうえで古いビルドを配信します。

:::tip
`--check` はブラウザーに配信せず、空きポートで待ち受けるので、開発サーバーや別のプレビューと並行して実行できます。CI で固定ポートが必要な場合だけ `--port` を指定してください。
:::

### 動的ページを追加する

リクエストごとに実行されるページのアドレスは、ビルドには含まれません。重要なページは、実在するアドレスを 1 つずつ `deploy.checks` に指定してください。チェックのたびに、またデプロイがトラフィックを切り替える前にも、毎回リクエストします。指定にないステータスが返ると失敗します。

```ts title="upwind.config.ts"
export default {
  deploy: {
    checks: ['/', { path: '/products/blue-shirt', expect: [200] }],
  },
};
```

チェックが判定するのはステータスなので、内容はプレビューで一度読んでおきましょう。本物のプロバイダーでのサインイン、再検証した後の値、[`upwind rollback`](/docs/deploy/deployments) は、ドメインを向ける前に、最初のデプロイで確かめてください。

## cron ジョブ

プレビューで配信中に cron ジョブを実行するのは `--crons` を指定した場合だけです。同じプロジェクトのデプロイとプレビューが同時に動くと、両方からアクセスできる対象に対して各ジョブを二重に実行してしまうためです。ジョブがあるビルドで `--crons` を省略すると、次のように表示されます。

```text nocopy
upwind: the build declares 2 cron jobs, which a preview fires only with --crons
```

`--crons` を指定すると、各ジョブの UTC スケジュールに従い、プレビュー上の指定パスに `GET` を送ります。デプロイ先のエッジと同様、`user-agent: upwind-cron/1.0` とスケジュールを入れた `x-vercel-cron-schedule` が付き、シークレットに `CRON_SECRET` があれば `Authorization: Bearer <CRON_SECRET>` も付きます。

::pm{type="exec" cmd="upwind preview --crons --env-file .env.local"}

```console nocopy
upwind: serving dpl_4fJq8ZrT2mKx9WbN3cYhV at http://localhost:3000/ (Ctrl-C to stop)
upwind: firing 2 cron jobs on their schedules, in UTC — the first on "*/5 * * * *", at 2026-12-05T10:15:00.000Z
upwind cron: GET /api/cron/sync on "*/5 * * * *" answered 200
```

- 試行は 1 回だけで、再試行はありません。
- マシンのスリープ中に予定の分が過ぎても、後から補って実行しません。
- ジョブのないビルドに `--crons` を指定すると `--crons is given, and the build declares no cron job to fire` と警告するだけです。

予定時刻を待たずに一度実行するには、同じヘッダーを付けて自分で指定のパスにリクエストを送ってください。

```sh
curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/sync
```

## 警告

プレビューで配信するものとプロジェクトの現在の内容に違いがあれば、次のように警告します。

| 警告                                                                                                                                                          | 意味                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `` the build is older than N files of the project (…), and serves them as they were before; build it again with `upwind build` ``                             | `.arkor/bundle.json` の書き出し後にプロジェクト内のファイル（ソース、設定、`.env` ファイル、ロックファイル）が変更されています。最大 3 件のファイル名が表示されます。`node_modules`、`.next`、`.upwind`、`.git` などの自動生成されるディレクトリーは数えません。 |
| `` the <name> Function was built without the runtime cache's host, so every cache read is a miss; build it again with `upwind build` ``                       | 古い Upwind または通常の `next build` でビルドされています。現在の Upwind で再ビルドしてください。                                                                                                                                                               |
| `the storage deploy.storage names — … — is bound to stores of the preview's own…`                                                                             | ストレージは空の状態で起動します。                                                                                                                                                                                                                               |
| `deploy.bindings — … — are bound only once deployed: a preview reaches no account, binds nothing in their place, and code that reads them finds nothing here` | これらを読み取るコードは、デプロイ先でテストしてください。                                                                                                                                                                                                       |
| `the stores deploy.bindings names — … — are not the account's here, which a preview does not reach: each is bound to one of the preview's own…`               | ストレージは空の状態で起動します。アカウントのデータには触れません。                                                                                                                                                                                             |
| `the build declares N cron jobs, which a preview fires only with --crons`                                                                                     | [cron ジョブ](#cron-jobs) を参照してください。                                                                                                                                                                                                                   |
| `the project signs users in, and none of AUTH_SECRET, BETTER_AUTH_SECRET, BETTER_AUTH_SECRETS is among the secrets with a value…`                             | 認証設定自体で鍵を指定していない限り、セッションに署名する鍵がなく、サインインは失敗します。環境変数か env ファイルでいずれかを設定してください。                                                                                                                |
| `PORT is among the secrets, and a preview gives its Functions the port it serves on instead`                                                                  | シークレットから `PORT` を外してください。                                                                                                                                                                                                                       |

**`distDir` を変更している場合** :badge[次のリリース]{tone="next"} `distDir` に何を指定していても、Next.js の出力先ディレクトリーは数えません。0.10.0 以前では `.next` だけを除外するため、別の `distDir` を指定するとビルドの直後でも最初の警告が表示されます。

**プロジェクト内のログファイル。** `.log` で終わるファイルは、`public` の中を除いて数えません。`public` がシンボリックリンクの場合や、中にシンボリックリンクがある場合は、リンクの先で何が配信されるかを調べないため、すべてのログを数えます。0.9.0 以前ではどのログも数えるため、`upwind build > build.log` のようにプロジェクト内へ保存すると、ビルドの直後でも最初の警告が表示され、ビルドし直しても消えません。これらの版では、ビルドの出力をプロジェクトの外に保存してください。

**プロジェクト直下の `AGENTS.md`。** このファイルも数えません。Next.js は開発サーバーの起動時にエージェント向けのルールをここへ書き込み、ビルドはこのファイルを読みません。0.9.0 以前では、初めて `upwind dev` を実行する前にビルドしたプロジェクトで、`AGENTS.md` を挙げた最初の警告が 1 回表示されます。次のビルドで消えます。

## プレビューとデプロイの違い

- **ストレージは空の状態で始まり**、プレビューを停止すると消えます。
- **`deploy.bindings` のアカウント上のリソース**は使いません。KV、R2、D1 にはプレビュー専用の空のストアを用意します。それ以外のリソースは利用できません。
- **1 台のマシンのループバックだけで動きます**。ドメインはなく、手前に Cloudflare のネットワークもありません。
- **cron ジョブは `--crons` 指定時のみ実行**し、手元のマシンの時計を使います。
- **[Workflow SDK](/docs/storage/workflow-sdk) の実行は、デプロイ先と同じように進みます**。プレビューを停止するまで保持されます。:badge[次のリリース]{tone="next"}
- **ネイティブの Cloudflare Workflows を実行できます**。専用の実行 Worker と、プロジェクトの KV、R2、D1 ストアを使います。状態はプレビューを停止するまで保持されます。
- **アカウントと Cloudflare の上限は、`upwind deploy --dry-run` で確認します**。Function のサイズ、Function あたりの変数の数、アカウント上の Worker 数、プロジェクト名が対象です。

## トラブルシューティング

| メッセージ                                                                                                           | 対処法                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `` .arkor/bundle.json is not in <dir>; build the project first, with `upwind build` ``                               | 先にビルドしてください。                                                                                                                                 |
| `` .arkor/bundle.json in <dir> is no bundle this upwind reads (…); build it again with `upwind build` ``             | 別バージョンのアダプターで生成したビルドです。再ビルドしてください。                                                                                     |
| `something answers on port N already; serve on another with --port`                                                  | ポートを使用しているプロセスを止めるか、`--port` を指定してください。                                                                                    |
| `deploy.secrets names X, which neither the environment nor an --env-file sets…`                                      | `X` を設定するか、その値を設定した env ファイルを渡してください。                                                                                        |
| `the preview did not start: <deployment> runs workflows, and a local stack runs no workflow World for it`            | 0.10.0 までのメッセージです。`upwind dev` でアプリを動かしてください。ワークフローも動きます。:badge[次のリリース]{tone="next"} プレビューでも動きます。 |
| `the preview did not start: <deployment> has Durable Objects of its own (…), and a local stack runs none for it`     | `upwind dev` でアプリを動かしてください。Durable Objects も動きます。                                                                                    |
| `Native-dependent Functions require a Container-capable host…`                                                       | ビルドに Container が必要な Function が含まれており、プレビューでは配信できません。                                                                      |
| `the @stayingupwind/adapter installed in <dir> cannot read a deploy configuration; install matching upwind packages` | 同じリリースまたはチェックアウトの `upwind` と `@stayingupwind/adapter` を使ってください。                                                               |
| ページの内容が古い                                                                                                   | プレビューは最後のビルドを配信します。古いビルドについての警告に変更したファイル名が表示されます。再ビルドしてください。                                 |
| ストレージ SDK がストレージを見つけられずページがエラーになる                                                        | プレビューは、設定ファイルに書いたストアだけをバインドします。新しいストアは `deploy.storage` に、既存のストアは `deploy.bindings` に指定してください。  |

## 関連ページ

::::cards
:::card{title="Cloudflare にデプロイする" href="/docs/deploy/cloudflare"}
同じビルドを自分のアカウントにデプロイします。
:::

:::card{title="CI からデプロイする" href="/docs/deploy/ci"}
デプロイ前のテストステップとして `upwind preview --check` を実行します。
:::

:::card{title="開発サーバー" href="/docs/develop/dev-server"}
`upwind dev` はフロントドアの背後でプロジェクト自身の Next.js 開発サーバーを動かします。
:::

:::card{title="ビルド出力" href="/docs/concepts/build-output"}
`.arkor/` の中身とそれぞれの役割を説明します。
:::
::::
