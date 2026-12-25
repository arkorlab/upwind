---
title: Go の Route Handler
sidebar: Go の Route Handler
description: Next.js の実験的な `route.go` の Route Handler を Worker で配信します。アダプターが `js/wasm` 向けに再コンパイルし、リクエストごとに別の Go プログラムを実行します。
---

Next.js 16.5 では、ページと並べて `route.go` を置くと、Go の `net/http` のリクエストとレスポンスを使って Go で Route Handler を書けます。Next.js はネイティブ実行ファイルとして動かしますが、Worker では実行できません。そこでアダプターが同じ Go パッケージを `GOOS=js GOARCH=wasm` 向けにもう一度コンパイルし、デプロイ先の Worker でその WebAssembly を実行します。ここでは、ライブラリー、エンコーダー、アルゴリズムなど、手持ちの Go コードを Cloudflare 上の Next.js アプリの URL から呼び出したい方に向けて、[Next.js の `route.go` リファレンス](https://github.com/vercel/next.js/blob/v16.5.3/docs/01-app/03-api-reference/03-file-conventions/route-go.mdx)を補う Upwind 独自の仕組みを説明します。

:::caution[実験的な機能です]
Go の Route Handler は Next.js の `experimental.goRoutes` と Upwind 側の対応がどちらも実験段階にあり、いずれもマイナーリリースで変わる可能性があります。
:::

## 仕組み

| タイミング                    | Go の実行方法                                                                                                                                                                                                                                                                                 |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind dev` / `next dev`     | **Next.js がネイティブで実行します。** 各ルートを手元のマシン向けにコンパイルし、ローカルプロセスとして実行します。Upwind は関与しません。                                                                                                                                                    |
| `upwind build` / `next build` | **Next.js** がネイティブ実行ファイルをコンパイルし、各 Go ルートを `runtime: 'go'` として Adapter API に渡します。続いて **アダプター** が全 Go ルートを `js/wasm` 向けに 1 つの `routes.wasm` にコンパイルし、そこにリクエストを渡す小さな JavaScript エントリーをルートごとに書き出します。 |
| デプロイ先、`upwind preview`  | **Worker が実行します。** ルートのエントリーがリクエストごとにコンパイル済みモジュールから新しい Go プログラムを起動し、`net/http` 経由でリクエストを渡します。ハンドラーが書き込む内容は順次ストリーミングで返します。                                                                       |

`proxy.ts` とリライトの処理後に、選ばれたハンドラーが `net/http` 経由で宛先 URL とリクエストボディーを受け取ります。`http.Flusher` を使えば、書き込みを続けながらレスポンスの送信を開始できます。Go の実行状態はリクエストごとに独立しています。

## 始める前に

- **Workers ターゲット**（デフォルト）を使います。`node` ターゲットに Go ルートがあると `Go Route Handlers require the cloudflare target` で失敗します。
- **Next.js 16.5.3**（16.5.2、16.5.1、16.5.0、16.5.0-rc.5 でもテスト済み）と **Turbopack** でビルドします。Next.js は Webpack での Go ルートに対応していません。
- `next.config` に **`experimental.goRoutes: true`** を設定します。
- **Go 1.24 以降**を `PATH` に通すか、実行ファイルを `TURBOPACK_GO` で指定します。Next.js の `next dev` と `next build` が必要とし、アダプターも同じものを使います。標準ツールチェーンの `js/wasm` ポートを使います。TinyGo は使いません。
- **依存関係はビルド前にダウンロードします。** アダプターはモジュールプロキシーを無効にし、何もダウンロードせずにコンパイルします（[ビルド時の設定](#what-the-build-sets)を参照）。ローカルでも CI でもビルドの前に `go mod download` を実行してください。
- **`go.mod` は必要な場合だけ用意します。** 別のモジュールや、`nextjs.org/go/proxy` など Next.js の Go SDK パッケージをインポートするときに使います（`go 1.21` 以降を指定）。Next.js 16.5.0 以前では SDK 名は `next/go` です。ルートのディレクトリーから Turbopack のルートまでに `go.mod` がなければ、ルート専用のモジュールを使い、インストール済みのツールチェーンの言語バージョンでコンパイルします。

:::prompt{title="Go の Route Handler を追加する" description="Upwind を使っている Next.js 16.5 アプリのルートで、コーディングエージェントに貼り付けてください。"}
この Next.js アプリに Go の Route Handler を追加し、Upwind を使って Workers で配信できるようにしてください。

1. 次の前提条件を確認し、満たしていないものがあれば作業を止めて不足点を報告してください。アプリのビルドで使うアダプター（`node_modules/@stayingupwind/adapter/`、または `next.config` の `adapterPath` か `NEXT_ADAPTER_PATH` が指す Upwind のチェックアウト）に `src/go-route-modules.ts` が存在すること（なければ Go 対応前の古いアダプターです）。`node -p "require('next/package.json').version"` が `16.5.3`、`16.5.2`、`16.5.1`、`16.5.0`、`16.5.0-rc.5` のいずれかを表示すること。`go version` が Go 1.24 以降を表示すること。ビルドで `--webpack` を使っていないこと。
2. `next.config` の `experimental` に `goRoutes: true` を追加し、ほかの設定（特に既存の `adapterPath`）はすべて維持してください。
3. `app/api/hello/[name]/route.go` を次の内容どおりに作ってください。`app` ディレクトリーがなく `src/app` がある場合は、`src/app` 配下に置いてください。

   ```go
   package hello

   import (
       "fmt"
       "net/http"
   )

   func GET(w http.ResponseWriter, r *http.Request) {
       w.Header().Set("Content-Type", "text/plain; charset=utf-8")
       fmt.Fprintf(w, "Hello, %s!", r.PathValue("name"))
   }
   ```

   同じディレクトリーにほかの `route.*` や `page.*` がないことを確認してください。

4. プロジェクトの dev スクリプトをバックグラウンドで起動し、サーバーが応答するまで待ってください。`/api/hello/Ada` にリクエストを送り（`basePath` があればその後に続けます）、ボディーが `Hello, Ada!` であることを確認して、開発サーバーを止めてください。
5. プロジェクトに `go.mod` がある場合はそのディレクトリーで `go mod download` を実行してください。プロジェクトのビルドスクリプトを実行し、`.arkor/bundle.json` に `pathname` が `/api/hello/[name]` で終わり `"runtime": "go"` を持つエントリーポイントがあることを確認してください。

ほかのルートやページを変更せず、ビルドが要求しない限り `go.mod` も追加しないでください。変更内容、Next.js と Go のバージョン、Go に関するビルド出力を報告してください。
:::

## ハンドラーを書く

:::steps
1. 実験的な機能を有効にする

   ```ts title="next.config.ts" {4}
   import type { NextConfig } from 'next';

   const config: NextConfig = {
     experimental: { goRoutes: true },
   };

   export default config;
   ```

   `adapterPath` など、既存の設定はすべて残します。

2. ルートを作成する

   ```go title="app/api/hello/[name]/route.go"
   package hello

   import (
       "fmt"
       "net/http"
   )

   func GET(w http.ResponseWriter, r *http.Request) {
       w.Header().Set("Content-Type", "text/plain; charset=utf-8")
       fmt.Fprintf(w, "Hello, %s!", r.PathValue("name"))
   }
   ```

3. 実行する

   ::pm{type="run" script="dev"}

   ```console
   $ curl http://localhost:3000/api/hello/Ada
   Hello, Ada!
   ```

   ここで動くのは Next.js のネイティブ Go です。Worker 向けのビルドはビルド時に初めて行われます。

4. 依存関係をダウンロードしてビルドする

   ```sh
   go mod download   # go.mod があるディレクトリーで実行
   ```

   ::pm{type="run" script="build"}

   バンドル内のこのルートのエントリーポイントには `"runtime": "go"` が付き、そのルートを含む Function に `routes.wasm` が入ります。

5. Worker 向けのビルドを試す

   ::pm{type="exec" cmd="upwind preview"}

   [`upwind preview`](/docs/deploy/preview) は `.arkor/` をデプロイ先と同じ方法で配信します。ここで Go が WebAssembly として動き、[Go サーバーとの違い](#where-a-worker-differs-from-a-go-server)が現れます。
:::

## ファイルの規約

| 規約                                                                                                                                                | 違反した場合                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| ハンドラーは `app/`（`app/` がない場合は `src/app/`）配下のルートセグメントに `route.go` として置きます。ルートグループや動的セグメントも使えます。 | —                                                                                                                  |
| ディレクトリーは `package main` 以外の通常の Go パッケージとし、Go が選択する全 Go ファイルで同じパッケージ名を使います。                           | `expected route.go in a non-main package buildable for js/wasm`。名前が 2 つあれば Go の `found packages … in …`。 |
| メソッド関数は `route.go` 自体に宣言します。同じ階層の別ファイルにヘルパーは置けますが、別ファイルだけに宣言したメソッドはハンドラーになりません。  | そのメソッドは `405` を返します。                                                                                  |
| `route.go` の隣にアセンブリー（`.s`）ファイルは置けません。アセンブリーとヘッダーはインポート先のパッケージに置きます。                             | `assembly beside route.go is unsupported (…); move the assembly and its headers to an imported Go package`         |
| `zz_next_route_*.go` は生成コード用の予約名なので使えません。                                                                                       | `reserved Go route filename "…"`                                                                                   |
| ソースにはすべて通常ファイルを使い、シンボリックリンクは避けます。                                                                                  | `Go route source must be a regular file: …`                                                                        |
| 全 Go ルートを同じ Go モジュールに所属させるか、すべてで `go.mod` を省略します。                                                                    | `all Go routes must share a Go module, or all omit go.mod`                                                         |
| 各ルートのディレクトリーを Turbopack のルート（`turbopack.root`、未指定なら `outputFileTracingRoot`）内に置きます。                                 | `Go route directory … is outside Turbopack root …`                                                                 |
| Go ルートはほかの Route Handler やページと URL を共有できません。`route.go` と `route.rs` も同じ階層に置けません。                                  | Next.js またはアダプターがビルドを拒否します。                                                                     |

Go 自身のファイル選択規則に従います。ビルド制約と `_test.go` の規則が適用され、Go が除外するファイルでは任意のパッケージ名を使えます。実行時に読み込むファイルは同梱されないため、ハンドラーと一緒に配布するものには `//go:embed` を使います。埋め込みパターンも Go の規則に従い、`all:` は `.` や `_` で始まるファイルを含め、VCS ディレクトリーと入れ子のモジュールは除外します。

## ハンドラーの API

API は Next.js のものです。[リファレンス](https://github.com/vercel/next.js/blob/v16.5.3/docs/01-app/03-api-reference/03-file-conventions/route-go.mdx)には Cookie、ヘッダー、リダイレクト、クエリーパラメーター、ストリーミング、ボディー、フォーム、CORS、Webhook の例があります。以下では Worker 上での動作を説明します。

### メソッド

`route.go` のトップレベルに、`GET`、`HEAD`、`POST`、`PUT`、`PATCH`、`DELETE`、`OPTIONS` という名前の関数を `func(w http.ResponseWriter, r *http.Request)` の形式で宣言します。

| リクエスト                     | 応答                                                                                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 関数のあるメソッド             | その関数を実行します。                                                                                                                                                          |
| `HEAD` 関数のない `HEAD`       | `r.Method == "HEAD"` のまま `GET` を実行し、ボディーは破棄します。`GET` もなければ `405` です。                                                                                 |
| `OPTIONS` 関数のない `OPTIONS` | `204` を返し、`Allow` に `OPTIONS` とフォールバックの `HEAD` を含めてメソッドをアルファベット順に列挙します。`GET` と `POST` があるルートなら `GET, HEAD, OPTIONS, POST` です。 |
| そのほかのメソッド             | `405`、ボディーなし。                                                                                                                                                           |

Go の Route Handler は常に動的に実行されます。JavaScript のルートセグメント設定、ISR、`generateStaticParams` は適用されません。Next.js は `route.go` のパッケージレベルの `MaxDuration` を読みますが、Upwind のパッケージはどれも使用しないため、Worker ではプラットフォーム固有の制限が適用されます。

### パラメーター

`r.PathValue(name)` はデコード済みの動的パラメーターで、キャッチオールのセグメントは `/` で連結されます。Next.js がルートのパッケージに生成する `ParamValues(r, name)` では、各セグメントが分かれたままです。

| ルート                          | URL             | `r.PathValue("slug")` | `ParamValues(r, "slug")` |
| ------------------------------- | --------------- | --------------------- | ------------------------ |
| `app/items/[slug]/route.go`     | `/items/a`      | `"a"`                 | `[]string{"a"}`          |
| `app/blog/[...slug]/route.go`   | `/blog/a/b`     | `"a/b"`               | `[]string{"a", "b"}`     |
| `app/blog/[...slug]/route.go`   | `/blog/a%2Fb/c` | `"a/b/c"`             | `[]string{"a/b", "c"}`   |
| `app/blog/[[...slug]]/route.go` | `/blog`         | `""`                  | `nil`                    |

動的ルートでは、空のセグメントを含むパス（`/blog/a//b`）には `404`、パーセントエンコーディングが不正なセグメントや、デコード結果が有効な UTF-8 にならないセグメントには `400 Invalid route parameters` を、関数の実行前に返します。

### リクエスト

| フィールド                  | Worker での動作                                                                                                                                                                                |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `r.URL`、`r.RequestURI`     | `proxy.ts` とリライトの後の宛先です。クエリーと `basePath` を含む origin-form で渡されます。`/alias?sort=asc` を `/users/123` にリライトすると、Go には `/users/123?sort=asc` として届きます。 |
| `r.Host`                    | リクエストの `Host` です。Go サーバーと同様、`r.Header` に `Host` は含まれません。                                                                                                             |
| `r.Header`                  | `x-matched-path` とすべての `x-next-internal-*` を除いたリクエストヘッダーです。同名のフィールドは連結される場合があります（後述）。                                                           |
| `r.Body`、`r.ContentLength` | 読み取りに合わせてストリーミングされるボディーです。`ContentLength` は `Content-Length` ヘッダーの値で、ヘッダーのないボディーでは `-1` です。                                                 |
| `r.Context()`               | クライアントの切断時またはリクエストの終了時にキャンセルされます。                                                                                                                             |
| `r.RemoteAddr`              | Worker にソケットがないため空です。[訪問者のアドレス](/docs/concepts/requests#the-visitors-address)は `X-Forwarded-For` ヘッダーにあります。                                                   |

### レスポンス

- ヘッダーは `WriteHeader` または最初の `Write` より前に設定します。Go と同様、`WriteHeader` を呼ばなければステータスは `200` です。
- **ステータスコードは 100〜599 です。** Fetch のレスポンスで表せるのは最終ステータスだけなので、`1xx` は無視されます。範囲外のステータスでは `HTTP response status outside the Worker range of 100–599` というパニックが発生します。
- **`Content-Type`** も `Content-Encoding` も設定しないときは、先頭のバイト列から `http.DetectContentType` でコンテンツの種類を判定します。
- **`HEAD`、`204`、`205`、`304` にボディーはありません。** `204` や `304` に書き込むと `http.ErrBodyNotAllowed` が返ります。
- **ストリーミング。** `w.(http.Flusher).Flush()` はすぐにヘッダーを送り、それ以降は `Write` のたびに、クライアントが読む速さに合わせて内容を送ります。
- **圧縮。** 自分でエンコードして `Content-Encoding` を設定したボディーはそのまま送ります。
- **ヘッダー値は UTF-8 です。** レスポンスヘッダーに不正な UTF-8 があると、送信前に `Go response header contains invalid UTF-8` というパニックが発生します。
- ハンドラーが何も書かずに戻ると、空のボディーで `200` を返します。

### 外部へのリクエスト、環境変数、ログ

- **`net/http` のクライアント**を使えます。Go の `js/wasm` トランスポートは Worker の `fetch` で各リクエストを送ります。リダイレクトの処理は Go に戻るため、`CheckRedirect` と、オリジンをまたぐ際に機密ヘッダーを取り除く Go の規則が適用されます。受信したリクエストが終わると、外部へのリクエストもすべてキャンセルされます。
- **`os.Getenv`** は Function の `process.env` からデプロイ時に渡された変数とシークレットを読みます。`next.config` の `env` のインライン展開は Go には及びません。
- **標準出力と標準エラー出力**は Worker のコンソールに送られ、`upwind preview` とプラットフォームのログで確認できます。

## Worker と Go サーバーの違い

| 項目                           | Worker での動作                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **状態**                       | リクエストごとに同じコンパイル済みモジュールから Go プログラムの新しいインスタンスを起動します。全 Go ルートを 1 プロセスで処理する `next start` と異なり、毎回パッケージレベルの変数を初期化し、`init` 関数を実行します。リクエスト間でメモリーに何も残らないため、状態はストアに保存してください。                                                                                            |
| **応答後の処理**               | リクエストとともに終了します。ハンドラーが戻るとプログラムが終了し、実行中の goroutine も止まり、外部へのリクエストもキャンセルされます。                                                                                                                                                                                                                                                       |
| **ファイル**                   | `/tmp` だけが存在し、リクエスト専用のメモリー上にあります。ほかのパスは `Temporary files must be under /tmp` で失敗します。ファイルの同梱には `go:embed` を使います。                                                                                                                                                                                                                           |
| **アップロード**               | `ParseMultipartForm` は大きなアップロードを `/tmp` のファイルに退避することがあり、これも Worker のメモリーを消費します。大きなアップロードは `r.MultipartReader()` でストリーミングしてください。                                                                                                                                                                                              |
| **同名のヘッダー**             | Workers は同名のリクエストヘッダーを 1 つのカンマ区切りの値にまとめることがあります。そのため Go サーバーで複数の要素を返す `r.Header.Values` が 1 要素だけを返す場合があります。                                                                                                                                                                                                               |
| **ヘッダーのエンコーディング** | 値は UTF-8 です。受信時に workerd は不正なバイト列を U+FFFD に置き換えます。レスポンスヘッダーに不正な UTF-8 があるとヘッダーの送信前に失敗します。                                                                                                                                                                                                                                             |
| **アドレス**                   | 待ち受けソケットがないため `r.RemoteAddr` は空で、リクエストコンテキストにローカル TCP アドレスはありません。                                                                                                                                                                                                                                                                                   |
| **起動時のサイズ**             | Go の Wasm ランチャーは引数と環境変数用に 8 KiB を確保します。固定で 32 バイトと、環境変数ごとに 8 バイトのポインターと 8 バイト単位で切り上げた NUL 終端の `name=value` 文字列が必要です。合計が 8,192 バイト以上になると、全リクエストが Go の起動前に `Go Route Handler environment exceeds the 8 KiB js/wasm startup limit` で失敗します。Function のすべての変数とシークレットが対象です。 |
| **パニック**                   | パニックが発生すると、そのリクエストのプログラムは終了します。ヘッダー送信前ならリクエストが失敗し、送信後ならレスポンスボディーが途中で切れます。                                                                                                                                                                                                                                              |
| **未対応**                     | Next.js と同様、WebSocket へのアップグレードと HTTP トレーラーには対応しません。                                                                                                                                                                                                                                                                                                                |

## ビルドの仕組み

アダプターは同じ Go を使って独自の小さな Go プログラム（[`packages/adapter/src/go-routes`](https://github.com/arkorlab/upwind/blob/main/packages/adapter/src/go-routes/build.go)の `go run build.go proxy.go plan.json`）を実行します。`-overlay` でルートのパッケージを仮想モジュールにマッピングし、Next.js のメソッド振り分け処理と Upwind の橋渡し用コードを追加して、次のようにビルドします。自分のモジュールが書き換えられることはありません。

```sh
GOOS=js GOARCH=wasm CGO_ENABLED=0 go build -mod=readonly -buildvcs=false -trimpath \
  -ldflags="-s -w" -overlay overlay.json -o routes.wasm ./_upwind_go_entry
```

アプリの全 Go ルートがこの 1 つの `routes.wasm` に入ります。各ルートにはモジュールをインポートしてルート名を指定する JavaScript エントリーがあるため、リクエストはそのルートで選ばれたハンドラーにしか届きません。どれか 1 つの Go ルートでコンパイルエラーが起きるとビルド全体が失敗します。ランチャー `wasm_exec.js` も同じツールチェーン（`$GOROOT/lib/wasm`）から取得します。

### ビルド時の設定

ビルドマシンの Go 設定が成果物に影響しないよう、コンパイル時の環境を固定します。

| 変数                     | 値      | 効果                                                                                                 |
| ------------------------ | ------- | ---------------------------------------------------------------------------------------------------- |
| `GOPROXY`                | `off`   | 何もダウンロードしません。ビルド前に `go mod download` を実行してください。                          |
| `GOSUMDB`                | `off`   | チェックサムはプロジェクトの `go.sum` から読み込み、ビルド中に変更はしません（`-mod=readonly`）。    |
| `GOPRIVATE`、`GONOPROXY` | 空      | プライベートモジュールも直接検索しません。                                                           |
| `GOFLAGS`                | 空      | 手元の `GOFLAGS`（`-mod=vendor` など）は無視されます。依存関係のベンダリングには対応していません。   |
| `GOENV`                  | `off`   | `go env -w` で保存した設定は無視されます。                                                           |
| `GOWORK`                 | `off`   | `go.work` は無視されます。Go ワークスペースには対応していません。                                    |
| `GOTOOLCHAIN`            | `local` | インストール済みの Go をそのまま使います。`go.mod` の `toolchain` 行によるダウンロードはありません。 |
| `GO111MODULE`            | `on`    |                                                                                                      |
| `CGO_ENABLED`            | `0`     | すべての依存関係が cgo なしでビルドできる必要があります。                                            |

Next.js と同様、`TURBOPACK_GO` で `go` の実行ファイルを指定します。`/` を含む相対パスはプロジェクトディレクトリーを基準に解決し、コマンド名だけなら `PATH` から探します。

Next.js と同じく、Go ワークスペース、ベンダリング、バージョンを指定したモジュールの置き換え、Turbopack のルート外のディレクトリーへの置き換え、ソースのシンボリックリンクには対応しません。`nextjs.org/go` のようにルート内のディレクトリーへの置き換えは可能です。

### バンドルの内容

- 各 Go ルートは `"runtime": "go"` のエントリーポイントになり、その Function には WebAssembly モジュールとして `routes.wasm` が入ります。これがリクエスト間で共有される唯一の Go の状態です。
- `upwind build` はルートを含む Function にリクエストを振り分けるホスト向けにビルドします。JavaScript と Go が混在するアプリでは、JavaScript ルートが Go なしで起動できるよう、Go モジュールを専用のアプリ Function（`app-2` など）に入れます。独自の JavaScript ルートがなければ、最初の Function に Go を入れます。プロジェクト設定で `functions.split` を `false` にすると、全ルートを 1 つの Worker にまとめます（[大規模なアプリ](/docs/develop/large-apps)を参照）。アダプターのデフォルト設定で通常の `next build` を実行したバンドルでも、全ルートが一緒になります。
- Go を実行する Function には `enable_request_signal` 互換性フラグが付き、クライアントの切断が `r.Context()` に伝わります。
- Function の上限は非圧縮で 64 MiB です。ビルド時にすでにシンボルは削除している（`-s -w`）ので、依存関係のサイズに注意してください。

## Go Proxy と併用する

Go の両機能を使うアプリは、ルート用の `routes.wasm` と [Go Proxy](/docs/develop/go-proxy) 用の `proxy.wasm` の 2 モジュールにコンパイルされます。Proxy のヘッダーと Cookie の条件はルートにも適用されます。Proxy を通らないときに Go の `Header.Get` や `Cookie` がリクエストを異なる意味に解釈するのを防ぐためです。Proxy のマッチャーが調べるヘッダーがホップバイホップヘッダーまたは `Connection` ヘッダーで指定されたものの場合、名前が `x-next-internal-` で始まる場合は、Go ルートが `400` を返します。マッチャーが調べる Cookie が 2 回現れる場合も同じです。0.8.1 以前では、カンマがある場合も `400` を返します。マッチャーが調べるヘッダーの値にある場合と、マッチャーが Cookie を調べるときに `Cookie` ヘッダーにある場合です。エラーは JavaScript エントリーなら `Bad Request`、Go なら `Go proxy conditions require unambiguous request headers` です。Proxy 自体を通らないリクエストにも適用されます。詳しくは [Workers での Go Proxy](/docs/develop/go-proxy#conditions-on-a-worker) を参照してください。

## トラブルシューティング

| 症状                                                                              | 原因と対処                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Go Route Handlers require the cloudflare target`                                 | `node` ターゲットでビルドしています。Go ルートは Workers でのみ動作します。                                                                                                                                                     |
| ビルド時に `missing go.sum entry`、`cannot find module`、またはネットワークエラー | モジュールキャッシュに依存関係がありません。同じ Go でビルド前に `go mod download` を実行してください。                                                                                                                         |
| `reading Go module at …`                                                          | `go list` がモジュールを読めませんでした。`go.mod` がインストール済みの Go より新しいバージョンを要求していることがよくあります。`GOTOOLCHAIN=local` ではダウンロードされないので、必要なバージョンをインストールしてください。 |
| `all Go routes must share a Go module, or all omit go.mod`                        | ルートごとに別の `go.mod` を使っています。すべてのルートを 1 つのモジュールにまとめてください。                                                                                                                                 |
| `expected route.go in a non-main package buildable for js/wasm`                   | パッケージが `main` か、ビルド制約で `js/wasm` 向けのビルドから `route.go` が除外されています。                                                                                                                                 |
| `Go Route Handler environment exceeds the 8 KiB js/wasm startup limit`            | Function の環境変数が Go のランチャーの上限を超えています。変数やシークレットを削除するか短くしてください。                                                                                                                     |
| `Temporary files must be under /tmp`                                              | ハンドラーが `/tmp` の外のパスを開きました。ファイルを埋め込むか、`/tmp` 配下に書き込んでください。                                                                                                                             |
| `Go route exited with status <n>`                                                 | Go プログラムが終了しました。多くの場合はパニックが原因です。Go の出力は Worker のログで確認できます。                                                                                                                          |
| `upwind dev` では動くのに `upwind preview` で失敗する                             | 開発時はネイティブ Go が動きます。リクエスト間の状態、ファイル、同名のヘッダーなどの[違い](#where-a-worker-differs-from-a-go-server)を確認してください。                                                                        |

## 完全なサンプル

[identicon のサンプル](https://github.com/arkorlab/upwind/tree/main/examples/next-go)は単語をハッシュ化し、標準ライブラリーで左右対称の PNG を描きます。レスポンスヘッダーに Go のバージョンとコンパイル対象が入り、`next dev` では手元のマシン、デプロイ後は `js/wasm` になります。

```js title="next.config.mjs"
/** @type {import('next').NextConfig} */
const config = {
  experimental: { goRoutes: true },
  turbopack: { root: import.meta.dirname },
};

export default config;
```

```txt title="go.mod"
module github.com/arkorlab/upwind/examples/next-go

go 1.24

require nextjs.org/go v0.0.0

replace nextjs.org/go => ./node_modules/next/go
```

この例には [Go Proxy](/docs/develop/go-proxy) が `nextjs.org/go/proxy` をインポートするのでモジュールがあります。ルートだけなら不要です。`next dev` と `next build` は、見つかった `go.mod` に、インストール済みの `next` パッケージ内の SDK を指す `nextjs.org/go` の 2 行を自動で書き込み、場所が変わると更新します。この 2 行もコミットしてください。上の例は Next.js 16.5.1 以降で書き込まれる行です。16.5.0 とそのリリース候補版では SDK 名が `next/go` なので、書き込まれる 2 行にも `next/go` が使われます。

```go title="app/api/identicon/route.go"
package identicon

import (
	"bytes"
	"crypto/sha256"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"net/http"
	"runtime"
	"strings"
	"unicode/utf8"
)

const (
	gridSize     = 5
	cellSize     = 32
	maxSeedRunes = 64
)

var inkColors = [...]color.RGBA{
	{0x21, 0x48, 0x9c, 0xff},
	{0x13, 0x61, 0x6a, 0xff},
	{0x42, 0x38, 0x87, 0xff},
	{0x26, 0x3d, 0x62, 0xff},
}

func GET(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Go-Version", runtime.Version())
	w.Header().Set("X-Go-Target", runtime.GOOS+"/"+runtime.GOARCH)

	seed := strings.TrimSpace(r.URL.Query().Get("seed"))
	if seed == "" || len(seed) > maxSeedRunes*utf8.UTFMax || !utf8.ValidString(seed) || utf8.RuneCountInString(seed) > maxSeedRunes {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		w.Write([]byte(`{"error":"invalid_seed"}`))
		return
	}

	var encoded bytes.Buffer
	if err := png.Encode(&encoded, render(seed)); err != nil {
		http.Error(w, http.StatusText(http.StatusInternalServerError), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Write(encoded.Bytes())
}

func render(seed string) *image.Paletted {
	hash := sha256.Sum256([]byte(seed))
	ink := inkColors[int(hash[len(hash)-1])%len(inkColors)]
	// どちらの配色でもページ側が白いタイルでアイコンを囲むので、背景を白にする
	palette := color.Palette{color.RGBA{0xff, 0xff, 0xff, 0xff}, ink}
	side := (gridSize + 2) * cellSize
	icon := image.NewPaletted(image.Rect(0, 0, side, side), palette)
	fill := image.NewUniform(ink)
	for y := 0; y < gridSize; y++ {
		for x := 0; x < gridSize; x++ {
			// 1 行につき 3 つのサンプルで左右両側を描く。中央には必ず印を残す
			sample := y*((gridSize+1)/2) + min(x, gridSize-1-x)
			center := x == gridSize/2 && y == gridSize/2
			if hash[sample]&1 == 0 && !center {
				continue
			}
			left, top := (x+1)*cellSize, (y+1)*cellSize
			draw.Draw(icon, image.Rect(left, top, left+cellSize, top+cellSize), fill, image.Point{}, draw.Src)
		}
	}
	return icon
}
```

サンプルの開発依存関係に `upwind` と `@stayingupwind/adapter` を追加して `upwind build` でビルドし、`upwind preview` でビルド結果を配信します。サンプルの `next.config` はアダプターを指定していないので、`upwind build` がインストール済みのアダプターを `next build` に指定します。アイコンを保存し、ヘッダーを確認してください。`content-type` は `image/png`、`x-go-target` は `js/wasm` です。`upwind dev` で同じリクエストを送ると、`darwin/arm64` など手元のマシンのターゲットが返ります。シードが空か 64 コードポイントを超えている場合は、`400` と `{"error":"invalid_seed"}` が返ります。

```sh
curl --get --data-urlencode 'seed=東京' --dump-header - --output icon.png http://localhost:3000/api/identicon
```

サンプルの `go test ./...` は `httptest` で `GET` を直接呼び出します。通常の `go test` や `go run` では、自動生成される振り分け処理も `ParamValues` も存在しないので、ルートの結合テストは起動したサーバー経由で行ってください。

## 関連ページ

::::cards
:::card{title="Workers での Go Proxy" href="/docs/develop/go-proxy"}
専用の Worker で `proxy.go` を実行します。条件付きマッチャーは Go が起動する前に評価されます。
:::

:::card{title="Rust の Route Handler" href="/docs/develop/rust"}
Cargo と `wasm-bindgen` で `route.rs` をコンパイルします。
:::

:::card{title="ランタイム" href="/docs/develop/runtimes"}
各ルートの実行場所と、それぞれのランタイムで利用できる機能を紹介します。
:::

:::card{title="ビルドのプレビュー" href="/docs/deploy/preview"}
`.arkor/` をデプロイ先と同じように手元で実行します。デプロイ前に Go を WebAssembly として試せる唯一の方法です。
:::
::::
