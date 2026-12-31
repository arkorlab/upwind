---
title: コントリビューション
description: Upwind への参加方法を紹介します。バグやセキュリティー上の問題の報告、リポジトリーのセットアップ、CI と同じチェックの実行、プルリクエストの送信、ドキュメントの執筆と修正を取り上げます。
---

Upwind は [github.com/arkorlab/upwind](https://github.com/arkorlab/upwind) で開発を進めており、議論や変更内容は誰でも確認できます。Issue、質問、プルリクエストは、誤字の修正から新機能までどれも歓迎します。このページは [`CONTRIBUTING.md`](https://github.com/arkorlab/upwind/blob/main/CONTRIBUTING.md) の要約です。変更に必要な準備、確認、提出の手順と、このドキュメントへの参加方法を紹介します。

## 参加方法

| 所要時間     | 特に役立つこと                                                                                                                                                                                                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **5 分**     | [アダプターが Next.js から読み取るもの](https://github.com/arkorlab/upwind/blob/main/packages/adapter/README.md)を読み、誤りや不足、自分のアプリと記述の食い違いを [Issue で報告する](https://github.com/arkorlab/upwind/issues/new)。あるいは、このドキュメントの 1 ページを修正する |
| **半日**     | [`good first issue`](https://github.com/arkorlab/upwind/labels/good%20first%20issue) に取り組むか、エラーメッセージの改善、対処している不具合を明記したコメントの追加、ドキュメントの修正など、小さなプルリクエストを送る                                                             |
| **継続的に** | 自分の Next.js アプリで Upwind がまだ配信できない機能を知らせる。Upwind がまだ扱ったことのないビルドは特に役立ちます                                                                                                                                                                  |

## バグを報告する

[GitHub で Issue を作成してください](https://github.com/arkorlab/upwind/issues/new)。次の情報があると対処しやすくなります。

- Upwind のバージョン（`upwind --version`）と Next.js のバージョン
- `next.config` の関連箇所
- 実行したコマンド、出力の全文、期待した内容と実際に配信された内容

「ここが動かない」という一行だけでも助かります。再現できない場合はメンテナーが Issue で質問します。調査が止まっているバグの多くは、報告者だけが知っている情報を待っている状態です。表示されたメッセージは[トラブルシューティング](/docs/resources/troubleshooting)に解説があるかもしれません。

## セキュリティー上の問題を報告する

**公開の Issue は作成しないでください。** [`SECURITY.md`](https://github.com/arkorlab/upwind/blob/main/SECURITY.md)（英語）の手順に従って、非公開で報告してください。

## 始める前に

コードの開発には次のものが必要です。

| 必要なもの     | 理由                                                                                                                                                                                                                   |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Node.js 26** | リポジトリーは LTS リリースの `26.15.1` を指定し、開発と通常の CI に使用します。公開パッケージと生成するアプリは引き続き Node.js 24 に対応します                                                                       |
| **pnpm 12**    | 自分でインストールする必要はありません。ルートの `package.json` の `packageManager` が正確なバージョンを指定し、Corepack が取得します。Node.js 26 では Corepack を別途インストールし、マシンごとに一度だけ有効にします |
| **Git**        | クローンとプルリクエストの送信に使います                                                                                                                                                                               |

一部のチェックには追加の準備が要ります。`pnpm check:matrix` はビルドに使う Next.js の各バージョンをダウンロードし、Rust と Go のフィクスチャーにはそれぞれのツールチェーン、`pnpm lint` には 10 分以上の時間と最大 8 GB のメモリが必要です。通常の変更でこれらが支障になることはありません。

:::prompt{title="Upwind リポジトリーをセットアップしてチェックを実行する" description="エージェントが Upwind をクローンし、適切なツールチェーンでインストールして CI と同じチェックを実行し、合格した項目を報告します。"}
Upwind（ https://github.com/arkorlab/upwind ）の開発用チェックアウトを用意して、CI で行うチェックを実行してください。

1. `node --version` を確認してください。リポジトリーは Node.js 26（指定は 26.15.1）を使います。このマシンのメジャーバージョンが古ければ、Node.js をインストールせず、作業を止めて知らせてください。
2. `pnpm` が使えなければ `npm install -g corepack@latest` に続けて `corepack enable` を実行してください。ほかの方法で pnpm をインストールしないでください。リポジトリーの `packageManager` フィールドで Corepack が取得するバージョンを厳密に指定しています。
3. 既存のチェックアウトを私が指定した場合を除き、https://github.com/arkorlab/upwind.git をクローンしてください。`cd` でそのディレクトリーに移動し、`pnpm install` を実行してください。
4. 次の順で実行し、最初に失敗したところで止めてください。`pnpm build`、`pnpm typecheck`、`pnpm lint:fast --type-aware`、`pnpm lint`、`pnpm format`、`pnpm knip`、`pnpm oxlint-config:check`、`pnpm check:patches`、`pnpm check:deploy-tests`、`pnpm check:durable-objects`、`pnpm check:cloudflare-workflows`、`pnpm check:workflow-world`、`pnpm check:ai`、`pnpm check:agent-rules`、`pnpm check:vocabulary`、最後に `pnpm test` です。

ファイルの変更、コミット、プッシュは行わないでください。`pnpm check:matrix`、`pnpm test:deploy`、リリースや公開のためのコマンドも実行しないでください。Node.js と pnpm のバージョン、各コマンドの成否、失敗したものは出力の末尾を報告してください。
:::

## リポジトリーのセットアップ

```sh
npm install -g corepack@latest
corepack enable          # マシンごとに一度実行します。これで `pnpm` が使えるようになります
git clone https://github.com/arkorlab/upwind.git
cd upwind
pnpm install
```

続いて全パッケージを一度ビルドします。ほとんどのコマンドで `pnpm build` が生成する `dist` ディレクトリーが必要になります。

```sh
pnpm build
```

### ディレクトリー構成

| パス                                                     | 内容                                                                                                           |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `packages/core/`                                         | `@stayingupwind/core`。バンドルの仕様、キャッシュの用語、リクエストの分類、ホストとアプリ間のプロトコル        |
| `packages/adapter/`                                      | `@stayingupwind/adapter`。`next build` の中で動き、バンドルの書き出しと Function のビルドを担当                |
| `packages/runtime/`                                      | `@stayingupwind/runtime`。デプロイ先の Function が実行するコード                                               |
| `packages/sdk/`                                          | `@stayingupwind/sdk`。アプリがストレージを読み取るための仕組み                                                 |
| `packages/auth/`                                         | `@stayingupwind/auth`。設定不要の Better Auth                                                                  |
| `packages/upwind/`                                       | CLI の `upwind`                                                                                                |
| `packages/create-upwind/`                                | `create-upwind` と、そのコマンドで生成するアプリ                                                               |
| `packages/telemetry/`                                    | 2 つのコマンドが送る匿名の利用データ。非公開で、単体では公開せず各コマンドにバンドル                           |
| `packages/host/`, `deploy/`, `cache/`, `edge/`, `local/` | エッジ、ランタイムキャッシュ、デプロイ、1 台のマシンでのビルド結果の配信を担当。非公開で、npm では未公開       |
| `fixtures/`                                              | 対応するすべての Next.js でビルドする機能別のアプリ。[サンプルアプリ](/docs/resources/examples#fixtures)を参照 |
| `examples/`                                              | 読んで動かすためのアプリ                                                                                       |
| `web-site/`                                              | このドキュメントを含む [upwind.surf](https://upwind.surf)                                                      |
| `tools/`                                                 | Next.js のテストマトリクス、デプロイテスト、用語チェック、ベンチマーク、CI 用のスクリプト                      |
| `docs/`                                                  | [Node.js 26](#nodejs-26) など特定のパッケージに属さないメモ                                                    |

`fixtures/`、`examples/`、`web-site/` は意図的に pnpm ワークスペースの外に置いています。フィクスチャーはワークスペースと異なるバージョンの Next.js でもビルドできる必要があります。また、upwind.surf をリリース版で配信するため、サイトは**公開済み**のパッケージに依存します。依存関係はそれぞれ個別にインストールします。

## チェックの実行

CI の `check` が要求するコマンドを手元で実行する順に並べました。CI では複数のジョブに分けて並行実行し、`build` が必要なジョブでは最初に実行します。`pnpm test` は独立したジョブで並行して実行します。

| コマンド                          | 確認内容                                                                                                |
| --------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `pnpm build`                      | リリースに含めるすべての `dist` を依存関係の順にバンドルします                                          |
| `pnpm typecheck`                  | 各パッケージ、次いでルートの設定で `tsc` を実行します                                                   |
| `pnpm lint:fast --type-aware`     | 全パッケージで oxlint を数秒で実行します。対象は ESLint のルールの一部です                              |
| `pnpm lint`                       | 全パッケージで型情報を使った ESLint を実行します                                                        |
| `pnpm format`                     | `oxfmt --check` を実行します。整形の修正には `pnpm format:write` を使います                             |
| `pnpm knip`                       | 未使用のファイルと依存関係を検出します                                                                  |
| `pnpm oxlint-config:check`        | `.oxlintrc.json` が `eslint.config.ts` から生成した内容と一致するか確認します                           |
| `pnpm check:patches`              | アダプターが Next.js の公開パッケージを書き換える箇所を引き続き見つけられるか確認します                 |
| `pnpm check:deploy-tests`         | 模擬ホストでデプロイモードのフックを検証します                                                          |
| `pnpm check:durable-objects`      | ビルドなしで Durable Object の名前空間、SQLite ストレージ、ソースの分離を検証します                     |
| `pnpm check:cloudflare-workflows` | 認証情報もビルドも使わず、ローカルエンジンで Cloudflare Workflows を検証します                          |
| `pnpm check:workflow-world`       | デプロイ先で実行を保存する World を、Workflow SDK 自身のテストで検証します。ダウンロードが必要です      |
| `pnpm check:ai`                   | リモート呼び出しなしで Workers AI の仕様とローカル AI の分離を確認します                                |
| `pnpm check:agent-rules`          | `create-upwind` が書き出すエージェント向けルールが Next.js 自身のものとバイト単位で一致するか確認します |
| `pnpm check:vocabulary`           | 配信とデプロイを担当するパッケージに特定のホスト固有の要素名がないか調べます                            |
| `pnpm test`                       | パッケージとツールの全テストスイートを 1 つの Vitest ランナーで実行します                               |

CI はリポジトリーとサイト両方のロックファイルに対して `pnpm audit --audit-level low` も実行します。そのため、外部の依存コードに関するセキュリティー勧告でプルリクエストが止まることがあります。

実行時に知っておきたい点をまとめます。

- **`pnpm build` は必ず最初に実行します。** アプリ自身のバンドラーが `@stayingupwind/sdk` と `@stayingupwind/auth` を読むため、ビルド済みの `dist` を参照します。これらをインポートするパッケージが参照する型宣言は、`build` が終わるまで存在しません。
- **`pnpm lint` には時間がかかります。** ワークスペース全体は 1 つのプロセスに収まらないため、最大 8 GB のヒープを使う 3 つのプロセスで順に実行します。変更した部分だけなら `pnpm lint packages/<name>` で確認できます。
- **まず `pnpm lint:fast` で確認できます。** ワークスペース全体に対して oxlint を数秒で実行します。対象はルールの一部なので、最終的な判定は ESLint が行います。`.oxlintrc.json` は生成ファイルです。`eslint.config.ts` を変更してから `pnpm oxlint-config:generate` を実行してください。
- **テストスイートは各パッケージの `test/` 以下に `*.test.ts` として置きます。** ほかの場所にあるスイートは実行されないため、`pnpm test` はそれを見つけるとエラーで止まります。1 つのパッケージだけを実行するには `pnpm test packages/adapter` のように指定します。

### Next.js 本体を使ったチェック

Next.js のコードを文字列で照合する処理は、Next.js が変わると気づかないうちに一致しなくなることがあります。そのため Next.js 本体を使って検証します。

| コマンド                    | 内容                                                                                                                        | 実行時期                                                                                       |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `pnpm check:patches`        | インストール済みの Next.js にアダプターの書き換えを適用。ネットワーク不要で 1～2 秒                                         | プルリクエストごと                                                                             |
| `pnpm check:patches:range`  | 対応範囲の全リリースで同じ検証を実行                                                                                        | 毎日                                                                                           |
| `pnpm check:patches:canary` | 先の変更を見越して Next.js canary で同じ検証を実行                                                                          | 毎日。失敗も許容                                                                               |
| `pnpm check:agent-rules`    | インストール済みの Next.js に空のディレクトリーへエージェント用ファイルを書き出させ、`create-upwind` の出力と比較           | プルリクエストごと                                                                             |
| `pnpm check:matrix`         | 複数バージョンの Next.js で `fixtures/` をビルドし、バンドルを検証。`next build` の出力の書き換えまで検証する唯一のチェック | 毎日。一部のフィクスチャーはプルリクエストごと。数分かかり、バージョンごとにダウンロードが必要 |

`check:matrix` が必要なのは `packages/adapter/src/patches/` を変更した場合だけです。

### Node.js 26

開発と通常の CI では Node.js 26.15.1 を使います。公開パッケージの `engines` は引き続き Node.js 24 を対象とし、生成するアプリも Node.js 24 の型定義を使います。CI の統合テストとネイティブ Function のテストは 24.24.0 と 26.15.1 の両方で実行します。[`docs/node26.md`](https://github.com/arkorlab/upwind/blob/main/docs/node26.md) には Node.js 26 への移行内容を記録しています。Corepack の個別インストール、固定の初期化プロファイルについて検証済みの Node.js バージョン（24.22.1、24.22.3、24.24.0、26.13.0、26.13.1、26.15.0、26.15.1）、Node.js 26 で削除された `buffer.SlowBuffer` などの互換性維持のための処理が含まれます。

### GitHub Actions の依存関係

すべてのワークフローのアクションへの直接・間接の依存関係を、`.github/workflows/actions.lock` で完全なコミット SHA に固定しています。ワークフローの追加や削除、アクション参照の変更を行う場合、既存の SHA 参照とバージョンコメントは残し、公式の GitHub CLI 拡張でロックファイルを再生成してください。

```sh
gh extension install github/gh-actions-lock --pin v0.4.1
gh actions-lock --no-interactive --no-narrow
gh actions-lock --verify
```

生成されたファイルは手で編集せず、ワークフローの変更と一緒にコミットしてください。`gh actions-lock --verify-local` を使うと、ネットワーク接続なしで網羅性を確認できます。

## プルリクエストを送る

まだ粗削りのプルリクエストでも歓迎します。気軽に送ってください。

- **規模は問いません。** 大きな差分でも構いません。分割が必要ならメンテナーが対応するので、送るのをためらう必要はありません。
- **説明は短くても構いません。** 追加の質問はレビュー時に行います。
- **テストは歓迎しますが、必須ではありません。** パッケージにテストスイートがあれば、変更前には失敗するテストが一番わかりやすいです。なければ、問題が起きた `next build`、ルート、実際に配信されたものなど、修正の確認方法を説明してください。
- **1.0 までは破壊的変更も可能です。** バンドルの変更も含みます。ホストが各フィールドを読み取るため、破壊的変更は説明に明記してください。互換性維持のための処理を挟むことより、変更を正確に伝えるリリースノートを重視します。

リポジトリーの外から参照される 3 つの仕様を変更する場合は、**先に Issue を作成してください**。対象はデプロイ用バンドルのフィールド、エッジが読むプロジェクトマニフェスト、エッジと Function 間の `x-arkor-*` プロトコルです。実装前に形式を合意できるようにするためです。

### コミュニティページへの掲載

プルリクエストがマージされるか、報告した不具合が直ると、[コミュニティページ](https://upwind.surf/ja/community)に掲載します。GitHub で公開されている名前とアイコンをそのまま載せ、したことの説明を一行添えます。アイコンは、コミュニティページのリンクを共有したときに表示される画像にも入ります。載せてほしくない場合は、プルリクエストや Issue、[Discord](https://discord.gg/CvcmbJRmD7) で、いつでも気軽に声をかけてください。

### コードスタイル

- **すべて oxfmt で整形し**、コードは 100 桁を基準にします。読みやすければコメントや Markdown は長くてもよく、幅に合わせて改行し直す必要はありません。
- **コメントには理由を書きます。** リポジトリーにコメントが多いのは意図的です。回避策がどの不具合に対するものかを示す一行は、コードが変わっても役立ちます。
- **特定のプラットフォーム名に頼らず、コードが行うことを書きます。** 配信やデプロイを担うパッケージは `pnpm check:vocabulary` で中立的な用語の使用をチェックします。禁止語とその理由が表示されます。
- **英文ではエムダッシュを使い**、文は省略せずに書くのがこのプロジェクトの流儀です。
- **`knip` は未使用のファイルや依存関係を検出すると失敗します。** パッケージはホスト側のコードから利用するライブラリーなので、未使用のエクスポートは検査しません。

### ライセンス

プルリクエストを作成すると、リポジトリーの条件に従って貢献内容を公開することに同意したことになります。受領者は [MIT License](https://github.com/arkorlab/upwind/blob/main/LICENSE-MIT) または [Apache License 2.0](https://github.com/arkorlab/upwind/blob/main/LICENSE-APACHE) を選ぶことができ、Apache 2.0 で引き継ぎが求められる [NOTICE](https://github.com/arkorlab/upwind/blob/main/NOTICE) が同梱されます。

### 行動規範

親切に接し、相手の善意を前提に、技術的な意見の違いは技術の範囲で議論してください。嫌がらせ、個人攻撃、排他的な振る舞いがあれば、参加をお断りすることがあります。最終判断はメンテナーが行います。

## ドキュメントを書く

リポジトリーの [`web-site/src/content/docs/`](https://github.com/arkorlab/upwind/tree/main/web-site/src/content/docs) 以下に、ページごとに英語と日本語の Markdown ファイルを置いています。英語版の `develop/websockets.md` は `/docs/develop/websockets`、日本語版の `ja/develop/websockets.md` は `/ja/docs/develop/websockets` に対応します。概要ページはそれぞれ `index.md` と `ja/index.md` です。各ページの下部にある**このページを編集**リンクから GitHub 上のファイルを開けるので、誤字の修正にはこれが一番手軽です。

執筆ガイドの全文は [`web-site/scripts/docs/README.md`](https://github.com/arkorlab/upwind/blob/main/web-site/scripts/docs/README.md) にあります。ここでは要点をまとめます。

:::prompt{title="Upwind ドキュメントのページを修正・加筆する" description="エージェントが手元の Upwind リポジトリーでドキュメントを 1 ページ編集し、専用チェッカーで検証してプレビューします。"}
この Upwind リポジトリーで、以下に指定するドキュメントのページを変更してください。英語版は `web-site/src/content/docs/<slug>.md`、日本語版は `web-site/src/content/docs/ja/<slug>.md` です。執筆ルールは `web-site/scripts/docs/README.md` にあるので、編集前に読んでください。

1. 指定したページだけを編集してください。誤字などは該当する言語だけを直し、内容が変わる場合は両言語の記述をそろえてください。フロントマター（`title`、`description`、任意の `sidebar` と `status`）を維持してください。`#` 見出しは追加せず、本文の見出しは `##` から始め、日本語版の見出しの階層と順序は英語版に合わせてください。
2. すべての記述をコードの実態に合わせてください。フラグ、オプション、デフォルト値、メッセージは記載前に `packages/*/src` で確認してください。`main` にあって npm 公開版にない機能には、見出しの末尾に日本語版では `:badge[次のリリース]{tone="next"}`、英語版では `:badge[Next release]{tone="next"}` を付けるか、その旨を一文で明記してください。
3. ほかのページへのリンクは `/docs/<slug>` 形式にし、相対パスは使わないでください。見出しへのリンクには両言語とも英語の見出しから生成した ID を使ってください。パッケージマネージャーで実行するコマンドには `::pm` を使い、ファイルの内容を示すコードブロックには `title="path"` を指定してください。
4. 新規ページの場合は両言語の Markdown ファイルを作成し、`web-site/src/lib/docs/registry.ts` に 1 つのスラッグで両言語のインポートを登録し、`web-site/src/lib/docs/nav.ts` にそのスラッグを追加してください。この 2 ファイルにはほかの変更を加えないでください。
5. `web-site/` で `node scripts/docs/check.mjs` を実行し、このページについて報告された問題をすべて直してください。`web-site/node_modules` がなければ、先にサイトのディレクトリーで `pnpm install --frozen-lockfile` を実行してください。

コンポーネント、ほかのページ、`web-site/src/content/docs/` 以外にあるファイル（手順 4 を除く）は変更しないでください。コミットは行わず、差分とチェッカーの出力を報告してください。
:::

### ページの構成

```md title="web-site/src/content/docs/ja/develop/example.md"
---
title: ページのタイトル
description: このページで読者が得られるものを一文で説明します。
sidebar: 短いラベル # 任意
status: next-release # 任意。next-release | experimental | beta
---

最初の段落に、ページの目的と想定読者を書きます。

## 最初のセクション
```

- **`#` 見出しは使いません。** タイトルはフロントマターから取得します。`##` と `###` の見出しが「このページの内容」に並びます。
- **新規ページは両言語で作成します。** 英語版と日本語版の見出しの階層と順序をそろえます。`web-site/src/lib/docs/registry.ts` で 1 つのスラッグに両言語のインポートを登録し、`web-site/src/lib/docs/nav.ts` にそのスラッグを追加します。`nav.ts` の順序がサイドバーと「前へ」「次へ」の順序になります。
- **未リリースの機能を明記します。** `main` にあり npm にはない機能を扱う場合、ページ全体なら `status: next-release`、1 セクションだけなら日本語の見出しの末尾に `:badge[次のリリース]{tone="next"}` を使います。
- ページ間の**リンク**には `/docs/<slug>` または `/docs/<slug>#<heading-id>` を使います。日本語版でもリンク先の先頭に `/ja` は付けません。表示言語に応じてサイトが補います。見出し ID は両言語とも英語の見出しから生成した GitHub 形式のスラッグです。ソースコードへのリンクは `https://github.com/arkorlab/upwind/blob/main/<path>` です。

### 使える記法

GitHub Flavored Markdown に加え、いくつかのディレクティブを使えます。

| 記法                                                | 表示                                                                                                                |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `:::note`, `:::tip`, `:::caution`, `:::danger`      | 注意書き。`:::caution[タイトル]` でタイトルを付けられます                                                           |
| `:::prompt{title="…" description="…"}`              | 読者のコーディングエージェント向けのプロンプト。**プロンプトをコピー**ボタン付き                                    |
| `:::steps` で番号付きリストを囲む                   | 番号付きの手順                                                                                                      |
| `::::tabs` で `:::tab[ラベル]` ブロックを囲む       | タブ。`::::tabs{sync="key"}` で同じキーのグループを同期できます                                                     |
| `:::details[概要]`                                  | ほとんどの読者が読み飛ばせる内容を折りたたんで表示                                                                  |
| `::::cards` で `:::card{title="…" href="…"}` を囲む | リンクカード                                                                                                        |
| `:::actions` で `::button[ラベル]{href="…"}` を囲む | 横並びのリンクボタン                                                                                                |
| `::diagram{name="architecture" alt="…"}`            | 図。`architecture`、`request`、`development` から選択                                                               |
| `:badge[テキスト]{tone="next"}`                     | 小さなラベル。色調は `neutral`、`next`、`caution` から選択                                                          |
| `::pm{type="install" pkg="…"}`                      | pnpm、npm、Yarn、Bun のタブを備えたコマンド。種類は `install`（開発依存なら `dev` を追加）、`create`、`run`、`exec` |

コンテナーを入れ子にするときは、外側のコロンを内側より 1 つ多くします。たとえば `::::cards` で `:::card` を、`:::::steps` で `::::tabs` を囲みます。

コードブロックでは `title="…"` でファイル名を指定し、`{3-5}` で行をハイライトし、`nocopy` でコピーボタンを非表示にします。` ```console ` ブロックは端末での操作を表します。`$ ` で始まる行がコマンドで、コピーボタンはその行だけをコピーします。

### プロンプト

読者が何かを実行するページでは、作業の準備が整う箇所に `:::prompt` を置きます。プロンプトとページだけを見るエージェントを想定し、コマンド、ファイル、値を明記してください。プロジェクトのパッケージマネージャーに合わせ、変更してはいけない箇所を示し、最後に動作の確認方法を書きます。ドキュメントを読むよう指示する行はサイトがページの Markdown アドレスと一緒に自動で追加するので、書かないでください。プロンプトがエージェントに届く仕組みは[コーディングエージェント](/docs/get-started/agents)をご覧ください。

### チェックとプレビュー

このサイトはワークスペース外の独立したプロジェクトで、依存関係も個別にインストールします。

```sh
cd web-site
pnpm install
node scripts/docs/check.mjs
```

チェッカーはビルドと同じ方法で両言語の全ページをコンパイルします。未知のディレクティブ、存在しないページや見出しへのリンク、描画処理のない図、レジストリーやサイドバーに未登録のページがあると失敗します。

実際の表示を確認するには、Next.js 自身の開発サーバーでサイトを起動します。

```sh
pnpm exec next dev
```

サイトの `pnpm dev` は npm 版の `upwind dev` です。サイトはストレージを読まないため、`next dev` でもそのまま配信できます。日本語版は `http://localhost:3000/ja/docs/<slug>`、英語版は `http://localhost:3000/docs/<slug>` で開けます。保存と同時にページが再コンパイルされます。エージェント向けの Markdown は日本語版が `/docs/<slug>.ja.md`、英語版が `/docs/<slug>.md` です。概要ページは `<slug>` に `index` を指定します。索引と全文は、日本語版が `/llms.ja.txt` と `/llms-full.ja.txt`、英語版が `/llms.txt` と `/llms-full.txt` です。

リポジトリーのルートから `pnpm format` を実行すると、サイトのファイルの書式もチェックできます。修正には `pnpm format:write` を使います。

## リリースの仕組み

メンテナーが署名付きタグから npm の trusted publishing を使い、来歴証明（provenance）付きでリリースします。変更が `main` に入れば次のリリースに含まれるので、追加の作業は不要です。詳しい手順と `main` にあって npm にはまだない機能は[リリース状況](/docs/resources/release-status#how-a-release-is-made)で説明しています。

## 関連ページ

::::cards
:::card{title="リリース状況" href="/docs/resources/release-status"}
npm 公開版の内容と `main` の試し方を紹介します。
:::

:::card{title="サンプルアプリ" href="/docs/resources/examples"}
サンプルアプリとテスト用フィクスチャーを紹介します。
:::

:::card{title="パッケージ" href="/docs/reference/packages"}
リポジトリーの各パッケージの役割を説明します。
:::

:::card{title="プロトコル" href="/docs/reference/protocol"}
バンドルやプロトコルの変更が影響する仕様を解説します。
:::
::::
