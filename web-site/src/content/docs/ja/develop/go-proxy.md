---
title: Workers での Go Proxy
sidebar: Go Proxy
description: Next.js の実験的な `proxy.go`（Go で書く Proxy、旧ミドルウェア）を Workers の専用 Worker で実行します。`Has` と `Missing` の条件は Go の起動前に評価します。
---

Next.js 16.5 では、以前ミドルウェアと呼ばれていた Proxy を Go で書けます。`app` の隣に `proxy.go` を置き、Go の `net/http` を使う `Proxy(w, r)` 関数を書き、`nextjs.org/go/proxy` のヘルパーでリクエストを通す、リライトする、応答を返すといった処理を行います。Upwind は [Go の Route Handler](/docs/develop/go) と同様に WebAssembly にコンパイルし、専用の Worker を割り当てます。Go の起動コストがかかるのは、マッチャーが選んだリクエストだけです。ここでは、Cloudflare 上の Next.js アプリでルーティング前にリダイレクト、リライト、ヘッダー、アクセスの可否を Go で決めたい方に向けて、[Next.js の `proxy.go` リファレンス](https://github.com/vercel/next.js/blob/v16.5.3/docs/01-app/03-api-reference/03-file-conventions/proxy-go.mdx)を補う Upwind 独自の仕組みを説明します。

:::caution[実験的な機能です]
Go Proxy は Next.js の実験的な機能（`experimental.goRoutes`）で、Upwind 側の対応も実験段階にあります。どちらもマイナーリリースで変わる可能性があります。
:::

## `proxy.ts` との関係

`proxy.go` は `proxy.ts`（または `middleware.ts`）の代わりに使います。プロジェクトに置ける Proxy ファイルは 1 つなので併用できません。JavaScript の Proxy と同じくルーティング前に実行され、応答方法も次の 3 つで共通です。

| Proxy の処理                           | 結果                                                                                             |
| -------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `proxy.Next(w)` を呼ぶ                 | リクエストのルーティングを続けます。Proxy が設定したレスポンスヘッダーと Cookie も引き継ぎます。 |
| `proxy.Rewrite(w, destination)` を呼ぶ | リクエストを別の URL に振り分けます。アドレスバーの表示は変わりません。                          |
| どちらも呼ばずに戻る                   | `w` に書いた内容（リダイレクト、`403`、ページなど）がレスポンスになります。                      |

`upwind dev` と `next dev` では Next.js が `proxy.go` をネイティブで実行します。ビルド時はアダプターが `GOOS=js GOARCH=wasm` 向けにコンパイルし、[実行場所](#where-it-runs)の表に従って配置します。Go ルートと同様、Proxy を実行するリクエストごとに新しい Go プログラムが起動し、Proxy がメモリーに保持したものは次のリクエストには残りません。

## 始める前に

- **Workers ターゲット**（デフォルト）を使います。`node` ターゲットでは `Go Proxy requires the cloudflare target` で失敗します。
- **Next.js 16.5.3、16.5.2、16.5.1、16.5.0、16.5.0-rc.6、16.5.0-rc.5** のいずれかが必要です。ほかのバージョンでは `Go Proxy requires Next.js 16.5.3, 16.5.2, 16.5.1, 16.5.0, 16.5.0-rc.6, or 16.5.0-rc.5; found <version>` でビルドが失敗します。[セキュリティーリリース](/docs/concepts/nextjs-support#security-releases)の修正が入った 16.5.2 以降を使ってください。
- [Go の Route Handler](/docs/develop/go) と同様に、**Turbopack**、**`experimental.goRoutes: true`**、**Go 1.24 以降**（`PATH` または `TURBOPACK_GO` で指定）が必要です。依存関係はビルド前にダウンロードします（`go mod download`）。ビルド中には何もダウンロードしません。
- **Go モジュール。** `nextjs.org/go/proxy` はモジュールからインポートします。`go.mod` がない場合は `go mod init example.com/app` を実行してください。`next dev` と `next build` が `nextjs.org/go` への依存と、インストール済みの `next` パッケージ内の SDK を指す置き換え設定を追加します。更新された `go.mod` をコミットしてください。Next.js 16.5.0 以前では SDK 名が `next/go` なので、インポート先は `next/go/proxy`、`go.mod` の該当行も `next/go` になります。
- **ほかの Proxy がない App Router アプリ。** Next.js では Go Proxy を Pages Router のルート（`pages/` のページや API ルート）や `i18n` の設定と併用できません。独自の `_app`、`_document`、`_error` は使えます。`proxy.ts`、`proxy.js`、`middleware.ts` は置けません。
- **アプリの Function は Worker のみ。** [ネイティブ Node.js コンテナー](/docs/develop/runtimes)が必要なルートがあるアプリでは Go Proxy を使えません。

:::prompt{title="Go Proxy を追加する" description="Upwind を使っている Next.js 16.5 の App Router アプリのルートで、コーディングエージェントに貼り付けてください。"}
この Next.js アプリに Go Proxy（`proxy.go`）を追加し、Upwind を使って Workers で配信できるようにしてください。`/account` 配下の全ページにレスポンスヘッダー `x-account-page: 1` を追加する Proxy です。

1. 次の前提条件を確認し、満たしていないものがあれば作業を止めて不足点を報告してください。アプリのビルドで使うアダプター（`node_modules/@stayingupwind/adapter/`、または `next.config` の `adapterPath` か `NEXT_ADAPTER_PATH` が指す Upwind のチェックアウト）に `src/go-proxy/entry.mjs` が存在すること（なければ Go 対応前の古いアダプターです）。`node -p "require('next/package.json').version"` が、そのアダプターの `src/go-route-modules.ts` に記載されたバージョン（0.8.0 では `16.5.3`、`16.5.2`、`16.5.1`、`16.5.0`、`16.5.0-rc.6`、`16.5.0-rc.5`）のいずれかを表示すること。`go version` が Go 1.24 以降を表示すること。`proxy.ts`、`proxy.js`、`middleware.ts`、`middleware.js` と `pages` ディレクトリーがなく、`next.config` に `i18n` がないこと。ビルドで `--webpack` を使っていないこと。
2. `next.config` の `experimental` に `goRoutes: true` を追加し、ほかの設定はすべて維持してください。
3. プロジェクトに `go.mod` がなければ、`package.json` のパッケージ名から作ったモジュールパス（`example.com/my-app` など）を指定して `go mod init` を実行し、`go` 行が 1.21 以降であることを確認してください。
4. app ディレクトリーの隣（`app/` ならプロジェクトルート、`src/app/` なら `src/`）に `proxy.go` を次の内容どおりに作ってください。

   ```go
   package proxy

   import (
       "net/http"
       "nextjs.org/go/proxy"
   )

   var Config = proxy.Config{Matcher: []proxy.Matcher{{Source: "/account/:path*"}}}

   func Proxy(w http.ResponseWriter, r *http.Request) {
       w.Header().Set("x-account-page", "1")
       proxy.Next(w)
   }
   ```

   Next.js 16.5.0 またはリリース候補版では、代わりに `next/go/proxy` をインポートしてください。プロジェクトルートに別パッケージの `.go` ファイルがすでにある場合は、Next.js の推奨どおり `src/proxy.go` に作ってください。

5. プロジェクトの dev スクリプトをバックグラウンドで起動し、応答するまで待ってください。`/account` 配下の既存ページ、なければ `/account/x`（`basePath` が設定されていればその後に続けます）に `curl -sI` を実行してヘッダーに `x-account-page: 1` があることを確認し、ホームページに `curl -sI` を実行してそのヘッダーがないことを確認してください。開発サーバーを止め、`go.mod` に `nextjs.org/go`（16.5.0 またはリリース候補版では `next/go`）への依存と置き換え設定が追加されたことを確認してください。
6. プロジェクトのビルドスクリプトを実行し、`.arkor/bundle.json` の `"middleware"` に `"runtime": "go"` があることを確認してください。

ページ、ルート、コンポーネントは変更せず、`Has` や `Missing` のあるマッチャーも追加しないでください。変更内容、Next.js と Go のバージョン、各確認の結果を報告してください。
:::

## Proxy を書く

:::steps
1. 実験的な機能を有効にする

   ```ts title="next.config.ts" {4}
   import type { NextConfig } from 'next';

   const config: NextConfig = {
     experimental: { goRoutes: true },
   };

   export default config;
   ```

2. Go モジュールがなければ作成する

   ```sh
   go mod init example.com/app
   ```

3. `proxy.go` を作成する

   ```go title="proxy.go"
   package proxy

   import (
       "net/http"
       "nextjs.org/go/proxy"
   )

   var Config = proxy.Config{Matcher: []proxy.Matcher{{Source: "/account/:path*"}}}

   func Proxy(w http.ResponseWriter, r *http.Request) {
       w.Header().Set("x-account-page", "1")
       proxy.Next(w)
   }
   ```

   プロジェクトルートの `app/` の隣に置きます。アプリが `src/app/` にある場合は `src/` に置きます。

4. 実行する

   ::pm{type="run" script="dev"}

   ```console
   $ curl -sI http://localhost:3000/account/settings | grep x-account-page
   x-account-page: 1
   ```

   初回の `next dev` で `go.mod` に `nextjs.org/go` の行が追加されます。コミットしてください。

5. ビルドしてプレビューする

   ::pm{type="run" script="build"}

   ::pm{type="exec" cmd="upwind preview"}

   [`upwind preview`](/docs/deploy/preview) はデプロイ先と同様、専用 Worker で Proxy を WebAssembly として実行します。
:::

## Proxy の API

### ファイル

- `proxy.go` で `func Proxy(w http.ResponseWriter, r *http.Request)` を宣言します。
- パッケージ名には `main` 以外の任意の名前を使えます。例で使う `proxy` は慣例です。サンプルアプリでは `package locale` を使っています。
- Go が選択した同じ階層の `.go` ファイルは同じパッケージ名で一緒にコンパイルされます。`_test.go` の規則とビルド制約も適用されます。
- `Config` は `proxy.go` 本体からのみ読みます。同じ階層の別ファイルで宣言した `Config` は無視されます。
- [Go の Route Handler](/docs/develop/go#file-conventions) と同じファイル規約が適用されます。隣にアセンブリーや `zz_next_route_*.go` ファイルを置かず、通常ファイルのみを使います。エラーには `proxy.go (<directory>)` と表示されます。

### ヘルパー

| ヘルパー                                    | 動作                                                                                                                                                                                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `proxy.Next(w, options...)`                 | ルーティングを続けます。レスポンスに `x-middleware-next: 1` を設定します。                                                                                                                                                      |
| `proxy.Rewrite(w, destination, options...)` | リクエストを `destination` に振り分け、`x-middleware-rewrite` を設定します。相対パスの宛先はリクエスト URL を基準に解決します。                                                                                                 |
| `proxy.WithRequestHeaders(headers)`         | どちらにも使えるオプションで、後続のルートが受け取るヘッダーを置き換えます。`nil` または指定なしなら維持し、空の `http.Header{}` ならすべて削除します。ホップバイホップヘッダーと `Connection` が指定したヘッダーは除かれます。 |
| どちらも呼ばずに戻る                        | `w` に書き込んだものをレスポンスとして送信します。                                                                                                                                                                              |

それ以外は標準ライブラリーを使います。リダイレクトには `http.Redirect`（相対指定の `Location` はリクエスト URL を基準に解決）、Cookie には `http.SetCookie` を使います。`Next` や `Rewrite` のときに `http.SetCookie` で設定した Cookie はレスポンスに反映され、リクエストを処理するページやルートの `cookies()` からも参照できます。

後続のルートに渡すヘッダーを変更するには、リクエストのヘッダーを複製し、`Host` を明示的に設定して複製を渡します。Go はこの値を `r.Header` とは別に `r.Host` に保持しています。

```go title="proxy.go"
func Proxy(w http.ResponseWriter, r *http.Request) {
	headers := r.Header.Clone()
	headers.Set("Host", r.Host)
	headers.Set("x-proxy", "go")
	headers.Del("x-example")
	proxy.Next(w, proxy.WithRequestHeaders(headers))
}
```

複製には `X-Forwarded-Proto` も含まれます。ルートに渡したくなければ複製から削除します。

### リクエスト

| フィールド              | Worker 上で Go が受け取る内容                                                                                                                                                                                                                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `r.URL`、`r.RequestURI` | JavaScript の Proxy が受け取るのと同じ `basePath` 込みの URL を、Next.js が `proxy.go` 向けに正規化したものです。RSC サフィックスと `_rsc` クエリーパラメーターを取り除き、`.rsc` で終わるクエリー値や `nxtP`、`nxtI` で始まるクエリー名は維持します。セグメントのプリフェッチには対応するページの URL が渡ります。      |
| `r.Host`                | リクエスト URL のホスト。                                                                                                                                                                                                                                                                                                |
| `r.Header`              | リクエストヘッダーからホップバイホップヘッダー（`Connection`、`Keep-Alive`、`Proxy-Authenticate`、`Proxy-Authorization`、`TE`、`Trailer`、`Transfer-Encoding`、`Upgrade`）、`Connection` が指定するヘッダー、すべての `x-next-internal-*` を除いたものです。`X-Forwarded-Proto` にはリクエストのスキームが設定されます。 |
| `r.Body`                | ストリーミングされるリクエストボディー。                                                                                                                                                                                                                                                                                 |
| `r.Context()`           | クライアントの切断時にキャンセルされます。                                                                                                                                                                                                                                                                               |

それ以外の [Go ルートのリクエストとレスポンスの挙動](/docs/develop/go#the-handler-api)も Proxy と共通です。ステータスコードは 100〜599、ヘッダー値は UTF-8、使えるパスは `/tmp` だけで、環境変数の上限は 8 KiB です。リクエストごとに新しいプログラムが起動します。

## マッチャー

`Config` で Proxy を実行するリクエストを選びます。省略した場合やマッチャーがない場合は、対象になり得るすべてのパスで Proxy が実行され、リクエストごとに Go が起動します。

```go title="proxy.go"
var Config = proxy.Config{
	Matcher: []proxy.Matcher{
		{Source: "/account/:path*"},
		{
			Source: "/special",
			Has:    []proxy.Condition{{Type: "header", Key: "x-special"}},
		},
	},
}
```

| フィールド        | 型                                                     | 意味                                                                                                                                |
| ----------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `Source`          | `string`                                               | `proxy.ts` のマッチャーと同じパスパターン（`/account/:path*` など）。Workers では大文字と小文字を区別しません。                     |
| `Has`             | `[]proxy.Condition`                                    | すべての条件を満たす必要があります。                                                                                                |
| `Missing`         | `[]proxy.Condition`                                    | どの条件も満たしてはいけません。                                                                                                    |
| `Condition.Type`  | `"header"`、`"cookie"`、`"query"`、`"host"` のいずれか | 判定対象。                                                                                                                          |
| `Condition.Key`   | `string`                                               | ヘッダー、Cookie、クエリーの名前（`host` には不要）。ヘッダー名は大文字と小文字を区別しません。                                     |
| `Condition.Value` | `string`                                               | 値全体に一致させる正規表現。空なら、値が存在し空でなければ一致します。`host` ではポートを除いて小文字にしたホスト名が値になります。 |

いずれかのマッチャーがリクエストを選ぶと Proxy が実行されます。`Config` は Go の起動前に静的に読むため、リテラルで指定し、`Type` と `Key` も文字列リテラルで書く必要があります。計算で求めると `condition Type must be a literal string`（または `Key`）、値を指定しない `var Config` は `expected a static Config literal in proxy.go` でビルドが失敗します。

**同名のクエリーキー。** 条件は同じキーのすべての値を調べます。アプリがどのリリースでビルドしていても、Next.js 16.5.2 以降の `proxy.ts` と同じ動作です（[GHSA-v3w4-h9c5-whmh](https://github.com/vercel/next.js/security/advisories/GHSA-v3w4-h9c5-whmh)）。`Has` はいずれかの値が一致すれば成立し、`Missing` はすべての値が一致した場合にだけキーがあるとみなします。空の値は一致しません。`?resource=private&resource=public` では、値の順序にかかわらず `Has: Key "resource", Value "private"` がリクエストを選びます。認可処理を実行するかどうかはクエリー条件で決めず、パスを照合し、Proxy の中ですべての値を確認してください。

**大文字と小文字。** Worker では Adapter API のルーターのデフォルトと同じく `/ACCOUNT/settings` は `/account/:path*` に一致します。Next.js 16.5.3 の `next start` は大文字と小文字を区別するため、Workers で実行される Proxy が実行されない場合があります。

### Worker での条件判定

:badge[次のリリース]{tone="next"} ヘッダーの条件は、`proxy.ts` の条件と同じく、カンマも含めた値全体を調べます。例えば `User-Agent` には `.*Chrome/.*`、`Accept` には `.*text/html.*` を指定できます。クライアントが同じヘッダーを複数回送ると、Workers にはカンマで結合された 1 つの値として届きます。条件はその値を調べ、`r.Header.Get` も同じ値を返します。

Go が別の値として読むものを基に、条件を判定してはなりません。そのため、マッチャーがヘッダーや Cookie を調べる場合、パスが一致するリクエストをすべて先に検査し、次の場合は Proxy を実行せず `400 Bad Request` を返します。

- 条件の対象が、Go には渡されないヘッダーである。ホップバイホップヘッダー、`Connection` で指定されたヘッダー、`x-next-internal-` で始まるヘッダーが該当します。
- 条件の対象の Cookie が 2 回現れる、またはカンマの後に現れる。クライアントが `Cookie` ヘッダーを 2 つ送ると、カンマの後に現れます。

候補のマッチャーをすべて検査してから判定するため、順番は影響しません。クエリーやホストの条件にはこの検査を行いません。

0.8.0 以前では、カンマがある場合も拒否します。条件の対象のヘッダー値にカンマがある場合と、条件が Cookie を調べるときに `Cookie` ヘッダーのどこかにカンマがある場合です。ブラウザーは `User-Agent`、`Accept`、`Accept-Language` にカンマを含めて送るため、マッチャーがこれらを調べると、ほとんどの訪問者に `400` が返ります。0.8.0 以前では、[サンプル](#a-complete-example)のように、これらのヘッダーは Proxy 内で読んでください。

[Go の Route Handler](/docs/develop/go) もあるアプリでは、Proxy の条件に合わずスキップしたリクエストでも、ルート側で同じヘッダーと Cookie に同じ検査を行います。応答は `400` で、`Bad Request` または `Go proxy conditions require unambiguous request headers` を返します。

## `Proxy` の実行前

次の応答は `Proxy` 関数を呼び出す前に返されるため、関数にはリクエストが届きません。最後の項目だけは WebAssembly 内の `Proxy` を包む Next.js の Go ラッパーが処理し、残りは Go が起動する前に JavaScript が処理します。

| リクエスト                                                                                                                                                    | 応答                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| クエリーを含むリクエストターゲットのどこかに `#` が直接書かれている（`%23` なら可）                                                                           | `404`                      |
| クエリー文字列が 64 KiB を超えるか、パラメーターが 4,096 個を超える（空のものも数える）                                                                       | `414 Request URI Too Long` |
| 曖昧な条件ヘッダーや Cookie（[前述](#conditions-on-a-worker)）                                                                                                | `400 Bad Request`          |
| RSC サフィックスを除いても `.rsc` で終わるパス（`/a.rsc.rsc`、`/a%2Ersc`）、`/_next/data/` のパス、またはサフィックスを除くとドットセグメントが再び現れるパス | `404`                      |

## レスポンス

- **制御用のレスポンス**（`proxy.Next`、`proxy.Rewrite`、または `Location` 付きの `301`、`302`、`303`、`307`、`308`）はボディーなしで渡します。Go が書いたボディー（`http.Redirect` が返す小さな HTML ページなど）は最後まで読んで破棄し、`Content-Length` と `Content-Encoding` を除きます。
- **ほかのレスポンス**は Proxy が書いたまま送ります。`Location` 付きの `300 Multiple Choices` は Next.js 自身の Adapter API 実行ファイルと同様にボディーを保持します。`next start` のトランスポートでは破棄されます。
- **相対指定の `Location` とリライト先**はリクエスト URL を基準に解決し、スキームには `X-Forwarded-Proto` の値を使います。
- **圧縮。** Proxy 自身がエンコードして `Content-Encoding` を設定したボディーはそのまま送ります。Next.js は Go Proxy からの gzip、zlib 形式の deflate、Brotli に対応します。

## 実行場所

Workers では、エッジが自ら配信するドキュメントについて、デプロイの **`middleware` Function** で Proxy を実行します。ほかのリクエストではアプリの Function が処理の一部として実行します。Go の場合、マッチャーが選ばなかったリクエストで Go を起動せずに済むよう、アダプターは次のように WebAssembly を配置します。

| マッチャー                            | `middleware` Function                                                                                        | アプリの Function                                                                                | 独立した `goProxy` Function                                                |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| **パスのみ**（`Has`、`Missing` なし） | 上記の検査の後、Proxy の WebAssembly を実行                                                                  | 非公開の `UPWIND_GO_PROXY` サービスバインディング経由で `middleware` Function にリクエストを渡す | なし                                                                       |
| **`Has` または `Missing` がある**     | 小さな JavaScript ハンドラーが条件を評価し、一致したら `UPWIND_GO_PROXY` 経由で `goProxy` にリクエストを渡す | 同じ JavaScript ハンドラー                                                                       | Proxy の WebAssembly。非公開で、同じデプロイの Function だけがアクセス可能 |

条件がある場合、デプロイがルーティング用に公開するマッチャーはパスだけで候補を絞ります。条件は JavaScript ハンドラーが Next.js 自身の `matchHas` で評価し、一致しなければ Go を読み込まずに `x-middleware-next` を返します。

Next.js は、再検証ヘッダー（`x-prerender-revalidate`）に対する `Missing` 条件をすべてのマッチャーに追加します。これは自分で書いた条件には数えないため、`Source` しか指定していない `proxy.go` は引き続きパスのみの扱いです。

### バンドルの内容

| フィールド             | 値                                                                                                                                                                                                               |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v`                    | `13`、アプリのルートが複数の Function に分割される場合は `14`。これらのバージョンを使うのは Go Proxy を含むビルドだけです。未対応のホストは Proxy を省いてデプロイしてしまうのを防ぐため、バンドルを拒否します。 |
| `middleware.runtime`   | `"go"`                                                                                                                                                                                                           |
| `middleware.matchers`  | ルーティングで Proxy を選ぶためのマッチャー。パスのみなら元のマッチャー、それ以外ならパスだけで候補を絞るマッチャーです。                                                                                        |
| `functions.middleware` | Go Proxy があれば必ず存在します。                                                                                                                                                                                |
| `functions.goProxy`    | 条件付きマッチャーがある場合のみ存在します。                                                                                                                                                                     |

ホストはまずゲスト（`goProxy` があればそれを、なければ `middleware`）をデプロイし、ほかの全 Function にゲストへの `UPWIND_GO_PROXY` というサービスバインディングを付けます。この名前は予約済みで、同名のシークレット、ストレージバインディング、Durable Object、Workflow があると `Go Proxy requires the reserved binding UPWIND_GO_PROXY` で失敗します。Go Proxy がある場合、クライアントの切断がバインディングを越えて Go に伝わるように、アプリ、`middleware`、`goProxy` の各 Function に `enable_request_signal` と `request_signal_passthrough` の互換性フラグが付きます。[`upwind deploy`](/docs/deploy/cloudflare) と [`upwind preview`](/docs/deploy/preview) はこの処理をすべて行います。

## 制限

- **Next.js のバージョン**は 16.5.3、16.5.2、16.5.1、16.5.0、16.5.0-rc.6、16.5.0-rc.5 のみです。Upwind はこれらのリリースの Next.js の Go ラッパーを同梱しています。
- **Workers 専用です。** `node` ターゲットや、ネイティブ Node.js コンテナーを必要とするルートがあるアプリでは使えません。`Go Proxy requires Worker app Functions. A native Node Container cannot access the private Go Proxy service binding.`
- **App Router 専用です。** Next.js の規則により、`i18n` は使えず、Proxy ファイルは 1 つ、バンドラーは Turbopack のみです。
- **リクエスト間で状態は保持されず**、応答後に処理も残りません。リクエストごとに新しい Go プログラムが起動し、`Proxy` が戻ると終了します。
- **リクエストごとに起動します。** マッチャーが選ぶたびに Go が起動するので、対象を絞ってください。パスのみのマッチャーがスキップしたパスには起動コストがかかりません。
- **ヘッダーが曖昧な場合**、該当リクエストには `400` を返します（[Worker での条件判定](#conditions-on-a-worker)を参照）。

## トラブルシューティング

| 症状                                                                                             | 原因と対処                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Go Proxy requires Next.js 16.5.3, 16.5.2, 16.5.1, 16.5.0, 16.5.0-rc.6, or 16.5.0-rc.5; found …` | `next` を表示されたバージョンのいずれかに固定してください。                                                                                                                                                                                                           |
| `Go Proxy requires the cloudflare target`                                                        | `node` ターゲットでビルドしています。                                                                                                                                                                                                                                 |
| `Go Proxy requires Worker app Functions. …`                                                      | ネイティブ Node.js コンテナーが必要なルートがあります。アプリのルートからネイティブ依存関係を取り除くか、`proxy.ts` を使ってください。                                                                                                                                |
| `Go Proxy requires the reserved binding UPWIND_GO_PROXY`                                         | `UPWIND_GO_PROXY` という名前のシークレット、ストレージバインディング、Durable Object、Workflow の名前を変更してください。                                                                                                                                             |
| `condition Type must be a literal string` / `condition Key must be a literal string`             | `proxy.go` 内の条件の `Type` と `Key` を文字列リテラルで書いてください。                                                                                                                                                                                              |
| `expected a static Config literal in proxy.go`                                                   | `var Config` にリテラル値 `proxy.Config{…}` を指定してください。                                                                                                                                                                                                      |
| Go が `nextjs.org/go/proxy` パッケージを見つけられない                                           | `go.mod` がないか、`nextjs.org/go` の行がありません。ファイルがなければ `go mod init` を実行します。`next dev` か `next build` で行が追加されます。                                                                                                                   |
| ``Import `next/go/proxy` is no longer supported``                                                | Proxy が Next.js 16.5.1 より前の名前で SDK をインポートしています。`nextjs.org/go/proxy` をインポートしてください。                                                                                                                                                   |
| 一部のページで訪問者に `400 Bad Request` が返る                                                  | マッチャーが、リクエストに 2 回現れる Cookie を調べています。0.8.0 以前では、カンマを含むヘッダー（`User-Agent`、`Accept`、`Accept-Language`）を調べる場合や、カンマを含む Cookie と一緒に届いた Cookie を調べる場合も該当します。これらは Proxy 内で読んでください。 |
| Workers では `/ACCOUNT` で Proxy が動くのに `next start` では動かない                            | Workers の照合は大文字と小文字を区別しません（[マッチャー](#matchers)を参照）。                                                                                                                                                                                       |
| `upwind dev` では動くのにデプロイすると Proxy が動かない                                         | 開発時はネイティブ Go が動きます。`upwind preview` でリクエスト間の状態、`/tmp` の外のファイル、まとめられたヘッダーを確認してください。                                                                                                                              |

## 完全なサンプル

[identicon のサンプル](https://github.com/arkorlab/upwind/tree/main/examples/next-go)には、訪問者を英語または日本語のホームページに案内する Go Proxy があります。マッチャーにはパスのみを指定し、`Accept-Language` は条件ではなく Go で読みます。訪問者の第一希望を見つけるにはリストの重みを比べる必要があり、パターンではできないためです。

```go title="proxy.go"
package locale

import (
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"nextjs.org/go/proxy"
)

// Accept-Language は Go で読む。ブラウザーの言語リストにはよくカンマが含まれる
var Config = proxy.Config{Matcher: []proxy.Matcher{{Source: "/"}, {Source: "/en"}}}

func Proxy(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		proxy.Next(w)
		return
	}
	switch r.URL.Path {
	case "/":
		if preferredLocale(r) == "ja" {
			w.Header().Set("Vary", "Cookie, Accept-Language")
			redirect(w, r, "/ja", http.StatusTemporaryRedirect)
			return
		}
		// Next の手前のキャッシュは、英語ページを再利用する前に Proxy への確認が必要
		w.Header().Set("Cache-Control", "no-cache")
	case "/en", "/en/":
		if isDocumentNavigation(r) {
			const year = 365 * 24 * time.Hour
			// Next と upwind はクライアント側のスキームを Go プロセスに転送する
			proto, _, _ := strings.Cut(r.Header.Get("X-Forwarded-Proto"), ",")
			http.SetCookie(w, &http.Cookie{
				Name:     "locale",
				Value:    "en",
				Path:     "/",
				MaxAge:   int(year.Seconds()),
				Expires:  time.Now().Add(year),
				HttpOnly: true,
				SameSite: http.SameSiteLaxMode,
				Secure:   r.TLS != nil || r.URL.Scheme == "https" || strings.EqualFold(strings.TrimSpace(proto), "https"),
			})
		}
		redirect(w, r, "/", http.StatusPermanentRedirect)
		return
	}
	proxy.Next(w)
}

func redirect(w http.ResponseWriter, r *http.Request, path string, status int) {
	location := url.URL{Path: path, RawQuery: r.URL.RawQuery, ForceQuery: r.URL.ForceQuery}
	w.Header().Set("Location", location.RequestURI())
	w.Header().Set("Cache-Control", "private, no-store")
	w.WriteHeader(status)
}
```

使っているヘルパー（`isDocumentNavigation`、`headerContains`、`preferredLocale`、`quality`）は[同じファイル](https://github.com/arkorlab/upwind/blob/main/examples/next-go/proxy.go)にあります。日本語を優先する新しいリクエストを `/` に送ると、`307` が返り、クエリー文字列を維持して `/ja` にリダイレクトします。

```sh
curl -I -H 'Accept-Language: ja-JP, en;q=0.5' 'http://localhost:3000/?seed=go'
```

条件付きマッチャーの例を示します。`/probe/…` では `x-run: yes` があるときだけ、`/cookie-gate` では Cookie に `gate=one` があるときだけ Proxy が動きます。この場合、ビルド時に独立した `goProxy` Function が追加されます。

```go title="proxy.go"
var Config = proxy.Config{Matcher: []proxy.Matcher{
	{Source: "/probe/:path*", Has: []proxy.Condition{{Type: "header", Key: "x-run", Value: "yes"}}},
	{Source: "/cookie-gate", Has: []proxy.Condition{{Type: "cookie", Key: "gate", Value: "one"}}},
}}
```

## 関連ページ

::::cards
:::card{title="Go の Route Handler" href="/docs/develop/go"}
`route.go` を 1 つの `routes.wasm` にコンパイルし、リクエストごとに Worker で実行します。
:::

:::card{title="リクエストの処理" href="/docs/concepts/requests"}
エッジが Proxy を実行する場所と、アプリの Function が実行する場合を説明します。
:::

:::card{title="ビルド出力" href="/docs/concepts/build-output"}
バンドルのバージョン、Function、マッチャーについて説明します。
:::

:::card{title="ビルドのプレビュー" href="/docs/deploy/preview"}
`.arkor/` をデプロイ先と同じように手元で実行します。
:::
::::
