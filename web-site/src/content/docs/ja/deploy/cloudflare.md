---
title: Cloudflare にデプロイする
description: '`upwind deploy` で自分の Cloudflare アカウントにアプリをデプロイします。必要なもの、初めてのデプロイの手順、公開までの流れ、`deploy` の設定、シークレット、カスタムドメイン、ストレージ、すべてのエラーを説明します。'
sidebar: Cloudflare
---

`upwind deploy` は、自分の Cloudflare アカウントにアプリを公開します。**初回はエッジ Worker のアップロードが完了した時点で公開されます。** Upwind が動作を確認するのはその後です。2 回目以降は新しいバージョンを確認してからトラフィックを切り替えます。更新時のチェックに失敗した場合は、公開中のバージョンが引き続き応答します。更新後は `upwind rollback` で前のバージョンに戻せます。

```sh
npx wrangler login             # または `cf auth login`、または CLOUDFLARE_API_TOKEN に API トークンを設定
npx upwind deploy --dry-run    # アプリをビルドし、デプロイで作るものを表示する
npx upwind deploy
```

アプリは独立した Worker として動き、その手前のエッジ Worker が、プリレンダリング済みのページとファイルをストレージから送ります。ランタイムキャッシュはデプロイ全体で 1 つです。アカウントもドメインもデータも、自分のもののままです。

## 始める前に

