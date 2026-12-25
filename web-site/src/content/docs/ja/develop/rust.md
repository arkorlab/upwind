---
title: Rust の Route Handler
sidebar: Rust の Route Handler
description: '`app/**/route.rs` を使って App Router の Route Handler を Rust で書きます。アダプターが WebAssembly にコンパイルし、Cloudflare Workers で実行します。'
---

Rust の Route Handler は、通常なら `route.ts` を置く場所に `route.rs` を置いて Rust で書く App Router の Route Handler です。Next.js が設定を読み込む間にアダプターが Cargo と `wasm-bindgen` でコンパイルし、代わりに小さな JavaScript ラッパーを Next.js に渡します。デプロイ先ではコンパイル済みの WebAssembly を Worker で実行します。ここでは、パース、画像やドキュメントの生成、暗号処理、信頼して使っているクレートなど、CPU 負荷の高い処理や Rust で書かれた機能を、同じ Next.js アプリの URL から使えるようにする方法を説明します。

## 仕組み

1. **Next.js が `next.config` を読み込むとき**（`next dev` または `next build` でアダプターの `modifyConfig` が動くとき）、アダプターが `app/` または `src/app/` 配下の `route.rs` をすべて探し、Cargo でそれぞれを `wasm32-unknown-unknown` 向けにビルドして、結果に `wasm-bindgen` を実行します。
2. **各 `route.rs` の隣に** `route.upwind-rust.js` を書き出します。これは Rust コードがエクスポートするメソッドごとに 1 つの関数をエクスポートする、自動生成の Route Handler です。さらに `pageExtensions` に `upwind-rust.js` を追加し、Next.js がこのファイルを通常の `route.js` と同様にルーティングできるようにします。
3. **Next.js がいつもどおりアプリをビルドします。** ラッパーが Wasm を含む Rust モジュールをインポートするので、バンドラーは両方をサーバー側の出力に含めます。
4. **アダプターがバンドルを書き出します。** ルートは `"sourceLanguage": "rust"` が付いた通常の `app-route` エントリーポイントです。Wasm はその Function のモジュールとして、アップロード時に Cloudflare が一度だけコンパイルします。Worker はリクエストで初めて必要になったときに初期化します。

ラッパー自体が Route Handler なので、その手前の処理は変わりません。`basePath`、リライト、リダイレクト、`next.config` のヘッダー、`proxy.ts`、`HEAD` と `OPTIONS` のデフォルト応答はすべて `route.ts` の場合と同じです。

## 始める前に

