---
title: npm パッケージ
description: npm パッケージは、インストールしたまま Upwind で動きます。PDF や Office のファイルを扱うライブラリーから AI の SDK まで、Cloudflare Workers で動くことを確認したパッケージと、`bcrypt` や `better-sqlite3` のようなネイティブアドオンの代わりに使うもの、ビルドが知らせることを説明します。
---

パッケージをインストールし、サーバーのコードからインポートして、デプロイするだけです。Upwind はパッケージを Cloudflare Workers 向けにバンドルします。Node.js の組み込みモジュールと、コードに含まれる WebAssembly が使えます。:badge[次のリリース]{tone="next"} パッケージのインストール先のディレクトリーとコードの隣にあるファイルにもアクセスできます。そのための設定はいりません。`next start` 向けに書いたコードも、そのまま使えます。

このページには、Workers で動くことを確認したパッケージをまとめています。Workers では動かない一部のパッケージの代わりに使うものと、ビルドが知らせることも説明します。

## 始める前に

- `upwind build` でビルドできるプロジェクトを用意してください。
- このページにないパッケージは、ビルドしてから [`upwind preview`](/docs/deploy/preview) でそのルートを開くと確かめられます。`upwind preview` は、手元のマシンの Workers ランタイムでビルドを動かします。

:::prompt{title="アプリが使う npm パッケージを確認する" description="Upwind のプロジェクトで、コーディングエージェントに貼り付けてください。アプリをビルドし、ビルドがパッケージごとに知らせることを読み、Workers ランタイムでルートを試して、変更が必要なものを報告します。"}
この Next.js アプリがサーバーで使う npm パッケージが Upwind で動くかを確かめ、変更が必要なものを報告してください。

1. このプロジェクトがすでに使っているパッケージマネージャーで、`build` スクリプトを実行してください。失敗した場合は、パッケージ名を示す行をすべて書き写してください。その横にあるルートと、代わりに使うものも含めてください。
2. 成功した場合は、ビルドが `@stayingupwind/adapter: Workers cannot run these parts` に続けて表示した一覧があれば書き写してください。`.arkor/dependencies.json` の `app.warnings` があれば、各項目の `package`、`what`、`at` も書き写してください。それぞれについて、このアプリ自身のコードがパッケージのその部分を使うかどうかを答えてください。
3. サーバーのコード（`app/`、`pages/api/`、`proxy.ts` または `middleware.ts`、`instrumentation.ts`、`lib/` と、それらがインポートするもの）から、https://upwind.surf/ja/docs/develop/npm-packages の「ネイティブアドオン」と「文字列から作るコード」の表にあるパッケージを探してください。
4. `upwind preview --port 4320` をバックグラウンドで起動してください。手順 2 と 3 のパッケージをインポートしている Route Handler のうち、`GET` があるものにリクエストを送り、500 を返したものと、プレビューの出力に表示されたエラーを控えてください。最後にプレビューを止めてください。
5. 失敗したパッケージごとに、手順 3 のページが示す代わりのものと、変更するファイルを提案してください。

コード、依存関係、設定は変更しないでください。報告だけを行ってください。
:::

## そのまま動くパッケージ

次のパッケージは、2026 年 12 月時点の最新リリースを Workers ランタイムの Route Handler で実行し、`next start` と同じ結果になることを確認したものです。

