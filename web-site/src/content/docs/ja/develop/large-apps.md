---
title: 大規模アプリケーション
sidebar: 大規模アプリ
description: アプリが 1 つの Function に収まらない場合の動作、64 MiB の上限、対応ホストでのルートの分割、`functions.split` で調整できる項目を説明します。
---

**デフォルトのアダプターでは、`upwind build` も `upwind deploy` もサイズによるアプリの分割を行いません。** Workers で動く JavaScript のルートは、`app` という 1 つの app Function にまとまります。非圧縮で 64 MiB を超える場合、ビルドはまず[大きなプリレンダリング済みページの本文をバンドルのストレージに残す](#large-prerendered-pages)ことを試みます。それでも上限を超える場合、ビルドは失敗します。

## 始める前に

- **Function のサイズを確認します。** ビルドして `.arkor/dependencies.json` を読んでください（後述）。ほとんどのアプリは上限まで十分余裕があり、このページの対策は不要です。
- **誰がバンドルをビルドし、配信するかを確認します。** サイズによる分割には、[サイズの基準値を設定し](#what-the-host-sets)、Worker 間でリクエストを振り分けるホストが必要です。プロジェクトの `functions.split` の設定だけでは有効になりません。

:::prompt{title="app Function が大きい原因を調べる" description="Upwind プロジェクトのコーディングエージェントに貼り付けてください。アプリをビルドしてサイズの記録を確認し、Function が大きい原因と対策を報告します。変更は加えません。"}
このアプリの Upwind の各 Function のサイズと、大きくなっている原因を調べてください。

1. プロジェクトで使っているパッケージマネージャーで `build` スクリプトを実行してください。`@stayingupwind/adapter: the app server bundle is … MiB, over the 64.0 MiB limit; its largest modules are …` で失敗した場合は、その行を報告に含めてください。
2. それ以外の場合は `.arkor/dependencies.json` を開いてください。各 Function（`app`、`middleware`、あれば `app-2` 以降も）について、非圧縮サイズと gzip 圧縮後のサイズを MiB で示し、バイト数が大きいパッケージとファイルを上位 10 件ずつ報告してください。
3. バンドルが分割されている場合（app Function が複数ある場合）は、各 Function が持つルートと想定サイズ（MiB）を示す `plan` セクションを転記してください。
4. すべての Function に含まれる `proxy.ts`/`middleware.ts` と `instrumentation.ts`、そのインポート先を確認し、大きいパッケージを列挙してください。
5. 最大の Function を小さくする具体策を提案してください。ミドルウェアや計測処理がインポートする大きなパッケージ、ヘルパー 1 つのために読み込むライブラリー、大きなプリレンダリング済みページ、`node:fs` で読むデータファイルなどを調べてください。

コード、依存関係、設定は一切変更せず、報告だけしてください。
:::

## Function のサイズ上限

| 対象                           | 上限       | 根拠                                                                                                         |
| ------------------------------ | ---------- | ------------------------------------------------------------------------------------------------------------ |
| Function 1 つの非圧縮サイズ    | **64 MiB** | Cloudflare の全プランに共通する Worker のサイズ上限です。                                                    |
| 圧縮後のサイズ                 | 制限なし   | Cloudflare は 2026 年 9 月 4 日に圧縮後の 3 MB、10 MB の制限を撤廃しました。参考値として記録は続けています。 |
| 1 バンドル内の app Function 数 | **32**     | Upwind 独自の分割数の上限です。                                                                              |

アダプターは各 Function の最終的なサイズを確認します。64 MiB を超える Function があるとビルドは失敗し、エラーにはサイズの大きいモジュールが最大 5 つ表示されます。

```text nocopy
@stayingupwind/adapter: the app server bundle is 71.3 MiB, over the 64.0 MiB limit; its largest modules are …
```

`upwind deploy` も、`--prebuilt` の場合を含め、アップロード前に完成したバンドルを確認します。上限を超える Function は `the <name> Function is <bytes> bytes, over the 67108864 a Worker may be` と表示して拒否します。

上限内なら `.arkor/dependencies.json` に、各 Function の非圧縮サイズと gzip 圧縮後のサイズ、含まれるパッケージとファイルごとのバイト数、分割した場合は分割計画を記録します。レビューで差分を見れば、どの依存関係で Function が大きくなったかわかります。

上限内でもサイズは重要です。isolate の起動時にはすべてのコードをコンパイルするため、小さい Function ほど最初のリクエストに早く応答できます。

## ルート分割の条件

分割のきっかけになる基準値を設定するのは**ホスト**です。**プロジェクト**側では、分割を有効にする、無効にする、基準値を引き下げることができます。分割しても、Function が 64 MiB の上限を超えたままになることがあります。

| ホスト                                                         | 分割の基準値             | アプリの動作                                                                                    |
| -------------------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------- |
| デフォルトのアダプターを使う `upwind build` と `upwind deploy` | なし                     | Workers で動く JavaScript のルートは、`functions.split: true` を指定しても 1 つにまとまります。 |
| `createAdapter({ functions: { split } })` を設定するホスト     | `maxMiB` と `maxCodeMiB` | どちらかの基準値を超えると、アダプターは対象のプロジェクトをルート単位で分割しようとします。    |

どちらのコマンドも、デフォルトのアダプターで `functions.splitRouting` を有効にします。そのため、言語が混在するアプリでは、[Rust](/docs/develop/rust) と [Go](/docs/develop/go) の Route Handler がサイズにかかわらず専用の Function になることがあります。JavaScript のルートと同じ Function に置くには、プロジェクトで `functions.split` を `false` にします。

### ホスト側の設定

`@stayingupwind/adapter` **0.4.0** 以降、[Function 間でルーティング](#how-requests-reach-the-right-function)できるホストは、[アダプターモジュール](/docs/deploy/other-hosts#build-options-for-hosts)で `functions.split` を設定できます。基準値は両方とも必須で、デフォルト値はありません。次の例は、合計 24 MiB またはコード 16 MiB を超えたら分割するようアダプターに指定します。

```js title="host-adapter.mjs"
import { createAdapter } from '@stayingupwind/adapter';

export default createAdapter({
  functions: { split: { maxMiB: 24, maxCodeMiB: 16 } },
});
```

| オプション   | 型                                       | 動作                                                                                                                           |
| ------------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `maxMiB`     | 0 より大きく 64 以下の数値               | 合計サイズ（MiB）です。ホストが `unshippedPrerenderBodies.limitBytes` を設定している場合は、その範囲にも収まる必要があります。 |
| `maxCodeMiB` | 0 より大きい数値                         | isolate の起動時にコンパイルするコードのサイズ（MiB）です。                                                                    |
| `projects`   | `'all'`（デフォルト）または `'opted-in'` | `'all'` は、無効にしていないプロジェクトをすべて対象にします。`'opted-in'` では `true` またはオブジェクトの指定が必要です。    |

値が不正だと、ビルド結果を書き出す前のアダプター作成時に失敗します。例は `@stayingupwind/adapter: functions.split.maxMiB must be more than 0 and at most 64, got 80` です。

### プロジェクト側の設定

`functions.split` は `upwind.config.ts`、`upwind.jsonc`、`upwind.json` のいずれかに指定します。`vercel.json` の `functions` は無視されます。

| 値                                 | 効果                                                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 省略                               | `projects: 'all'` ではホストの基準値を使います。`'opted-in'` ではサイズによる分割を行いません。                                            |
| `false`                            | サイズによる分割を無効にします。Rust と Go のルートもメインの app Function に残ります。                                                    |
| `true`                             | ホストの基準値で分割を有効にします。                                                                                                       |
| `{ "maxMiB": n, "maxCodeMiB": n }` | 分割を有効にし、どちらかの基準値を引き下げます。両フィールドとも省略でき、指定する場合は正の数です。基準値ごとに小さい方の値が使われます。 |

ホストが基準値を設定していない場合、`true` またはオブジェクトを指定すると警告が出ます。ビルドはサイズによる分割をせずに続行します。

```text nocopy
@stayingupwind/adapter: upwind.jsonc asks for functions.split, but this host has no size-based split budgets
```

ファイル自体については[プロジェクトの設定](/docs/develop/configuration#functionssplit)をご覧ください。

## 分割ビルドの仕組み

### 分割のタイミング

ホストが基準値を設定していてプロジェクトが対象になる場合、アダプターはまず JavaScript のルートをまとめてビルドします。その Function がどちらかの基準値を超えると、ルートをより小さい Function にまとめ直そうとします。全ルートがひとまとまりの場合や、分割計画の結果が 1 つの Function になる場合は、1 つにまとめたまま警告を出します。

```text nocopy
@stayingupwind/adapter: this application is past the budgets for one Function, and its routes cannot be split any further: they stay in one
```

### ルートの配置方法

- **分割単位はモジュールです。** ビルド済みファイルを共有するルートはまとめます。
- **Pages Router は丸ごとまとめます。** `res.revalidate()` が Pages Router のどのページもレンダリングできるように、すべて同じ Function に置きます。別の Function の App Router ページが指定された場合は、`revalidatePath` と同じようにそのページを無効化し、次のリクエスト時にそのページの Function がレンダリングします。
- **各 Function に同じ共通部分を含めます。** ミドルウェア、計測用フック、not-found ページ、Pages Router のエラーページ、全ルートが読むマニフェスト、ルーティングテーブルです。これにより、すべての Function が Next.js と同じようにリクエストを振り分け、全ルートの配置を把握できます。
- **単位を 2 つずつ統合します。** 両方の基準値を守れる範囲で、大きい方に追加するコード量が最小になる組み合わせを毎回選びます。レイアウトとライブラリーを共有するルートが先で、何も共有しないルートは最後です。結果として、コードを共有するルートを少数の Function にまとめられます。最小個数を求めるには時間のかかるビンパッキング問題を解く必要があるため、ビルドでは貪欲法を採用しています。
- **サイズは最初に 1 つの Function で測定した値を使います。** コードと WebAssembly は両方の基準に、プリレンダリング済みの本文、ルートが読むファイル、ルート固有のマニフェストは合計サイズの基準だけに算入します。

分割が逆効果にならないよう、次の 3 つのルールを適用します。

1. **どの Function も満たせない基準は外します。** 共通部分と最小単位の合計ですでに超える基準は無視し、全ルートが 1 つずつ別の Function になるのを防ぎます。
2. **基準を超える単位は単独にして**できるだけ小さく保ちます。ただし、コードの大半が共通する単位は、分けると同じコードが重複するので取り込みます。
3. **app Function は最大 32 個です。** それを超える場合は、基準値にかかわらず追加コストの小さい組み合わせから統合を続けます。

### ビルド結果

- 最も多くのドキュメントを含む Function は従来どおり `app` です。残りは `app-2`、`app-3` と続きます。
- コードモジュール（`app-2.cjs`、`edge-2.cjs`）とソースマップ（`app-2/app-2.cjs`）には Function にちなんだ名前が付きます。スタックフレームからどの Function で起きたかがわかります。
- `dependencies.json` に各 Function と、担当ルートと想定サイズを示す `plan` が記録されます。
- ビルド時に結果が表示されます。

```text nocopy
@stayingupwind/adapter: the routes are split across 3 app Functions: app (21.4 MiB, 15.2 MiB of code), app-2 (18.9 MiB, 12.0 MiB of code), app-3 (9.1 MiB, 6.3 MiB of code)
```

### 適切な Function にリクエストが届く仕組み

ホストはバンドルのルーティング情報を Next.js と同じ順序（ファイルシステムの前の書き換え、完全一致のパス、動的ルート）で読み、該当ルートがある Function にリクエストを送ります。テーブルから判断できない場合は `app` に送ります。

担当外のルートのリクエストを受けた Function は、本文を読まずに `421 Misdirected Request` を返します。`x-arkor-function` に担当する Function、`x-arkor-routed` にすでに行ったルーティング処理が入ります。ホストが転送するのは 1 回だけで、2 回目の `421` には従いません。閲覧者には単一の Function の場合と同じ応答が届きます。ホスト実装者向けの詳細は[プロトコルリファレンス](/docs/reference/protocol)をご覧ください。

## 大きなプリレンダリング済みページ

プリレンダリング済みのページは配信を担当する Function に含まれるため、生成されるページが大きいサイトでは、コードが少なくても 64 MiB を超えることがあります。デフォルトでは、`upwind build` と `upwind deploy` は、ページの本文をバンドルのストレージから読めるキャッシュホストを使ってこれに対応します。

- ビルドは最初にすべてのページ本文を Function に含めます。各 Function が 64 MiB 以内に収まれば、本文はそのまま残ります。
- app Function が上限を超える場合、アダプターは対象となる**完成済み**のページ本文を、Function が収まるまで**大きい順に**バンドルのストレージに残します。対象は、Node.js ランタイム上の App Router ページの HTML と完全な RSC ペイロードです。除外した本文の数とバイト数はビルドログに表示されます。
- 除外した本文を返す必要がある場合、Function は応答ごとに 1 回、バンドルのストレージからその本文を読みます。`HEAD` リクエストでは読みません。
- 除外できる本文は **16 KiB 以上 32 MiB 以下**です。それより小さい本文、Partial Prerendering のシェル、エラーページ、Pages Router とエッジランタイムの出力は常に Function に残ります。
- 対象の本文をすべて除外しても Function が 64 MiB を超える場合、ビルドは失敗します。

CLI は通常、シェルで未設定または空のままでも、ビルドのプロセスに [`UPWIND_CACHE_HOST_MODULE`](/docs/reference/adapter#the-default-export) を設定します。`upwind build` は、デフォルトの Workers 用アダプターを選び、CLI とアダプターのバージョンが一致し、ほかのキャッシュホストを指定していない場合に、Upwind のキャッシュホストを指定します。`upwind deploy` は、自身でビルドするときにキャッシュホストを指定します。

デフォルトのアダプターが `UPWIND_UNSHIPPED_PRERENDER_BODIES` と `UPWIND_FUNCTION_LIMIT_BYTES` を読むのは、**アダプターのプロセスで** `UPWIND_CACHE_HOST_MODULE` がキャッシュホストを指定している場合だけです。そこで未設定または空の場合、アダプターはページ本文を Function に残し、ホストの上限についての警告も出しません。64 MiB の上限は引き続き適用されます。

CLI のデフォルトのビルドですべてのページ本文を Function に残すには、`UPWIND_UNSHIPPED_PRERENDER_BODIES=none` を設定します。

| 値                   | 効果                                                              |
| -------------------- | ----------------------------------------------------------------- |
| `auto`（デフォルト） | 上限を超えるビルドに限り、大きい本文から必要な分だけ除外します。  |
| `large`              | すべてのビルドで 1 MiB 以上 32 MiB 以下の本文をすべて除外します。 |
| `none`               | すべての本文を含めます。上限を超えるとビルドは失敗します。        |

```sh
UPWIND_UNSHIPPED_PRERENDER_BODIES=large pnpm build
```

`auto` では、ホストが [`UPWIND_FUNCTION_LIMIT_BYTES`](/docs/reference/environment-variables) を設定すると、より小さいサイズから本文の除外を始められます。これは分割の基準値を設定するものではありません。Function がホストの上限を超えたままでも 64 MiB 以内に収まる場合、アダプターは警告を出し、判断をホストに委ねます。

独自のアダプターモジュールを持つホストは、そのモジュールで [`unshippedPrerenderBodies`](/docs/reference/adapter#createadapteroptions) を設定します。

## Function を小さくするには

分割する前に、何が容量を占めているかを調べてください。`.arkor/dependencies.json` で各パッケージのバイト数を確認できます。

- **ミドルウェアと計測処理のインポートを確認します。** `proxy.ts`、`middleware.ts`、`instrumentation.ts` は分割ビルドのすべての app Function と `middleware` Function に含まれます。ここで大きな SDK をインポートすると、すべての Function が大きくなります。
- **使うものだけインポートします。** ヘルパー 1 つのためにライブラリーをインポートすると、依存関係全体がバンドルに入ることがあります。
- **大きなデータはコードの外に置きます。** モジュールにインポートした JSON ファイルはコードになります。同じファイルを `node:fs` で読むとデータとして扱われ、合計サイズには入りますが起動時のコンパイル対象にはなりません。
- **WebAssembly は使う場所でだけ計上されます。** `.wasm` ファイルはインポートするルートがある Function にだけ含まれます。

## 関連ページ

::::cards
:::card{title="ランタイムと互換性" href="/docs/develop/runtimes"}
サイズ上限とその他のビルド時の検査を説明します。
:::

:::card{title="プロジェクトの設定" href="/docs/develop/configuration"}
`functions.split` の設定場所を説明します。
:::

:::card{title="ビルド出力" href="/docs/concepts/build-output"}
`bundle.json`、`dependencies.json`、Function について説明します。
:::

:::card{title="アダプターリファレンス" href="/docs/reference/adapter"}
`functions.split` を含むホスト向けの `createAdapter` オプションを紹介します。
:::
::::
