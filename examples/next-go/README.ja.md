# Go と Next.js でアイコンを生成する

[English](README.md)

`東京` などの文字を入力すると、その文字から決まる左右対称のアイコンを生成します。
[Go Route Handler](app/api/identicon/route.go) が Go の標準ライブラリで入力をハッシュ化し、
PNG を描きます。画面に表示する Go のバージョンと実行対象は、その画像のレスポンスヘッダーから取得します。

## ローカルで試す

Node.js 24 以降、pnpm 12.18.0、Go 1.24 以降を用意し、このディレクトリで実行します。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

[localhost:3000](http://localhost:3000) を開きます。英語のページは `/`、日本語は `/ja` です。
`/` では、手動で選んだ言語を優先し、初回はブラウザーの言語設定を使います。
どちらのページもビルド時に生成し、文字を送信したときに Go が画像を描きます。

API は `curl` からも試せます。

```sh
curl --get --data-urlencode 'seed=東京' \
  --dump-header - --output icon.png http://localhost:3000/api/identicon
```

`X-Go-Version` は Go のバージョン、`X-Go-Target` は OS とアーキテクチャーです。
ローカル開発では手元のコンパイル対象が、Arkor 上では `js/wasm` が返ります。
入力の長さは前後の空白を除いて 1〜64 Unicode コードポイントです。空入力や上限を超えた入力には
HTTP 400 を返します。本番ビルドは `pnpm build` のあとに `pnpm start` で試せます。
`pnpm test` で Go ハンドラーと言語ルーティングのテストを実行できます。

## Arkor にデプロイする

Arkor で `arkorlab/upwind` をインポートし、ブランチに `main`、**Root directory** に
`examples/next-go` を指定します。Next.js のプリセットとサンプルのロックファイルを使用します。
ビルド時に Arkor が upwind アダプターを適用します。アプリは Turbopack と Next.js の
実験的な Go Route Handler を使用します。[Arkor の Git デプロイガイド](https://www.arkor.dev/ja/docs/deployments/git)

このサンプルを動かすオープンソースのアダプターを応援していただける方は、
[GitHub で upwind にスターをお願いします](https://github.com/arkorlab/upwind)。