| 用途                     | Upwind 0.10.0                                                                                                                                                                                                                                                                                                | :badge[次のリリース]{tone="next"} でも確認 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| PDF の読み取り           | `unpdf`、`pdf2json`、`pdfreader`                                                                                                                                                                                                                                                                             | `pdf-parse`、`pdfjs-dist`                  |
| PDF の作成               | `pdf-lib`、`jspdf`                                                                                                                                                                                                                                                                                           | `@react-pdf/renderer`、`pdfkit`            |
| Office のファイル        | `docx`、`mammoth`、`docxtemplater`、`exceljs`、`xlsx`、`pptxgenjs`、`csv-parse`、`papaparse`                                                                                                                                                                                                                 |                                            |
| メール                   | `resend`、`@sendgrid/mail`、`@react-email/render`、`mjml`、`juice`、`nodemailer` 9 以降                                                                                                                                                                                                                      |                                            |
| AI                       | `ai`、`openai`、`@anthropic-ai/sdk`、`@langchain/openai`、`gpt-tokenizer`、`js-tiktoken`                                                                                                                                                                                                                     | `tiktoken`                                 |
| 外部サービス             | `stripe`、`@aws-sdk/client-s3`、`@supabase/supabase-js`、`firebase-admin/auth`、`octokit`、`@slack/web-api`、`@notionhq/client`、`algoliasearch`、`inngest`、`twilio`、`google-auth-library`、`@google-cloud/storage`、`@elastic/elasticsearch`、`@vercel/blob`、`@qdrant/js-client-rest`、`@discordjs/rest` |                                            |
| ボットとリアルタイム通知 | `grammy`、`telegraf`、`pusher`                                                                                                                                                                                                                                                                               |                                            |
| HTTP                     | `got`、`ky`、`form-data`、`axios`、`node-fetch`、`superagent`、`undici`、`eventsource`、`ws`（クライアントとして）                                                                                                                                                                                           |                                            |
| SSH と SFTP              |                                                                                                                                                                                                                                                                                                              | `ssh2`、`ssh2-sftp-client`、`node-ssh`     |
| サインインとパスワード   | `better-auth`、`jose`、`jsonwebtoken`、`iron-session`、`bcryptjs`、`otplib`、`@simplewebauthn/server`、`crypto-js`、`hash-wasm`                                                                                                                                                                              |                                            |
| HTML                     | `cheerio`、`linkedom`、`sanitize-html`、`turndown`、`@mozilla/readability`                                                                                                                                                                                                                                   | `jsdom`、`isomorphic-dompurify`            |
| Markdown とコード        | `marked`、`markdown-it`、`unified`（`remark-parse`、`remark-gfm`、`remark-rehype`、`rehype-stringify`）、`gray-matter`、`highlight.js`、`prismjs`、`katex`、`shiki`                                                                                                                                          | `prettier`、`@babel/core`                  |
| XML、YAML、テンプレート  | `fast-xml-parser`、`xml2js`、`js-yaml`、`mustache`、`liquidjs`                                                                                                                                                                                                                                               |                                            |
| データの検証             | `zod`、`yup`、`joi`、`@cfworker/json-schema`                                                                                                                                                                                                                                                                 |                                            |
| API                      | `hono`、`@trpc/server`、`graphql-yoga`、`@apollo/server`                                                                                                                                                                                                                                                     |                                            |
| 画像                     | `jimp`、`qrcode`、`svgo`、`image-size`、`file-type`、`blurhash`、`echarts`（SVG 出力）                                                                                                                                                                                                                       |                                            |
| 圧縮とアップロード       | `archiver`、`jszip`、`adm-zip`、`fflate`、`busboy`、`formidable`                                                                                                                                                                                                                                             | `unzipper`                                 |
| 言語                     | `compromise`、`franc`、`i18next`、`libphonenumber-js`、`natural`                                                                                                                                                                                                                                             | `kuromoji`                                 |
| 日付                     | `dayjs`、`luxon`、`date-fns-tz`、`moment-timezone`、`rrule`、`ical-generator`                                                                                                                                                                                                                                |                                            |
| SQL                      | `kysely`、`drizzle-orm`                                                                                                                                                                                                                                                                                      | `knex`                                     |
| ジョブの同時実行数       | `p-limit`                                                                                                                                                                                                                                                                                                    | `p-queue`、`bottleneck`                    |
| ログ                     | `pino`、`pino-pretty`、`winston`、`consola`                                                                                                                                                                                                                                                                  |                                            |
| ブロックチェーン         | `ethers`、`viem`、`@solana/web3.js`                                                                                                                                                                                                                                                                          |                                            |