- **ビルド時と開発時の両方でアダプターを読み込みます。** `upwind dev` はインストール済みのアダプターを Next.js に自動で指定します。通常の `next dev` では `next.config` で `adapterPath` を設定してください。
- **Next.js 16.2 以降の 16.x** がアダプターの対応範囲です。リポジトリーのテストでは Next.js 16.5.0〜16.5.3 で、Turbopack と Webpack の両方を使って Rust ルートをビルドしています。
- rustup で **Rust 1.85 以降**と `wasm32-unknown-unknown` ターゲットを用意します。ハンドラーのクレートは 1.85 で導入された Rust 2024 エディションを使います。
- **`wasm-bindgen` CLI のバージョン 0.2.130** を使います。`cargo install --locked` でインストールするには Rust 1.88 以降が必要です。ハンドラーがリンクする `wasm-bindgen` クレートと同じバージョンにしてください。Upwind は `=0.2.130` に固定しています。
- **`cargo` と `wasm-bindgen` を `PATH` に通します。** 手元のシェルと CI ジョブの両方で、`next dev` や `next build` を実行するプロセスから参照できるようにします。アダプターはどちらもコマンド名で実行し、別の場所を指定する設定はありません。
- **任意で Cargo 1.91 以降を使えます。** 同じルートを再ビルドするときは常にコンパイル済みの依存関係を再利用します。中間生成物を別の[ビルドディレクトリー](https://doc.rust-lang.org/cargo/reference/config.html#buildbuild-dir)に置ける Cargo 1.91 以降では、すべてのルート間でも共有します。
- **ルートの初回ビルド時には crates.io へのネットワーク接続**が必要です。Cargo の設定で別のレジストリーを指定している場合はそちらに接続します。ロックファイルにあるクレートを取得してからオフラインでコンパイルするためです。

```sh
rustup target add wasm32-unknown-unknown
cargo install --locked --version 0.2.130 wasm-bindgen-cli
```

:::prompt{title="Rust の Route Handler を追加する" description="Upwind を使っている Next.js アプリのルートで、コーディングエージェントに貼り付けてください。"}
この Next.js アプリに Rust の Route Handler を追加し、Upwind で配信できるようにしてください。

1. このアプリのビルドで使うアダプターが Rust ルートに対応しているか確認してください。`node_modules/@stayingupwind/adapter/`、または `next.config` の `adapterPath` か `NEXT_ADAPTER_PATH` が指す Upwind のチェックアウトに `src/rust-routes/compiler.ts` が必要です。なければ Rust 対応前の古いアダプターなので、作業を止めて報告してください。
2. ツールチェーンを確認し、条件を満たさないものがあれば作業を止めて不足点を報告してください。`rustc --version` が 1.85 以降を表示すること。`rustup target list --installed` に `wasm32-unknown-unknown` が含まれること（`rustup target add wasm32-unknown-unknown` で追加）。`wasm-bindgen --version` が 0.2.130 を表示すること（Rust 1.88 以降を使って `cargo install --locked --version 0.2.130 wasm-bindgen-cli` でインストール）。
3. `app/api/hello/[name]/route.rs` を次の内容どおりに作り、隣に `Cargo.toml` は置かないでください。`app` ディレクトリーがなく `src/app` がある場合は、`src/app` 配下に置いてください。

   ```rust
   use wasm_bindgen::prelude::*;
   use web_sys::{Request, Response};

   #[wasm_bindgen]
   pub fn get(_request: Request, params: js_sys::Object) -> Result<Response, JsValue> {
       let name = js_sys::Reflect::get(&params, &"name".into())?
           .as_string()
           .unwrap_or_default();
       Response::new_with_opt_str(Some(&format!("Hello, {name}!")))
   }
   ```

4. 同じディレクトリーにほかの `route.*`、`page.*`、`route.go` がなく、`next.config` に `pageExtensions` が設定されている場合は `rs` が含まれていないことを確認してください。
5. `.gitignore` に `.upwind/`、`route.upwind-rust.js`、`!route.upwind-rust.js/` の 3 行がなければ末尾に追加してください。
6. プロジェクトの dev スクリプトをバックグラウンドで起動し、サーバーが応答するまで待ってください。`/api/hello/Ada` にリクエストを送り（`basePath` があればその後に続けます）、ボディーが `Hello, Ada!` であることを確認して、開発サーバーを止めてください。
7. プロジェクトのビルドスクリプトを実行し、`.arkor/bundle.json` に `pathname` が `/api/hello/[name]` で終わり `"sourceLanguage": "rust"` を持つエントリーポイントがあることを確認してください。

生成された `route.upwind-rust.js` や `.upwind/` 配下のファイルは編集せず、ほかのルートも変更しないでください。作成したファイル、確認したツールのバージョン、開発時やビルド時の出力で Rust、Cargo、wasm-bindgen に言及する行を報告してください。
:::

## ハンドラーを書く

:::steps
1. ツールをインストールする

   ```sh
   rustup target add wasm32-unknown-unknown
   cargo install --locked --version 0.2.130 wasm-bindgen-cli
   ```

2. ルートを作成する

   通常なら `route.ts` を置く場所に `route.rs` を置きます。この例では `GET /api/hello/<name>` に応答します。

   ```rust title="app/api/hello/[name]/route.rs"
   use wasm_bindgen::prelude::*;
   use web_sys::{Request, Response};

   #[wasm_bindgen]
   pub fn get(_request: Request, params: js_sys::Object) -> Result<Response, JsValue> {
       let name = js_sys::Reflect::get(&params, &"name".into())?
           .as_string()
           .unwrap_or_default();
       Response::new_with_opt_str(Some(&format!("Hello, {name}!")))
   }
   ```

   単一ファイルの場合は [Upwind のマニフェストとロックファイル](#a-single-file-handler)を使ってビルドするため、`Cargo.toml` は不要です。

3. 生成ファイルを Git の管理対象から外す

   ```gitignore title=".gitignore"
   .upwind/
   route.upwind-rust.js
   !route.upwind-rust.js/
   ```

   1 行目でコンパイル済みモジュールと Cargo のキャッシュを、2 行目で各 `route.rs` の隣に生成されるラッパーを除外します。3 行目は App Router にたまたま `route.upwind-rust.js` という名前の _ディレクトリー_ があった場合に、そのディレクトリーを引き続きバージョン管理するための指定です。

4. 実行する

   ::pm{type="run" script="dev"}

   初回起動時は Next.js の準備が整う前にルートをコンパイルするため、Cargo のビルド 1 回分の時間がかかります。起動したら次を実行します。

   ```console
   $ curl http://localhost:3000/api/hello/Ada
   Hello, Ada!
   ```

5. ビルドする

   ::pm{type="run" script="build"}

   同じハンドラーが `.arkor/` に入ります。Cargo または `wasm-bindgen` が失敗するとビルドも失敗し、メッセージに Cargo の診断内容が表示されます。
:::

## ファイルの規約

| 規約                                                                                                                                                        | 違反した場合                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ファイルは `app/` または `src/app/` 配下のルートセグメントに `route.rs` として置きます。両方ある場合は Next.js と同様に `app/` が優先されます。             | ほかの場所にある `route.rs` はルートになりません。                                                                                                                              |
| ルートグループ `(name)`、動的セグメント `[id]`、キャッチオール `[...parts]`、省略可能なキャッチオール `[[...parts]]` は `route.ts` と同じように動作します。 | —                                                                                                                                                                               |
| プライベートフォルダー（`_name`）と `.next`、`.arkor`、`.upwind`、`.git`、`node_modules` は検索しません。                                                   | 中にある `route.rs` はルートになりません。                                                                                                                                      |
| `route.rs` は通常ファイルにします。シンボリックリンクは使えません。                                                                                         | `… must be a regular Rust source file`                                                                                                                                          |
| 同じディレクトリーにほかのルートやページを置けません。`pageExtensions` のどの拡張子でも `route.<ext>` と `page.<ext>` は置けず、`route.go` も置けません。   | `… route.rs conflicts with route.ts`（または該当するファイル名）でビルドが失敗します。`next dev` はログに出力し、どちらかのファイルがなくなるまで Rust ルートをビルドしません。 |
| `pageExtensions` に `rs` を含めないでください。アダプターが Rust ハンドラーを登録します。                                                                   | `remove rs from pageExtensions to use …/route.rs; the adapter registers Rust handlers`                                                                                          |
| `route.rs` の隣の `route.upwind-rust.js` はアダプターが管理します。編集したり、この名前のファイルを自分で作ったりしないでください。                         | `… is reserved for Rust routes and is not an unmodified generated entry`                                                                                                        |
| `.upwind/` と `.upwind/rust-routes/` がある場合は実体のあるディレクトリーにします。シンボリックリンクは使えません。                                         | `… must be a real directory`                                                                                                                                                    |

同じクレートのほかの Rust ファイルは `route.rs` の隣に置けます。ほかのクレートルートと同様、`mod util;` は隣の `util.rs` を見つけます。`.rs` はページの拡張子ではないため、Next.js はこれらを無視します。

## ハンドラーの API

### メソッド

HTTP メソッドごとに `#[wasm_bindgen]` で 1 つの関数をエクスポートします。関数名にはメソッド名を小文字または大文字で使います。

| メソッド  | エクスポート名             | エクスポートを省略した場合                                                               |
| --------- | -------------------------- | ---------------------------------------------------------------------------------------- |
| `GET`     | `get` または `GET`         | `405`                                                                                    |
| `HEAD`    | `head` または `HEAD`       | Next.js が `GET` の応答からボディーを除いて返します。`GET` もなければ `405` です。       |
| `POST`    | `post` または `POST`       | `405`                                                                                    |
| `PUT`     | `put` または `PUT`         | `405`                                                                                    |
| `PATCH`   | `patch` または `PATCH`     | `405`                                                                                    |
| `DELETE`  | `delete` または `DELETE`   | `405`                                                                                    |
| `OPTIONS` | `options` または `OPTIONS` | Next.js が `Allow` ヘッダー（`Allow: GET, HEAD, OPTIONS` など）付きで `204` を返します。 |

- **少なくとも 1 つ**のメソッドをエクスポートしてください。なければ `export a handler such as #[wasm_bindgen] pub fn get` で失敗します。
- **メソッドごとに 1 つの関数**をエクスポートします。`get` と `GET` の両方があると `export only one handler for GET` で失敗します。
- `delete` は JavaScript の予約語ですが、`pub fn delete` は使えます。`wasm-bindgen` が `_delete` としてエクスポートし、アダプターが `DELETE` に戻します。
- ほかのエクスポートも可能ですが、無視されます。

### 引数と戻り値

```rust
#[wasm_bindgen]
pub fn get(request: web_sys::Request, params: js_sys::Object) -> Result<web_sys::Response, JsValue>

#[wasm_bindgen]
pub async fn post(request: web_sys::Request, params: js_sys::Object) -> Result<web_sys::Response, JsValue>
```

|           | 型                          | 説明                                                                                                                                                                                                         |
| --------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `request` | `web_sys::Request`          | Next.js が Route Handler に渡す Fetch リクエストです。`url()`、`method()`、`headers()`、`body()`、`signal()` が使えます。URL は `proxy.ts` とリライトの後の宛先で、クエリーを含みます。                      |
| `params`  | `js_sys::Object`            | ルートの動的パラメーターです。`undefined` になることはなく、静的ルートでは `{}` です。                                                                                                                       |
| 戻り値    | `Result<Response, JsValue>` | レスポンスです。`async fn` はレスポンスの JavaScript Promise を返し、Next.js が解決を待ちます。`Err` は JavaScript の例外として投げられ、Next.js は Route Handler が例外を投げた場合と同じように応答します。 |

`js_sys::Reflect::get` で読み取った `params` は次のようになります。

| ルート                                | URL                  | `params`                    |
| ------------------------------------- | -------------------- | --------------------------- |
| `app/api/items/[id]/route.rs`         | `/api/items/abc`     | `{ "id": "abc" }`           |
| `app/api/files/[...parts]/route.rs`   | `/api/files/a%2Fb/c` | `{ "parts": ["a/b", "c"] }` |
| `app/api/files/[[...parts]]/route.rs` | `/api/files`         | `{}`                        |

単一のセグメントは文字列、キャッチオールは文字列の配列です。各セグメントを個別にデコードするため、セグメント内でエンコードされたスラッシュと区切りのスラッシュを区別できます。

### 常に動的に実行

自動生成された `GET` は Rust モジュールを読み込む前に Next.js の `connection()` を呼び出します。Rust が Next.js の検知できないところでリクエストや外部の状態を読み取れるためです。そのため Rust の `GET` はビルド時にプリレンダリングされず、リクエストのたびに実行されます。ブラウザーや手前のキャッシュで保持してよい場合は、レスポンスに自分で `Cache-Control` を設定してください。

ラッパーはメソッドだけをエクスポートするため、ルートセグメントの設定（`dynamic`、`revalidate`、`runtime`、`maxDuration`）は Rust ルートに適用されません。Next.js から見ると常に Node.js ランタイムのルートとして動きます。Workers ではアプリの Function 内での実行になります。

### リクエストを読む

- **URL とクエリー。** `request.url()` は完全な URL です。パースには `web_sys::Url` と `UrlSearchParams` が必要ですが、単一ファイル用のマニフェストでは有効になっていません。[パレットの例](#a-complete-example)のように、これらの `web-sys` 機能を有効にした[独自の `Cargo.toml`](#your-own-cargotoml) を追加します。
- **ヘッダー。** `request.headers().get("name")?` は `Option<String>` を返します。
- **ボディーをコピーせずに扱う場合。** リクエストのストリームをそのままレスポンスに渡します。バイト列は一度も Wasm のメモリーに入りません。

  ```rust
  #[wasm_bindgen]
  pub fn post(request: Request, _params: js_sys::Object) -> Result<Response, JsValue> {
      Response::new_with_opt_readable_stream(request.body().as_ref())
  }
  ```

- **テキストやバイト列として扱う場合。** `request.text()?` と `request.array_buffer()?` は Promise を返します。`async fn` の中で `wasm_bindgen_futures::JsFuture` を使って解決を待ちます。

### レスポンスをストリーミングする

`ReadableStream` から作った `Response` を返すと、チャンクがキューに入るたびに送信されます。単一ファイル用のマニフェストでは `ReadableStream`、`TransformStream`、`WritableStream`、`WritableStreamDefaultWriter` が有効です。`UnderlyingSource` からストリームを作るには独自の `Cargo.toml` で `UnderlyingSource` と `ReadableStreamDefaultController` を有効にします。クライアントの切断時に処理を止めるには `request.signal()`（`AbortSignal` 機能）を監視します。

### パニック

:badge[次のリリース]{tone="next"} パニックで失敗するのは、それが起きたリクエストだけです。ヘッダーの送信前なら、例外を投げた Route Handler と同じく `500` を返します。送信後ならレスポンスボディーが途中で切れます。

このターゲットではスタックの巻き戻しが行われません。パニックが起きても値は破棄されず、コードが借用やロックをしていたものはそのまま残ります。そのため、WebAssembly のインスタンスはパニックの後、新しいリクエストを受け付けません。次のリクエストは新しいインスタンスを開始し、Rust のグローバル変数は初期値に戻ります。古いインスタンスで待機していたリクエストは、そこで最後まで処理されます。終了したインスタンスが保持できるメモリーは合計 16 MB までです。超えると古いものからメモリーを解放し、そこでまだ待機しているリクエストも失敗します。

JavaScript の例外が Rust を通り抜けた場合も、パニックと同じ扱いです。`wasm_bindgen::throw_str` や、`catch` を付けずにインポートした関数が投げる例外が該当します。想定内のエラーには `Err` を返してください。この場合も `500` を返しますが、インスタンスはそのまま使われます。

0.8.1 以前では、パニックの後も同じインスタンスを使い続けます。パニック時に確保されたままの `RefCell` やロックがあると、その isolate では以降のリクエストがすべて失敗します。また、`async fn` でパニックが起きると、そのリクエストには応答が返りません。

ログには `RuntimeError: unreachable` と記録されます。メッセージとソースコード上の位置を出力するには、モジュールの開始時にパニックフックを設定します。

```rust
#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = console)]
    fn error(message: &str);
}

#[wasm_bindgen(start)]
fn start() {
    std::panic::set_hook(Box::new(|panic| error(&panic.to_string())));
}
```

### ターゲットで使えない機能

`wasm32-unknown-unknown` には OS がありません。ファイル、スレッド、ソケット、システム時計など `std` が OS を必要とする機能は未対応で、一部は[パニック](#panics)を起こします。プラットフォームの機能には JavaScript 経由でアクセスします。`Date`、`JSON`、`Reflect` には `js_sys`、Fetch API の型とストリームには `web_sys`、`fetch` や `setTimeout` などのグローバルには `#[wasm_bindgen] extern "C"` を使います。`std::env::consts::ARCH` の値は `wasm32` です。プラットフォーム側は [Workers での Rust](https://developers.cloudflare.com/workers/languages/rust/) を参照してください。

## 依存関係

### 単一ファイルのハンドラー

隣に `Cargo.toml` がない `route.rs` は、アダプター内のマニフェストとロックファイル（[`template/`](https://github.com/arkorlab/upwind/blob/main/packages/adapter/src/rust-routes/template/Cargo.toml)）を使って `upwind-rust-route` というクレートとしてビルドされます。使えるのは次のクレートだけです。

| クレート               | バージョン | 備考                                                                                                                                                               |
| ---------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `wasm-bindgen`         | `=0.2.130` |                                                                                                                                                                    |
| `js-sys`               | `=0.3.107` |                                                                                                                                                                    |
| `web-sys`              | `=0.3.107` | 有効な機能は `Headers`、`ReadableStream`、`Request`、`RequestInit`、`Response`、`ResponseInit`、`TransformStream`、`WritableStream`、`WritableStreamDefaultWriter` |
| `wasm-bindgen-futures` | `=0.4.80`  | `async fn` ハンドラーと `JsFuture` 用                                                                                                                              |

このクレートは 2024 エディションで、独立したワークスペースを持ち、`opt-level = "s"`、`lto = true`、`codegen-units = 1` でビルドされます。ほかのものを追加するには独自のマニフェストが必要です。

### 独自の `Cargo.toml`

ほかのクレートや `web-sys` の機能を使うには、`route.rs` の隣に `Cargo.toml` を置きます。これでアダプターはテンプレートに代えて自分のパッケージをビルドします。

```toml title="app/api/palette/Cargo.toml"
[package]
name = "upwind-rust-palette"
version = "0.1.0"
edition = "2024"
publish = false

[lib]
path = "route.rs"
crate-type = ["cdylib"]

[dependencies]
js-sys = "=0.3.107"
wasm-bindgen = "=0.2.130"
web-sys = { version = "=0.3.107", features = [
  "Headers",
  "Request",
  "Response",
  "ResponseInit",
  "Url",
  "UrlSearchParams",
] }

[profile.release]
opt-level = "s"
lto = true
codegen-units = 1
```

- **`[lib]` に `path = "route.rs"` と `crate-type = ["cdylib"]` の指定**が必要です。ない場合、Cargo はそのルートの Wasm を生成せず、`Cargo must build route.rs as a [lib] with crate-type = ["cdylib"]` で失敗します。
- **ロックファイルをコミットしてください。** ビルドでは `--locked` と `--frozen` を使うので、バージョンを自動で解決しません。使うのはパッケージが属するワークスペースのロックファイルです。単独のパッケージなら `Cargo.toml` の隣、Cargo ワークスペースのメンバーならワークスペースのルートに置きます。なければ `commit the Cargo lockfile at <path>` と表示されます。依存関係を変更したら、そのディレクトリーで `cargo generate-lockfile`（または任意の `cargo build`）を実行して結果をコミットしてください。
- **`wasm-bindgen` は CLI と同じバージョン**の `=0.2.130` に固定してください。別バージョンのクレートでビルドしたモジュールを CLI は受け付けません。
- **リリースプロファイルは自分で指定できます。** `--release` でビルドするため、ワークスペースのルートの `[profile.release]` が適用されます。上の値はサイズを抑えるために調整したテンプレートの値です。
- **ビルドスクリプト**は `OUT_DIR` だけに書き込み、読み取るものは `cargo::rerun-if-changed` で宣言してください。理由は[ローカル開発](#local-development)で説明します。

## ビルドの仕組み

ルートごとにプロジェクトディレクトリーから次の処理を行います。そのディレクトリーと上位ディレクトリーにある `.cargo/config.toml`、Cargo のホームの設定が適用されます。

| 手順                                       | コマンド                                                                                                                                     |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| ワークスペースとロックファイルを探す       | `cargo locate-project --workspace --message-format plain --manifest-path <manifest>`                                                         |
| ロックファイルの依存関係をダウンロードする | `cargo fetch --locked --target wasm32-unknown-unknown --manifest-path <manifest>`                                                            |
| オフラインでコンパイルする                 | `cargo build --release --lib --frozen --target wasm32-unknown-unknown --target-dir <cache> --message-format=json --manifest-path <manifest>` |
| バインディングを生成する                   | `wasm-bindgen <file>.wasm --target web --omit-default-module-path --no-typescript --out-dir <dir> --out-name bindings`                       |

次のファイルやディレクトリーが残ります。

| パス                               | 内容                                                                                                                                                                                                                                                                                |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/…/route.upwind-rust.js`       | 生成された Route Handler。先頭の `// Generated by Upwind from route.rs. SHA-256: …` で、アダプター自身が生成し未変更のファイルだと判定します。                                                                                                                                      |
| `.upwind/rust-routes/<key>/`       | ルートごとに、ソースページの SHA-256 を名前にしたディレクトリーができます。ここに内容のハッシュを名前にしたサブディレクトリー内の生成モジュール（`route.mjs`、`bindings.js`、`bindings_bg.wasm`。0.8.1 より後は `instance.mjs` も）と、Cargo のターゲットディレクトリーが入ります。 |
| `.upwind/rust-routes/cargo-build/` | Cargo 1.91 以降で全ルートが共有する中間生成物。それ以前の Cargo は各ルートのターゲットディレクトリーに保存します。                                                                                                                                                                  |

`.arkor/bundle.json` では、ほかの Route Handler と同じようにルートがエントリーポイントになり、`"kind": "app-route"` と `"sourceLanguage": "rust"` が付きます。Wasm はそのルートを含む Function のモジュールです。

**実行する Worker。** `upwind build` はルートを含む Function にリクエストを振り分けるホスト向けにビルドします。JavaScript と Rust が混在するアプリでは、起動時に JavaScript ルートが Rust の Wasm を待ったり、Rust が JavaScript のコードを待ったりせずに済むように、Rust ルートを専用のアプリ Function（`app-2` など）に入れます。独自の JavaScript ルートがなければ、最初の Function に Rust を入れます。プロジェクト設定で `functions.split` を `false` にすると、全ルートを 1 つの Worker にまとめます（[大規模なアプリ](/docs/develop/large-apps)を参照）。アダプターのデフォルト設定で通常の `next build` を実行したバンドルでも、全ルートが一緒になります。

**Webpack。** デフォルトは Turbopack です。Workers で実験的な Webpack ビルドを使うには、ルートのランタイムをデフォルトの Node.js のままにして `next build --webpack` を実行します。ルートのトレースに Wasm が含まれるよう、アダプターはルートごとのキーの下にその Wasm を出力します。

## ローカル開発

Rust ルートは `upwind dev` で動作し、`next.config` にアダプターを指定すれば `next dev` でも動作します。アダプターは `route.rs` に加え、Cargo が読むものを監視します。

- **ルートの追加**は既存の `app/` や `src/app/` ディレクトリーであればサーバーの実行中にも行えます。各ルートはビルドが完了すると利用できます。Pages Router のプロジェクトに _初めて_ `app/` や `src/app/` を作成する場合は、開発サーバーの再起動が必要です。Next.js が App Router のルーティングを開始するのは[起動時](https://github.com/vercel/next.js/blob/v16.5.0/packages/next/src/server/lib/router-utils/setup-dev-bundler.ts#L428-L430)だけだからです。
- **保存すると再ビルドが始まるファイル**は、`route.rs`、ローカルの `Cargo.toml` や `Cargo.lock`、クレートが宣言したモジュール、`include_str!` や `include_bytes!` で取り込むファイル、ビルドスクリプト、`.cargo/config.toml`、ビルドスクリプトが `cargo::rerun-if-changed` で宣言したファイルです。別のルートをコンパイル中でも再ビルドが始まります。
- **ビルドに失敗しても古いコードを配信することはありません。** ルートのハンドラーは Cargo のエラーを投げるものに置き換わり、ターミナルにも `@stayingupwind/adapter: …/route.rs: …` の形で表示されます。修正を保存してビルドが通るまで、そのルートへのリクエストは失敗します。
- **自分の入力を書き換えるビルド**では再試行回数に上限があります。失敗したビルド中に Cargo のソースが変わって 16 回連続で再試行すると、監視処理は一時停止し、次の警告を出します。`Rust sources kept changing during failed builds in <project>. Automatic retries paused. Write build outputs to OUT_DIR, then save an input to retry.` ビルドが止まったら入力ファイルを保存して再試行してください。多くの場合、ビルドスクリプトがソースツリーに書き込んでいることが原因です。`OUT_DIR` に書き込み、外部入力は [`cargo::rerun-if-changed`](https://doc.rust-lang.org/cargo/reference/build-scripts.html#outputs-of-the-build-script) で宣言してください。
- **入力がシンボリックリンクの場合。** 監視対象のリンク先が変わると、`.upwind/rust-routes/<key>/linked-cargo/` 配下に、以前のビルドのキャッシュと並んで新しい Cargo キャッシュが作られます。

:::caution[生成されたエントリーを開いたままの場合]
アダプターが `route.upwind-rust.js` を置き換えたり削除したりすると、以前のファイルは `.upwind/rust-routes/retired/<route directory>/` に残ります。`app/api/hello` のエントリーは `retired/app/api/hello/` に退避時刻を名前にして保存されます。更新時刻順に並べると最新のものがわかります。ファイルシステムの都合でそこにリンクを作れない場合は、ルートの隣に `_upwind-recovery-<uuid>` として残ります。これらのファイルを削除したり `.upwind/` を消去したりする前に、古いエントリーを開いているエディターを閉じ、必要な編集内容を復元してください。
:::

## 制限と注意点

- **Workers 専用です。** Rust ルートは Workers（`cloudflare`）ターゲット向けにビルド、テストされています。
- **静的エクスポートには対応しません。** `output: 'export'` は Function を書き出さず、Rust ルートの実行には Function が必要です。
- **Function の上限は非圧縮で 64 MiB** で、Wasm も含みます。超えるとビルドが失敗します。大きなクレートでは `opt-level = "s"`（または `"z"`）と `lto = true` を維持してください。
- **各 isolate は Wasm を一度だけ初期化します。** その isolate でルートが最初にリクエストされたときに初期化し、以降はインスタンスを再利用します。Rust のグローバル変数（`static`、`OnceCell`）はその isolate の存続中は保持され、ほかの isolate とは共有されません。:badge[次のリリース]{tone="next"} [パニック](#panics)の後は、次のリクエストが新しいインスタンスを開始し、グローバル変数も新しくなります。
- **`/404` と `/500`。** これらのパスに Rust ルートがあれば、そのルートが URL を処理します。どの Function でもエラーの描画には引き続き Next.js 組み込みのステータスページを使います。
- **プラットフォームの制限**（CPU 時間、メモリー、サブリクエスト）は、ほかの Worker と同じく Cloudflare の規定に従います。

## トラブルシューティング

| メッセージ                                                                                                                            | 原因と対処                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Cargo must build route.rs as a [lib] with crate-type = ["cdylib"]`                                                                   | `Cargo.toml` で `route.rs` を `cdylib` ライブラリーとしてビルドしていません。[上記](#your-own-cargotoml)の `[lib]` セクションを追加してください。       |
| `commit the Cargo lockfile at <path>`                                                                                                 | ワークスペースのルートに `Cargo.lock` がありません。そこで `cargo generate-lockfile` を実行して生成し、コミットしてください。                           |
| Cargo がロックファイルの更新を求める                                                                                                  | 依存関係を変更した後、ロックファイルが更新されていません。ビルドには `--locked` を使うため、手元で更新してコミットしてください。                        |
| `export a handler such as #[wasm_bindgen] pub fn get`                                                                                 | メソッド関数がエクスポートされていません。`pub` と `#[wasm_bindgen]` を付けてください。                                                                 |
| `export only one handler for <METHOD>`                                                                                                | `get` と `GET` のように同じメソッドが 2 つエクスポートされています。片方だけを残してください。                                                          |
| `… route.rs conflicts with <file>`                                                                                                    | 同じディレクトリーに別の `route.*`、`page.*`、`route.go` があります。どちらかを移動してください。                                                       |
| `remove rs from pageExtensions …`                                                                                                     | `next.config` の `pageExtensions` に `rs` があります。削除してください。                                                                                |
| `… is reserved for Rust routes and is not an unmodified generated entry`                                                              | `route.upwind-rust.js` が編集されたか、アダプターの生成したファイルではありません。削除し、アダプターに再生成させてください。                           |
| `cargo` または `wasm-bindgen` が見つからない（`ENOENT`）                                                                              | Next.js を実行するプロセスの `PATH` にツールがありません。インストールするか、そのシェルや CI ジョブの `PATH` を修正してください。                      |
| wasm-bindgen がスキーマやバージョンの不一致を報告する                                                                                 | CLI と `wasm-bindgen` クレートのバージョンが異なります。CLI 0.2.130 をインストールし、クレートを `=0.2.130` に固定してください。                        |
| `Cargo input links kept changing during compilation`                                                                                  | Cargo の入力にあるシンボリックリンクのリンク先がビルド中に変わり続けました。書き換える処理を止めて再ビルドしてください。                                |
| `Rust sources kept changing during failed builds …`                                                                                   | 失敗したビルドが自身の入力に書き込んでいます。[ローカル開発](#local-development)を参照してください。                                                    |
| ログに `RuntimeError: unreachable` があり、`500` が返る                                                                               | ハンドラーでパニックが起きました。メッセージの出力方法は[パニック](#panics)を参照してください。                                                         |
| `The WebAssembly instance this request was waiting in ended when another request panicked in it, …` :badge[次のリリース]{tone="next"} | 長く待機していたリクエストがある間に、ほかのリクエストで何度もパニックが起きました。ログでその前に記録されている[パニック](#panics)を修正してください。 |
| URL が `404` を返す                                                                                                                   | Rust 対応のアダプターを使っていない、ファイルがプライベートフォルダーにある、ファイル名が `route.rs` でない、のいずれかです。                           |

## 完全なサンプル

[パレットのサンプル](https://github.com/arkorlab/upwind/tree/main/examples/next-rust)は 16 進数の色指定を Rust でパースし、5 色の見本を SVG として返します。`Url` と `UrlSearchParams` を使うために独自の `Cargo.toml`（[上記](#your-own-cargotoml)のもの）を用意しています。色の指定がないか不正な場合は `400` を返し、コンパイルしたコードから `X-Rust-Arch` を設定します。次はハンドラーから単体テストと SVG の説明を省いたものです。

```rust title="app/api/palette/route.rs"
use std::{fmt, str::FromStr};

use js_sys::Object;
use wasm_bindgen::prelude::*;
use web_sys::{Request, Response, ResponseInit, Url};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Rgb([u8; 3]);

#[derive(Debug, PartialEq, Eq)]
enum ColorError {
    Missing,
    WrongLength,
    InvalidDigit,
}

impl fmt::Display for ColorError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Missing => "The color query parameter is required.",
            Self::WrongLength => "A color needs three or six hexadecimal digits.",
            Self::InvalidDigit => "Use hexadecimal digits 0-9, A-F or a-f.",
        })
    }
}

impl FromStr for Rgb {
    type Err = ColorError;

    fn from_str(input: &str) -> Result<Self, Self::Err> {
        fn nibble(byte: u8) -> Result<u8, ColorError> {
            match byte {
                b'0'..=b'9' => Ok(byte - b'0'),
                b'A'..=b'F' => Ok(byte - b'A' + 10),
                b'a'..=b'f' => Ok(byte - b'a' + 10),
                _ => Err(ColorError::InvalidDigit),
            }
        }

        let digits = input.strip_prefix('#').unwrap_or(input).as_bytes();
        match *digits {
            [r, g, b] => Ok(Self([nibble(r)? * 17, nibble(g)? * 17, nibble(b)? * 17])),
            [r1, r2, g1, g2, b1, b2] => {
                let channel = |hi, lo| Ok(nibble(hi)? * 16 + nibble(lo)?);
                Ok(Self([channel(r1, r2)?, channel(g1, g2)?, channel(b1, b2)?]))
            }
            _ => Err(ColorError::WrongLength),
        }
    }
}

impl fmt::Display for Rgb {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let [r, g, b] = self.0;
        write!(f, "#{r:02X}{g:02X}{b:02X}")
    }
}

impl Rgb {
    fn blend(self, toward: u8, quarters: u16) -> Self {
        Self(self.0.map(|channel| {
            let total = u16::from(channel) * (4 - quarters) + u16::from(toward) * quarters;
            ((total + 2) / 4) as u8
        }))
    }

    fn palette(self) -> [Self; 5] {
        [self.blend(0, 2), self.blend(0, 1), self, self.blend(255, 1), self.blend(255, 2)]
    }
}

fn render_svg(base: Rgb) -> String {
    let swatches: String = base
        .palette()
        .into_iter()
        .enumerate()
        .map(|(index, color)| {
            let x = index * 150;
            let middle = x + 75;
            format!(
                "<rect x=\"{x}\" width=\"150\" height=\"212\" fill=\"{color}\"/>\n<text x=\"{middle}\" y=\"242\">{color}</text>\n"
            )
        })
        .collect();
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="750" height="260" viewBox="0 0 750 260" role="img">
<title>Palette for {base}</title>
<rect width="750" height="260" fill="white"/>
<g fill="#202020" font-family="monospace" font-size="24" text-anchor="middle">
{swatches}</g>
</svg>"##
    )
}

#[wasm_bindgen]
pub fn get(request: Request, _params: Object) -> Result<Response, JsValue> {
    let input = Url::new(&request.url())?.search_params().get("color");
    let color = input.as_deref().ok_or(ColorError::Missing).and_then(Rgb::from_str);
    let (status, content_type, cache, body) = match color {
        Ok(base) => (200, "image/svg+xml; charset=utf-8", "public, max-age=3600", render_svg(base)),
        Err(error) => (400, "text/plain; charset=utf-8", "no-store", error.to_string()),
    };
    let init = ResponseInit::new();
    init.set_status(status);
    let response = Response::new_with_opt_str_and_init(Some(&body), &init)?;
    let headers = response.headers();
    headers.set("Content-Type", content_type)?;
    headers.set("Cache-Control", cache)?;
    headers.set("X-Rust-Arch", std::env::consts::ARCH)?;
    Ok(response)
}
```

```console
$ curl --get --data-urlencode 'color=#f76a41' --dump-header - --output palette.svg http://localhost:3000/api/palette
HTTP/1.1 200 OK
content-type: image/svg+xml; charset=utf-8
cache-control: public, max-age=3600
x-rust-arch: wasm32
```

`route.rs` に書いた通常の `#[cfg(test)]` の単体テストは、`cargo test --manifest-path app/api/palette/Cargo.toml` でホスト上で実行できます。Wasm ビルドではライブラリーだけをコンパイルするため、テストは含まれません。

## 関連ページ

::::cards
:::card{title="Go の Route Handler" href="/docs/develop/go"}
同じ仕組みを Go で使います。`route.go` を `js/wasm` 向けにコンパイルし、専用の Worker で実行します。
:::

:::card{title="ランタイム" href="/docs/develop/runtimes"}
ルートの種類ごとに、Node.js ランタイム、エッジランタイム、WebAssembly のどこで動くかを説明します。
:::

:::card{title="大規模なアプリ" href="/docs/develop/large-apps"}
複数の Function にルートを振り分ける仕組みと `functions.split` の設定を説明します。
:::

:::card{title="ビルド出力" href="/docs/concepts/build-output"}
`sourceLanguage` を含め、各エントリーポイントについて `.arkor/bundle.json` に記録される内容を説明します。
:::
::::
