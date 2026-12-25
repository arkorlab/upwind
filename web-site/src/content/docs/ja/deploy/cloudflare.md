---
title: Cloudflare にデプロイする
description: '`upwind deploy` で自分の Cloudflare アカウントにアプリをデプロイします。必要なトークン、`deploy` の設定、アカウントに作成されるリソース、公開の仕組み、シークレット、カスタムドメイン、すべてのエラーを説明します。'
sidebar: Cloudflare
---

`upwind deploy` はプロジェクトをビルドし、自分の Cloudflare アカウントにデプロイします。手前にエッジ Worker、その後ろにランタイムキャッシュを置き、デプロイごとの Function をそれぞれ独立した Worker として配置します。新しいデプロイからの応答でデプロイ ID を確認し、指定したチェックを通過してからエッジを切り替えるので、壊れたビルドにトラフィックが流れることはありません。ここでは、手元や CI から自分の Cloudflare アカウントに Upwind アプリを公開する方法を説明します。

## 始める前に

- **Workers Paid プランの Cloudflare アカウント**。デプロイでは Workers Paid の上限（アカウントあたり Worker 500 個、Worker あたり変数 128 個）を前提に制限を設けています。Next.js アプリにはこの枠が必要です。Workers Free では上限が低く、それを超えるとアップロード時に Cloudflare が拒否します。
- **アカウントで設定した `workers.dev` サブドメイン**。ビルドを公開前に配置するための Worker には `workers.dev` 経由でアクセスするため、サブドメインが未設定なら変更を加える前にデプロイを中止します。Cloudflare ダッシュボードの Workers の設定で選んでください。
- [API トークンを作成する](#create-an-api-token) に記載の権限を持つ **API トークン**。手元のマシンでは、 `cf` または Wrangler のログインでも代わりになります（[cf または Wrangler のログインを使う](#use-a-cf-or-wrangler-login)）。
- **Node.js 24.10 以降**と、`next.config` で `@stayingupwind/adapter` を指定しているプロジェクト（`create-upwind` で作成したアプリはすべて設定済みです）。`upwind` と `@stayingupwind/adapter` のバージョンはそろえてください。
- **ビルドできるプロジェクト**。先に `upwind build` を一度実行してください。デプロイ時は同じビルドにいくつかの処理を追加して実行します。

### API トークンを作成する

Cloudflare ダッシュボードのプロフィールアイコンから **Settings** を開き、**User settings → API credentials → API tokens → Create token** に進みます（[Cloudflare のガイド](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/)）。**Policies** で **Start from scratch**、**Start with an Account policy** の順に選び、デプロイ先アカウントに対し、次の **Account** 権限を付与します。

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

### cf または Wrangler のログインを使う

手元のマシンでは、トークンなしでもデプロイできます。`CLOUDFLARE_API_TOKEN` が未設定のとき、`upwind deploy`、`deployments`、`rollback`、`destroy` は `cf auth login` のログインを使い、それがなければ `wrangler login` のログインを使います。

```sh
cf auth login   # または: wrangler login
upwind deploy
```

- **どのログインを使うか**。先に `cf` のログインを、次に Wrangler のログインを探し、最初に見つかったものを使います。どれを使ったかは `upwind: reaching the account with the cf login` のように表示します。ログインはあっても使えない場合（トークンの期限が切れて更新できない、OS のキーチェーンを読み取れない、など）は警告を表示し、代わりにもう一方の CLI のログインを使うことはしません。
- **どのプロファイルか**。その CLI 自身がプロジェクトのディレクトリーで使うプロファイルです。`CLOUDFLARE_AUTH_PROFILE` で指定したもの、なければ `cf auth activate` や `wrangler auth activate` でディレクトリーに結び付けたもの、それもなければ既定のプロファイルを使います。
- **トークン**。アプリのコードが動く前に、CLI が保存している場所（ファイルまたは OS のキーチェーン）から読み取ります。期限が切れれば、長いビルドの途中でも更新します。更新したトークンは CLI 自身と同じように保存し直すので、CLI はそのまま使い続けられます。
- **権限とアカウント**。ログインのスコープで許されていないリクエストは Cloudflare に拒否され、実行はその応答を表示して止まります。`--scopes` でスコープを絞ってログインした場合は、指定せずにログインし直してください。ログインで複数のアカウントにアクセスできる場合は、トークンと同じく `CLOUDFLARE_ACCOUNT_ID` を設定します。

`CLOUDFLARE_API_TOKEN` が設定されていれば、常にログインより優先します。`--build-only` はログインを探しません。CI ではトークンを使ってください。ログインにはブラウザーでの操作が必要です。

## 認証情報の扱い

`upwind deploy` は `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を読み取ると、**`upwind.config.ts` やビルドの実行前に、自身の環境から両方を削除します**。`upwind preview`、`deployments`、`rollback`、`destroy` も同様です。意図せず残っていた認証情報がアプリのコードに渡ることを防ぐため、`CF_ACCOUNT_ID`、`CF_API_KEY`、`CF_API_TOKEN`、`CF_EMAIL`、`CLOUDFLARE_API_KEY`、`CLOUDFLARE_API_USER_SERVICE_KEY`、`CLOUDFLARE_EMAIL` も削除します。

[`cf` または Wrangler のログイン](#use-a-cf-or-wrangler-login)は環境変数には入りません。CLI が保存している場所に置かれたままで、そこはあなたとして動くコードからも読み取れます。

これでリスクは減りますが、完全には隔離できません。同じユーザーとして動くコードからは、OS を介してプロセス起動時の環境を読み取れるためです。トークンがある環境でビルドを絶対に実行させたくない場合は、処理を分けてください。トークンのない環境で `upwind deploy --build-only` を使ってビルドし、トークンのある環境で `upwind deploy --prebuilt` を使ってデプロイします。[CI からデプロイする](/docs/deploy/ci) で分け方を紹介しています。

:::prompt{title="このアプリを初めて Cloudflare にデプロイする" description="環境変数 CLOUDFLARE_API_TOKEN を設定するか、手元のマシンで cf または Wrangler にログインしてから、プロジェクトで作業するコーディングエージェントに貼り付けてください。"}
`upwind deploy` でこの Upwind アプリを私の Cloudflare アカウントにデプロイしてください。

1. ツールを確認してください。プロジェクトの package.json のバージョン範囲ではなく、`node_modules` 以下にある `upwind` と `@stayingupwind/adapter` の各 `package.json` からインストール済みバージョンを読み、両者が同じであることを確認してください。`upwind deploy` は別バージョンのアダプターを拒否します。0.5.0 より古ければ、そこで止めて Upwind の更新を促してください。0.4.0 に `upwind deploy` はありません。
2. 認証情報の値を表示せずに、`CLOUDFLARE_API_TOKEN` が設定済みか確認してください（例 `test -n "$CLOUDFLARE_API_TOKEN" && echo set`）。未設定でも `upwind` が 0.8.0 以降なら、`cf` または Wrangler のログインを代わりに使えます。そのまま進み、手順 5 のドライランで `upwind: reaching the account with the` に続けてログインの名前が表示されることを確認してください。表示されなければ止めて、トークンの設定かログインを私に依頼してください。`upwind` が 0.8.0 より古ければログインは使えないため、止めてトークンの設定を依頼してください。トークンやシークレットの値は決してファイルに書き込まないでください。
3. `upwind.config.ts` を開いてください（なければプロジェクトルートに `export default { … };` の形で作成）。`deploy` セクションを追加し、アカウント上のプロジェクト名を `name` に設定してください。英字で始め、英小文字、数字、連続しないハイフンで 2～24 文字にします。すでに `upwind.jsonc` または `upwind.json` があれば、そちらを編集してください。`upwind.config.ts`、`upwind.jsonc`、`upwind.json` の順で最初に見つかったファイルだけが読み込まれます。既存の `crons` などのキーは残してください。これらのファイルがなく `vercel.json` に `crons` がある場合、その `crons` を作成するファイルにコピーしてください。Upwind の設定ファイルがあると `vercel.json` は読み込まれなくなります。
4. サインイン機能や cron ジョブがある場合は、必要なシークレット（`AUTH_SECRET`、`CRON_SECRET` など）を私に確認し、名前を `deploy.secrets` に追加して、環境変数に値を設定するよう私に依頼してください。
5. `upwind deploy --dry-run` を実行してください。プロジェクトがビルドされ、実行計画が表示されます。問題があればプロジェクト内で修正できるものを直して再実行してください。アカウント側の問題（workers.dev サブドメインがない、Worker 数が多すぎる、名前が使用済みなど）があれば止めて報告してください。
6. `upwind deploy` を実行してください。成功時には `<deployment> is live at <url>` が表示され、終了コード 0 を返します。エッジがトラフィックを受け始めたものの時間内に応答しなければ終了コードは 3 です。
7. `<url>` と `<url>__upwind/deployment` を取得して動作を確認してください。後者のレスポンスは JSON で、`deploymentId` が実行時に表示されたデプロイ ID と一致するはずです。

アプリのコードや `next.config` を含め、Upwind の設定以外のファイルは変更しないでください。選んだプロジェクト名、URL、デプロイ ID、デプロイ時に表示されたすべての警告を報告してください。
:::

## 初めてデプロイする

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

2. 認証情報を設定する

   ```sh
   export CLOUDFLARE_API_TOKEN=… # 「API トークンを作成する」で取得したトークン
   export CLOUDFLARE_ACCOUNT_ID=… # トークンが複数のアカウントにアクセスできる場合のみ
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

**ビルドの前**。ビルドしなくても見つけられる問題があれば、デプロイはビルドの前に停止します。アカウントにアクセスするデプロイなのに `CLOUDFLARE_API_TOKEN` も使える `cf` または Wrangler のログインもない、アダプターがないか CLI と同じバージョンでない、ホスト名なしで `deploy.workersDev: false` を指定している、使えないバインディング名がある、`deploy.secrets` の名前に値がどこにも設定されていない、といった場合です。何が問題か、何もビルドも変更もしていないこと、直し方、再実行するコマンドを表示します。トークンの入力を求めたり、トークンを表示したりすることはありません。`--dry-run` と `--build-only` はどちらもなくても実行でき、アカウントの情報を読み取らなかったことを表示します。

```console nocopy
upwind: the deploy stopped before building: nothing was built, nothing on the account changed, and whatever is live stays live.
  - CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used, and a deploy reaches your Cloudflare account with one of them
    fix: log in with `cf auth login` or `wrangler login`; or make an API token (https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) with the permissions upwind deploy needs (https://www.stayingupwind.com/docs/deploy/cloudflare#create-an-api-token), and set CLOUDFLARE_API_TOKEN in this shell's environment or your CI's secrets — never in upwind.config.ts or the repository
  then run: upwind deploy
  to see the plan without an account: upwind deploy --dry-run
```

**実行計画**では、このデプロイの Function、全デプロイで共有する 5 個の Worker、このデプロイで作成するもの、ロールバック用に保持する以前のデプロイ、切り替え時にプロジェクトが保持する最大の Worker 数を分けて表示します。Function が 1 個のアプリを初めてデプロイする場合、作成する Worker は 12 個ではなく 6 個です。トークンもログインもない場合、アカウントに依存する数は推定値として示します。

```console nocopy
upwind: shop, deployment dpl_4fJq8ZrT2mKx9WbN3cYhV
  this deployment: 1 Worker of its own — app as shop-b7kq2mx4ntz6vr3wy5pd2jhce-app
  shared by every deployment: shop-edge, shop-cache, shop-cache-read, shop-prefetch, shop-agent
  to create (an estimate, the account was not read): 6 Workers on the project's first deploy, 1 Worker on a later one
  kept to roll back to: 5 earlier deployments, each with its Functions; with them, this project holds at most 12 Workers (500 is the most a deploy lets an account hold)
  upwind's own storage: KV upwind:shop:edge-state, upwind:shop:cache-state; R2 shop-artifacts; the R2 bucket upwind--shop--deploy-lock only while a deploy runs
  reached at: shop-edge on workers.dev
  account: not read, so nothing about it was checked — what it holds, its limits and what is live there (set CLOUDFLARE_API_TOKEN, or log in with `cf auth login` or `wrangler login`, to check them)
upwind: a dry run: nothing on the account was changed
  next: `upwind deploy --prebuilt` deploys this same build; `upwind deploy` builds it again
```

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
  upwind 0.8.0 · Node.js 26.15.1 · linux x64 · command deploy · stage no-credentials · error exit-1
  next: upwind deploy --dry-run
```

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
| `cspNonce`   | `{ mode?: 'enforce' \| 'report-only', strictDynamic?: boolean }`             | 無効                              | エッジがページごとに nonce を発行します。[Content Security Policy の nonce](#content-security-policy-nonces) を参照してください。                                               |
| `logs`       | 真偽値                                                                       | `false`                           | 各 Function で Workers Logs を有効にし、Cloudflare にログを保存します。                                                                                                         |

値には次の制約があります。

- **ホスト名**は小文字で 253 文字以内、ラベルが 2 つ以上必要です（`shop.example.com` は可、`localhost` は不可）。
- `storage` と `bindings` の**バインディング名**は英字、`_`、`$` のいずれかで始め、続く 63 文字以内に英数字、`_`、`$` を使えます。デプロイ自体が使うバインディング名は指定できません（一覧は [シークレット](#secrets) を参照）。
- **シークレット名**は英字か `_` で始め、続く 127 文字以内に英数字と `_` を使えます。
- **チェック用パス**は `/` で始めます（`//` は不可）。空白を除く印字可能な ASCII 文字で 512 文字以内です。クエリー文字列も使えます。`expect` には 200～499 のステータスを 1～10 個指定します。

設定ファイルが条件に合わないと `@stayingupwind/adapter: <file>: <where>: <what>` が表示され、処理が停止します。

:::note[`UpwindConfig` 型について]
アダプターはこのファイル用の `UpwindConfig` 型をエクスポートしており、0.8.0 から npm パッケージに型宣言が付属します。この型を使うと、書いた内容を TypeScript でチェックできます（[TypeScript でファイルをチェックする](/docs/develop/configuration#check-the-file-with-typescript)）。ここでの例は、どのバージョンでも動く通常のオブジェクトをエクスポートしています。
:::

## デプロイで作成されるリソース

プロジェクト名が `shop` の場合、デプロイ時にアカウント上に次のリソースを作成して保持します。同名でも自分で作成したもの以外は使いません。成果物用バケットには所有者の印（`upwind/owner.json`）があり、作成したストアもすべてそこに記録されます。

| 名前                                                | 種類                         | 役割                                                                                                                                                                                                   |
| --------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `shop-edge`                                         | Worker                       | エッジ。各デプロイに対応する**バージョン**があり、そのデプロイへの参照が固定されています。`workersDev` が `false` でなければ `workers.dev` で公開されます。                                            |
| `shop-<label>-app`、`-app-2`…、`-mw`、`-go-proxy`   | Worker                       | 各デプロイの Function。アプリ（大きければ複数に分割）、ミドルウェアまたはプロキシー、利用していれば Go プロキシーです。`workers.dev` にもプレビュー URL にも公開されず、エッジだけがアクセスできます。 |
| `shop-cache`、`shop-cache-read`                     | Worker                       | ランタイムキャッシュの管理元と読み取りゲートウェイ。サービスバインディングからのみアクセスできます。                                                                                                   |
| `shop-prefetch`                                     | Worker                       | ビルドで Function に含めなかったファイルを、その Function がここから読み取ります。                                                                                                                     |
| `shop-agent`                                        | Worker                       | デプロイ時にこの Worker 経由でストアに書き込みます。`workers.dev` 上で、実行中のデプロイが設定した鍵にだけ応答します。                                                                                 |
| `upwind:shop:edge-state`、`upwind:shop:cache-state` | KV 名前空間                  | エッジが配信に使う状態とランタイムキャッシュの状態。                                                                                                                                                   |
| `shop-artifacts`                                    | R2 バケット                  | 全デプロイのファイル。デプロイを整理した後も残ります。                                                                                                                                                 |
| `upwind:shop:kv:<BINDING>`                          | KV 名前空間                  | `deploy.storage` で指定した `kv` ストア。                                                                                                                                                              |
| `shop-d1-<binding>`、`shop-r2-<binding>`            | D1 データベース、R2 バケット | `deploy.storage` で指定した `d1` または `r2` ストア。バインディング名を小文字化し、英数字以外をハイフンに変換します。                                                                                  |
| `upwind--shop--deploy-lock`                         | R2 バケット                  | プロジェクトのロック。デプロイ、ロールバック、削除の実行中だけ存在します。                                                                                                                             |

デプロイではデータベースのマイグレーションを実行しません。`d1` ストアは空の状態で作成され、次のデプロイではデータの入った同じデータベースを使います。

エッジにはプロジェクトの cron ジョブ用の **Cron Triggers** も設定されます。[cron ジョブ](#cron-jobs) を参照してください。

### プロジェクトが保持する Worker 数

最大 `functions × (keep + 2) + 5` 個です。保持している各デプロイ、公開中のデプロイ、チェック中の新しいデプロイの Function に、上記の 5 個を加えた数です。Function が 1 個、`keep` が既定の 5 なら最大 12 個です。この数は実行計画に表示され、以下のいずれかでアカウント全体が 500 個を超える場合、変更を加える前にデプロイを中止します。

- 古いデプロイを整理する前のピーク時に超える場合は、アカウントの不要な Worker を削除してください。
- 整理した後でも超える場合は、`deploy.keep`（または `--keep`）を減らすか、アカウントの不要な Worker を削除してください。

## デプロイが公開されるまで

安全のため、デプロイが応答するまではトラフィックを振り向けません。処理の順序は次のとおりです。

1. プロジェクトを**ビルド**します。`upwind build` に先立ってデプロイ ID（`dpl_` に 21 文字を加えたもの）を決め、全アセットに付与します。全 Function にランタイムキャッシュのホストを組み込みます。開発用データベースの内容で公開ページを生成しないよう、**ページのプリレンダリング中はストレージを公開しません**。ビルドを識別する情報を `.arkor/upwind-deploy.json` に書き出します。
2. アカウントにアクセスする前に**ビルドと設定をチェック**します（拒否される条件は [トラブルシューティング](#troubleshooting) を参照）。
3. **プロジェクトのロックを取得**し、アカウント情報を読みます。同一プロジェクトでデプロイ、ロールバック、削除を同時に実行することはできません。
4. **ストアを探し、なければ作成**して、変更のあったキャッシュ用 Worker をアップロードします。
5. **公開の準備**として、バケットにファイルを、Workers に Function を 4 件ずつ並行してアップロードします。
6. トラフィックをまだ受け取らない**エッジの新バージョンをアップロード**します。`--message`（既定では `upwind deploy <deployment>`）のメモを付けます。
7. **チェックします**。バージョンを指定して `/__upwind/deployment` にリクエストを送り、新しいデプロイとして応答するまで最大 90 秒待ちます。続いて `deploy.checks` の各パスにアクセスします。5xx、エッジにデプロイがないことを示す応答、応答なしのいずれかで失敗します。リダイレクトはたどらず、3xx と 4xx は合格です。`{ path, expect }` の形で書いたチェックは、指定にないステータスでも失敗します（[チェック](/docs/reference/configuration#checks)）。
8. **切り替えます**。すべて合格した場合に限り、トラフィックの 100% を新バージョンに振り向けます。1 つでも失敗した場合は公開中のバージョンを維持し、失敗内容を表示します。
9. バージョンを指定せずにサイトにアクセスして、新しいデプロイとして応答することを最大 60 秒待って**確認**します。エッジの `workers.dev` での公開範囲を `workersDev` の指定に合わせて絞り込み、Cron Triggers を設定します。
10. 新しいデプロイの公開を確認したら、`keep` の件数を超えた古いデプロイを**整理**し、残したものと削除したものを表示します（[デプロイの管理とロールバック](/docs/deploy/deployments) を参照）。

**初回**のデプロイには保護すべき既存のデプロイがないため、アップロードと同時に公開し、後から確認します。チェックに失敗しても公開状態のままで、コマンドは失敗します。

途中で停止したデプロイは再実行できます。書き込み済みのものはダイジェストかデプロイ ID で再び見つけられます。

### 終了コード

| コード | 意味                                                                                                                                                                                                                                                  |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`    | デプロイを公開し、そのデプロイとして応答することを確認済み。問題のないドライランと `--build-only` のビルドも同じです。                                                                                                                                |
| `1`    | その他の失敗。アカウントの変更前に拒否された、チェックに失敗した（`failed its checks, and nothing was switched`）、初回デプロイが公開されたものの正常に動かない、実行中に別の操作でエッジが変更された、Cron Triggers を設定できなかった場合などです。 |
| `3`    | 新しいデプロイにトラフィックを切り替えましたが、時間内にそのデプロイからの応答を確認できませんでした。反映中の可能性があります。`/__upwind/deployment` を開いて確認してください。                                                                     |
| その他 | ビルドの失敗。`next build` の終了コードです。                                                                                                                                                                                                         |

## フラグ

`upwind deploy [directory]` はプロジェクトディレクトリー（既定はカレントディレクトリー）と以下のフラグを受け取ります。未知のフラグはエラーになります。

| フラグ              | 既定値                        | 役割                                                                                                                                                                                                     |
| ------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--dry-run`         | 無効                          | ビルド、チェック、アカウント情報の読み取りを行って実行計画を表示します。変更もロックの取得も行いません。トークンも使えるログインもなければアカウント情報は読みません。                                   |
| `--build-only`      | 無効                          | デプロイ用にビルドし、`built <deployment> for a deploy; the account was not read, and nothing on it was checked` と表示して終了します。認証情報は不要で、`deploy.secrets` の値も読み取りません。         |
| `--prebuilt`        | 無効                          | `--build-only` または `--dry-run` のビルド結果を再ビルドせずにデプロイします。`.arkor/upwind-deploy.json` の記録が `.arkor/` のバンドルと一致しない場合は拒否します。`--build-only` とは併用できません。 |
| `--env-file <file>` | なし                          | ファイル内の全変数を全 Function にシークレットとして渡します。複数回指定でき、後のファイルを優先します。[シークレット](#secrets) を参照してください。                                                    |
| `--keep <n>`        | `deploy.keep`、未指定なら `5` | 今回、公開中より前のデプロイをいくつ保持するかを 0～50 の整数で指定します。                                                                                                                              |
| `--message <text>`  | `upwind deploy <deployment>`  | エッジの新バージョンに付け、`upwind deployments` に表示するメモ。最大 200 文字です。                                                                                                                     |
| `--reset-cache-key` | 無効                          | ランタイムキャッシュに新しい鍵を設定します。[キャッシュの鍵をリセットする](#resetting-the-cache-key) を参照してください。                                                                                |
| `--json`            | 無効                          | 結果を 1 つの JSON として標準出力に出力し、それ以外はすべて標準エラー出力に送ります。[デプロイ時の表示](#what-a-deploy-prints) を参照してください。                                                      |
| `-h`、`--help`      |                               | `upwind deploy` のヘルプを、よく使うフラグとともに表示します。                                                                                                                                           |
| `--help-all`        |                               | すべてのフラグを含むヘルプを表示します。                                                                                                                                                                 |
| `-v`、`--version`   |                               | Upwind のバージョンを表示します。                                                                                                                                                                        |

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

| ルール                                                                                                                              | 違反時のメッセージ                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 有効な変数名を使う                                                                                                                  | `X is not a name a Worker's variable can have`                                                                     |
| 5,120 バイト以内                                                                                                                    | `X is over the 5120 bytes a Worker's variable may hold`                                                            |
| Cloudflare の認証情報（`CLOUDFLARE_*` と [認証情報の扱い](#what-happens-to-your-credentials) にある名前）は不可                     | `X is a Cloudflare credential, and a deploy never hands one to a Function — rename it if the application needs it` |
| デプロイ自体が使うバインディング名は不可                                                                                            | `X is a name the deployment binds for itself, so a secret cannot be called that`                                   |
| env ファイルに `__proto__` の行を含めない                                                                                           | ``<file> declares `__proto__`, which no Worker binding can be called``                                             |
| Function あたり最大 128 変数。デプロイがバインドする 4 個とシークレットに加え、`deploy.storage` に指定があればさらに 1 個を数えます | `each Function would hold N variables and secrets, over the 128 a Worker may on Workers Paid`                      |

デプロイ自体が使うバインディング名は `ARKOR_CACHE`、`ARKOR_CACHE_READ`、`ARKOR_CACHE_GATEWAY_URL`、`ARKOR_CACHE_READ_GATEWAY_URL`、`ARKOR_CACHE_TOKEN`、`ARKOR_RUNTIME`、`ARKOR_PREFETCH`、`ARKOR_RESOURCE_CHANGES`、`ARKOR_RESOURCES`、`NEXT_PRIVATE_RESPONSE_CACHE_TTL`、`NEXT_DEPLOYMENT_ID` と、`deploy.storage` のバインディング名です。

**シークレットの新しい値が Function に反映されるのは新規デプロイ時だけです**。シークレットはデプロイごとに Function と一緒にアップロードします。`upwind deploy` を再実行して新しくビルドしてください。公開中のビルドを `--prebuilt` で再デプロイしても値は変わりません。ロールバック先のデプロイは当時の値を保持しています。

次の 2 つの場合はシークレットが不足している可能性があるため警告します。デプロイは続行します。

- サインイン機能があり、シークレットに `AUTH_SECRET`、`BETTER_AUTH_SECRET`、`BETTER_AUTH_SECRETS` のどれもない場合。認証設定自体で指定していない限り、セッションに署名する鍵がなく、サインインは失敗します。[認証](/docs/storage/auth) を参照してください。
- cron ジョブがあり `CRON_SECRET` がない場合。`Authorization` ヘッダーなしでジョブを送るため、このヘッダーをチェックするルートは 401 を返します。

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

:::prompt{title="デプロイ済みのアプリをカスタムドメインで配信する" description="Cloudflare ダッシュボードでドメインをエッジ Worker に関連付けてから、プロジェクトで作業するコーディングエージェントに貼り付けてください。"}
Cloudflare ダッシュボードでこのプロジェクトのエッジ Worker（`<deploy.name>-edge`）に `shop.example.com`（自分のホスト名に置き換える）をカスタムドメインとして関連付けました。

1. プロジェクトの Upwind 設定の `deploy.hostnames` にホスト名を小文字で追加してください。必要なら配列を作り、既存の項目は残してください。`deploy.workersDev` は変更しないでください。
2. このプロジェクトのパッケージマネージャーで `upwind deploy --dry-run` を実行し、`reached at:` 行に `https://shop.example.com` があることを確認してください。
3. `upwind deploy` を実行し、最後に `is live at` と表示されることを確認してください。
4. `https://shop.example.com/__upwind/deployment` を取得し、`deploymentId` がデプロイ時に表示された ID と一致することを確認してください。ホスト名が応答しなければ知らせてください。ドメインがまだ関連付けられていないか、DNS の変更が反映中の可能性があります。

他は何も変更しないでください。設定の変更点と手順 4 の結果を報告してください。
:::

### HTTP のアクセスを HTTPS に転送する

独自ドメインは `http://` でも応答し、エッジはそこでもサイトを配信します。`https://` への転送は Cloudflare に任せてください。ダッシュボードでドメインを選び、**SSL/TLS → Edge Certificates** で [**Always Use HTTPS**](https://developers.cloudflare.com/ssl/edge-certificates/additional-options/always-use-https/) を有効にします。対象はドメインのゾーンにあるすべてのホスト名です。ゾーンの暗号化モードが **Off** の間、この項目は表示されません。API ではゾーン設定 `always_use_https` を `"on"` にします。トークンには **Zone Settings: Edit** が必要です。

- **ゾーン内に HTTP のまま残すホスト名がある場合**は、この設定を使わず、転送したいホスト名だけに [リダイレクトルール](https://developers.cloudflare.com/rules/url-forwarding/single-redirects/) を追加します。
- **HSTS** を使うと、一度サイトを訪れたブラウザーは、それ以降は自分から `https://` でアクセスします。設定はダッシュボードの同じページにあります。HTTPS での配信をやめたホスト名には、ブラウザーがこの設定を忘れるまでアクセスできなくなります。先に [必要な条件](https://developers.cloudflare.com/ssl/edge-certificates/additional-options/http-strict-transport-security/) を確認してください。
- **アプリ自身のルール**（`redirects()` や `proxy.ts`）では、訪問者が使ったスキームを `x-forwarded-proto` から読み取れます。:badge[Next release]{tone="next"} 0.8.0 まではエッジがどの訪問者についても `https` と伝えるため、転送は Cloudflare に任せてください。

## ストレージ

`deploy.storage` には、全 Function にバインドするストアを指定します。各ストアは D1 データベース、KV 名前空間、R2 バケットのいずれかです。

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    storage: { DB: 'd1', SESSIONS: 'kv', UPLOADS: 'r2' },
  },
};
```

- **コードからは推測しません**。プロジェクトで指定していないストレージは作成しません。ストレージ SDK のアクセサーが該当する種類のストアを見つけられないと、それを要求した行でエラーになります。
- **同じ種類のストアが 1 つだけなら、バインディング名にかかわらず SDK のアクセサーから利用できます**。複数ある場合はコードで使い分けます。[ストレージ](/docs/storage/overview) を参照してください。
- **データはデプロイをまたいで残ります**。ロールバックしてもデータは戻りません。`upwind destroy` がストアを削除するのは `--include-storage` を指定した場合だけです。
- **ストレージを使ったページのプリレンダリングはできません**。デプロイ用ビルドはストレージを公開しないため、プリレンダリング中にストレージを読むと SDK の `found no storage published in this run` エラーでビルドが失敗します。該当するページではリクエスト時にストレージを読んでください。

## アカウントにある既存のリソース

`deploy.bindings` は、アカウントにすでにあるリソースを、[コードで読み取るときの名前](#read-them-in-your-code)ですべての Function にバインドします。デプロイがこれらを作成、変更、削除することはありません。Upwind は自身のものとして記録しないため、ロールバック、古いデプロイの整理、`upwind destroy --include-storage` でもそのまま残ります。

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

| `type`                 | フィールド                                | バインドの形式（Workers のアップロード API）                                            |
| ---------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------- |
| `hyperdrive`           | `id`: 設定の ID（16 進数 32 桁）          | `hyperdrive`                                                                            |
| `service`              | `service`: Worker、`entrypoint`（省略可） | `service`                                                                               |
| `durable-object`       | `className`、`scriptName`                 | `script_name` 付きの `durable_object_namespace`。別の Worker が所有する名前空間         |
| `secrets-store-secret` | `storeId`、`secretName`                   | `secrets_store_secret`                                                                  |
| `images`               | なし                                      | `images`。自分のコード用。エッジへの Images のバインドは引き続き `deploy.images` で行う |

**変更前にチェックします**。ビルドの前に、ストレージ名、シークレット名、デプロイ自体がバインドする名前と重なるバインディング名を拒否します。Upwind がプロジェクト用に作成する Worker を指定した `service` や `durable-object` も拒否します。トークンがあれば、プロジェクトのロックを取得する前にアカウントの情報を読み、存在しない参照先を拒否します。対象は Worker、Hyperdrive の設定、ストアにないシークレットやスコープに Workers が含まれないシークレットです。読み取るのはメタデータだけで、シークレットの値は読みません。トークンで参照先を読み取れない場合は、チェックしなかったことを表示して続行します。その場合はアップロードを受け付ける際に Cloudflare がチェックします。

**プロジェクト自身のエッジ**。`<name>-edge` への `service` バインディングは、サイトへのすべてのリクエストが通る Worker につながります。プロジェクトの初回デプロイではエッジより先に Function をアップロードするため、初回デプロイではこのバインディングを拒否します。一度このバインディングなしでデプロイしてから追加してください。

**権限**。Hyperdrive の設定をチェックするには **Hyperdrive: Read**、シークレットをチェックするには **Secrets Store: Read** が必要です。Cloudflare の [Secrets Store のドキュメント](https://developers.cloudflare.com/secrets-store/access-control/) によると、Secrets Store バインディングを持つ Worker をデプロイするトークンには **Account Secrets Store: Edit** が必要で、シークレットのスコープには Workers を含める必要があります。Upwind がシークレットを書き込むことはありません。

**`upwind dev` と `upwind preview` では使えません**。どちらもアカウントにアクセスせず、代わりのものもバインドしません。プレビューでは、これらのバインディングはデプロイ後にしかバインドされないことを警告します。これらを読み取るコードは手元では何も見つけられません。以下のように代わりの値を自分で用意し、バインディングそのものはデプロイ先でテストしてください。

**まだ対応していないもの**。アプリ自身で定義する Durable Objects、Workflows、既存の KV 名前空間、R2 バケット、D1 データベース、キュー、その他の種類のバインディングです。`deploy.storage` は空のストアを新しく作成するもので、既存のストアは取り込みません。

### コードから読み取る

Cloudflare は、Worker のバインディングを `cloudflare:workers` モジュールの `env` としてコードに渡します。1 つのファイルにまとめて関数の中でインポートし、それぞれの名前に型を付けます。

```ts title="lib/bindings.ts"
import 'server-only';
import type {
  DurableObjectNamespace,
  Fetcher,
  Hyperdrive,
  ImagesBinding,
  SecretsStoreSecret,
} from '@cloudflare/workers-types';

/** `deploy.bindings` がバインドするもの。名前も `deploy.bindings` で付けたもの。 */
interface Bindings {
  readonly DB: Hyperdrive;
  readonly IMAGES_API: Fetcher;
  readonly REPOS: DurableObjectNamespace;
  readonly STRIPE_KEY: SecretsStoreSecret;
  readonly IMAGES: ImagesBinding;
}

/** コードが Workers で動いていないとき（`upwind dev` とビルド中）は空。 */
export async function bindings(): Promise<Partial<Bindings>> {
  if (globalThis.navigator?.userAgent !== 'Cloudflare-Workers') return {};
  const { env } = await import(/* webpackIgnore: true */ 'cloudflare:workers');
  return env as Bindings;
}
```

```ts title="cloudflare-workers.d.ts"
declare module 'cloudflare:workers' {
  export const env: unknown;
}
```

型は Cloudflare が提供しています。

::pm{type="install" pkg="@cloudflare/workers-types" dev}

あとは、Route Handler、Server Component、Server Action、`proxy.ts` のいずれかで、リクエスト時に読み取ります。次のルートは、`pg` を使って Hyperdrive 経由で PostgreSQL に問い合わせます。

```ts title="app/api/orders/route.ts"
import { connection } from 'next/server';
import { Client } from 'pg';

import { bindings } from '@/lib/bindings';

export async function GET() {
  await connection(); // リクエスト時に実行する。ビルドにはバインディングがない。
  const { DB } = await bindings();
  // `upwind dev` で使うデータベース。.env.local に書く。
  const client = new Client({ connectionString: DB?.connectionString ?? process.env.DATABASE_URL });
  await client.connect();
  const { rows } = await client.query('select id, total from orders order by id desc limit 10');
  return Response.json(rows);
}
```

| `type`                 | 型                       | コードから呼び出すもの                                                                                                                      |
| ---------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `hyperdrive`           | `Hyperdrive`             | `DB.connectionString`。PostgreSQL か MySQL のドライバーに渡す                                                                               |
| `service`              | `Fetcher`                | `IMAGES_API.fetch(url)`、またはエントリーポイントの RPC メソッド                                                                            |
| `durable-object`       | `DurableObjectNamespace` | `REPOS.getByName('name')` で得たものの `fetch()`、またはクラスの RPC メソッド                                                               |
| `secrets-store-secret` | `SecretsStoreSecret`     | `await STRIPE_KEY.get()`                                                                                                                    |
| `images`               | `ImagesBinding`          | `IMAGES.input(stream)`。使い方は Cloudflare の [Images binding](https://developers.cloudflare.com/images/transform-images/bindings/) を参照 |

- **ファイルの先頭ではインポートできません**。`import { env } from 'cloudflare:workers'` と書くと、`Failed to collect page data` でビルドが失敗します。`next build` は各ルートを Node.js で読み込みますが、Node.js にこのモジュールはありません。`import()` の中のコメントは、バンドラー（Turbopack または webpack）にこのインポートをそのまま残させるためのものです。
- **どの名前も `undefined` になることがあります**。`upwind dev` では、`bindings()` が空のオブジェクトを返します。`upwind preview` では、モジュールはありますが、これらの名前は含まれていません。
- **ビルド中はどれもありません**。プリレンダリングされるページや、`cacheComponents` を有効にしたときの `GET` ハンドラーは、バインディングなしで得た結果をそのまま持ち続けます。上の例のように先に `await connection()` を呼び出すと、リクエスト時に実行されます。
- **SDK からは見つかりません**。`@stayingupwind/sdk` の `service()` と `durableObject()` が読み取るのはホストが公開したもので、`deploy.bindings` でバインドしたものは含まれません。
- **[Go のルート](/docs/develop/go)には渡りません**。Go のコードが読み取れるのは変数とシークレットだけです。バインディングは TypeScript のルートで読み取ってください。

## cron ジョブ

プロジェクトで宣言した cron ジョブ（Upwind 設定の `crons`、Upwind 設定がなければ `vercel.json` のもの）は、エッジの Cloudflare Cron Triggers で実行します。Vercel と同じく、UTC のスケジュールに沿ってサイトの指定パスに `GET` を送ります。宣言方法は [スケジュール実行](/docs/storage/scheduled-work) を参照してください。

- **各スケジュールを同時刻に発火する Cron Trigger に変換します**。Cloudflare では曜日を 1 から数えるため、`0 9 * * 1`（月曜日）は `0 9 * * 2` になります。実行する分が一致するスケジュールはトリガーを共有します。Cloudflare で実行時刻が変わるか受け付けられない場合、アカウントの変更前にデプロイを中止します。
- **ジョブは訪問者のリクエストと同様にエッジを通り**、サイトにアクセスできる最初のホスト名に送られます。`user-agent: upwind-cron/1.0` と、スケジュールを入れた `x-vercel-cron-schedule` が付き、シークレットに `CRON_SECRET` があれば `Authorization: Bearer <CRON_SECRET>` も付きます。
- **実行は 1 回だけ**で、応答を最後まで読み取ります。再試行はなく、実行が抜けることもあります。2 回実行されても、実行されなくても問題のないようにジョブを書いてください。各ジョブへの応答は、保存されないエッジのログに出ます。`wrangler tail <project>-edge` で確認してください。
- **新しいデプロイにトラフィックを切り替えた後にトリガーを設定**し、ロールバック時は戻り先のジョブに設定し直します。設定できなかった場合は新しいデプロイを公開したままコマンドが失敗します。公開中のデプロイを再デプロイすると設定できます。
- **制限**。Cloudflare の説明では、新規設定したトリガーの発火までに最大 15 分かかることがあります。またアカウント内の全 Worker 合計で、Cron Triggers の上限は Workers Free で 5 個、[Workers Paid で 1,000 個](https://developers.cloudflare.com/workers/platform/limits/#account-plan-limits)です。Cloudflare の [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) を参照してください。

## Content Security Policy の nonce

`deploy.cspNonce` を設定すると、nonce を受け付ける Content Security Policy（報告専用を含む）がレスポンスにあるページごとに、エッジが新しい 128 ビットの nonce を発行し、そのポリシーに追加します。ポリシー自体は通常の Next.js アプリと同じように、`next.config` の `headers()` か `proxy.ts` で設定します。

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

### nonce が付くスクリプト

スクリプトに nonce を付けるのが何かは、そのスクリプトを書いたものによって決まります。:badge[次のリリース]{tone="next"}

| 応答の内容                                                                                                                                      | nonce が付くスクリプト                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| リクエストより前に保存されたもの: プリレンダリングされたページや ISR のページ、Cache Components を使うページのシェル、ビルドの not-found ページ | 自分で書いたものを含むすべてのスクリプトと、スクリプトのプリロード。送り出すときにエッジが付けます。            |
| リクエストのためにレンダリングされたもの: 動的なページ、`getServerSideProps`、プリレンダリングされていないパスへの最初の訪問、シェルに続く部分  | Next.js が書き出すスクリプト。エッジがリクエストに付けた nonce を使い、Next.js がレンダリングしながら付けます。 |
| ページではない HTML: `public/` のファイル、ルートハンドラーや API ルートの応答                                                                  | なし                                                                                                            |

0.8.0 までは、エッジが自ら配信するページと、そのシェルに続く部分にだけ付きます。リクエストのために全体がレンダリングされたページ、Pages Router のページ、not-found ページ、エラーページには付かないため、`script-src 'self'` の下ではインラインスクリプトがブロックされます。

**リクエストのためにレンダリングされる部分では、自分のスクリプトに自分で nonce を付けてください。** この部分には訪問者が送った内容が含まれることがあるため、エッジは手を加えません。nonce はリクエストのポリシーから読み取ります。

```tsx title="app/dashboard/page.tsx"
import { headers } from 'next/headers';

export default async function Page() {
  const policy = (await headers()).get('content-security-policy') ?? '';
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
  return <script nonce={nonce} dangerouslySetInnerHTML={{ __html: 'start()' }} />;
}
```

**インラインの `next/script` にも渡してください。** このスクリプトはページの読み込み後にブラウザーが作るため、Next.js もエッジも nonce を付けられません。`nonce` prop で渡します。リクエストより前に保存されたページには渡せる nonce がないので、そこでは普通の `<script>` を書いてください。こちらにはエッジが付けます。

**独自の `pages/_document` では nonce を引き渡してください。** Next.js は nonce をコンポーネントの prop として渡します。`create-next-app` が作る `_document` はこれを使わないため、`Head` と `NextScript` に追加します。

```tsx title="pages/_document.tsx"
import { type DocumentProps, Head, Html, Main, NextScript } from 'next/document';

export default function Document({ nonce }: DocumentProps) {
  return (
    <Html lang="en">
      <Head nonce={nonce} />
      <body>
        <Main />
        <NextScript nonce={nonce} />
      </body>
    </Html>
  );
}
```

### ポリシーの変化

- **`'unsafe-inline'`** は、nonce と並ぶとブラウザーに無視されます。リクエストより前に保存されたページにも nonce は付くため、そこでは nonce のないスクリプトは実行されなくなります。リクエストのために全体がレンダリングされたページでは、`'unsafe-inline'` を含むポリシーは書いたままです。
- **スクリプトを一切実行させないポリシー**（`script-src 'none'` など）には nonce を追加しません。`script-src` も `default-src` もないポリシーも同じです。
- **自分で nonce を発行する proxy**（Next.js のガイドにある方法）の nonce は、リクエストのためにレンダリングされたページでそのまま使われます。リクエストより前に保存されたページでは、エッジの nonce に置き換わります。
- **ページは訪問のたびに全体が読み込まれます。** nonce の付いたページは `private` で、`ETag` もありません。そのため、共有キャッシュやブラウザー自身のコピーから以前の訪問のスクリプトが戻ることはありません。

## キャッシュの鍵をリセットする

`shop-cache` と `shop-cache-read` は鍵を共有し、全デプロイの Function がその鍵のトークンを持ちます。デプロイの公開中に両者の鍵が異なっていると、次のメッセージでデプロイが停止します。

```text nocopy
upwind: shop-cache and shop-cache-read do not hold the same key, and a deployment is live; deploy with --reset-cache-key to give both a new one, which closes the runtime cache to every deployment but the one being made
```

`--reset-cache-key` は必ず新しい鍵を作成します。それより前のデプロイはすべて `upwind deployments` で `key reset` と表示され、**ロールバック先にできなくなります**。各 Function が古い鍵のトークンを持っているためです。必要な場合にだけ使ってください。

## 上限

| 項目                                    | 上限                        | 根拠                                                                                                                            |
| --------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| アカウントあたりの Worker 数            | 500                         | Workers Paid。超える場合はデプロイを拒否します。                                                                                |
| Function あたりの変数とシークレット     | 128                         | Workers Paid。                                                                                                                  |
| 変数またはシークレット 1 個のサイズ     | 5,120 バイト                | Cloudflare。                                                                                                                    |
| 展開後の Function 1 個のサイズ          | 64 MiB（67,108,864 バイト） | Cloudflare。圧縮後のサイズには制限がありません。アダプターはこの範囲に収まるよう大きなアプリを複数の Function に分割します。    |
| 1 リクエストの CPU 時間                 | 30 秒（Free は 10 ms）      | Cloudflare の既定値。待ち時間は含まれず、[リクエストの長さに制限はありません](/docs/develop/runtimes#time-limits-and-regions)。 |
| Cloudflare が保持するエッジのバージョン | 最新 100 件                 | `keep` の設定にかかわらず、それより古いデプロイにはロールバックできません。                                                     |
| アカウントあたりの Cron Triggers        | 5（Free）、1,000（Paid）    | Cloudflare。                                                                                                                    |
| `deploy.keep` / `--keep`                | 0～50                       | Upwind。                                                                                                                        |
| `deploy.hostnames`、`deploy.secrets`    | 各 100 件                   | Upwind。                                                                                                                        |
| `deploy.bindings`                       | 64 件                       | Upwind。                                                                                                                        |
| `deploy.checks`                         | 1～20 件                    | Upwind。                                                                                                                        |
| `--message`                             | 200 文字                    | Upwind。                                                                                                                        |
| プロジェクトあたりの cron ジョブ        | 100                         | Upwind。                                                                                                                        |

プロジェクトのロックは、コマンドが保持している間 R2 バケットを 1 個使い、コマンドごとに管理 API リクエストを 2 回追加で消費します。[R2 の上限](https://developers.cloudflare.com/r2/platform/limits/) に含まれます。Workers、KV、R2、D1、Images の利用料は通常どおり自分のアカウントに請求されます。

## デプロイでまだ対応していない機能

次の機能があると、アカウントを変更する前に各メッセージを表示してデプロイを中止します。

- **独自の Durable Objects** の場合は `the build has Durable Objects of its own (…), which a self-hosted deployment does not bind yet`。別の Worker が所有する名前空間は `deploy.bindings`（`type: 'durable-object'` と `scriptName`）でバインドできます。`upwind deploy --dry-run` は、自分のクラスについて、それぞれを置く Worker と必要になる SQLite の初期化を案として表示します。これは事前確認だけのものです。名前空間の所有者やマイグレーションの状態は確認せず、実際のデプロイは引き続きこのビルドを拒否します。
- **Workflow SDK のワークフロー**の場合は `the build runs workflows, and a self-hosted deployment runs no workflow World yet`
- **Cloudflare Workflows** の場合は `the build has Cloudflare Workflows, which require a host that provisions a scoped Workflow execution service`
- **ルートゲート**の場合は ``the build declares route gates, which `upwind deploy` does not bind yet; deploy it with a host that binds those gates``
- **Container が必要な Function**（ネイティブ依存あり）の場合は `Native-dependent Functions require a Container-capable host. Automatic Container image construction and deployment are not supported by this CLI yet.`
- **Node.js ネイティブビルド**（`upwind build --target=node`）の場合は ``this is a native Node artifact; use `upwind start`, or rebuild for Cloudflare before deploying``。[Node.js にデプロイする](/docs/deploy/node) を参照してください。

## トラブルシューティング

ビルドしなくても見つかる問題は、`upwind: the deploy stopped before building: …` の下に、それぞれの `fix:`（直し方）とともに表示されます。ビルド後に見つかった問題は、`upwind: one thing stops this deployment:` または `upwind: N things stop this deployment:` の下にまとめて表示されます。

| メッセージ                                                                                                                                                                                           | 対処法                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ``unknown command `deploy`; the commands are `dev` and `build` ``                                                                                                                                    | インストール済みの `upwind` は `upwind deploy` の導入前のバージョンです。`upwind` と `@stayingupwind/adapter` を一緒に同じバージョンに更新してください。                                                                                                              |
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
| `deploy.secrets names X, which neither the environment nor an --env-file sets…`                                                                                                                      | 環境変数か env ファイルに `X` を設定するか、`deploy.secrets` から削除してください。                                                                                                                                                                                   |
| `deploy.workersDev is false and deploy.hostnames names nothing, so nothing would reach the edge`                                                                                                     | ホスト名を追加するか、`workersDev` を再び有効にしてください。                                                                                                                                                                                                         |
| `deploy.storage names X, which the host binds in every Function itself`                                                                                                                              | バインディング名を変更してください。                                                                                                                                                                                                                                  |
| `deploy.bindings names X, which the deployment binds in every Function itself; …`、`deploy.bindings and deploy.storage both name X; …`、`deploy.bindings names X, which is also a secret's name; …`  | `deploy.bindings` のバインディング名を変更してください。                                                                                                                                                                                                              |
| `deploy.bindings.X refers to …, which the account does not hold; …`                                                                                                                                  | アカウントにリソースを作成するか、ID や名前を修正してください。デプロイ時には作成されません。                                                                                                                                                                         |
| `deploy.storage's A and B would both be <name>; rename one`                                                                                                                                          | 2 つのバインディング名が同じストア名になります。片方の名前を変更してください。                                                                                                                                                                                        |
| `the <name> Function is N bytes, over the 67108864 a Worker may be`                                                                                                                                  | Worker に収まらない大きさの Function です。[大規模なアプリ](/docs/develop/large-apps) を参照してください。                                                                                                                                                            |
| `keeping K deployments of F Functions each would take W Workers, over the 500…; lower deploy.keep`                                                                                                   | `deploy.keep` を減らしてください。                                                                                                                                                                                                                                    |
| `the account has no workers.dev subdomain…`                                                                                                                                                          | ダッシュボードの Workers 設定で `workers.dev` サブドメインを選んでください。                                                                                                                                                                                          |
| `the bucket <name>-artifacts is already on the account, and was not made by upwind deploy for <name>…`                                                                                               | 同名のバケットがすでにあり、このプロジェクトのデプロイによる所有者の印がありません。初回デプロイがバケット作成中に停止した場合（所有者の印がないと表示されます）、バケットは空なので削除して再実行してください。それ以外の場合は別の `deploy.name` を選んでください。 |
| `… was made by another run as this one went to make it…`                                                                                                                                             | 同じプロジェクトの別のデプロイが実行中です。完了を待って再実行してください。                                                                                                                                                                                          |
| `could not acquire the project lock upwind--<name>--deploy-lock…`                                                                                                                                    | [デプロイの管理とロールバック](/docs/deploy/deployments) を参照してください。                                                                                                                                                                                         |
| `<deployment> failed its checks, and nothing was switched: the edge serves version <id>, of <deployment> as before`                                                                                  | 新しいデプロイがチェックに 5xx や `expect` にないステータスを返したか、応答しませんでした。この行の下に理由が列挙されます。アプリを修正して再デプロイしてください。                                                                                                   |
| `<deployment> was given the edge's traffic, and <host> did not answer as it in time; it may still be on its way`                                                                                     | 終了コード 3。1 分ほど待ってサイトの `/__upwind/deployment` を開くか、`upwind deploy --prebuilt` を実行してください。再デプロイせずに確認だけを行います。初回デプロイでは新しい `workers.dev` の名前解決に時間がかかることがあります。                                |
| `the edge's traffic is split (…); a deploy switches from one version that takes all of it`                                                                                                           | ダッシュボードでエッジのトラフィックが分割されています。1 バージョンに 100% を割り当てて再実行してください。                                                                                                                                                          |
| `the edge's deployment changed while this run checked …; this run switched nothing and put nothing back — run it again`                                                                              | 実行中に別の操作でエッジが変更されました。再実行してください。                                                                                                                                                                                                        |
| `Cloudflare answered <METHOD> <path> with <status>: …`                                                                                                                                               | Cloudflare がリクエストを拒否しました。403 なら通常はトークンの権限不足です。429 や 5xx が返った読み取りや、安全に繰り返せる書き込みは、すでに最大 5 回試行しています。                                                                                               |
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
