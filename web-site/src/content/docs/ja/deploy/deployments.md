---
title: デプロイの管理とロールバック
description: '`upwind deploy` で作成したデプロイを `upwind deployments` で一覧表示し、`upwind rollback` で以前のデプロイにトラフィックを戻します。保持件数の設定と `upwind destroy` による一括削除も紹介します。'
sidebar: デプロイの管理とロールバック
---

**`upwind rollback` を使えば、ビルドし直さずに以前のデプロイへ戻せます。** `upwind deploy` を実行するたびに、新しい**デプロイ**が作成されます。プロジェクトのエッジ Worker のバージョンと、そのデプロイ専用の Function が 1 組になったものです。古いデプロイは、以降のデプロイで整理されるまで、再びトラフィックを受け取れる状態で自分の Cloudflare アカウントに残ります。ここでは管理用の 3 コマンド（`upwind deployments`、`upwind rollback`、`upwind destroy`）と、どこまで戻れるかを決める `keep` の設定を説明します。

:badge[次のリリース]{tone="next"} `upwind deploy --static-assets` で作ったサイトには、この意味でのデプロイがなく、対象になるのは `upwind destroy` だけです。バージョンは Cloudflare のダッシュボードで管理します。[静的サイトを前のバージョンに戻す、削除する](/docs/deploy/cloudflare#roll-back-or-remove-a-static-site)を参照してください。

## 始める前に

- **`upwind deploy` でデプロイ済みのプロジェクト**。各コマンドはアカウント上のプロジェクト名ですべてを特定するので、同じ `deploy.name` を使い、プロジェクトディレクトリーで実行するか、そのディレクトリーを引数で指定します。最後に別のパッケージがデプロイしたプロジェクトでは、`deploy.name` で明示しない限り `rollback` と `destroy` は拒否されます（[プロジェクト名](/docs/reference/configuration#the-project-name)）。
- **デプロイ時と同じ API トークン**を `CLOUDFLARE_API_TOKEN` に設定します。トークンが複数のアカウントにアクセスできる場合は `CLOUDFLARE_ACCOUNT_ID` も設定します。[API トークンを作成する](/docs/deploy/cloudflare#create-an-api-token) を参照してください。手元のマシンでは、[`cf` または Wrangler のログイン](/docs/deploy/cloudflare#use-a-cf-or-wrangler-login)でも代わりになります。
- **プロジェクトの依存パッケージ**をインストールしておきます。各コマンドはプロジェクトの `@stayingupwind/adapter` を介して Upwind の設定を読みます。CLI と同じバージョンが必要です。

## デプロイを一覧表示する

::pm{type="exec" cmd="upwind deployments"}

```console nocopy
upwind: shop, 4 deployments on shop-edge
  dpl_9vRk2LmQ7xTn4WcJ8bYhP  live          version 1f0e7c2a… (#14)  Fix checkout (3c9a1e2)
  dpl_4fJq8ZrT2mKx9WbN3cYhV  kept          version 7a2b91d4… (#13)  upwind deploy dpl_4fJq8ZrT2mKx9WbN3cYhV
  dpl_7HsWq3NxK2pLm9RtV4zYc  kept          version 03dd5e88… (#12)  upwind deploy dpl_7HsWq3NxK2pLm9RtV4zYc
  dpl_2BnTy6GvX8kQs5MhR3wJd  cleaned up    version c41e0b97… (#9)  upwind deploy dpl_2BnTy6GvX8kQs5MhR3wJd
```

各行にデプロイ、状態、それを配信するエッジのバージョン（Cloudflare のバージョン番号付き）、デプロイ時のメッセージ（`--message` で指定、既定は `upwind deploy <deployment>`、ロールバック時は `upwind rollback to <deployment>`）が表示されます。**最初に**デプロイした日時の新しい順に並び、ロールバックしても戻り先が上位に移動することはありません。

| 状態           | 意味                                                                                                                                                                                           |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `live`         | エッジからすべてのトラフィックを受け取っています。                                                                                                                                             |
| `live N%`      | エッジからトラフィックの N% を受け取っています。手動で分割した場合だけ表示され、分割中のデプロイ実行は拒否されます。                                                                           |
| `waiting`      | デプロイやロールバックのチェック中で、公開中のデプロイと並んでトラフィック 0% で待機しています。                                                                                               |
| `kept`         | エッジのバージョンもすべての Function も残っているので、ロールバックを試せます。                                                                                                               |
| `cleaned up`   | Function は削除済みです。ロールバックできないため、そのビルドを再デプロイしてください。                                                                                                        |
| `runs left`    | :badge[次のリリース]{tone="next"} [ワークフロー](/docs/storage/workflow-sdk)を動かす Function だけが残っています。このデプロイで始まった実行が終わるまで保持します。ロールバックはできません。 |
| `key reset`    | `--reset-cache-key` でランタイムキャッシュの鍵を更新する前のデプロイです。Function のトークンをキャッシュが受け付けなくなったため、ロールバックできません。                                    |
| `unreadable`   | 新しい版の Upwind が作成し、この版では読めません。デプロイでは整理されません。その版でロールバックします。                                                                                     |
| `out of reach` | エッジのバージョンが、Cloudflare で Worker のデプロイ時に選べる最新 100 件より古いものです。                                                                                                   |

`upwind deployments` は Workers API を読み取るだけで、**何も変更しません**。ロックも取得しないので、デプロイ中でも実行できます。バケットやランタイムキャッシュを読まないため、`kept` と表示されても、バンドルがバケットから消えていたり、中断した整理処理でキャッシュのスコープが廃止されていたりして、ロールバックできない場合があります。その場合はロールバック時に理由が表示されます。

デプロイがないプロジェクトでは `upwind: shop has no deployments on the account` と表示し、終了コード 0 を返します。

スクリプトから使う場合は、`upwind deployments --json` で JSON オブジェクトを 1 つ標準出力に出力できます。`project` と `deployments` 配列が含まれ、配列の各要素には `deploymentId`、`status`、`versionId`、`number`、`message` があります。

## 保持するデプロイ数

新しいデプロイが公開されると、次のデプロイを保持します。

- エッジからトラフィックを受け取っているすべてのデプロイ
- 今回作成したデプロイ
- その他のロールバック可能な候補のうち、ロールバックを試す順に先頭から `deploy.keep` 件。エッジで最近配信したものを優先し、次いでデプロイの新しい順です。

それ以外のデプロイは、まずランタイムキャッシュのスコープを廃止し、次に Function を削除します。実行時に `kept …` と `deleted the Functions of …` が表示されます。アップロード後にデプロイが止まり、どのエッジのバージョンからも参照されていない Function は、実行中のものを削除しないよう、作成から 1 時間経過したら削除します（`deleted …, which no deployment named`）。

新しいバージョンの Upwind が作成し、使用中のバージョンでは読めないデプロイは、`keep` の値にかかわらずそのまま残し、`left <deployment> alone: …` と表示します。整理するのは、それを作成したバージョンです。

:badge[次のリリース]{tone="next"} 終わっていない[ワークフローの実行](/docs/storage/workflow-sdk#when-you-deploy-again)があるデプロイは、`keep` の値にかかわらず、その実行を動かす Function を残します。デプロイのたびに確認し、すべて終わっていれば削除します。

| 設定                        | 値    | 既定値        | 役割                                                         |
| --------------------------- | ----- | ------------- | ------------------------------------------------------------ |
| Upwind 設定の `deploy.keep` | 0～50 | `5`           | ロールバックできるように保持する、公開中より前のデプロイ数。 |
| `upwind deploy --keep <n>`  | 0～50 | `deploy.keep` | 上と同じ設定を今回だけ指定します。                           |

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    keep: 10,
  },
};
```

`keep` を決める際は次の点に注意してください。

- **Worker 数**。プロジェクトあたり最大 `functions × (keep + 2) + 5` 個の Worker を保持し（:badge[次のリリース]{tone="next"} [Workflow SDK](/docs/storage/workflow-sdk) を使う場合は `+ 7`）、アカウント全体の上限は 500 個です。[アプリを複数の Function に分割する](/docs/develop/large-apps)と、すぐに数が増えます。`keep` が既定の 5 なら、8 個の Function に分割したアプリは最大 61 個を保持します。アカウントに収まらない `keep` はデプロイ時に拒否されます。
- **Cloudflare の 100 バージョン制限**。Cloudflare でデプロイに選べるエッジのバージョンは最新 100 件です。`keep` の設定にかかわらず、それより古いものにはロールバックできません。
- **ファイルは削除されません**。同じファイルを複数のデプロイのページが要求することがあるため、全デプロイのファイルが `<name>-artifacts` バケットに残ります。バケットはデプロイのたびに大きくなり、削除されるのは `upwind destroy` の実行時だけです。

`keep: 0` では以前のデプロイを保持しません。ロールバックできるのは整理されるまでの間だけです。

整理は可能な範囲で行います。失敗してもデプロイは公開されたままで、`the deployment is live, and older ones were not cleaned up: …; the next deploy tries again` という警告を出し、終了コード 0 を返します。

## ロールバックする

`upwind rollback` はエッジのトラフィックを以前のデプロイに戻します。

::pm{type="exec" cmd="upwind rollback"}

```console nocopy
upwind: checking shop-edge version 9b7c…, of dpl_4fJq8ZrT2mKx9WbN3cYhV
upwind: dpl_4fJq8ZrT2mKx9WbN3cYhV is live at https://shop-edge.example.workers.dev/
```

### 戻り先の選び方

- **`--to` を省略**すると、公開中のものより**前**に初めてデプロイされた候補のうち、エッジで最も最近配信したものに戻ります。ロールバックしても戻り先の新しさは変わらないため、もう一度実行するとさらに前に戻ります。
- **`--to <deployment>` を指定**すると、そのデプロイに戻ります。`upwind deployments` に表示される `dpl_` に 21 文字が続く ID を使います。

::pm{type="exec" cmd="upwind rollback --to dpl_7HsWq3NxK2pLm9RtV4zYc"}

ロールバックできないデプロイは、戻り先を指定していない場合は**スキップ**し、明示的に指定した場合は**拒否**します。次の場合はロールバックできません。

- エッジのバージョンが Cloudflare が保持する 100 件より古いか、このバージョンの Upwind で読めるデプロイへの参照を持っていない。
- Function がアカウントから削除されている（`cleaned up`）。
- `--reset-cache-key` より前のデプロイである（`key reset`）。
- バケットにバンドルがないか、このバージョンの Upwind で読めない。
- 整理処理でキャッシュのスコープを廃止した後、Function の削除前に処理が停止した。
- ビルドでルートゲートを宣言している。ロールバックではルートゲートをバインドしません。
- :badge[次のリリース]{tone="next"} ワークフローを動かす Worker がアカウントから削除されている。

最初の 3 条件はアカウント情報から判定し、該当するものは何も表示せずにスキップします。残りはロールバックで再公開を試みたときに初めて判明するため、スキップしたデプロイ名と `warning: <why>; trying the deployment before it` が表示されます。

候補がなくなると `no deployment before the live one can be rolled back to` と表示して失敗します。再公開を試した候補があれば、続けて `; each one tried was passed over:` と理由が表示されます。戻したいビルドを改めてデプロイしてください。

### ロールバックで変わるものと変わらないもの

ロールバックはビルドも Function のアップロードも行いません。バケットに保持していた以前のデプロイのバンドルを、公開中のデプロイを基に再公開し、対応する**エッジの新しいバージョンを 1 つ**アップロードします。その後はデプロイと同じ手順でチェックし、切り替えます。対象のデプロイとして応答して `deploy.checks` に合格するまでトラフィックは流さず、失敗した場合は公開中のデプロイを維持します。

| 項目                     | ロールバック後                                                                                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **エッジのトラフィック** | 以前のデプロイに流れます。                                                                                                                                                            |
| **Function**             | 以前のデプロイの Function をそのまま使います。**シークレットもストレージのバインディングも当時のまま**で、その後変更したシークレットは反映されません。                                |
| **Upwind の設定**        | **現在の**設定を読みます。`hostnames`、`workersDev`、`checks`、`images`、`cspNonce` は現時点のファイルから取得します。                                                                |
| **ストレージのデータ**   | 変更なし。データはロールバックされず、新しいデプロイで変更されたスキーマも残ります。                                                                                                  |
| **ファイル**             | ブラウザーで開いているページが引き続き動くように、切り替え前のファイルも戻り先のファイルと一緒に配信します。バケットに一部残っていないファイルがある場合は警告して続行します。        |
| **cron ジョブ**          | 戻り先のジョブに合わせて Cron Triggers を設定します。                                                                                                                                 |
| **`CRON_SECRET`**        | デプロイと同様、`deploy.secrets` に指定があれば環境から、また各 `--env-file` から読みます。どちらにも設定がない場合、エッジは最新バージョンの値を維持し、ロールバック時に警告します。 |
| **整理**                 | なし。ロールバックでは何も削除しません。                                                                                                                                              |
| **ワークフローの実行**   | :badge[次のリリース]{tone="next"} 新しい実行は戻した先のデプロイで始まります。新しいほうのデプロイで始まった実行は、そのデプロイで終わります。                                        |

`CRON_SECRET` の変更前まで戻すと、戻り先はデプロイ当時の値で cron リクエストを検証する一方、エッジは現在の値を送ります。そのため再デプロイするまでルートがジョブを拒否します。ロールバック時に古い値を渡すか、再デプロイしてください。

### フラグ

`upwind rollback [directory] [--to <deployment>] [--env-file <file>]...`

| フラグ              | 既定値 | 役割                                                                                                                                               |
| ------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--to <deployment>` | 1 つ前 | 戻り先のデプロイ。`dpl_` に 21 文字が続く形式でない場合は `--to takes a deployment's id, dpl_ and 21 more, and was given …` と表示して拒否します。 |
| `--env-file <file>` | なし   | 環境変数以外の `CRON_SECRET` の取得元。複数回指定できます。ファイル内の他の値は使いません。                                                        |
| `-h`、`--help`      |        | `upwind rollback` のヘルプを表示します。`--help-all` では、ここで省かれたフラグも表示します。                                                      |
| `-v`、`--version`   |        | Upwind のバージョンを表示します。                                                                                                                  |

終了コードはデプロイと同じです。`0` は公開済み、`1` は拒否またはチェック失敗（`failed its checks, and nothing was switched`）、`3` は切り替えたものの時間内に確認できなかった場合です。Cron Triggers を設定できなかった場合はデプロイを公開したまま終了コード 1 を返します。

:::prompt{title="デプロイ済みのアプリをロールバックする" description="環境変数 CLOUDFLARE_API_TOKEN を設定し、プロジェクトで作業するコーディングエージェントに貼り付けてください。"}
`upwind rollback` でこのアプリの Cloudflare デプロイを 1 つ前に戻してください。

1. `CLOUDFLARE_API_TOKEN` が設定されていることを、値を表示せずに確認してください。未設定ならそこで止めて私に確認してください。
2. プロジェクトのパッケージマネージャー（`pnpm exec`、`npx`、`yarn`、`bunx` のいずれか）で `upwind deployments` を実行し、一覧を見せてください。
3. 戻り先を指定した場合は `upwind rollback --to <that dpl_ id>`、指定していなければ `upwind rollback` を実行してください。cron ジョブがあり、環境に `CRON_SECRET` がなければ、値が入ったファイルを `--env-file <file>` で渡すかどうか私に確認してください。
4. 終了コード 0 なら以前のデプロイが公開されています。3 ならトラフィックが切り替わったものの時間内に応答しなかったので、1 分後に `<site>/__upwind/deployment` を取得して `deploymentId` を確認してください。1 なら表示された理由をすべて報告してください。通常は切り替わっていませんが、Cron Triggers の設定に失敗した場合は切り替え済みです。
5. もう一度 `upwind deployments` を実行し、どのデプロイが `live` か確認してください。

`upwind deploy` や `upwind destroy` は実行せず、ファイルも変更しないでください。現在公開中のデプロイと、表示された警告を報告してください。
:::

## 一度に実行できるのは 1 コマンド

`upwind deploy`、`upwind rollback`、`upwind destroy` はいずれもアカウント情報を読む前に**プロジェクトのロック**を取得し、リソースの準備、公開、整理が終わるまで保持します。ロックがある間は、どのマシンからでもこれらのコマンドの追加実行は拒否されます。ドライランと `upwind deployments` はロックを取得しません。

ロックの実体は `upwind--<name>--deploy-lock` という空の非公開 R2 バケットです。API トークンを使ってコマンドの開始時に一度作成し、終了時に削除します。Worker や訪問者がアクセスすることはありません。[R2 の上限](https://developers.cloudflare.com/r2/platform/limits/) のうち、保持中のバケット 1 個とコマンドごとに追加で管理 API リクエスト 2 回を消費します。古い Upwind はこのロックを考慮しないため、デプロイに使うすべてのマシンでロック対応版を使ってください。

**有効期限も自動的な引き継ぎもありません**。コマンドが異常終了したり、ロック作成の応答を受け取れなかったり、解除に失敗したりすると、バケットが残り、以降の実行がすべて拒否されます。

```text nocopy
upwind: could not acquire the project lock upwind--shop--deploy-lock: …. Another command may hold it, or an interrupted command may have left it; after confirming every deploy, rollback and destroy of this project has stopped and any uncertain provider-side mutation has settled, delete the empty R2 bucket upwind--shop--deploy-lock by hand before running one again; never delete it while a command may still be running
```

書き込みのタイムアウトなど、結果が不明なリクエストがある場合も、ロックを保持して以降の書き込みを止め、再試行しません。コマンドが待機をやめた後で完了する可能性があるためです。例外は 1 つだけで、失敗したコマンドの鍵が使えるまま残らないように、デプロイエージェントの鍵を無効にします（`destroy` ではエージェントを削除します）。`retained the project lock …` とともに、結果不明のリクエストを表示します。

ノート PC のネットワークが切り替わったときなどに、**接続が途中で切れても、切れた分は自動で送り直します**。新しい接続で、少なくとも 2 分間は試します。Cloudflare は最後まで届かなかったリクエストを実行しないため、そのためにロックが残ることはありません。新しいデプロイのファイルと Function は、二度送っても結果が変わらないので、応答を受け取れなかった場合も送り直します。低速な回線でのアップロードは 1 時間まで待ち、30 秒ごとに進み具合を表示します。途中で動かなくなったアップロードは送り直します。

:::caution[残ったロックを解除する]
1. 再開や再試行の可能性がある CI ジョブも含め、全マシンで対象プロジェクトのデプロイ、ロールバック、削除をすべて停止します。
2. 結果が不明な書き込みがメッセージにあれば、処理が終わったと確信できるまで待ちます。読み取って何も表示されなくても、完了の証拠にはなりません。
3. `upwind--<name>--deploy-lock` バケットが空であることを確認し、Cloudflare ダッシュボードの R2 セクションで削除します。

コマンドがまだ実行中かもしれない間は、決して削除しないでください。2 つのコマンドが同時に動くと、プロジェクトのエッジとストアの間に不整合が生じるおそれがあります。
:::

## プロジェクトを削除する

`upwind destroy` は `upwind deploy` がプロジェクト用に作成したものをすべて削除します。

:::danger
`upwind destroy --yes` を実行すると、サイト、すべてのデプロイ、配信している全ファイルが削除されます。:badge[次のリリース]{tone="next"} 終わっていないものも含めて、[ワークフロー](/docs/storage/workflow-sdk)の実行もすべて削除されます。元には戻せません。アプリのストレージは残りますが、`--include-storage` も指定すると**データごと削除されます**。
:::

::pm{type="exec" cmd="upwind destroy --yes"}

```console nocopy
upwind: emptied shop-artifacts of 1824 objects
upwind: destroyed shop
upwind: the application's storage is left as it is, and shop-artifacts with the record of it (--include-storage deletes them):
  d1:DB (3f6c…)
```

残したストアは、種類、バインディング名、アカウント上の ID とともに一覧表示されます。`--include-storage` を指定した場合は、代わりに削除したストアを `deleted d1:DB` のように表示します。

`--yes` がないと、削除するものを `destroy deletes the project's site, every deployment of it and every file they serve; run it with --yes` と表示して、何も行いません。:badge[次のリリース]{tone="next"} ワークフローの実行も、ここに含まれます。

一部削除済みの状態で配信しないよう、まずエッジを削除します。続いて Function、ワークフローを動かす Worker とそこにあるすべての実行（:badge[次のリリース]{tone="next"} `<name>-workflow`、`<name>-workflow-dispatch`）、キャッシュ用 Worker（`<name>-cache-read`、`<name>-prefetch`、`<name>-cache` とその Durable Objects）、`<name>-artifacts` 内の全オブジェクト（デプロイエージェント経由）、エージェント、エッジとキャッシュの KV 名前空間を順に削除します。その後の処理は次のとおりです。

| 項目                                              | `--include-storage` なし                                         | `--include-storage` あり                                                                                           |
| ------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `deploy.storage` の D1 データベースと KV 名前空間 | データごと保持                                                   | データごと削除                                                                                                     |
| `deploy.storage` の R2 バケット                   | 保持                                                             | 空なら削除。オブジェクトが残っている場合は保持し、`which still holds objects: empty it, and run this again` と表示 |
| `<name>-artifacts`                                | 残したストレージの記録だけを保持。残ったストレージがなければ削除 | ストレージが残った場合を除き削除                                                                                   |

`deploy.bindings` に指定したリソースは、`--include-storage` の有無にかかわらず削除されません。`destroy` は Upwind が作成したもの以外には手を加えず、`<name>-artifacts was not made by upwind deploy for <name>, so nothing of it is destroyed` と表示します。プロジェクト名の付いた Worker があるのにバケットがない場合は `the account has Workers named for <name> and no <name>-artifacts saying they are its; delete them by hand if they are` と表示します。プロジェクトの名前を持つ Worker に、デプロイでアップロードされたバージョンが 1 つもない場合も、`nothing is destroyed: the Worker <worker> is already on the account, and was not made by upwind deploy for <name>…` と表示して何も削除しません。その Worker の名前を変えるか削除してから、もう一度 `destroy` を実行してください。

:badge[次のリリース]{tone="next"} `upwind deploy --static-assets` で作成した静的サイト（Worker `<name>-static`）は最初に削除し、`deleted shop-static, the static site` と表示します。プロジェクトにほかのものがない場合も同じです。Upwind が作っていない同名の Worker は残し、`left shop-static as it is: it does not carry the tag upwind-static-assets, …` と表示します。トークンで R2 を使えない場合、削除するのは静的サイトだけです。プロジェクトのほかの名前を持つ Worker もアカウントにあれば、それらは残し、`left …: only <name>-artifacts, in R2, says whether a deploy of <name> made them, …` と表示して終了コード `1` で終わります。`--include-storage` を指定した場合も、アプリのストレージの記録が R2 にあるため、`deleted none of the application's storage: only <name>-artifacts, in R2, says what …` と表示して `1` で終わります。

削除が途中で止まっても、再実行すると残りを検出します。デプロイと同様にプロジェクトのロックを取得します。

| フラグ              | 役割                                                          |
| ------------------- | ------------------------------------------------------------- |
| `--yes`             | 必須。指定しないと何も削除されません。                        |
| `--include-storage` | `deploy.storage` に指定したストレージもデータごと削除します。 |

## トラブルシューティング

| メッセージ                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 対処法                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| ``deployments reads the account with CLOUDFLARE_API_TOKEN or a cf or wrangler login, and CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used; set the token in the environment or log in, as for `upwind deploy` ``、`rollback reaches the account with CLOUDFLARE_API_TOKEN or a cf or wrangler login, and CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used`、`destroy reaches the account with CLOUDFLARE_API_TOKEN or a cf or wrangler login, and CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used` | `CLOUDFLARE_API_TOKEN` を設定するか、[`cf` または Wrangler](/docs/deploy/cloudflare#use-a-cf-or-wrangler-login) でログインしてください。 |
| `<name>-edge serves no deployment, so there is nothing to roll back`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 何もデプロイされていません。                                                                                                             |
| `<deployment> is the deployment the edge serves`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `--to` で公開中のデプロイを指定しています。別のものを指定してください。                                                                  |
| `no version of <name>-edge serves <deployment>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `--to` で指定したデプロイに対応するバージョンがエッジにありません。`upwind deployments` を確認してください。                             |
| `<name>-edge's live version <id> is not one upwind deploy made, so which deployment came before it is not known; name one with --to`                                                                                                                                                                                                                                                                                                                                                                                                                                           | エッジが別の方法でデプロイされています。`--to` でデプロイを指定してください。                                                            |
| `<deployment> was deployed before <name>-cache's key was reset…; deploy its build again instead`                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `key reset` の状態です。該当コミットをチェックアウトして再デプロイしてください。                                                         |
| `<name>-artifacts keeps no bundle of <deployment>…; deploy its build again instead`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | バンドルがありません。そのビルドを再デプロイしてください。                                                                               |
| `the owner mark in <name>-artifacts records none of the project's namespaces; deploy again before rolling back`                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 古い Upwind でデプロイされたプロジェクトです。まず現在のバージョンで一度デプロイしてください。                                           |
| `the edge's traffic is split (…); a deploy switches from one version that takes all of it`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ダッシュボードで 1 バージョンに 100% を割り当ててから再実行してください。                                                                |
| `could not acquire the project lock …`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | [一度に実行できるのは 1 コマンド](#one-command-at-a-time) を参照してください。                                                           |
| `the account has no workers.dev subdomain, where the agent that empties the bucket is reached…`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ダッシュボードの Workers の設定で `workers.dev` サブドメインを選んでから、削除を再実行してください。                                     |
| `warning: CRON_SECRET is in neither the environment nor an --env-file…`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 戻り先が別の値でデプロイされていた場合は、その値を `CRON_SECRET` に指定してください。                                                    |

## 関連ページ

::::cards
:::card{title="Cloudflare にデプロイする" href="/docs/deploy/cloudflare"}
デプロイで作成されるリソースと公開までの流れを説明します。
:::

:::card{title="CI からデプロイする" href="/docs/deploy/ci"}
GitHub Actions からデプロイやロールバックを実行します。
:::

:::card{title="CLI リファレンス" href="/docs/reference/cli"}
`upwind` の全コマンドとフラグを紹介します。
:::
::::
