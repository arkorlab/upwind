# Rust Route Handler で作る配色パレット

[English](README.md)

`#f76a41` のような色を入力すると、[Rust Route Handler](app/api/palette/route.rs) が HEX 値を `Rgb` 型として読み取り、暗い色と明るい色を 2 色ずつ作ります。中央に元の色を置き、5 色の HEX 値を記した SVG を返します。画面に表示された SVG はそのまま保存できます。レスポンスヘッダーの `X-Rust-Arch` は Rust コードのコンパイル先を示します。

[英語と日本語のページ](app)はビルド時に生成します。トップでは [Next.js Proxy](proxy.ts) が保存済みの言語設定かブラウザーの言語を読み取ります。生成した色は URL に残るので、パレットを共有したり、色を保ったまま言語を切り替えたりできます。最初の配色見本は HTML に含まれます。色を送信したときと、色を指定したリンクを開いたときに、ブラウザーが Rust に SVG をリクエストします。

## ローカルで動かす

Node.js 24 以降、pnpm 12.18.0、rustup を用意してください。upwind をチェックアウトしたディレクトリでアダプターをビルドし、サンプルを起動します。

```sh
rustup toolchain install 1.100.1 --profile minimal --target wasm32-unknown-unknown
rustup override set 1.100.1 --path examples/next-rust
cargo +1.100.1 install --locked --version 0.2.130 wasm-bindgen-cli
pnpm install --frozen-lockfile
pnpm --filter @stayingupwind/adapter build
cd examples/next-rust
pnpm install --frozen-lockfile
pnpm dev
```

[localhost:3000](http://localhost:3000) を開きます。次のコマンドでは画像を直接取得できます。

```sh
curl --get --data-urlencode 'color=#f76a41' --dump-header - \
  --output palette.svg http://localhost:3000/api/palette
```

API は先頭の `#` を省略でき、大文字・小文字いずれの 3 桁・6 桁の HEX 値も受け付けます。値が未指定または不正なら HTTP 400 を返します。`X-Rust-Arch: wasm32` でコンパイル先を確認できます。サンプルのディレクトリで `pnpm test` を実行すると、色の解析、配色計算、言語の振り分けを検証できます。`pnpm build` に続けて `node tests/worker.mjs` を実行すると、ビルドした成果物をローカルの workerd で確認できます。

## Arkor へのデプロイ

`arkorlab/upwind` をインポートし、Next.js プリセットと `main` ブランチを選び、ルートディレクトリを `examples/next-rust` に設定します。サンプル専用の pnpm ロックファイルがあり、Arkor が Rust ツールチェーンとアダプターを提供します。[Git デプロイガイド](https://www.arkor.dev/docs/deployments/git)

Workers 上の Rust Route Handler を応援していただける方は、[GitHub で upwind にスター](https://github.com/arkorlab/upwind)をお願いします。