- **[Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) プランの Cloudflare アカウント**。アカウント全体で月 5 ドルからです。1 つのデプロイは複数の Worker で構成され、このプランの上限に合わせて作られています。
- **アカウントでの R2 の有効化**。Cloudflare ダッシュボードで有効にします。デプロイのファイルを R2 に置くためで、R2 には[独自の無料枠](https://developers.cloudflare.com/r2/pricing/)があります。
- **`workers.dev` サブドメイン**。ダッシュボードの Workers の設定で選びます。デプロイは、公開前の新しいバージョンをここで確認します。
- **`wrangler` または `cf` のログイン**。手元のマシンで使います。CI では **API トークン**を使います。[認証情報](#credentials)をご覧ください。
- **Node.js 24.10 以降**と、`next.config` で `@stayingupwind/adapter` を指定しているプロジェクト。バージョンは `upwind` とそろえます。`create-upwind` で作成したアプリは設定済みで、既存のアプリには[既存のアプリに Upwind を追加する](/docs/get-started/existing-app)の手順で追加できます。

## 初めてデプロイする

:::prompt{title="このアプリを初めて Cloudflare にデプロイする" description="環境変数 CLOUDFLARE_API_TOKEN を設定するか、手元のマシンで cf または Wrangler にログインしてから、プロジェクトで作業するコーディングエージェントに貼り付けてください。"}
`upwind deploy` でこの Upwind アプリを私の Cloudflare アカウントにデプロイしてください。

1. ツールを確認してください。プロジェクトの package.json のバージョン範囲ではなく、`node_modules` 以下にある `upwind` と `@stayingupwind/adapter` の各 `package.json` からインストール済みバージョンを読み、両者が同じであることを確認してください。`upwind deploy` は別バージョンのアダプターを拒否します。
2. 認証情報の値を表示せずに、`CLOUDFLARE_API_TOKEN` が設定済みか確認してください（例 `test -n "$CLOUDFLARE_API_TOKEN" && echo set`）。未設定でも、`cf` または Wrangler のログインを代わりに使えます。そのまま進み、手順 5 のドライランで `upwind: reaching the account with the` に続けてログインの名前が表示されることを確認してください。表示されなければ止めて、トークンの設定かログインを私に依頼してください。トークンやシークレットの値は決してファイルに書き込まないでください。
3. `upwind.config.ts` を開いてください（なければプロジェクトルートに `export default { … };` の形で作成）。`deploy` セクションを追加し、アカウント上のプロジェクト名を `name` に設定してください。英字で始め、英小文字、数字、連続しないハイフンで 2～24 文字にします。すでに `upwind.jsonc` または `upwind.json` があれば、そちらを編集してください。`upwind.config.ts`、`upwind.jsonc`、`upwind.json` の順で最初に見つかったファイルだけが読み込まれます。既存の `crons` などのキーは残してください。これらのファイルがなく `vercel.json` に `crons` がある場合、その `crons` を作成するファイルにコピーしてください。Upwind の設定ファイルがあると `vercel.json` は読み込まれなくなります。
4. サインイン機能や cron ジョブがある場合は、必要なシークレット（`AUTH_SECRET`、`CRON_SECRET` など）を私に確認し、名前を `deploy.secrets` に追加して、環境変数に値を設定するよう私に依頼してください。
5. `upwind deploy --dry-run` を実行してください。プロジェクトがビルドされ、実行計画が表示されます。問題があればプロジェクト内で修正できるものを直して再実行してください。アカウント側の問題（workers.dev サブドメインがない、Worker 数が多すぎる、名前が使用済みなど）があれば止めて報告してください。
6. `upwind deploy` を、バックグラウンドで、または制限時間を設けずに実行し、最後まで終わらせてください。途中で止めると、プロジェクトのロックが残ります。成功時には `<deployment> is live at <url>` が表示され、終了コード 0 を返します。エッジがトラフィックを受け始めたものの時間内に応答しなければ終了コードは 3 です。
7. `<url>` と `<url>__upwind/deployment` を取得して動作を確認してください。後者のレスポンスは JSON で、`deploymentId` が実行時に表示されたデプロイ ID と一致するはずです。

アプリのコードや `next.config` を含め、Upwind の設定以外のファイルは変更しないでください。選んだプロジェクト名、URL、デプロイ ID、デプロイ時に表示されたすべての警告を報告してください。
:::

:::steps
1. プロジェクトに名前を付ける

   デプロイが作成する Worker、名前空間、バケットの名前はすべてプロジェクト名から決まります。`deploy.name` を省略すると、`package.json` の `name` からスコープを外して小文字化し、英数字以外の連続をハイフン 1 個に置き換え、最初の英字から 24 文字までを取り出し、末尾のハイフンを取り除きます。意図せず名前が変わらないように、自分で設定しておきましょう。

   ```ts title="upwind.config.ts"
   export default {
     deploy: {
       name: 'shop',
     },
   };
   ```

   名前は英小文字、数字、連続しないハイフンで 2～24 文字とし、英字で始め、英字か数字で終えます。後で変更すると、名前の変更にはならず、元のプロジェクトを残したまま**新しい**プロジェクトがデプロイされます。

   2 つのパッケージが同じ名前になることもあります。たとえば `@acme/web` と `@other/web` は、どちらも `web` です。プロジェクトのアーティファクト用バケットには、最後にデプロイしたパッケージのスコープを含む名前が記録されます。別のパッケージの `upwind deploy`、`rollback`、`destroy` は、その設定に `deploy.name` がない限り、何も変更せずに停止します。2 つ目のパッケージには、`deploy.name` で別の名前を付けてください。プロジェクトのパッケージ名を変更した場合は、`deploy.name` に今のプロジェクト名を設定すると、そのまま続けられます。0.9.0 までは確認がなく、2 つ目のパッケージをデプロイすると 1 つ目のサイトが置き換わるので、両方に `deploy.name` を設定してください。

2. ログインする

   ```sh
   wrangler login   # または: cf auth login
   ```

   API トークンを使う場合は、ログインの代わりに環境変数に設定します。どちらの場合も、複数のアカウントにアクセスできるときは `CLOUDFLARE_ACCOUNT_ID` も設定します。

   ```sh
   export CLOUDFLARE_API_TOKEN=… # 「API トークンを作成する」で取得したトークン
   export CLOUDFLARE_ACCOUNT_ID=…
   ```

3. 実行計画を確認する

   ::pm{type="exec" cmd="upwind deploy --dry-run"}

   ドライランでは**プロジェクトをビルド**し、ビルド結果をチェックしてアカウントの情報を読み、デプロイで作成するものを表示します。変更もロックの取得も行いません。トークンやログインがなくてもビルドとチェックは行い、アカウントの情報を読み取らなかったことを知らせます。

   ```console nocopy
   upwind: shop, deployment dpl_4fJq8ZrT2mKx9WbN3cYhV
     this deployment: 1 Worker of its own — app as shop-b7kq2mx4ntz6vr3wy5pd2jhce-app
     shared by every deployment: shop-edge, shop-cache, shop-cache-read, shop-prefetch, shop-agent
     to create: 6 Workers — shop-b7kq2mx4ntz6vr3wy5pd2jhce-app, shop-edge, shop-cache, shop-cache-read, shop-prefetch, shop-agent
     at the switch: 6 Workers for this project, 9 on the account, while the live deployment keeps its Functions
     kept to roll back to: 5 earlier deployments, each with its Functions; with them, this project holds at most 12 Workers (500 is the most a deploy lets an account hold)
     upwind's own storage: KV upwind:shop:edge-state (to create), upwind:shop:cache-state (to create); R2 shop-artifacts (to create); the R2 bucket upwind--shop--deploy-lock only while a deploy runs
     reached at: https://shop-edge.example.workers.dev
     account 0123456789abcdef0123456789abcdef: 3 Workers, 0 of them this project's; with this project's at most, 15 of 500
     live: nothing yet; this would be the first deployment
   upwind: a dry run: nothing on the account was changed
     next: `upwind deploy --prebuilt` deploys this same build; `upwind deploy` builds it again
   ```

   設定があれば `deploy.storage:`、`deploy.bindings`、`secrets:`（値は表示せず名前だけ）、`images:`、`cron jobs:` も表示されます。デプロイを妨げる問題がなければ終了コードは 0、あれば問題の一覧を表示して 1 を返します。

4. デプロイする

   ::pm{type="exec" cmd="upwind deploy"}

   ```console nocopy
   upwind: finding or making the stores
   upwind: uploaded shop-cache-read
   upwind: uploaded shop-cache
   upwind: uploaded shop-prefetch
   upwind: staging dpl_4fJq8ZrT2mKx9WbN3cYhV
   upwind: uploaded shop-b7kq2mx4ntz6vr3wy5pd2jhce-app
   upwind: checking shop-edge version 6f1c…
   upwind: dpl_4fJq8ZrT2mKx9WbN3cYhV is live at https://shop-edge.example.workers.dev/
     took 1 min 52 s
     checks: / 200, expected below 500 — passed
   upwind: kept dpl_4fJq8ZrT2mKx9WbN3cYhV
     next: `upwind deployments` lists the deployments; `upwind rollback` goes back to the one before
   ```

   ドライランと同じように最初に実行計画が表示されます。次にアカウントにまだないリソースを作成し、Function をアップロードし、新しいデプロイをチェックしてからトラフィックを切り替えます。

5. サイトを開く

   実行時に表示された URL を開きます。`https://shop-edge.<your-subdomain>.workers.dev/__upwind/deployment` はエッジが配信中のデプロイを示す JSON を返します。デプロイ時にも同じチェックを行っています。
:::

:::tip
`package.json` にスクリプトを追加する場合、`deploy` という名前は避けてください。`pnpm deploy` は pnpm 自身のコマンドで、追加したスクリプトが実行されません。
:::

### デプロイ時の表示

**ビルドの前**。ビルドしなくても見つけられる問題があれば、デプロイはビルドの前に停止します。アカウントにアクセスするデプロイなのに `CLOUDFLARE_API_TOKEN` も使える `cf` または Wrangler のログインもない、アダプターがないか CLI と同じバージョンでない、ホスト名なしで `deploy.workersDev: false` を指定している、使えないバインディング名がある、`deploy.secrets` の名前に値がどこにも設定されていない、といった場合です。何が問題か、何もビルドも変更もしていないこと、直し方、再実行するコマンドを表示します。トークンの入力を求めたり、トークンを表示したりすることはありません。2 行のまま貼り付けたトークンや、`CLOUDFLARE_ACCOUNT_ID` に設定されたトークンなど、リクエストに使えない値も同じ扱いです。プロジェクトのコードを実行する前にコマンドを停止し、変数の名前だけを表示します。`--dry-run` と `--build-only` はどちらもなくても実行でき、アカウントの情報を読み取らなかったことを表示します。

```console nocopy
upwind: the deploy stopped before building: nothing was built, nothing on the account changed, and whatever is live stays live.
  - CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used, and a deploy reaches your Cloudflare account with one of them
    fix: log in with `cf auth login` or `wrangler login`; or make an API token (https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) with the permissions upwind deploy needs (https://upwind.surf/docs/deploy/cloudflare#create-an-api-token), and set CLOUDFLARE_API_TOKEN in this shell's environment or your CI's secrets — never in upwind.config.ts or the repository
  then run: upwind deploy
  to see the plan without an account: upwind deploy --dry-run
```

**実行計画**では、このデプロイの Function、全デプロイで共有する 5 個の Worker、このデプロイで作成するもの、ロールバック用に保持する以前のデプロイ、切り替え時にプロジェクトが保持する最大の Worker 数を分けて表示します。Function が 1 個のアプリを初めてデプロイする場合、作成する Worker は 6 個です。:badge[次のリリース]{tone="next"} [Workflow SDK](/docs/storage/workflow-sdk) を使うアプリでは、ワークフローの Function と、全デプロイで共有する Worker 2 個が加わり、9 個になります。1 個の Worker に収まらないアプリは複数に分割され、計画には各 Worker のサイズも表示されます :badge[次のリリース]{tone="next"}。[大規模なアプリ](/docs/develop/large-apps)を参照してください。2 回目以降は、このデプロイで置き換わる公開中のデプロイを `live: dpl_4fJq8ZrT2mKx9WbN3cYhV (version 6f1c… at 100%)` のように表示します。（0.9.0 ではバージョンだけを表示します。）トークンもログインもないドライランでは、アカウントに依存する数を推定値として示します。

`--prebuilt` でデプロイできるのは、`upwind deploy --build-only` または `--dry-run` で作成し、それを識別する記録が付いたビルドだけです。`upwind build` によるビルドは対象外です。

**結果**。最初に URL、実行にかかった時間、各チェックへの応答を表示し、続いて整理の内容を表示します。

```console nocopy
upwind: dpl_4fJq8ZrT2mKx9WbN3cYhV is live at https://shop-edge.example.workers.dev/
  took 1 min 52 s
  checks: / 200, expected below 500 — passed; /checkout 200, expected 200 — passed
upwind: kept dpl_4fJq8ZrT2mKx9WbN3cYhV
  next: `upwind deployments` lists the deployments; `upwind rollback` goes back to the one before
```

すでに公開中のデプロイを実行すると `no new deployment was made` と表示します。チェックに失敗した場合は、エッジが配信を続けているバージョンとデプロイ、失敗の理由を表示します。初回のデプロイがチェックに失敗した場合は、配信を続けられる以前のデプロイがないことを伝えます。切り替えたものの確認できなかったデプロイは終了コード `3` で終わり、確認する方法（`upwind deploy --prebuilt`）と元に戻す方法（`upwind rollback`）を表示します。

**`--json`** を指定すると、成否にかかわらず標準出力に JSON オブジェクトを 1 つ出力します。内容は `stage`、`plan`、各チェックの期待したステータスと実際のステータスを含む `outcome`、`problems`、`exitCode` などです（[すべてのフィールド](/docs/reference/cli#upwind-deploy)）。ビルドの出力を含め、それ以外はすべて標準エラー出力に送ります。終了コードは変わりません。

**失敗時の要約**。失敗した実行の最後に、Issue にそのまま貼り付けられる要約を表示します。Upwind と Node.js のバージョン、OS、コマンド、段階、エラーの識別子、次に実行するコマンドを含みます。メッセージ、パス、アカウント、シークレット、ログの行は含みません。表示するだけで、どこにも送信しません。CLI が送る匿名の利用状況データとは別のものです。[`upwind telemetry`](/docs/reference/cli#upwind-telemetry) を参照してください。

```console nocopy
upwind: summary of this failure, with no secrets, paths, account or log in it — yours to share if you choose:
  upwind 0.10.0 · Node.js 26.15.1 · linux x64 · command deploy · stage no-credentials · error exit-1
  next: upwind deploy --dry-run
```

## デプロイが公開されるまで

安全のため、デプロイが応答するまではトラフィックを振り向けません。処理の順序は次のとおりです。

1. プロジェクトを**ビルド**します。`upwind build` に先立ってデプロイ ID（`dpl_` に 21 文字を加えたもの）を決め、全アセットに付与します。全 Function にランタイムキャッシュのホストを組み込みます。開発用データベースの内容で公開ページを生成しないよう、**ページのプリレンダリング中はストレージを公開しません**。ビルドを識別する情報を `.arkor/upwind-deploy.json` に書き出します。
2. アカウントにアクセスする前に**ビルドと設定をチェック**します（拒否される条件は [トラブルシューティング](#troubleshooting) を参照）。
3. **プロジェクトのロックを取得**し、アカウント情報を読みます。同一プロジェクトでデプロイ、ロールバック、削除を同時に実行することはできません。
4. **ストアを探し、なければ作成**して、変更のあったキャッシュ用 Worker をアップロードします。
5. **公開の準備**として、バケットにファイルを、Workers に Function を 4 件ずつ並行してアップロードします。ブラウザーで開いているページが引き続き動くように、公開中のデプロイの `/_next/static` のファイルも新しいファイルと一緒に配信します。バケットに一部のファイルが残っていない場合や、公開中のデプロイのバンドルがないかこのバージョンの Upwind で読めない場合は、警告して続行します。
6. トラフィックをまだ受け取らない**エッジの新バージョンをアップロード**します。`--message`（既定では `upwind deploy <deployment>`）のメモを付けます。
7. **チェックします**。バージョンを指定して `/__upwind/deployment` にリクエストを送り、新しいデプロイとして応答するまで最大 90 秒待ちます。続いて `deploy.checks` の各パスにアクセスします。5xx、エッジにデプロイがないことを示す応答、応答なしのいずれかで失敗します。リダイレクトはたどらず、3xx と 4xx は合格です。`{ path, expect }` の形で書いたチェックは、指定にないステータスでも失敗します（[チェック](/docs/reference/configuration#checks)）。
8. **切り替えます**。すべて合格した場合に限り、トラフィックの 100% を新バージョンに振り向けます。1 つでも失敗した場合は公開中のバージョンを維持し、失敗内容を表示します。
9. バージョンを指定せずにサイトにアクセスして、新しいデプロイとして応答することを最大 60 秒待って**確認**します。エッジの `workers.dev` での公開範囲を `workersDev` の指定に合わせて絞り込み、Cron Triggers を設定します。
10. 新しいデプロイの公開を確認したら、`keep` の件数を超えた古いデプロイを**整理**し、残したものと削除したものを表示します（[デプロイの管理とロールバック](/docs/deploy/deployments) を参照）。

**初回**のデプロイには保護すべき既存のデプロイがないため、アップロードと同時に公開し、後から確認します。チェックに失敗しても公開状態のままで、コマンドは失敗します。

途中で停止したデプロイは再実行できます。書き込み済みのものはダイジェストかデプロイ ID で再び見つけられます。

途中で接続が切れても、[切れた分はデプロイが自動で送り直します](/docs/deploy/deployments#one-command-at-a-time)。

### 終了コード

| コード | 意味                                                                                                                                                                                                                                                  |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`    | デプロイを公開し、そのデプロイとして応答することを確認済み。問題のないドライランと `--build-only` のビルドも同じです。                                                                                                                                |
| `1`    | その他の失敗。アカウントの変更前に拒否された、チェックに失敗した（`failed its checks, and nothing was switched`）、初回デプロイが公開されたものの正常に動かない、実行中に別の操作でエッジが変更された、Cron Triggers を設定できなかった場合などです。 |
| `3`    | 新しいデプロイにトラフィックを切り替えましたが、時間内にそのデプロイからの応答を確認できませんでした。反映中の可能性があります。`/__upwind/deployment` を開いて確認してください。                                                                     |
| その他 | ビルドの失敗。`next build` の終了コードです。                                                                                                                                                                                                         |

## 認証情報

手元のマシンでは、Wrangler か `cf` で一度ログインします。CI では API トークンを設定します。`CLOUDFLARE_API_TOKEN` が設定されていれば、常にログインより優先します。

### cf または Wrangler のログインを使う

`CLOUDFLARE_API_TOKEN` が未設定のとき、`upwind deploy`、`deployments`、`rollback`、`destroy` は `cf auth login` のログインを使い、それがなければ `wrangler login` のログインを使います。

```sh
cf auth login   # または: wrangler login
upwind deploy
```

- **どのログインを使うか**。先に `cf` のログインを、次に Wrangler のログインを探し、最初に見つかったものを使います。どれを使ったかは `upwind: reaching the account with the cf login` のように表示します。ログインはあっても使えない場合（トークンの期限が切れて更新できない、OS のキーチェーンを読み取れない、など）は警告を表示し、代わりにもう一方の CLI のログインを使うことはしません。
- **どのプロファイルか**。その CLI 自身がプロジェクトのディレクトリーで使うプロファイルです。`CLOUDFLARE_AUTH_PROFILE` で指定したもの、なければ `cf auth activate` や `wrangler auth activate` でディレクトリーに結び付けたもの、それもなければ既定のプロファイルを使います。
- **トークン**。アプリのコードが動く前に、CLI が保存している場所（ファイルまたは OS のキーチェーン）から読み取ります。期限が切れれば、長いビルドの途中でも更新します。更新したトークンは CLI 自身と同じように保存し直すので、CLI はそのまま使い続けられます。
- **権限とアカウント**。ログインのスコープで許されていないリクエストは Cloudflare に拒否され、実行はその応答を表示して止まります。`--scopes` でスコープを絞ってログインした場合は、指定せずにログインし直してください。ログインで複数のアカウントにアクセスできる場合は、トークンと同じく `CLOUDFLARE_ACCOUNT_ID` を設定します。

`--build-only` はログインを探しません。CI ではトークンを使ってください。ログインにはブラウザーでの操作が必要です。

### API トークンを作成する

Cloudflare ダッシュボードの **My Profile → API Tokens → Create Token** でカスタムトークンを作成します（[Cloudflare のガイド](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/)）。デプロイ先アカウントに対し、次の **Account** 権限を付与します。

| 権限                         | 用途                                                                                                                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Workers Scripts: Edit**    | エッジ、キャッシュ用 Worker、デプロイエージェント、各デプロイの Function のアップロード。エッジのバージョンとデプロイの管理、Cron Triggers と `workers.dev` での公開の設定。 |
| **Workers KV Storage: Edit** | エッジとランタイムキャッシュの KV 名前空間、および `deploy.storage` に指定した `kv` ストア。                                                                                 |
| **Workers R2 Storage: Edit** | 全デプロイのファイルを保持するバケット、プロジェクトのロック（空の R2 バケット）、および `deploy.storage` に指定した `r2` ストア。                                           |
| **D1: Edit**                 | `deploy.storage` に `d1` データベースを指定した場合のみ。                                                                                                                    |

トークンは `CLOUDFLARE_API_TOKEN` から読み取ります。トークンで複数のアカウントにアクセスできる場合は `CLOUDFLARE_ACCOUNT_ID` も設定します。1 つなら自動で特定します。アカウント ID は Cloudflare ダッシュボードのアカウントのページに表示されます。

:::caution
トークンをプロジェクトにコミットするファイルに書いたり、フラグとして渡したりしないでください。`upwind deploy` にトークン用のフラグはありません。シェル、シークレットマネージャー、CI のシークレットから読み取ってください。
:::

### 認証情報の扱い

`upwind deploy` は `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を読み取ると、**`upwind.config.ts` やビルドの実行前に、自身の環境から両方を削除します**。`upwind preview`、`deployments`、`rollback`、`destroy` も同様です。意図せず残っていた認証情報がアプリのコードに渡ることを防ぐため、`CF_ACCOUNT_ID`、`CF_API_KEY`、`CF_API_TOKEN`、`CF_EMAIL`、`CLOUDFLARE_API_KEY`、`CLOUDFLARE_API_USER_SERVICE_KEY`、`CLOUDFLARE_EMAIL` も削除します。

`cf`、Wrangler、`cloudflared`、Cloudflare の SDK が認証情報を読み取るその他の変数も削除します。対象は `CF_PAGES_UPLOAD_JWT`、`CLOUDFLARE_ACCESS_CLIENT_ID`、`CLOUDFLARE_ACCESS_CLIENT_SECRET`、`CLOUDFLARE_API_HEADERS`、`CLOUDFLARE_CUSTOM_HEADERS`、`TUNNEL_MANAGEMENT_TOKEN`、`TUNNEL_TOKEN`、`WRANGLER_BASIN_SQL_AUTH_TOKEN`、`WRANGLER_CF_AUTHORIZATION_TOKEN` です。ビルド自体でこれらの値が必要な場合は、別の名前で渡してください。

[`cf` または Wrangler のログイン](#use-a-cf-or-wrangler-login)は環境変数には入りません。CLI が保存している場所に置かれたままで、そこはあなたとして動くコードからも読み取れます。

ビルドは、トークンのあるマシンで、あなたとして動きます。両方を分けるには、トークンのない環境で `upwind deploy --build-only` を使ってビルドし、トークンのある環境で `upwind deploy --prebuilt` を使ってデプロイします。[CI からデプロイする](/docs/deploy/ci) で分け方を紹介しています。

## `deploy` の設定

`upwind deploy`、`upwind preview`、`upwind rollback` はプロジェクトの Upwind 設定の `deploy` セクションを読みます。`upwind deployments` と `upwind destroy` もプロジェクト名の取得に使います。次の順で最初に見つかったファイルを丸ごと読み、複数のファイルをマージすることはありません。

1. `upwind.config.ts` は型を使えます。指定内容を計算したり、設定またはその Promise を返す関数をエクスポートしたりできます。Node が型を取り除いて実行するため、消去できる TypeScript 構文だけを使ってください。
2. `upwind.jsonc` は同じ設定をコメント付き JSON で記述します。
3. `upwind.json` は同じ設定を通常の JSON で記述します。
4. `vercel.json` は `crons` だけを読みます。`deploy` セクションはありません。

```ts title="upwind.config.ts"
export default {
  crons: [{ path: '/api/cron/digest', schedule: '0 9 * * 1' }],
  deploy: {
    name: 'shop',
    hostnames: ['shop.example.com'],
    keep: 5,
    storage: { DB: 'd1', CACHE: 'kv', UPLOADS: 'r2' },
    secrets: ['AUTH_SECRET', 'CRON_SECRET'],
    checks: ['/', '/products'],
    images: true,
    logs: true,
  },
};
```

`deploy` オブジェクトは厳密に検証されます。不明なキーはエラーになるため、打ち間違いがあれば無視せずに処理を停止します。

| フィールド   | 型                                                                           | 既定値                            | 役割                                                                                                                                                                            |
| ------------ | ---------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`       | 文字列。`a-z`、`0-9`、連続しない `-` で 2～24 文字。先頭は英字、末尾は英数字 | `package.json` の `name` から生成 | アカウント上のプロジェクト名。各 Worker、名前空間、バケットの名前の基になります。                                                                                               |
| `workersDev` | 真偽値                                                                       | `true`                            | エッジが `<name>-edge.<subdomain>.workers.dev` で応答するかどうか。無効にするには `hostnames` に 1 件以上の指定が必要です。                                                     |
| `hostnames`  | ホスト名の配列、最大 100 件                                                  | `[]`                              | カスタムドメインやルートからエッジに送るその他すべてのホスト名。Cloudflare で自分で関連付けたうえで、ここに列挙してサイト自身のホスト名だとエッジに知らせます。                 |
| `keep`       | 0～50 の整数                                                                 | `5`                               | ロールバックできるように保持する、公開中より前のデプロイ数。`--keep` でその回だけ上書きできます。                                                                               |
| `storage`    | バインディング名を `'d1'`、`'kv'`、`'r2'` のいずれかに対応付けるオブジェクト | `{}`                              | すべての Function にバインドするストア。初回デプロイで作成し、以降は既存のものを使います。                                                                                      |
| `secrets`    | 変数名の配列、最大 100 件                                                    | `[]`                              | デプロイのたびに環境から読み取り、全 Function にシークレットとして渡す変数です。                                                                                                |
| `images`     | 真偽値                                                                       | `false`                           | エッジに Cloudflare Images をバインドし、`next/image` で画像を変換します。無効な場合は各画像をそのまま配信します。                                                              |
| `bindings`   | バインディング名を既存のリソースに対応付けるオブジェクト、最大 64 件         | `{}`                              | アカウントにすでにあるリソース。すべての Function にバインドし、作成も削除もしません。[アカウントにある既存のリソース](#resources-already-on-your-account) を参照してください。 |
| `checks`     | パスまたは `{ path, expect }` の配列、1～20 件                               | `['/']`                           | トラフィックを切り替える前に新しいデプロイにリクエストするパスです。各要素はパスか、ステータスを指定する `{ path, expect: [200] }` です。                                       |
| `cspNonce`   | `{ mode?: 'enforce' \| 'report-only', strictDynamic?: boolean }`             | 無効                              | エッジがドキュメントごとに nonce を発行します。[Content Security Policy の nonce](#content-security-policy-nonces) を参照してください。                                         |
| `logs`       | 真偽値                                                                       | `false`                           | 各 Function で Workers Logs を有効にし、Cloudflare にログを保存します。                                                                                                         |

値には次の制約があります。

- **ホスト名**は小文字で 253 文字以内、ラベルが 2 つ以上必要です（`shop.example.com` は可、`localhost` は不可）。
- `storage` と `bindings` の**バインディング名**は英字、`_`、`$` のいずれかで始め、続く 63 文字以内に英数字、`_`、`$` を使えます。デプロイ自体が使うバインディング名は指定できません（一覧は [シークレット](#secrets) を参照）。
- **シークレット名**は英字か `_` で始め、続く 127 文字以内に英数字と `_` を使えます。
- **チェック用パス**は `/` で始めます（`//` は不可）。空白を除く印字可能な ASCII 文字で 512 文字以内です。クエリー文字列も使えます。`\` を使えるのはクエリー文字列の中だけです。それより前の `\` は URL では `/` と読まれるためです。`expect` には 200～499 のステータスを 1～10 個指定します。

設定ファイルが条件に合わないと `@stayingupwind/adapter: <file>: <where>: <what>` が表示され、処理が停止します。

:::tip
アダプターがエクスポートする `UpwindConfig` 型を使うと、このファイルに書いた内容を TypeScript でチェックできます。[TypeScript でファイルをチェックする](/docs/develop/configuration#check-the-file-with-typescript)をご覧ください。
:::

## デプロイで作成されるリソース

プロジェクト名が `shop` の場合、デプロイ時にアカウント上に次のリソースを作成して保持します。同名でも自分で作成したもの以外は使いません。成果物用バケットには所有者の印（`upwind/owner.json`）があり、作成したストアもすべてそこに記録されます。Worker は、デプロイがアップロードした各バージョンに付けるタグで見分けます。タグの付いたバージョンが 1 つもない Worker があると、`deploy`、`rollback`、`destroy` は変更を加える前にその名前を示して中止します。これらの名前で自分で作った Worker が上書きまたは削除されることはありません。

| 名前                                                | 種類                         | 役割                                                                                                                                                                                                                                         |
| --------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shop-edge`                                         | Worker                       | エッジ。各デプロイに対応する**バージョン**があり、そのデプロイへの参照が固定されています。`workersDev` が `false` でなければ `workers.dev` で公開されます。                                                                                  |
| `shop-<label>-app`、`-app-2`…、`-mw`、`-go-proxy`   | Worker                       | 各デプロイの Function。アプリ（[1 個に収まらなければ](/docs/develop/large-apps)複数に分割）、ミドルウェアまたはプロキシー、利用していれば Go プロキシーです。`workers.dev` にもプレビュー URL にも公開されず、エッジだけがアクセスできます。 |
| `shop-cache`、`shop-cache-read`                     | Worker                       | ランタイムキャッシュの管理元と読み取りゲートウェイ。サービスバインディングからのみアクセスできます。                                                                                                                                         |
| `shop-prefetch`                                     | Worker                       | ビルドで Function に含めなかったファイルを、その Function がここから読み取ります。                                                                                                                                                           |
| `shop-agent`                                        | Worker                       | デプロイ時にストアへ書き込む窓口です。`workers.dev` 上で、実行中のデプロイが設定した鍵にだけ応答します。鍵が効くのは、その実行が作成・削除するデプロイだけです。                                                                             |
| `upwind:shop:edge-state`、`upwind:shop:cache-state` | KV 名前空間                  | エッジが配信に使う状態とランタイムキャッシュの状態。                                                                                                                                                                                         |
| `shop-artifacts`                                    | R2 バケット                  | 全デプロイのファイル。デプロイを整理した後も残ります。                                                                                                                                                                                       |
| `upwind:shop:kv:<BINDING>`                          | KV 名前空間                  | `deploy.storage` で指定した `kv` ストア。                                                                                                                                                                                                    |
| `shop-d1-<binding>`、`shop-r2-<binding>`            | D1 データベース、R2 バケット | `deploy.storage` で指定した `d1` または `r2` ストア。バインディング名を小文字化し、英数字以外をハイフンに変換します。                                                                                                                        |
| `upwind--shop--deploy-lock`                         | R2 バケット                  | プロジェクトのロック。デプロイ、ロールバック、削除の実行中だけ存在します。                                                                                                                                                                   |
| `shop-static`                                       | Worker                       | :badge[次のリリース]{tone="next"} `upwind deploy --static-assets` が作るサイト。このフラグでは、ほかには何も作りません。[静的サイトをデプロイする](#deploy-a-static-site) を参照してください。                                               |

デプロイではデータベースのマイグレーションを実行しません。`d1` ストアは空の状態で作成され、次のデプロイではデータの入った同じデータベースを使います。

エッジにはプロジェクトの cron ジョブ用の **Cron Triggers** も設定されます。[cron ジョブ](#cron-jobs) を参照してください。

:badge[次のリリース]{tone="next"} Workflow SDK を使うアプリには、さらに 3 種類の Worker が作られます。実行を Durable Objects に保存する `shop-workflow`、`shop-workflow-dispatch`、デプロイごとの `shop-<label>-wf` です。[Workflow SDK](/docs/storage/workflow-sdk#what-a-deploy-makes) を参照してください。

### プロジェクトが保持する Worker 数

最大 `functions × (keep + 2) + 5` 個です。保持している各デプロイ、公開中のデプロイ、チェック中の新しいデプロイの Function に、上記の 5 個を加えた数です。Function が 1 個、`keep` が既定の 5 なら最大 12 個です。:badge[次のリリース]{tone="next"} [Workflow SDK](/docs/storage/workflow-sdk) を使う場合は、ワークフローの Function も Function に数え、共有する Worker は 7 個になります。同じアプリで最大 21 個です。終わっていない実行がある古いデプロイは、さらに 1 個ずつ残します。この数は実行計画に表示され、以下のいずれかでアカウント全体が 500 個を超える場合、変更を加える前にデプロイを中止します。

- 古いデプロイを整理する前のピーク時に超える場合は、アカウントの不要な Worker を削除してください。
- 整理した後でも超える場合は、`deploy.keep`（または `--keep`）を減らすか、アカウントの不要な Worker を削除してください。

## フラグ

`upwind deploy [directory]` はプロジェクトディレクトリー（既定はカレントディレクトリー）と以下のフラグを受け取ります。未知のフラグはエラーになります。

| フラグ              | 既定値                        | 役割                                                                                                                                                                                                                |
| ------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--dry-run`         | 無効                          | ビルド、チェック、アカウント情報の読み取りを行って実行計画を表示します。変更もロックの取得も行いません。トークンも使えるログインもなければアカウント情報は読みません。                                              |
| `--build-only`      | 無効                          | デプロイ用にビルドし、`built <deployment> for a deploy; the account was not read, and nothing on it was checked` と表示して終了します。認証情報は不要で、`deploy.secrets` の値も読み取りません。                    |
| `--prebuilt`        | 無効                          | `--build-only` または `--dry-run` のビルド結果を再ビルドせずにデプロイします。`.arkor/upwind-deploy.json` の記録が `.arkor/` のバンドルと一致しない場合は拒否します。`--build-only` とは併用できません。            |
| `--webpack`         | 無効                          | :badge[次のリリース]{tone="next"} `next build --webpack` でビルドします。`--prebuilt` とは併用できません。                                                                                                          |
| `--env-file <file>` | なし                          | ファイル内の全変数を全 Function にシークレットとして渡します。複数回指定でき、後のファイルを優先します。[シークレット](#secrets) を参照してください。                                                               |
| `--keep <n>`        | `deploy.keep`、未指定なら `5` | 今回、公開中より前のデプロイをいくつ保持するかを 0～50 の整数で指定します。                                                                                                                                         |
| `--message <text>`  | `upwind deploy <deployment>`  | エッジの新バージョンに付け、`upwind deployments` に表示するメモ。最大 200 文字です。                                                                                                                                |
| `--reset-cache-key` | 無効                          | ランタイムキャッシュに新しい鍵を設定します。[キャッシュの鍵をリセットする](#resetting-the-cache-key) を参照してください。                                                                                           |
| `--json`            | 無効                          | 結果を 1 つの JSON として標準出力に出力し、それ以外はすべて標準エラー出力に送ります。[デプロイ時の表示](#what-a-deploy-prints) を参照してください。                                                                 |
| `-h`、`--help`      |                               | `upwind deploy` のヘルプを、よく使うフラグとともに表示します。                                                                                                                                                      |
| `--help-all`        |                               | すべてのフラグを含むヘルプを表示します。                                                                                                                                                                            |
| `-v`、`--version`   |                               | Upwind のバージョンを表示します。                                                                                                                                                                                   |
| `--static-assets`   | 無効                          | :badge[次のリリース]{tone="next"} すべてのページがプリレンダリングされるアプリを、ファイルだけのサイト `<name>-static` としてデプロイします。[静的サイトをデプロイする](#deploy-a-static-site) を参照してください。 |

`--dry-run` と `--prebuilt` を併用すると再ビルドせずにチェックできます。`--` 以降はすべてディレクトリーとして扱います。

## シークレット

Function に Cloudflare のシークレットとして渡るのは指定した値だけです。手元の環境の他の値は渡りません。指定方法は 2 つあります。

- **`deploy.secrets`** にはデプロイ時の環境から読み取る変数名を列挙します。環境にも `--env-file` にも設定されていない名前があると停止します。そのままデプロイすると、初めてその値を読むリクエストで Function が失敗するためです。
- **`--env-file <file>`** はファイル内の変数をすべて渡します。指定順に読み、後のファイルを優先します。さらに `deploy.secrets` に列挙した名前に環境変数が設定されていれば、そちらをファイルより優先します。

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    secrets: ['AUTH_SECRET', 'STRIPE_SECRET_KEY'],
  },
};
```

```sh
AUTH_SECRET=… STRIPE_SECRET_KEY=… pnpm exec upwind deploy
# または
pnpm exec upwind deploy --env-file .env.production
```

アプリでは開発時と同様に `process.env` から読みます。実行計画には名前だけが表示され、値は表示されません。

| ルール                                                                                                                                                                                                       | 違反時のメッセージ                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| 有効な変数名を使う                                                                                                                                                                                           | `X is not a name a Worker's variable can have`                                                                     |
| 5,120 バイト以内                                                                                                                                                                                             | `X is over the 5120 bytes a Worker's variable may hold`                                                            |
| Cloudflare の認証情報（`CLOUDFLARE_*` と [認証情報の扱い](#what-happens-to-your-credentials) にある名前）は不可                                                                                              | `X is a Cloudflare credential, and a deploy never hands one to a Function — rename it if the application needs it` |
| デプロイ自体が使うバインディング名は不可                                                                                                                                                                     | `X is a name the deployment binds for itself, so a secret cannot be called that`                                   |
| env ファイルに `__proto__` の行を含めない                                                                                                                                                                    | ``<file> declares `__proto__`, which no Worker binding can be called``                                             |
| Function あたり最大 128 変数。デプロイがバインドする 4 個とシークレットに加え、`deploy.storage` に指定があるか、`deploy.bindings` にストア、Worker、Durable Object のいずれかがあれば、さらに 1 個を数えます | `each Function would hold N variables and secrets, over the 128 a Worker may on Workers Paid`                      |

デプロイ自体が使うバインディング名は `ARKOR_CACHE`、`ARKOR_CACHE_READ`、`ARKOR_CACHE_GATEWAY_URL`、`ARKOR_CACHE_READ_GATEWAY_URL`、`ARKOR_CACHE_TOKEN`、`ARKOR_RUNTIME`、`ARKOR_PREFETCH`、`ARKOR_RESOURCE_CHANGES`、`ARKOR_RESOURCES`、`NEXT_PRIVATE_RESPONSE_CACHE_TTL`、`NEXT_DEPLOYMENT_ID` と、`deploy.storage` のバインディング名です。:badge[次のリリース]{tone="next"} ビルドにワークフローの Function が含まれる場合に限り、`UPWIND_WORKFLOW_RUN`、`UPWIND_WORKFLOW_HOOK_TOKEN`、`UPWIND_WORKFLOW_PROJECT` も使います。

**シークレットの新しい値が Function に反映されるのは新規デプロイ時だけです**。シークレットはデプロイごとに Function と一緒にアップロードします。`upwind deploy` を再実行して新しくビルドしてください。公開中のビルドを `--prebuilt` で再デプロイしても値は変わりません。ロールバック先のデプロイは当時の値を保持しています。

次の場合は、シークレットが不足しているか、値が正しくない可能性があるため警告します。デプロイは続行します。

- サインイン機能があり、シークレットに `AUTH_SECRET`、`BETTER_AUTH_SECRET`、`BETTER_AUTH_SECRETS` のどれもない場合。認証設定でシークレットを直接指定していない限り、サインインを受け付けません。[認証](/docs/storage/auth) を参照してください。
- cron ジョブがあり `CRON_SECRET` がない場合。`Authorization` ヘッダーなしでジョブを送るため、このヘッダーをチェックするルートは 401 を返します。
- cron ジョブがあり、末尾に改行があるなど、`CRON_SECRET` の値がヘッダーでそのまま送れない場合。[スケジュール実行](/docs/storage/scheduled-work#cron_secret) を参照してください。

:::prompt{title="デプロイ済みアプリにシークレットを追加する" description="名前を置き換え、値の取得元を指定してから、プロジェクトで作業するコーディングエージェントに貼り付けてください。"}
デプロイ済みアプリに `STRIPE_SECRET_KEY`（実際の名前に置き換える）というシークレットを追加してください。

1. プロジェクトの Upwind 設定（`upwind.config.ts`、または既存の `upwind.jsonc` か `upwind.json`）の `deploy.secrets` に `'STRIPE_SECRET_KEY'` を追加してください。配列がなければ作り、他の項目はすべて残してください。
2. 値をリポジトリー内に書き込まないでください。デプロイ環境（私のシェルまたは CI のシークレット）に設定するよう私に依頼するか、値が入ったバージョン管理外の env ファイルの場所を私に尋ね、`--env-file` で渡してください。
3. アプリがサーバー側だけで `process.env.STRIPE_SECRET_KEY` として読み取ることを確認してください。クライアントコンポーネントや `NEXT_PUBLIC_` 変数では決して使わないでください。
4. このプロジェクトのパッケージマネージャーで `upwind deploy --dry-run` を実行し、実行計画の `secrets:` 行に名前があり、問題が表示されていないことを確認してください。
5. `upwind deploy` を実行し、最後に `is live at` と表示されることを確認してください。

他の設定は変更しないでください。変更したファイルとデプロイ ID を報告してください。
:::

## カスタムドメイン

エッジは既定で `workers.dev` で応答します。独自ドメインで配信するには Cloudflare でドメインをエッジ Worker に関連付け、デプロイ設定にも反映します。

:::steps
1. `workersDev` を有効にして一度デプロイする

   初回は既定のままにします。ドメインがまだ関連付けられていなくても `workers.dev` 経由でエッジをチェックできます。

2. `<name>-edge` にドメインを関連付ける

   Cloudflare ダッシュボードで **Workers & Pages** を開き、`shop-edge` を選び、**Settings → Domains & Routes → Add → Custom domain** でホスト名を入力します。ドメインのゾーンが Cloudflare にある必要があります。ゾーンのルートも使えます。Cloudflare の [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) を参照してください。

3. `deploy.hostnames` にホスト名を指定する

   ```ts title="upwind.config.ts" {4}
   export default {
     deploy: {
       name: 'shop',
       hostnames: ['shop.example.com'],
     },
   };
   ```

   エッジは画像の取得元やリライト先の判定などで、これらのホスト名を同じサイトのものとして扱います。cron ジョブはサイトにアクセスできる最初のホスト名に送ります。

4. 再デプロイする

   ::pm{type="exec" cmd="upwind deploy"}

   実行計画の `reached at:` 行に両方のアドレスが表示されます。`https://shop.example.com/__upwind/deployment` を確認してください。

5. 必要なら `workers.dev` を無効にする

   ドメインが応答するようになったら `workersDev: false` を設定します。すると新しいデプロイのチェックには `hostnames` の先頭の項目を使い、切り替え後にエッジの `workers.dev` での公開範囲を絞ります。`workersDev: false` でホスト名の指定もない場合は、エッジにアクセスできないためデプロイを拒否します。
:::

:::caution
`workersDev: false` の状態でホスト名がまだ関連付けられていないと、チェック時に新しいデプロイにアクセスできません。既存のプロジェクトでは公開中のデプロイを維持し（終了コード 1）、初回は公開を確認できないまま終了します（終了コード 3）。`workers.dev` を無効にする前にドメインを関連付けてください。
:::

同じゾーンにあるほかのホスト名は、別のサイトとして扱われます。リライト先やリモート画像など、アプリがそこから取得するリクエストは、訪問者のリクエストと同じくゾーンの Workers とセキュリティー機能を通ります。エッジが[自分で取得するもの](/docs/concepts/requests#fetching-from-your-own-zone)も同様です。そのため、`*.example.com/*` のようなワイルドカードのルートをエッジに割り当てていると、`legacy.example.com` へのリライトはエッジに戻ってきます。そのホスト名には、より具体的なルートを個別に設定してください。Cloudflare では [Worker を指定しないルート](https://developers.cloudflare.com/workers/configuration/routing/routes/)も設定でき、その場合リクエストはホスト名のオリジンに届きます。

:::prompt{title="デプロイ済みのアプリをカスタムドメインで配信する" description="Cloudflare ダッシュボードでドメインをエッジ Worker に関連付けてから、プロジェクトで作業するコーディングエージェントに貼り付けてください。"}
Cloudflare ダッシュボードでこのプロジェクトのエッジ Worker（`<deploy.name>-edge`）に `shop.example.com`（自分のホスト名に置き換える）をカスタムドメインとして関連付けました。

1. プロジェクトの Upwind 設定の `deploy.hostnames` にホスト名を小文字で追加してください。必要なら配列を作り、既存の項目は残してください。`deploy.workersDev` は変更しないでください。
2. このプロジェクトのパッケージマネージャーで `upwind deploy --dry-run` を実行し、`reached at:` 行に `https://shop.example.com` があることを確認してください。
3. `upwind deploy` を実行し、最後に `is live at` と表示されることを確認してください。
4. `https://shop.example.com/__upwind/deployment` を取得し、`deploymentId` がデプロイ時に表示された ID と一致することを確認してください。ホスト名が応答しなければ知らせてください。ドメインがまだ関連付けられていないか、DNS の変更が反映中の可能性があります。

他は何も変更しないでください。設定の変更点と手順 4 の結果を報告してください。
:::

## ストレージ

D1 データベース、KV 名前空間、R2 バケットを新しく作り、すべての Function にバインドするには、`deploy.storage` に指定します。[すでにあるストア](#stores-you-already-have)は `deploy.bindings` に指定します。

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    storage: { DB: 'd1', SESSIONS: 'kv', UPLOADS: 'r2' },
  },
};
```

- **最初のデプロイで、空の状態で作られます**。すでにあるストアは、代わりに [`deploy.bindings`](#stores-you-already-have) に書けば、データごと使えます。
- **コードからは推測しません**。プロジェクトで指定していないストレージは作成しません。ストレージ SDK のアクセサーが該当する種類のストアを見つけられないと、それを要求した行でエラーになります。
- **同じ種類のストアが 1 つだけなら、バインディング名にかかわらず SDK のアクセサーから利用できます**。複数ある場合はコードで使い分けます。[ストレージ](/docs/storage/overview) を参照してください。
- **データはデプロイをまたいで残ります**。ロールバックしてもデータは戻りません。`upwind destroy` がストアを削除するのは `--include-storage` を指定した場合だけです。
- **ストレージを使ったページのプリレンダリングはできません**。デプロイ用ビルドはストレージを公開しないため、プリレンダリング中にストレージを読むと SDK の `found no storage published in this run` エラーでビルドが失敗します。該当するページではリクエスト時にストレージを読んでください。

## アカウントにある既存のリソース

`deploy.bindings` は、アカウントにすでにあるリソースを、コードで読み取るときの名前ですべての Function にバインドします。デプロイがこれらを作成、変更、削除することはありません。Upwind は自身のものとして記録しないため、ロールバック、古いデプロイの整理、`upwind destroy --include-storage` でもそのまま残ります。

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    bindings: {
      DB: { type: 'hyperdrive', id: '0123456789abcdef0123456789abcdef' },
      IMAGES_API: { type: 'service', service: 'image-worker', entrypoint: 'ImageApi' },
      REPOS: { type: 'durable-object', className: 'Repository', scriptName: 'git-worker' },
      STRIPE_KEY: {
        type: 'secrets-store-secret',
        storeId: 'fedcba9876543210fedcba9876543210',
        secretName: 'stripe_key',
      },
      IMAGES: { type: 'images' },
    },
  },
};
```

| `type`                 | フィールド                                                                                         | バインドの形式（Workers のアップロード API）                                            |
| ---------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `kv`                   | `id`: 名前空間の ID（16 進数 32 桁）                                                               | `kv_namespace`                                                                          |
| `r2`                   | `bucket`: バケット名、`jurisdiction`: 管轄区域を指定して作ったバケットの場合に `eu` など（省略可） | `r2_bucket`                                                                             |
| `d1`                   | `id`: データベースの ID（UUID）                                                                    | `d1`                                                                                    |
| `hyperdrive`           | `id`: 設定の ID（16 進数 32 桁）                                                                   | `hyperdrive`                                                                            |
| `service`              | `service`: Worker、`entrypoint`（省略可）                                                          | `service`                                                                               |
| `durable-object`       | `className`、`scriptName`                                                                          | `script_name` 付きの `durable_object_namespace`。別の Worker が所有する名前空間         |
| `secrets-store-secret` | `storeId`、`secretName`                                                                            | `secrets_store_secret`。コードでは `await env.NAME.get()` を呼び出す                    |
| `images`               | なし                                                                                               | `images`。自分のコード用。エッジへの Images のバインドは引き続き `deploy.images` で行う |

### すでにあるストアを使う

**今あるデータをそのまま使えます。** KV 名前空間と D1 データベースは ID で、R2 バケットは名前で指定します。

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    bindings: {
      SESSIONS: { type: 'kv', id: '00112233445566778899aabbccddeeff' },
      UPLOADS: { type: 'r2', bucket: 'shop-uploads' },
      DB: { type: 'd1', id: '0a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d' },
    },
  },
};
```

- **コードからは、ほかのストアと同じように使えます**。`@stayingupwind/sdk` を使い、データベースが 1 つだけなら `import db from '@stayingupwind/sdk/db'`、名前空間が複数あるなら `kv('SESSIONS')` で読み書きします。[ストレージ](/docs/storage/overview)を参照してください。
- **ほかの Worker も使い続けられます**。同じストアをバインドしているものは、すべて同じデータを読み書きします。そのため、以前のデプロイを動かしたまま、データをコピーせずに [OpenNext](/docs/get-started/from-opennext#keep-your-stores) やほかの Worker から移行できます。
- **手元には、同じ名前の専用のストアがあります**。`upwind dev`、`upwind build`、`upwind preview` がそれぞれ用意するので、アカウントのデータには触れません。
- **アプリが書き込むと、そのデータベースを読むキャッシュ済みページが更新されます**。[どの D1 データベースでも同じです](/docs/storage/database#cached-pages-that-read-the-database)。別の Worker が書き込んだ後は、アプリで `revalidateTag` か `revalidatePath` を呼び出してください。

### コードからバインディングを読む

Function のバインディングは、Cloudflare の `cloudflare:workers` モジュールの `env` にあります。使う関数の中でインポートします。

```ts title="lib/database-url.ts"
/** デプロイ後は Hyperdrive のアドレス、手元では DATABASE_URL を返す。 */
export async function databaseUrl(): Promise<string> {
  if (process.env.DATABASE_URL !== undefined) return process.env.DATABASE_URL;
  const { env } = await import(/* turbopackIgnore: true */ 'cloudflare:workers');
  return env.DB.connectionString;
}
```

```ts title="cloudflare.d.ts"
declare module 'cloudflare:workers' {
  /** このアプリが読む `deploy.bindings` のバインディング。 */
  export const env: {
    DB: { connectionString: string };
  };
}
```

`next build` と `upwind dev` は、コードを Node.js で読み込みます。Node.js にこのモジュールはないので、ファイルの先頭で `import` するとビルドが失敗します。開発中は、この例の `DATABASE_URL` のように別の方法で同じものにつなぎます。型の宣言は、アプリが読むバインディングを TypeScript に伝えるためのものです。

`@stayingupwind/sdk` を使えば、ストアのほか、`service('IMAGES_API')` と `durableObject('REPOS')` も名前で取得でき、動的なインポートは要りません。手元では、後の 2 つは `undefined` になります。

### デプロイ前のチェック

ビルドの前に、ストレージ名、シークレット名、デプロイ自体がバインドする名前と重なるバインディング名を拒否します。Upwind がプロジェクト用に作成する Worker を指定した `service` や `durable-object` も拒否します。トークンがあれば、プロジェクトのロックを取得する前にアカウントの情報を読み、存在しない参照先を拒否します。対象は KV 名前空間、R2 バケット、D1 データベース、Worker、Hyperdrive の設定、ストアにないシークレットやスコープに Workers が含まれないシークレットです。Upwind がこのプロジェクト用に作ったストアも拒否します。これは `deploy.storage` に書くものです。読み取るのはメタデータだけで、シークレットの値やストアの中身は読みません。トークンで参照先を読み取れない場合は、チェックしなかったことを表示して続行します。その場合はアップロードを受け付ける際に Cloudflare がチェックします。

**プロジェクト自身のエッジ**。`<name>-edge` への `service` バインディングは、サイトへのすべてのリクエストが通る Worker につながります。プロジェクトの初回デプロイではエッジより先に Function をアップロードするため、初回デプロイではこのバインディングを拒否します。一度このバインディングなしでデプロイしてから追加してください。

**権限**。KV と R2 は、[すべてのデプロイに共通の権限](#create-an-api-token)だけで足ります。D1 データベースをチェックするには **D1: Read**、Hyperdrive の設定をチェックするには **Hyperdrive: Read**、シークレットをチェックするには **Secrets Store: Read** が必要です。Cloudflare の [Secrets Store のドキュメント](https://developers.cloudflare.com/secrets-store/access-control/) によると、Secrets Store バインディングを持つ Worker をデプロイするトークンには **Account Secrets Store: Edit** が必要で、シークレットのスコープには Workers を含める必要があります。Upwind がシークレットを書き込むことはありません。

**手元では、** `upwind dev` と `upwind preview` が[指定したストア](#stores-you-already-have)ごとにローカルのストレージを使います。どちらもアカウントにアクセスせず、ほかのリソースはバインドしません。ほかのバインディングが必要なコードは、ドメインを向ける前にデプロイ先の `workers.dev` のアドレスでテストしてください。

**そのほかは Worker を通して使います**。キューなどの既存のリソースは、それをバインドした Worker を用意し、`service` バインディングで呼び出します。

## cron ジョブ

プロジェクトで宣言した cron ジョブ（Upwind 設定の `crons`、Upwind 設定がなければ `vercel.json` のもの）は、エッジの Cloudflare Cron Triggers で実行します。Vercel と同じく、UTC のスケジュールに沿ってサイトの指定パスに `GET` を送ります。宣言方法は [スケジュール実行](/docs/storage/scheduled-work) を参照してください。

- **各スケジュールを同時刻に発火する Cron Trigger に変換します**。Cloudflare では曜日を 1 から数えるため、`0 9 * * 1`（月曜日）は `0 9 * * 2` になります。実行する分が一致するスケジュールはトリガーを共有します。Cloudflare で実行時刻が変わるか受け付けられない場合、アカウントの変更前にデプロイを中止します。
- **ジョブは訪問者のリクエストと同様にエッジを通り**、サイトにアクセスできる最初のホスト名に送られます。`user-agent: upwind-cron/1.0` と、スケジュールを入れた `x-vercel-cron-schedule` が付き、シークレットに `CRON_SECRET` があれば `Authorization: Bearer <CRON_SECRET>` も付きます。
- **実行は 1 回だけ**で、応答を最後まで読み取ります。再試行はなく、実行が抜けることもあります。2 回実行されても、実行されなくても問題のないようにジョブを書いてください。各ジョブへの応答はエッジのログで確認できます。
- **新しいデプロイにトラフィックを切り替えた後にトリガーを設定**し、ロールバック時は戻り先のジョブに設定し直します。設定できなかった場合は新しいデプロイを公開したままコマンドが失敗します。公開中のデプロイを再デプロイすると設定できます。
- **制限**。Cloudflare の説明では、新規設定したトリガーの発火までに最大 15 分かかることがあります。またアカウント内の全 Worker 合計で、Cron Triggers の上限は Workers Free で 5 個、Workers Paid で 250 個です。Cloudflare の [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) を参照してください。

## Content Security Policy の nonce

`deploy.cspNonce` を設定すると、nonce を受け付ける Content Security Policy（報告専用を含む）がレスポンスにある場合、エッジがドキュメントごとに新しい 128 ビットの nonce を発行します。すべての `<script>` とスクリプトのプリロードに付与し、Next.js のレンダリングにも渡します。

| フィールド      | 値                           | 既定値      | 役割                                                                                                        |
| --------------- | ---------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------- |
| `mode`          | `'enforce'`、`'report-only'` | `'enforce'` | `'report-only'` では nonce を加えた適用予定のポリシーを報告専用ヘッダーで試し、適用前に報告を確認できます。 |
| `strictDynamic` | 真偽値                       | `false`     | スクリプトのディレクティブに nonce とともに `'strict-dynamic'` を追加します。                               |

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    cspNonce: { mode: 'report-only' },
  },
};
```

:::caution[nonce では、挿入した HTML は安全になりません]
エッジがストレージから配信するページ（ビルド時にプリレンダリングしたページ、その後再生成したページ、部分的にプリレンダリングしたページのシェル）は、nonce を発行する前にレンダリングされています。エッジはその中のすべての `<script>` に nonce を付与し、コンポーネントが書き出したスクリプトと、そのまま挿入した HTML に含まれるスクリプトを区別できません。CMS のフィールドや訪問者のコメントを `dangerouslySetInnerHTML` で挿入する場合などが該当し、その中のスクリプトもポリシーで許可されます。こうした HTML は、レンダリングする前にサニタイズしてください。リクエストごとにレンダリングされる部分では、Next.js が nonce を付与するのは [Next.js 自身のスクリプトと、nonce を渡した `<Script>`](https://nextjs.org/docs/app/guides/content-security-policy#how-nonces-work-in-nextjs) だけです。
:::

## キャッシュの鍵をリセットする

`shop-cache` と `shop-cache-read` は鍵を共有し、全デプロイの Function がその鍵のトークンを持ちます。デプロイの公開中に両者の鍵が異なっていると、次のメッセージでデプロイが停止します。

```text nocopy
upwind: shop-cache and shop-cache-read do not hold the same key, and a deployment is live; deploy with --reset-cache-key to give both a new one, which closes the runtime cache to every deployment but the one being made
```

`--reset-cache-key` は必ず新しい鍵を作成します。それより前のデプロイはすべて `upwind deployments` で `key reset` と表示され、**ロールバック先にできなくなります**。各 Function が古い鍵のトークンを持っているためです。必要な場合にだけ使ってください。

## 静的サイトをデプロイする :badge[次のリリース]{tone="next"}

`upwind deploy --static-assets` は、すべてのページがビルド時に完成するアプリを、[Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/) のファイルとしてデプロイします。一緒に置くのは、同じ URL に対してページの HTML と Next.js のルーターが求めるデータのどちらを返すかを選ぶ、小さな Worker 1 つだけです。Function、KV 名前空間、R2 バケットは作らないため、[始める前に](#before-you-begin)のうち Workers Paid、KV、R2 は不要です。このフラグを付けなければ、通常のデプロイになります。

::pm{type="exec" cmd="upwind deploy --static-assets --dry-run"}

::pm{type="exec" cmd="upwind deploy --static-assets"}

- **通常のサイトとは別の、2 つ目のサイトになります。** プロジェクト名が `shop` なら Worker は `shop-static`、URL は `https://shop-static.<subdomain>.workers.dev` です。どちらのデプロイも、もう一方のサイトを読んだり変更したりしません。ドメインの切り替えは自分で行います。
- **公開先は `workers.dev` だけです。** アカウントに `workers.dev` サブドメインが必要です。トークンに必要な権限は **Workers Scripts: Edit** だけです。
- **すぐに公開されます。** `deploy.checks` は実行されず、切り替え前のバージョンもありません。サイトを開いて自分で確認してください。ビルドに失敗すると、その終了コードをそのまま返します。静的デプロイでの `3` は、切り替えの確認が取れなかったことではなく、公開前のビルド失敗を示します。
- 静的デプロイはプロジェクトをロックしません。古いビルドが後から完了して新しい版を上書きしないよう、同じサイトへのデプロイは 1 件ずつ実行してください。
- **Upwind が作っていない同名の Worker は置き換えません。** Upwind は自分が作った Worker に `upwind-static-assets` というタグを付けます。`<name>-static` がすでに使われている場合は、別の `deploy.name` を選んでください。最初のデプロイはファイルを送る前に Worker を作るため、途中で止まると中身のない Worker が残ります。次のデプロイがそれを使い、`upwind destroy` なら削除します。

`--json` とプロジェクトディレクトリーの指定は、通常のデプロイと同じように使えます。`--dry-run` はビルド、ビルド結果のチェック、実行計画の表示だけを行い、トークンがあってもアカウントを読み取りません。名前が使用済みの場合や `workers.dev` サブドメインがない場合は、実際のデプロイで見つかります。`--build-only`、`--prebuilt`、`--env-file`、`--keep`、`--message`、`--reset-cache-key` は `--static-assets` と併用できません。

### 静的サイトで使えるもの

- 全体がプリレンダリングされる App Router のページ（URL に関する設定は既定のまま）。クライアントコンポーネント、`<Link>` によるページ遷移とプリフェッチも使えます。
- `generateStaticParams` がすべてのパラメーターを返し、`export const dynamicParams = false` を指定した動的ルート。Next.js は `cacheComponents` との併用を拒否するため、`cacheComponents` を有効にしたアプリでは動的ルートを使えません。
- ビルド中に `notFound()` を呼んだページ（404 で返します）と `redirect()` を呼んだページ（リダイレクトを返します）。何もないパスには、アプリの `app/not-found` を返します。
- `public/` のファイル（ファイル名は問いません）と、ビルド時にファイルとして完成するメタデータ。`robots`、`sitemap`、`manifest`、`favicon.ico`、アイコンと Open Graph の画像ファイルが該当します。
- `unoptimized` を付けた `next/image`、または `next.config` で `images.unoptimized: true` を指定した場合の `next/image`。

末尾のスラッシュは Next.js と同じようにリダイレクトします。`/_next/static/` のファイルは 1 年間キャッシュされます。ページはブラウザーが毎回問い合わせ、変更がなければ 304 を受け取ります。ファイル名を別の表記（`/%73ample.txt` など）で指定すると、Cloudflare が通常の表記にリダイレクトすることがあります。ページとファイルが応答するのは `GET` と `HEAD` だけです。

### 静的サイトで拒否するもの

設定はビルドの前に、ビルド結果はアカウントを読み取る前に確認します。次のものがあると、該当するものを示すメッセージを表示してデプロイを中止します。

| プロジェクトにあるもの                                                                                               | 表示されるメッセージ                                                                                        |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| リクエスト時にレンダリングするページ                                                                                 | `no complete static page and client payload found for …`                                                    |
| ビルドが列挙していないパラメーターを受け付ける動的ルート（一部だけの場合も含む）                                     | `rendered on demand for parameters the build did not list: …`                                               |
| ISR（`revalidate` の時間指定）                                                                                       | `ISR requires a runtime for …`                                                                              |
| Route Handler（`route.ts`）と、コードで生成する画像（`opengraph-image.tsx`）                                         | `route handlers and generated metadata images are not supported: …`                                         |
| Pages Router のページと API ルート                                                                                   | `only App Router pages are supported: …`                                                                    |
| Server Action                                                                                                        | `Next.js Server Actions require a runtime`                                                                  |
| `next.config` の `redirects`、`rewrites`、`headers` と、インターセプトルート                                         | `Static Assets applies no redirect, rewrite or header rule, …`                                              |
| `basePath`、`assetPrefix`、`trailingSlash`、`skipTrailingSlashRedirect`、`i18n`                                      | `Static Assets supports the default URL settings only, …`                                                   |
| ミドルウェア（`proxy.ts`）、cron ジョブ、ワークフロー、Durable Objects、ルートゲート                                 | `the build has …, which need a runtime`                                                                     |
| `output: 'export'`                                                                                                   | `the build has no routes, which is what output: 'export' leaves. …`                                         |
| リクエスト時にレンダリングする `app/not-found`                                                                       | `the build has no finished not-found page to answer a path with nothing at it: …`                           |
| 最適化が必要な画像                                                                                                   | `Static Assets cannot optimize next/image at …`                                                             |
| `deploy.hostnames`、`storage`、`bindings`、`secrets`、`cspNonce`、`images`、`workersDev: false`、`/` 以外の `checks` | `Static Assets supports workers.dev without custom domains, bindings, secrets or other runtime settings, …` |
| 25 MiB を超えるファイル、または 100,000 個を超えるファイル                                                           | `… bytes, and Cloudflare takes files of up to …` または `… files, and Cloudflare takes up to …`             |

画像の確認ではビルドが書き出した HTML を読むため、ブラウザーでだけ表示される画像は見つけられません。Workers Free で Cloudflare が受け付けるファイルは 20,000 個までで、それを超えるとデプロイが警告します。`/__upwind_static/` 以下のパスはサイト自身が使います。

### 静的サイトを前のバージョンに戻す、削除する

- **前のバージョンには Cloudflare で戻します。** デプロイするたびに Worker `<name>-static` の新しいバージョンができます。Cloudflare のダッシュボードでこの Worker の **Deployments** を開き、以前のものに[ロールバック](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/)してください。実行中のデプロイがあれば、先に終わるのを待ちます。デプロイは終わった時点で公開されるため、戻したバージョンが置き換わってしまいます。`upwind deployments` と `upwind rollback` は静的サイトを扱わず、`deploy.keep` と `deploy.logs` も静的サイトには効きません。
- **デプロイ前から開いているタブでは、ファイルが見つからないことがあります。** デプロイはすべてのファイルを置き換えます。そのため、以前に開いたページが前のビルドのスクリプトを求めて 404 になることがあります。ページを読み込み直せば直ります。
- **応答のなかったアップロードは、届いているかもしれません。** サイトの公開中に接続が切れると、デプロイは `<name>-static may already have this build: …` と表示して失敗します。再試行すると現在のプロジェクトをビルドし直すため、公開内容が変わることがあります。先に Worker のデプロイ履歴とビルドに使うソースやデータを確認してください。最初のデプロイでは、アップロードの応答を受け取ってから URL を有効にします。Cloudflare がファイルやアップロードを拒否した場合、メッセージは `nothing was published` で始まります。
- **削除したサイトがデプロイで復活することはありません。** デプロイの途中で `<name>-static` が削除されると、デプロイは `nothing was published: <name>-static was deleted while this deploy ran. …` と表示して失敗します。Worker を新しく作るのは、開始時に同名の Worker がなかったデプロイだけです。その間に別の Worker が同じ名前で作られていても、手を加えません。
- **`upwind destroy --yes` で削除されます。** プロジェクトのほかのものと一緒に削除します。静的サイトしかないプロジェクトも削除できます。

## 上限

| 項目                                    | 上限                        | 根拠                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| アカウントあたりの Worker 数            | 500                         | Workers Paid。超える場合はデプロイを拒否します。                                                                                                                                                                                                                                                                                     |
| Function あたりの変数とシークレット     | 128                         | Workers Paid。                                                                                                                                                                                                                                                                                                                       |
| 変数またはシークレット 1 個のサイズ     | 5,120 バイト                | Cloudflare。                                                                                                                                                                                                                                                                                                                         |
| 展開後の Function 1 個のサイズ          | 64 MiB（67,108,864 バイト） | Cloudflare の上限で、どのプランでも同じです。`upwind deploy` は、上限を超える Function から大きな事前生成ページを外に出し、それでも超えるアプリは複数の Function に分割します :badge[次のリリース]{tone="next"}。0.10.0 までは、そのようなアプリのビルドは失敗します。[大規模なアプリ](/docs/develop/large-apps)を参照してください。 |
| Function 1 個の起動                     | CPU 時間 1 秒               | Cloudflare の上限で、どのプランでも同じです。起動にこれより長くかかる Function はアップロード時に拒否されます。Function に含まれるコードが多いほど起動は長くなります。[分割のコスト](/docs/develop/large-apps#what-a-split-costs)を参照してください。                                                                                |
| Cloudflare が保持するエッジのバージョン | 最新 100 件                 | `keep` の設定にかかわらず、それより古いデプロイにはロールバックできません。                                                                                                                                                                                                                                                          |
| アカウントあたりの Cron Triggers        | 5（Free）、250（Paid）      | Cloudflare。                                                                                                                                                                                                                                                                                                                         |
| `deploy.keep` / `--keep`                | 0～50                       | Upwind。                                                                                                                                                                                                                                                                                                                             |
| `deploy.hostnames`、`deploy.secrets`    | 各 100 件                   | Upwind。                                                                                                                                                                                                                                                                                                                             |
| `deploy.bindings`                       | 64 件                       | Upwind。                                                                                                                                                                                                                                                                                                                             |
| `deploy.checks`                         | 1～20 件                    | Upwind。                                                                                                                                                                                                                                                                                                                             |
| `--message`                             | 200 文字                    | Upwind。                                                                                                                                                                                                                                                                                                                             |
| プロジェクトあたりの cron ジョブ        | 100                         | Upwind。                                                                                                                                                                                                                                                                                                                             |

プロジェクトのロックは、コマンドが保持している間 R2 バケットを 1 個使い、コマンドごとに管理 API リクエストを 2 回追加で消費します。[R2 の上限](https://developers.cloudflare.com/r2/platform/limits/) に含まれます。Workers、KV、R2、D1、Images の利用料は通常どおり自分のアカウントに請求されます。

## デプロイが拒否するビルド

次の機能があると、アカウントを変更する前に各メッセージを表示してデプロイを中止します。

- **独自の Durable Objects** の場合は `the build has Durable Objects of its own (…), which a self-hosted deployment does not bind yet`。クラスを専用の Worker としてデプロイし、その名前空間を `deploy.bindings`（`type: 'durable-object'` と `scriptName`）でバインドしてください。`upwind deploy --dry-run` は、各クラスを置く Worker と、必要になる SQLite の初期化を案として表示します。
- **Workflow SDK のワークフロー**の場合、Upwind 0.10.0 までは `the build runs workflows, and a self-hosted deployment runs no workflow World yet`。:badge[次のリリース]{tone="next"} デプロイ先で実行できます。[Workflow SDK](/docs/storage/workflow-sdk) を参照してください。
- **Cloudflare Workflows** の場合は `the build has Cloudflare Workflows, which require a host that provisions a scoped Workflow execution service`
- **ルートゲート**の場合は ``the build declares route gates, which `upwind deploy` does not bind yet; deploy it with a host that binds those gates``
- **Container が必要な Function**（ネイティブ依存あり）の場合は `Native-dependent Functions require a Container-capable host. Automatic Container image construction and deployment are not supported by this CLI yet.` :badge[次のリリース]{tone="next"} 先にビルドが止まり、[アドオンの代わりに使うもの](/docs/develop/npm-packages#native-addons)を示します。
- **Node.js ネイティブビルド**（`upwind build --target=node`）の場合は ``this is a native Node artifact; use `upwind start`, or rebuild for Cloudflare before deploying``。[Node.js にデプロイする](/docs/deploy/node) を参照してください。

## トラブルシューティング

ビルドしなくても見つかる問題は、`upwind: the deploy stopped before building: …` の下に、それぞれの `fix:`（直し方）とともに表示されます。ビルド後に見つかった問題は、`upwind: one thing stops this deployment:` または `upwind: N things stop this deployment:` の下にまとめて表示されます。

| メッセージ                                                                                                                                                                                           | 対処法                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used, and a deploy reaches your Cloudflare account with one of them`                                                           | 実行環境に `CLOUDFLARE_API_TOKEN` を設定するか、手元のマシンなら [`cf` または Wrangler](#use-a-cf-or-wrangler-login) でログインしてください。                                                                                                                         |
| `the API token reaches no account; give it access to the one to deploy to`                                                                                                                           | Cloudflare でトークンのアカウントリソースを編集してください。                                                                                                                                                                                                         |
| `the API token reaches N accounts; name one in CLOUDFLARE_ACCOUNT_ID`                                                                                                                                | `CLOUDFLARE_ACCOUNT_ID` を設定してください。                                                                                                                                                                                                                          |
| ``the project's package name cannot be a name on a Cloudflare account; set `deploy.name` in …``                                                                                                      | `deploy.name` を設定してください。                                                                                                                                                                                                                                    |
| `@stayingupwind/adapter is not installed in <dir>, and a deployment is built with it — install it`                                                                                                   | `@stayingupwind/adapter` を開発用の依存パッケージとして追加してください。                                                                                                                                                                                             |
| `the @stayingupwind/adapter installed in <dir> cannot read a deploy configuration; install matching upwind packages`                                                                                 | アダプターが CLI より古いバージョンです。同じリリースまたはチェックアウトのものを使ってください。                                                                                                                                                                     |
| `@stayingupwind/adapter <v> is installed in <dir>, and this is upwind <v> — install the same version of both`                                                                                        | `upwind` と `@stayingupwind/adapter` を同じバージョンでインストールしてください。                                                                                                                                                                                     |
| `the build finished, and .arkor/bundle.json is …, not <deployment>'s: the project's next.config has to name @stayingupwind/adapter…`                                                                 | `next.config` で `adapterPath` を設定してください（[設定](/docs/develop/configuration) を参照）。                                                                                                                                                                     |
| ``--prebuilt deploys what `upwind deploy --build-only` built, and nothing it built is here; build with it first — `upwind build` leaves a build for `upwind preview`, which a deploy does not take`` | 先に `upwind deploy --build-only` を実行するか、`--prebuilt` を外してデプロイしてください。                                                                                                                                                                           |
| `` the bundle in <dir> is <deployment>, and the deploy build note names …; build it again with `upwind deploy --build-only` ``                                                                       | `--build-only` の後で `.arkor/` が他の処理で再ビルドされています。もう一度ビルドしてください。                                                                                                                                                                        |
| `the <name> Function was built without the runtime cache's host, so it would answer every cache read a miss…`                                                                                        | `upwind build` や `next build` で作ったビルドは使えません。`upwind deploy` または `upwind deploy --build-only` で作成してデプロイしてください。                                                                                                                       |
| :badge[次のリリース]{tone="next"} `the build uses the Workflow SDK, and was built without the World a deployment runs it on, so no workflow would start; …`                                          | `next build` ではなく、`upwind deploy` か `upwind deploy --build-only` で作ったビルドをデプロイしてください。[Workflow SDK](/docs/storage/workflow-sdk) を参照してください。                                                                                          |
| `deploy.secrets names X, which neither the environment nor an --env-file sets…`                                                                                                                      | 環境変数か env ファイルに `X` を設定するか、`deploy.secrets` から削除してください。                                                                                                                                                                                   |
| `deploy.workersDev is false and deploy.hostnames names nothing, so nothing would reach the edge`                                                                                                     | ホスト名を追加するか、`workersDev` を再び有効にしてください。                                                                                                                                                                                                         |
| `deploy.storage names X, which the host binds in every Function itself`                                                                                                                              | バインディング名を変更してください。                                                                                                                                                                                                                                  |
| `deploy.bindings names X, which the deployment binds in every Function itself; …`、`deploy.bindings and deploy.storage both name X; …`、`deploy.bindings names X, which is also a secret's name; …`  | `deploy.bindings` のバインディング名を変更してください。                                                                                                                                                                                                              |
| `deploy.bindings.X refers to …, which the account does not hold; …`                                                                                                                                  | アカウントにリソースを作成するか、ID や名前を修正してください。デプロイ時には作成されません。管轄区域を指定して作った R2 バケットでは、`jurisdiction` も指定してください。                                                                                            |
| `deploy.bindings.X refers to …, which upwind deploy made for deploy.storage's Y and deletes with the project's storage; …`                                                                           | プロジェクト自身のストアです。`deploy.storage` に残し、`deploy.bindings` から外してください。                                                                                                                                                                         |
| `deploy.storage's A and B would both be <name>; rename one`                                                                                                                                          | 2 つのバインディング名が同じストア名になります。片方の名前を変更してください。                                                                                                                                                                                        |
| `the <name> Function is N bytes, over the 67108864 a Worker may be`                                                                                                                                  | Worker に収まらない大きさの Function です。[大規模なアプリ](/docs/develop/large-apps) を参照してください。                                                                                                                                                            |
| `keeping K deployments of F Functions each would take W Workers, over the 500…; lower deploy.keep`                                                                                                   | `deploy.keep` を減らしてください。                                                                                                                                                                                                                                    |
| `the account has no workers.dev subdomain…`                                                                                                                                                          | ダッシュボードの Workers 設定で `workers.dev` サブドメインを選んでください。                                                                                                                                                                                          |
| `the project <name> was last deployed by the package <other>, and this is the package <this>, whose name comes to the same project name…`                                                            | 2 つのパッケージが同じプロジェクト名になっています。こちらの `deploy.name` に別の名前を設定してください。パッケージ名を変更しただけの同じプロジェクトなら、`<name>` を設定してください。                                                                              |
| `the Worker <worker> is already on the account, and was not made by upwind deploy for <name>…`                                                                                                       | 同名の Worker がすでにあり、デプロイでアップロードされたバージョンがありません。その Worker の名前を変えるか削除してください。または別の `deploy.name` を選んでください。`rollback` と `destroy` も中止します。                                                       |
| `the bucket <name>-artifacts is already on the account, and was not made by upwind deploy for <name>…`                                                                                               | 同名のバケットがすでにあり、このプロジェクトのデプロイによる所有者の印がありません。初回デプロイがバケット作成中に停止した場合（所有者の印がないと表示されます）、バケットは空なので削除して再実行してください。それ以外の場合は別の `deploy.name` を選んでください。 |
| `… was made by another run as this one went to make it…`                                                                                                                                             | 同じプロジェクトの別のデプロイが実行中です。完了を待って再実行してください。                                                                                                                                                                                          |
| `could not acquire the project lock upwind--<name>--deploy-lock…`                                                                                                                                    | [デプロイの管理とロールバック](/docs/deploy/deployments) を参照してください。                                                                                                                                                                                         |
| `<deployment> failed its checks, and nothing was switched: the edge serves version <id>, of <deployment> as before`                                                                                  | 新しいデプロイがチェックに 5xx や `expect` にないステータスを返したか、応答しませんでした。この行の下に理由が列挙されます。アプリを修正して再デプロイしてください。                                                                                                   |
| `<deployment> was given the edge's traffic, and <host> did not answer as it in time; it may still be on its way`                                                                                     | 終了コード 3。1 分ほど待ってサイトの `/__upwind/deployment` を開くか、`upwind deploy --prebuilt` を実行してください。再デプロイせずに確認だけを行います。初回デプロイでは新しい `workers.dev` の名前解決に時間がかかることがあります。                                |
| `the edge's traffic is split (…); a deploy switches from one version that takes all of it`                                                                                                           | ダッシュボードでエッジのトラフィックが分割されています。1 バージョンに 100% を割り当てて再実行してください。                                                                                                                                                          |
| `the edge's deployment changed while this run checked …; this run switched nothing and put nothing back — run it again`                                                                              | 実行中に別の操作でエッジが変更されました。再実行してください。                                                                                                                                                                                                        |
| `<METHOD> <path> did not reach Cloudflare: fetch failed`、`the deploy agent could not be reached for <METHOD> <path>`                                                                                | 接続が切れました。`GET` ならネットワークを確認してください。アップロードは Node.js 26 で何度も切れることがあるため、24 を使います（`npx -y -p node@24 -c "upwind deploy"`）。ロックで拒否されたら、先に[解除](/docs/deploy/deployments#one-command-at-a-time)します。 |
| `<host> could not be reached: …; trying again` または `the connection to <host> broke off after … MB: …; trying again`                                                                               | 少なくとも 2 分間は自動で送り直すため、対応は不要です。それでも終了した場合は、VPN やプロキシーも含めてネットワークを確認し、もう一度実行してください。                                                                                                               |
| `Cloudflare answered <METHOD> <path> with <status>: …`                                                                                                                                               | Cloudflare がリクエストを拒否しました。403 なら通常はトークンの権限不足です。429 や 5xx が返った読み取りや、安全に繰り返せる書き込みは、すでに最大 5 回試行しています。                                                                                               |
| `warning: the files of <deployment>, the live deployment, are not carried over (…); its pages still open may lose them`                                                                              | デプロイは続行しています。以前から開いているページは再読み込みが必要な場合があります。理由がバンドルのバージョンなら、公開中のデプロイは新しい Upwind によるものです。すべての環境で同じバージョンを使ってください。                                                  |
| `warning: the deployment is live, and older ones were not cleaned up: …; the next deploy tries again`                                                                                                | 対応は不要です。次回デプロイ時に整理します。                                                                                                                                                                                                                          |

## 関連ページ

::::cards
:::card{title="ビルドをプレビューする" href="/docs/deploy/preview"}
`.arkor/` をデプロイ先と同じ仕組みでローカル配信し、デプロイ時と同じチェックを CI で実行します。
:::

:::card{title="デプロイの管理とロールバック" href="/docs/deploy/deployments"}
デプロイの一覧表示、ロールバック、デプロイで作成したものの一括削除を行います。
:::

:::card{title="CI からデプロイする" href="/docs/deploy/ci"}
GitHub Actions で、ビルド時には認証情報を使わず、デプロイ時だけ使います。
:::

:::card{title="CLI リファレンス" href="/docs/reference/cli"}
`upwind` の全コマンドとフラグを紹介します。
:::
::::