データベースのドライバーと ORM は、[PostgreSQL、MySQL、MongoDB、Redis](/docs/storage/external-databases) のページにまとめています。`ssh2` を使うときの注意点は、[SSH 接続](/docs/develop/runtimes#ssh-connections-with-ssh2)をご覧ください。

### `next.config` に名前を書くパッケージ

このうち `tiktoken`、`knex`、`pdf-parse`、`pdfjs-dist`、`@babel/core` の 5 つは、Workers で動かすかどうかにかかわらず、Next.js アプリの `next.config` に名前を書く必要があります。パッケージをインストールしたときの形のまま読み込むよう、Next.js に伝える設定です。この設定がないと、`next build` が止まるか、`next start` でルートが失敗します。

```ts title="next.config.ts"
import type { NextConfig } from 'next';

const config: NextConfig = {
  serverExternalPackages: ['pdf-parse', 'tiktoken'],
};

export default config;
```

:badge[次のリリース]{tone="next"} この設定があれば、Workers でも動きます。`ssh2` は、Workers 向けのビルドが自動で追加します。`next dev` と Node.js 向けのビルドで使う場合は、`ssh2` も書いてください。

## パッケージが読むファイル :badge[次のリリース]{tone="next"}

パッケージには、動作中に自分のファイルを読むものがあります。jsdom はスタイルシートを、tiktoken はトークンを数えるための WebAssembly を読みます。ビルドはこうしたファイルを、パッケージを使う Function に入れ、パッケージが探す場所に置きます。

ファイルの場所をコードからパッケージに渡す場合は、そのファイルを Next.js にも伝えてください。たとえば kuromoji には、辞書のディレクトリーを渡します。

```ts title="app/api/words/route.ts"
import path from 'node:path';

import kuromoji from 'kuromoji';

const dicPath = path.join(process.cwd(), 'node_modules/kuromoji/dict');

export async function GET(request: Request) {
  const text = new URL(request.url).searchParams.get('text') ?? '';
  const tokenizer = await new Promise<kuromoji.Tokenizer<kuromoji.IpadicFeatures>>(
    (resolve, reject) => {
      kuromoji.builder({ dicPath }).build((error, built) => {
        if (error) reject(error);
        else resolve(built);
      });
    },
  );
  return Response.json(tokenizer.tokenize(text).map((token) => token.surface_form));
}
```

```ts title="next.config.ts"
const config: NextConfig = {
  outputFileTracingIncludes: {
    '/api/words': ['./node_modules/kuromoji/dict/**'],
  },
};
```

1 つの Function に入るのは、コードとファイルを合わせて 64 MiB までです。パッケージのファイルが入りきらない場合、ビルドは[アプリを分割](/docs/develop/large-apps)して場所を空けます。それでも入らないファイルは入れずに、どのパッケージのものかを知らせます。

## ジョブのキュー :badge[次のリリース]{tone="next"}

`p-queue` と Bottleneck は、ジョブを数件ずつ実行するライブラリーです。同時に受け付ける数が決まっている API の呼び出しなどに使います。キューは Node.js と同じように、モジュールスコープに置いたままで動きます。Upwind がリクエストごとに専用のキューを用意するため、ほかの訪問者のジョブを待つことはなく、コードがキューに残したジョブも、応答のあとに実行されます。Workers が応答後の処理に認める時間は 30 秒です。`octokit`、`@hubspot/api-client`、`@slack/web-api`、LangChain も、こうしたキューを通してリクエストを送ります。

設定した上限は、1 つのリクエストの中で守られます。Workers はアプリを多数のインスタンスで動かすため、すべての訪問者で 1 つの上限を共有するには、その外で数える必要があります。Bottleneck なら Redis で数えられます。

```ts title="lib/reports.ts"
import Bottleneck from 'bottleneck';
import Redis from 'ioredis';

const limiter = new Bottleneck({
  id: 'reports',
  maxConcurrent: 2,
  datastore: 'ioredis',
  Redis,
  clientOptions: process.env.REDIS_URL,
});

export function fetchReport(url: string) {
  return limiter.schedule({ expiration: 10_000 }, () => fetch(url));
}
```

`expiration` は、途中で打ち切られたジョブの枠を空けるための制限時間です。

## ネイティブアドオン

Workers は `.node` ファイルを読み込めません。アドオンなしでは何もできないパッケージは、Workers で動くルートでは別のものに置き換えます。次の表の代わりは、どれも Workers で動かして確かめました。

| パッケージ                                             | Workers で使うもの                                                                                                                                                    |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bcrypt`                                               | `npm install bcrypt@npm:bcryptjs` で、bcryptjs を同じ名前でインストールします。コードはそのままで、データベースにあるハッシュもこれまでどおり照合できます。           |
| `@node-rs/bcrypt`                                      | `bcryptjs` の `hash()` と `compare()`。ハッシュの形式は同じです。                                                                                                     |
| `argon2`、`@node-rs/argon2`                            | `hash-wasm` の `argon2id()` と `argon2Verify()`。[ハッシュの形式は同じです](#argon2-hashes)。                                                                         |
| `better-sqlite3`、`sqlite3`                            | [D1](/docs/storage/database)。Upwind のすべてのアプリで使える、Cloudflare の SQLite です。                                                                            |
| `libsql`                                               | `@libsql/client/web`。Turso や自分のサーバーにあるデータベースに接続します。:badge[次のリリース]{tone="next"} `@libsql/client` も使えます。                           |
| `sharp`                                                | [`next/image`](/docs/concepts/requests#_nextimage)。`deploy.images` を `true` にすると、Cloudflare が画像の大きさを変えます。                                         |
| `canvas`、`@napi-rs/canvas`                            | [`next/og`](https://nextjs.org/docs/app/api-reference/functions/image-response)。JSX から画像を描きます。                                                             |
| `@resvg/resvg-js`                                      | :badge[次のリリース]{tone="next"} `@resvg/resvg-wasm`。同じ画像を描きます。                                                                                           |
| ネイティブのファイルを読み込む Prisma 6 のクライアント | :badge[次のリリース]{tone="next"} スキーマに書く `engineType = "client"` と、ドライバーアダプター。[Prisma](/docs/storage/external-databases#prisma) をご覧ください。 |

**ビルド時に作るページは Node.js で動きます。** ページを作るのはビルドするマシンで、Workers はその結果を配信します。静的なページで画像の大きさを `sharp` で調べるブログも、そのままデプロイできます。:badge[次のリリース]{tone="next"} ビルド時に作るページでは、どのネイティブアドオンも使えます。

リクエストごとに動くルートでアドオンを使い続けるには、`upwind build --target=node` で [Node.js 向けにビルド](/docs/deploy/node)してください。

### argon2 のハッシュ

`hash-wasm` は、`argon2` と `@node-rs/argon2` が作ったハッシュを照合できます。`hash-wasm` が作ったハッシュも、その 2 つで照合できます。

```ts title="lib/password.ts"
import { randomBytes } from 'node:crypto';

import { argon2id, argon2Verify } from 'hash-wasm';

export async function hashPassword(password: string) {
  return argon2id({
    password,
    salt: randomBytes(16),
    parallelism: 4,
    iterations: 3,
    memorySize: 65536,
    hashLength: 32,
    outputType: 'encoded',
  });
}

export async function checkPassword(hash: string, password: string) {
  return argon2Verify({ password, hash });
}
```

## 文字列から作るコード

Workers が実行するのはデプロイしたコードだけで、リクエストの処理中に文字列から作ったコードは実行しません。`new Function()` と `eval()` は、`EvalError: Code generation from strings disallowed for this context` を投げます。この方法でスキーマやテンプレートを関数に変えるパッケージは、Workers で動く別の形で使います。

| パッケージ               | Workers で使うもの                                                                                                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ajv`                    | [スタンドアロンコード](https://ajv.js.org/standalone.html)。ビルドの前に、ajv がスキーマから書き出すコードです。実行時に初めてわかるスキーマには、`@cfworker/json-schema` を使います。 |
| `handlebars`             | [プリコンパイルしたテンプレート](https://handlebarsjs.com/installation/precompilation.html)と `handlebars/runtime`。                                                                   |
| `ejs`、`pug`、`nunjucks` | `liquidjs` か `mustache`。                                                                                                                                                             |
| `next-mdx-remote`        | ビルド時に作るページ。`generateStaticParams` でページを列挙し、`dynamicParams = false` を指定します。                                                                                  |
| `lodash`                 | `_.template` 以外はすべて動きます。                                                                                                                                                    |

## ビルドが知らせること :badge[次のリリース]{tone="next"}

0.10.0 のメッセージは、[ビルド時の検査](/docs/develop/runtimes#the-build-time-audits)をご覧ください。

### ビルドが止まる場合

ネイティブアドオンなしでは動かないルートがあると、デプロイの前にビルドが止まります。メッセージで、パッケージ名、ルート、代わりに使うものを示します。

```text nocopy
@stayingupwind/adapter: the app Function loads native Node.js addons, which Workers cannot run:
  - bcrypt (/api/login): `npm install bcrypt@npm:bcryptjs` puts bcryptjs in its place, with the same functions and hashes
A Node.js server runs them: `upwind build --target=node` builds for one.
```

### ビルドを続ける場合

Workers にないものを一部の機能だけが使い、ほかは問題なく動くパッケージが多くあります。たとえば jsdom は、ページのスクリプトを実行するために `node:vm` を使います。knex は、マイグレーションのファイルを名前で読み込みます。ビルドはそのまま続き、パッケージごとにその部分を知らせます。

```text nocopy
@stayingupwind/adapter: Workers cannot run these parts of the packages this application uses. A route that needs one fails there, and nothing else does:
  - sharp: its native addon (/api/thumbnail). `next/image` resizes pictures without it
  - jsdom: node:vm
  - knex: modules loaded by a name worked out at run time
.arkor/dependencies.json says where each one is, under `warnings`.
```

コードがその部分を使わないなら、対応は不要です。`.arkor/dependencies.json` には、それぞれのファイルと行が載っています。`upwind preview` なら、そのルートを実際に動かして確かめられます。

## 関連ページ

::::cards
:::card{title="ランタイムと互換性" href="/docs/develop/runtimes"}
Function で使えるものと、ビルドの最後に行う検査。
:::

:::card{title="PostgreSQL、MySQL、MongoDB、Redis" href="/docs/storage/external-databases"}
使えるドライバーと ORM、それぞれの接続方法。
:::

:::card{title="プレビュー" href="/docs/deploy/preview"}
デプロイの前に、ビルドを Workers ランタイムで動かす方法。
:::

:::card{title="Node.js にデプロイする" href="/docs/deploy/node"}
ネイティブアドオンを使える、通常の Node.js サーバー。
:::
::::
