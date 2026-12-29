---
title: 大規模アプリケーション
sidebar: 大規模アプリ
description: Cloudflare Worker の 64 MiB の上限、ビルド時のメモリ使用量、Function を小さくする方法、次のリリースで利用できる自動分割について説明します。
---

デフォルトでは、アプリのサーバーコードはすべて `app` という 1 つの Function にまとまり、1 つの Cloudflare Worker が全ルートに応答できます。Worker に入るのは 64 MiB までで、ほとんどのアプリは余裕をもって収まります。:badge[次のリリース]{tone="next"} 収まらない場合、`upwind deploy` はコードを共有するルートごとに複数の Worker に分けてビルドし、各リクエストを担当ルートのある Worker に送ります。**通常、設定は何も要りません。** コードも `next.config` も URL もそのままです。

ここでは、どんなときに分割されるか、分割の代償は何か、何が分割できないか、サイズを自分で決めるにはどうするかを説明します。

## 始める前に

- **使っているバージョンを確認します。** :badge[次のリリース]{tone="next"} の印が付いた内容は 0.10.0 には入っていません。0.10.0 までの `upwind deploy` は JavaScript のルートを常に 1 つの `app` Function にまとめ、上限を超えるとビルドが失敗します。
- **Function のサイズを確認します。** ビルドして `.arkor/dependencies.json` を読んでください（後述）。ほとんどのアプリでは、このページの内容は必要ありません。
- **誰がビルドを配信するかを確認します。** `upwind deploy` と `upwind preview` で Upwind 自身が配信するビルドでは、Upwind が分割を決めます。独自のアダプター設定でビルドするホストでは、[ホストが決めます](#splitting-on-another-host)。

:::prompt{title="app Function が大きい原因を調べる" description="Upwind プロジェクトのコーディングエージェントに貼り付けてください。アプリをビルドしてサイズの記録を確認し、Function が大きい原因と対策を報告します。変更は加えません。"}
このアプリの Upwind の各 Function のサイズと、大きくなっている原因を調べてください。

1. プロジェクトで使っているパッケージマネージャーで、アプリを `upwind build` でビルドしてください。`build` スクリプトが `upwind build` を実行するならそのスクリプトを、そうでなければ `upwind build` を直接実行します（`next build` だけでは、サイズによる分割は行われません）。ビルドが失敗した場合は、エラーを報告に含めてください。`@stayingupwind/adapter:` で始まるエラーには大きすぎるものの名前が書かれているので、最後の行まで含めます。失敗したビルドは `.arkor/dependencies.json` を書き出さないため、続けて手順 4 に進んでください。
2. ビルドが成功した場合は `.arkor/dependencies.json` を開いてください。各 Function（`app`、`middleware`、あれば `app-2` 以降も）について、非圧縮サイズと gzip 圧縮後のサイズを MiB で示し、バイト数が大きいパッケージとファイルを上位 10 件ずつ報告してください。
3. バンドルが分割されている場合（app Function が複数ある場合）は、各 Function が持つルートと想定サイズ（MiB）を示す `plan` セクションを転記してください。
4. すべての Function に含まれる `proxy.ts`/`middleware.ts` と `instrumentation.ts`、そのインポート先を確認し、大きいパッケージを列挙してください。
5. 最大の Function を小さくする具体策を提案してください。ミドルウェアや計測処理がインポートする大きなパッケージ、ヘルパー 1 つのために読み込むライブラリー、大きなプリレンダリング済みページ、`node:fs` で読むデータファイルなどを調べてください。

コード、依存関係、設定は一切変更せず、報告だけしてください。
:::

## 自動分割 :badge[次のリリース]{tone="next"}

アプリは必ず、最初に 1 つの Function として通常どおりにビルドし、サイズを測ります。その結果で次の動作が決まります。

| 1 つの Function にしたときのアプリ                                                         | ビルド結果                                                               |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| 64 MiB 以内                                                                                | その 1 つの Function をそのまま使います。ビルドは何も変わりません。      |
| 上限を超えるが、[大きなプリレンダリング済みページ](#large-prerendered-pages)を外せば収まる | 1 つの Function になります。外したページはストレージから読みます。       |
| どのページを外しても上限を超える                                                           | ルートを分担する複数の Function になります。                             |
| 1 つのルート、またはすべての Function に入る共通部分だけで上限を超える                     | ビルドが失敗し、[何が原因か](#when-an-app-cannot-be-split)を表示します。 |

辞書など、[パッケージが読むファイル](/docs/develop/npm-packages#files-a-package-reads)もサイズに含まれます。外すのは最後で、分割しても入らない場合だけです。

分割したビルドは、理由、Function の数、それぞれのサイズを表示します。

```text nocopy
@stayingupwind/adapter: with every route in it, the app server bundle would be 69.3 MiB, over the 64.0 MiB limit. Building 4 app Functions instead, each with some of the routes (functions.split).
…
@stayingupwind/adapter: the routes are split across 4 app Functions
  app: 19.3 MiB, 19.2 MiB of it code
  app-2: 19.4 MiB, 19.2 MiB of it code
  app-3: 19.6 MiB, 19.5 MiB of it code
  app-4: 19.2 MiB, 19.0 MiB of it code
```

`upwind deploy` が表示する計画にも、同じ Worker が名前とサイズ付きで並びます。`upwind deploy --dry-run` なら、デプロイする前に確認できます。

この動作は、Upwind 自身が配信するすべてのビルドに適用されます。`upwind deploy`（`--build-only` と `--dry-run` を含む）と `upwind build` が対象なので、`upwind preview` はデプロイと同じ構成で動きます。サイズ上限のない `--target=node` と、Function にルートを持たない[静的エクスポート](/docs/develop/static-export)には適用されません。

### 各 Function が目指すサイズ

分割後の Function は、上限いっぱいではなく、合計 40 MiB、うちコード 20 MiB を目標にします。Worker の起動には 1 秒の制限があり、起動時間の大半はコードのコンパイルに使われるためです。分割計画は推定値から立てるので、その誤差を吸収する余裕も必要です。

ほとんどのルートが大量のコードを共有する場合、そのコードは共有するルートのあるすべての Function に入ります。Upwind はその横に複数のルートが入るように、両方の目標を引き上げます。コードを含む合計の目標は、上限の 95% を超えません。

### 分割の代償

- **Worker が増えます。** 保持するデプロイごとに、各 app Function が 1 つの Worker になります。1 つのプロジェクトが持つ Worker は最大 `functions × (keep + 2) + 5` 個です。8 つに分割したアプリなら、`deploy.keep` がデフォルトの 5 のとき 61 個になります。1 アカウントの上限は、Workers Paid が 500 個、Workers Free が 100 個です。この数は計画に表示され、[`deploy.keep`](/docs/deploy/deployments) を下げると減ります。
- **起動の回数が増え、1 回の起動は短くなります。** Worker はそれぞれ別に起動します。アプリの別の Worker が動いていても、あるルートへの最初のリクエストが起動を待つことがあります。起動時にコンパイルするコードは少なくなります。
- **一部のコードが重複します。** 2 つの Function のルートが共有するコードは、両方に入ります。

## Function のサイズ上限

| 対象                           | 上限              | 根拠                                                                                                                   |
| ------------------------------ | ----------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Function 1 つの非圧縮サイズ    | **64 MiB**        | Cloudflare の全プランに共通する Worker のサイズ上限です。                                                              |
| 圧縮後のサイズ                 | 制限なし          | Cloudflare は 2026 年 9 月 4 日に圧縮後の 3 MB、10 MB の制限を撤廃しました。参考値として記録は続けています。           |
| Function の起動                | CPU 時間 **1 秒** | 最初のリクエストまでに Worker が行う処理に対する Cloudflare の上限です。ビルド時ではなくアップロード時に検査されます。 |
| 1 バンドル内の app Function 数 | **32**            | Upwind 独自の分割数の上限です。                                                                                        |

ビルドは `.arkor/dependencies.json` に、各 Function の非圧縮サイズと gzip 圧縮後のサイズ、含まれるパッケージとファイルごとのバイト数、分割した場合は分割計画を記録します。レビューで差分を見れば、どの依存関係で Function が大きくなったかわかります。

**上限内でもサイズは重要です。** isolate の起動時にはすべてのコードをコンパイルするため、小さい Function ほど最初のリクエストに早く応答できます。ある Linux マシンの `workerd` では、Function の準備ができるまでにコード 1 MiB あたり約 15 ms の CPU 時間がかかりました。同じアプリを同じマシンで、分割せずにビルドした場合と分割した場合の比較です。

| コードが 60 MiB のアプリ                      | Function の準備ができるまで | あるルートの最初の応答まで |
| --------------------------------------------- | --------------------------- | -------------------------- |
| 1 つの Function                               | 0.89 秒                     | 1.08 秒                    |
| `functions.split` を `true` にして 4 つに分割 | 0.31 秒                     | 0.52 秒                    |

数値は、2026 年 12 月 27 日のビルドをそれぞれ 5 回起動した中央値です。Cloudflare のマシンでは数値は変わりますが、傾向は同じです。

64 MiB 以内のアプリでも、Cloudflare が起動に許す 1 秒を超えることがあります。その場合、Cloudflare は `Script startup exceeded CPU time limit` でデプロイを拒否します。[`functions.split` を `true`](#choosing-the-sizes-yourself) にすると、各 Worker がコンパイルするコードが減ります :badge[次のリリース]{tone="next"}。0.10.0 までは、[Function を小さくしてください](#making-a-function-smaller)。

## ビルドに必要なメモリ

まず `next build` がアプリをコンパイルし、続いて Upwind がそのサーバーコードをバンドルします。順番に実行されるため、必要なメモリは 2 つのうち大きいほうです。

| サーバーコード | `next build` | Upwind 0.9.0 | 0.10.0 に入った変更を適用 |
| -------------- | ------------ | ------------ | ------------------------- |
| 33 MiB         | 1.9 GiB      | 3.4 GiB      | 1.6 GiB                   |
| 64 MiB         | 3.4 GiB      | 6.0 GiB      | 1.6 GiB                   |
| 126 MiB        | 6.1 GiB      | 10.5 GiB     | 1.7 GiB                   |

0.9.0 では、大規模なアプリの場合、Function のサイズがわかる前に Upwind の処理でメモリ不足になることがあります。0.10.0 ではコードを数 MB ずつコンパイルするため、大規模なビルドで使うメモリの大半は `next build` のものになります。ただし 1 つのファイルは分けずにコンパイルするため、全ルートで共有するコードなどが非常に大きな 1 ファイルになっていると、必要なメモリは増えます。

2026-12-26 に、式や関数がコードのほとんどを占める生成アプリを Next.js 16.5 と Turbopack でビルドして測定しました。右端の列は、0.10.0 に入ったアダプターの変更を適用したときの値です。長い文字列が多いコードなら、必要なメモリはこれより少なくなります。測定に使ったマシン、測定ごとのばらつき、再現方法は[レポート](https://github.com/arkorlab/upwind/blob/main/benchmarks/large-app/REPORT.md)にあります。

:badge[次のリリース]{tone="next"} アプリを分割しても、必要なメモリは増えません。Function を 1 つずつバンドルするためです。ただし、時間は長くかかります。126 MiB のアプリでは、1 つの Function に収まらないとわかるまでに 15 秒、分割まで終えるのに 40 秒かかりました。

## サイズを自分で決める

プロジェクトの設定ファイル（`upwind.jsonc`、`upwind.config.ts`、`upwind.json` のいずれか。`vercel.json` は対象外）の `functions.split` で、いつ、どのサイズに分割するかを決められます。Upwind 自身が配信するビルドでは、次のように動作します :badge[次のリリース]{tone="next"}。

| 値                                 | 効果                                                                                                                                                                                      |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 省略                               | 1 つの Function に収まらないアプリだけを分割します。ほとんどのアプリではこのままで問題ありません。                                                                                        |
| `true`                             | 合計 40 MiB またはコード 20 MiB を超えた時点で分割します。Worker は増えますが、起動は短くなります。                                                                                       |
| `{ "maxMiB": n, "maxCodeMiB": n }` | 同じ動作を独自のサイズで行います。大きくも小さくもできます。各値は正の数で、省略した方には Upwind の値を使います。`maxMiB` に上限の 64 MiB より大きい値を指定すると、上限として扱います。 |
| `false`                            | 分割しません。上限を超えるアプリはビルドに失敗します。[Rust](/docs/develop/rust) と [Go](/docs/develop/go) の Route Handler も、ほかのルートと同じ Function に入ります。                  |

```jsonc title="upwind.jsonc"
{
  // 小さな Function ほど起動が速いため、全体で 24 MiB またはコードで 16 MiB を超えたら分割
  "functions": { "split": { "maxMiB": 24, "maxCodeMiB": 16 } },
}
```

ファイル自体については[プロジェクトの設定](/docs/develop/configuration#functionssplit)をご覧ください。

## アプリを分割できない場合

次の 3 つは、それ以上分けられません。

- **1 つのルート**と、そのルートがインポートするすべて。
- **Pages Router。** `res.revalidate()` が Pages Router のどのページもレンダリングできるように、すべて同じ Function に置きます。
- **すべての Function に入る共通部分。** Next.js 自体のサーバー、`proxy.ts` または `middleware.ts`、`instrumentation.ts`、エラーページ（アプリ全体のレイアウト `app/layout` を含む）、`public/` にある 256 KiB 以下のファイルです。

このうちどれかが単独で上限を超えると、分割しても収まらず、ビルドは失敗します。0.10.0 より後のリリースでは、収まらないことを確かめるために最小の Function を 1 つだけ作り、残りを作る前に失敗します。エラーには、収まらないルートの数と大きい順に 20 個までのルート名、それらに必要な大きいファイル、すべての Worker に入る共通部分が表示されます :badge[次のリリース]{tone="next"}。

```text nocopy
@stayingupwind/adapter: /api/report does not fit in a Worker. With what every Worker of this application carries, it comes to about 73.8 MiB, over the 64.0 MiB limit, and a route is not divided between Workers.
It needs about 72.0 MiB by itself. The largest files:
  .next/server/chunks/app_api_report_route_0rgb2066r3odw.js: 71.7 MiB
  next/dist/compiled/next-server/app-route-turbo.runtime.prod.js: 0.2 MiB, which 2 routes share
  …
About 1.8 MiB is in every Worker of this application, whatever its routes: Next.js's server, the instrumentation hook, the middleware, the error pages and the small files of public/.
How to make a Function smaller, and when its routes can be split: https://upwind.surf/docs/develop/large-apps
```

| 表示される内容                                                                            | 対処                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<route> does not fit in a Worker`、または `<n> of the <n> routes do not fit in a Worker` | そのルートを小さくします。エラーに表示されたファイルから見直してください（[Function を小さくするには](#making-a-function-smaller)）。複数のルートが共有するファイルを小さくすると、効果が最も大きくなります。1 つのルートを複数に分けても構いません。 |
| `the Pages Router with all of its pages … does not fit in a Worker`                       | 特に大きいページを App Router に移します。App Router のルートは 1 つずつ分割できます。                                                                                                                                                                |
| `no split of the routes brings this application within the … limit`                       | すべての Worker に入る共通部分を小さくします。計測用フック、ミドルウェア、レイアウトを含む not-found ページがそれぞれ占めるサイズが表示されるので、そこから大きなインポートを取り除いてください。                                                     |
| `the routes of this application do not fit in 32 Workers`                                 | 大きいルートから小さくします。エラーにはルートがサイズ順に並びます。                                                                                                                                                                                  |
| `the <function> server bundle is … MiB` に続く `It holds <routes>`                        | 計画では収まる見込みだった Function が、実際には上限を超えました。エラーに表示されたファイルから見直してください。                                                                                                                                    |
| `functions.split is false in <file>`                                                      | この設定を削除すると、ルートが分割されます。                                                                                                                                                                                                          |

Function 1 個についてのエラーには、大きいモジュールの上位 5 個が表示されます。アプリのコードは `app.cjs` など 1 つか少数のモジュールにまとめられるため、そのコードに入っているビルド済みファイルとパッケージも大きい順に 5 つ表示します。小さなモジュールの合計がどのモジュールよりも大きいときは、その個数と合計サイズも表示します。[プリレンダリング済みページ](#large-prerendered-pages)と `public/` の小さなファイルの合計や、同じ名前のファイルの合計です。

**ワークフローには専用の Function が 1 つあり、これも分割されません** :badge[次のリリース]{tone="next"}。[Workflow SDK](/docs/storage/workflow-sdk) を使うアプリでは、すべてのワークフローとステップが、インポートするものと一緒にこの Function に入ります。64 MiB を超えると、ビルドは `the workflow server bundle is … MiB` と表示して失敗し、大きいファイルを示します。ステップがインポートするものを小さくしてください。ワークフローを始めるルートにも、そのワークフローのステップが入ります。

## 大きなプリレンダリング済みページ

プリレンダリング済みのページは配信を担当する Function に含まれるため、生成されるページが大きいサイトでは、コードが少なくても 64 MiB を超えることがあります。`upwind build` や `upwind deploy` でのビルドでは、次の方法で分割せずに対応します。

- 最初は各ページの本文をすべて Function に含めます。**64 MiB 以内に収まれば、その構成をそのまま使います。**
- app Function が上限を超える場合だけ、大きな**完成済み**のページ本文（Node.js ランタイム上の App Router ページの HTML と完全な RSC ペイロード）を除外して再構成します。すべての Function が収まるまで、**大きい順に必要な分だけ**外します。除外した本文の数とバイト数はビルドログに表示されます。
- 除外した本文を返す必要がある場合、Function は応答ごとに 1 回、バンドルのストレージからその本文を読みます。`HEAD` リクエストでは読みません。
- 除外できる本文は **16 KiB 以上 32 MiB 以下**です。それより小さい本文、Partial Prerendering のシェル、エラーページ、Pages Router とエッジランタイムの出力は常に Function に残ります。
- 対象の本文をすべて除外しても上限を超える場合は、代わりにアプリを[分割](#automatic-splitting)し、本文は分割後の Function に残します :badge[次のリリース]{tone="next"}。その Function が本文を含めると上限を超えるときは、同じように大きい順に除外します。0.10.0 まではビルドが失敗します。

`UPWIND_UNSHIPPED_PRERENDER_BODIES` で 1 回のビルドに限って挙動を変更できます。

| 値                   | 効果                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `auto`（デフォルト） | 上限を超えるビルドに限り、大きい本文から必要な分だけ除外します。                                                      |
| `large`              | すべてのビルドで 1 MiB 以上 32 MiB 以下の本文をすべて除外します。                                                     |
| `none`               | すべての本文を含めます。上限を超えるビルドは分割されます :badge[次のリリース]{tone="next"}。0.10.0 までは失敗します。 |

```sh
UPWIND_UNSHIPPED_PRERENDER_BODIES=large pnpm build
```

`next.config` で独自のアダプターモジュールを指定するプロジェクトでは、そのモジュール内で設定します。この変数は適用されません。

## 分割ビルドの仕組み

### ルートの配置方法

- **分割単位はモジュールです。** 1 つのエントリーファイルにビルドされたルートはまとめます。同じコードをインポートしているだけのルートは、別々の Function に入ることがあります。その場合、コードは両方に入ります。
- **Pages Router は丸ごとまとめます。** `res.revalidate()` が Pages Router のどのページもレンダリングできるように、すべて同じ Function に置きます。別の Function の App Router ページが指定された場合は、`revalidatePath` と同じようにそのページを無効化し、次のリクエスト時にそのページの Function がレンダリングします。
- **各 Function に同じ共通部分を含めます。** ミドルウェア、計測用フック、not-found ページ、Pages Router のエラーページ、全ルートが読むマニフェスト、`/_next/` の外にある 256 KiB 以下のファイル、ルーティングテーブルです。これにより、すべての Function が Next.js と同じようにリクエストを振り分け、全ルートの配置を把握できます。
- **単位を 2 つずつ統合します。** 両方のサイズを守れる範囲で、大きい方に追加するコード量が最小になる組み合わせを毎回選びます。レイアウトとライブラリーを共有するルートが先で、何も共有しないルートは最後です。結果として、コードを共有するルートを少数の Function にまとめられます。最小個数を求めるには時間のかかるビンパッキング問題を解く必要があるため、ビルドでは貪欲法を採用しています。
- **サイズは最初に 1 つの Function で測定した値を使います。** コードと WebAssembly は両方のサイズに、プリレンダリング済みの本文、ルートが読むファイル、ルート固有のマニフェストは合計サイズだけに算入します。[パッケージが読むファイル](/docs/develop/npm-packages#files-a-package-reads)のうち、そのルートだけの Function にも入らないものは、外してビルドするため算入しません。

分割が逆効果にならないよう、次の 3 つのルールを適用します。

1. **どの Function も満たせないサイズは緩めます。** 共通部分と最小単位の合計ですでに `maxMiB` を超える場合は、上限までの範囲でルートをまとめます :badge[次のリリース]{tone="next"}。`maxCodeMiB` を超える場合は、コードのサイズを数えません。こうしないと、全ルートが 1 つずつ別の Function になってしまいます。
2. **サイズを超える単位は単独にして**できるだけ小さく保ちます。ただし、コードの大半が共通する単位は、分けると同じコードが重複するので取り込みます。
3. **app Function は最大 32 個です。** それを超える場合は、2 つのサイズにかかわらず追加コストの小さい組み合わせから統合を続けます。上限以内で済む間は、上限を守ります。

[Rust](/docs/develop/rust) と [Go](/docs/develop/go) の Route Handler は、アプリのサイズにかかわらず専用の Function に入ります。これは言語による分離で、サイズは関係しません。JavaScript のルートがないアプリでは、どちらか一方の言語のルートが `app` に入ります。

### ビルド結果

- 最も多くのドキュメントを含む Function は従来どおり `app` です。残りは `app-2`、`app-3` と続きます。
- コードモジュール（`app-2.cjs`、`edge-2.cjs`）とソースマップ（`app-2/app-2.cjs`）には Function にちなんだ名前が付きます。スタックフレームからどの Function で起きたかがわかります。
- `dependencies.json` に各 Function と、担当ルートと想定サイズを示す `plan` が記録されます。1 つの Function にしたときのサイズも入ります :badge[次のリリース]{tone="next"}。

### 適切な Function にリクエストが届く仕組み

ホストはバンドルのルーティング情報を Next.js と同じ順序（ファイルシステムの前の書き換え、完全一致のパス、動的ルート）で読み、該当ルートがある Function にリクエストを送ります。テーブルから判断できない場合は `app` に送ります。Cloudflare では、エッジが Service Binding で各 Worker を呼び出します。各 Worker に独自の URL はありません。

担当外のルートのリクエストを受けた Function は、本文を読まずに `421 Misdirected Request` を返します。`x-arkor-function` に担当する Function、`x-arkor-routed` にすでに行ったルーティング処理が入ります。ホストが転送するのは 1 回だけで、2 回目の `421` には従いません。閲覧者には単一の Function の場合と同じ応答が届きます。ホスト実装者向けの詳細は[プロトコルリファレンス](/docs/reference/protocol)をご覧ください。

## Function を小さくするには

まず、何が容量を占めているかを調べてください。`.arkor/dependencies.json` で各パッケージのバイト数を確認できます。

- **チャンクの中身を調べます。** エラーには、`.next/server/chunks/….js` のように Turbopack が書き出したファイルの名前が表示されます。`npx next experimental-analyze`（Next.js 16.4 以降は `next analyze`）で Next.js の[バンドルアナライザー](https://nextjs.org/docs/app/guides/package-bundling)を開くと、各ルートのサーバー側のモジュールと、それをインポートしている場所がわかります。
- **ミドルウェアと計測処理のインポートを確認します。** `proxy.ts`、`middleware.ts`、`instrumentation.ts` は分割ビルドのすべての app Function と `middleware` Function に含まれます。ここで大きな SDK をインポートすると、すべての Function が大きくなります。
- **使うものだけインポートします。** ヘルパー 1 つのためにライブラリーをインポートすると、依存関係全体がバンドルに入ることがあります。
- **大きなデータはコードの外に置きます。** モジュールにインポートした JSON ファイルはコードになります。同じファイルを `node:fs` で読むとデータとして扱われ、合計サイズには入りますが起動時のコンパイル対象にはなりません。
- **WebAssembly は使う場所でだけ計上されます。** `.wasm` ファイルはインポートするルートがある Function にだけ含まれます。
- **小さなファイルを大量に `public/` に置かないでください。** ミドルウェアの書き換え先になる可能性があるため、256 KiB 以下のファイルはすべての app Function に入ります。コンポーネントからインポートした画像（`import logo from './logo.png'`）は `/_next/static/` から配信され、どの Function にも入りません。

## 別のホストでの分割

`upwind deploy` ではなく独自のアダプター設定でビルドするホストでは、分割を提供し、サイズを決めるのはホストです。リクエストを適切な Function に振り分けられる必要があります。ホストは `createAdapter({ functions: { split } })` でアダプターを設定します。

| オプション   | 型                                                  | 動作                                                                                                                                                                                                                        |
| ------------ | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maxMiB`     | 0 より大きく 64 以下の数値                          | 1 つの Function の合計サイズの上限です。                                                                                                                                                                                    |
| `maxCodeMiB` | 0 より大きい数値                                    | そのうち、isolate の起動時にコンパイルするコードのサイズ上限です。                                                                                                                                                          |
| `projects`   | `'all'`（デフォルト）、`'opted-in'`、`'over-limit'` | サイズを超えた全アプリを分割するか、設定で `functions.split` を指定したアプリだけを分割するかを選びます。:badge[次のリリース]{tone="next"} `'over-limit'` は `upwind deploy` と同じく、このページで説明した動作になります。 |
| `limitBytes` | 67108864 以下の整数                                 | :badge[次のリリース]{tone="next"} ホストが受け入れる Function の最大サイズです。64 MiB より小さい場合に指定します。                                                                                                         |

値が不正だと、ビルド結果を書き出す前のアダプター作成時に失敗します。例は `@stayingupwind/adapter: functions.split.maxMiB must be more than 0 and at most 64, got 80` です。

この場合、サイズはホストが決めた値を守ります。`functions.split` を省略すると、`'all'` ではどちらかのサイズを超えたアプリを分割し、`'opted-in'` では分割しません。`false` は分割を無効にし、`true` はホストのサイズで分割します。オブジェクトではサイズを小さくすることしかできず、ホスト側と自分の値の小さい方が使われます。（`'over-limit'` の場合、`functions.split` の意味は[上の表](#choosing-the-sizes-yourself)のとおりで、Upwind のサイズの代わりにホストのサイズを使います。）

全ルートがひとまとまりの場合や、分割計画の結果が 1 つの Function になる場合は、サイズを超えていても 1 つにまとめ、ビルド時にその旨を表示します。

```text nocopy
@stayingupwind/adapter: this application is past the budgets for one Function, and its routes cannot be split any further: they stay in one
```

分割を指定してもホストが分割を提供していない場合は分割されず、その旨も表示されます。

```text nocopy
@stayingupwind/adapter: upwind.jsonc asks for functions.split, but this host has no size-based split budgets
```

## 関連ページ

::::cards
:::card{title="ランタイムと互換性" href="/docs/develop/runtimes"}
サイズ上限とその他のビルド時の検査を説明します。
:::

:::card{title="プロジェクトの設定" href="/docs/develop/configuration"}
`functions.split` の設定場所を説明します。
:::

:::card{title="ビルドにかかる時間とメモリ" href="/docs/develop/build-performance"}
ビルドが前回から引き継ぐものと、必要な時間・CPU・メモリを説明します。
:::

:::card{title="ビルド出力" href="/docs/concepts/build-output"}
`bundle.json`、`dependencies.json`、Function について説明します。
:::

:::card{title="アダプターリファレンス" href="/docs/reference/adapter"}
`functions.split` を含むホスト向けの `createAdapter` オプションを紹介します。
:::
::::
