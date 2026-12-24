---
title: ルートゲート
description: ルートにゲートを設定します。ゲートは、プリレンダリング済みページを含む対象ルートの全リクエストについて、エッジが配信前に問い合わせるサービスです。
---

ルートゲートは、訪問者にルートへのアクセスを許可するかをリクエストごとに決めるサービスです。ビルド時にルートとゲートを指定すると、エッジはそのルートに来るすべてのリクエスト（ドキュメント、ルーターペイロード、プリフェッチ、`HEAD`、Server Action の `POST`）について、配信前にゲートに問い合わせます。プリレンダリング済みやキャッシュ済みのページも同様です。ゲートが「pass」を返すと、ゲートがないときと同じように配信します。それ以外の応答（ログイン画面へのリダイレクト、`403`、ゲート独自のページなど）はそのまま訪問者に返します。このページは、プリレンダリングを維持しながら Next.js アプリの一部にログイン制限、課金制限、許可リストを導入したい方と、ゲートをバインドするホスト向けです。

:::caution[`upwind` CLI ではまだデプロイできません]
ゲート付きビルドにはゲートをバインドするホストが必要です。`upwind deploy` は「the build declares route gates, which `upwind deploy` does not bind yet; deploy it with a host that binds those gates」と表示して拒否し、`upwind rollback` でもゲート付きビルドには戻せません。`upwind preview` はゲートをバインドしないため、ゲート付きの全ルートが `503` を返します。手元で配信するにはリポジトリーのローカル環境を使います。[ローカルで試す](#try-it-locally)をご覧ください。
:::

## ゲートを使う場面

ルートのコンテンツをプリレンダリングしたり、エッジでキャッシュしたり、ストレージから配信したりしながら、**その場で訪問者ごとに**アクセス可否を決めたいときに使います。

- プリレンダリング済みページの**ログイン制限**。`/dashboard/[team]` を静的なままにして、ゲートがセッション Cookie を確認します。
- **課金制限や閲覧権限の確認**。記事は一度だけプリレンダリングし、誰が読めるかはゲートが決めます。
- **許可リスト**。スタッフ専用ページ、一部のアカウント限定のベータ版、コンテンツのライセンスで許可された地域への限定配信などです。

エッジは保存済みのデータを配信する前にゲートに問い合わせるので、許可されない訪問者にそのルートの内容が届くことはありません。また、ある訪問者に許可した内容を別の人向けに保存することもありません。ゲート付きルートのレスポンスはすべてプライベートになります。

ゲートを使っても、ルート内のコードによるチェックは必要です。通過後の Function の処理は引き続きアプリの責任です。Server Action でも呼び出し元を確認してください。

## 始める前に

- **Workers ターゲットを使います。** `node` ターゲットはゲートを宣言したビルドを拒否し、`native Node deployments do not provide host cron jobs, route gates, Cloudflare storage bindings, or edge CSP nonces` と表示します。
- **Proxy（ミドルウェア）と `i18n` は併用できません。** `proxy.ts`、`middleware.ts`、[Go Proxy](/docs/develop/go-proxy)、`i18n` のいずれかを含むビルドではゲートを宣言できません（[後述](#what-the-build-refuses)）。
- ゲート名ごとに**ゲートサービス**が必要です。通常はホストがエッジにバインドする Worker です。
- デプロイ先には**ゲートをバインドするホスト**が必要です。用意するまでは、ローカル環境で手元のマシンからゲート付きビルドを配信できます。

:::prompt{title="ルートゲートを宣言する" description="Upwind を使っている Next.js アプリのルートでコーディングエージェントに貼り付けてください。"}
Upwind でビルドするこの Next.js アプリにルートゲートを宣言してください。

1. 前提条件を確認し、不足があれば止めて報告してください。アプリのビルドに使うアダプター（`node_modules/@stayingupwind/adapter/`、または `next.config` の `adapterPath` か `NEXT_ADAPTER_PATH` が指す Upwind のチェックアウト）に `src/gates.ts` があること（なければルートゲート非対応です）。プロジェクトルートと `src/` のどちらにも `proxy.ts`、`proxy.js`、`middleware.ts`、`middleware.js`、`proxy.go` がないこと。`next.config` に `i18n` の設定がないこと。
2. プロジェクトのビルドスクリプトで一度ビルドし、`.arkor/bundle.json` の `entrypoints` 配列の全エントリーの `pathname` を列挙してください。ゲートを宣言できるのはこれらの名前だけです。
3. まだ指定していなければ、どのルートにどの名前のゲートを設定するか私に聞いてください。ゲート名は英小文字で始まり、以降は英小文字、数字、ハイフンを使えます。
4. 環境変数 `UPWIND_ROUTE_GATES` にルートとゲート名の対応を表す JSON オブジェクト（例 `UPWIND_ROUTE_GATES='{"/dashboard/[team]":"members"}'`）を設定して再ビルドしてください。失敗した場合は、エラーのうち `gates` に言及する行をすべて報告して止めてください。
5. `.arkor/bundle.json` に設定内容と同じ `gates` オブジェクトがあることを確認してください。
6. このプロジェクトの本番ビルドが環境変数を取得する場所（CI ワークフローやホストのビルド設定）に同じ `UPWIND_ROUTE_GATES` の値を追加し、追加した場所を報告してください。

ページ、ルート、コンポーネント、`next.config` は変更しないでください。`upwind deploy` はゲート付きビルドをデプロイできないので試さないでください。宣言したルートとゲート名、変更したファイルを報告してください。
:::

## ゲートを宣言する

ビルド時に環境変数 `UPWIND_ROUTE_GATES` でゲートを宣言します。各ルートにゲート名を対応付ける JSON オブジェクトを指定します。

```sh
UPWIND_ROUTE_GATES='{"/dashboard/[team]":"members","/articles/[slug]":"subscribers"}' upwind build
```

| 項目                 | ルール                                                                                                                                                                                                                                                                                                      |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **ルート**（各キー） | Next.js が付けるルート名、つまりエントリーポイントの `pathname` です。`/` で始まり、以降は印字可能な ASCII 文字です。動的セグメントは記述どおり（`/posts/[slug]`、`/docs/[[...path]]`）にし、`basePath` があればその配下に置きます。ルートグループ（`(marketing)`）と並列スロット（`@modal`）は含めません。 |
| **ゲート名**（各値） | 英小文字で始まり、以降は英小文字、数字、`-` を使います。例は `members`、`content-rules` です。複数ルートで同じゲートを共有できます。                                                                                                                                                                        |
| **指定なし**         | 未設定、空欄、`{}` の場合はゲートなしで、変数を指定しない場合とまったく同じビルドになります。                                                                                                                                                                                                               |

ルート名はビルド結果から調べるのが確実です。`.arkor/bundle.json` の `entrypoints` 以下にある各 `pathname` を確認してください。アダプターは宣言をバンドルの `gates` に書き出します。Function 内では参照しないため、Function 自体のマニフェストには含まれません。

この形式のオブジェクトでない場合はビルドが失敗します。「ゲートなし」として処理すると、保護するつもりのルートが知らないうちに全員に公開されてしまうためです。

| エラー                                                                                                    | 原因                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@stayingupwind/adapter: UPWIND_ROUTE_GATES is not JSON: …`                                               | 値を解析できません。シェルの引用符に注意してください。                                                                                                                                                                                    |
| `@stayingupwind/adapter: UPWIND_ROUTE_GATES is to be an object of each route to the name of its gate (…)` | オブジェクトでない、キーが `/` で始まらないか印字可能な ASCII 以外の文字を含む（`expected a route: /, then printable ASCII`）、またはゲート名がルールに違反しています（`expected a gate name: a lowercase letter, then a-z, 0-9 or -`）。 |

### ビルドが拒否する設定

ルートが確定すると、ゲート付きルートの一部のリクエストがゲートへの問い合わせなしに配信されたり、別のルートのゲートで判定されたりする可能性のある宣言は拒否されます。各問題が `gates` 以下に列挙され、ビルドは失敗します。

| メッセージ                                                                                                                                      | 対処法                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gates names <route>, which is no route of this build`                                                                                          | 名前が誤っているか、エントリーポイントではありません。`.arkor/bundle.json` からコピーしてください。                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `gates names <route>, which the build ships as a file, served before any gate`                                                                  | `public/` 以下のファイルなど、ビルドに含まれるファイルはルートの検索前にストレージから配信されるため、ゲートは設定できません。                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `gates names <route>, the image optimizer's path, answered as the optimizer's before any gate`                                                  | `/_next/image` はアプリ独自のルートではありません。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `a build with i18n may declare no gate: the edge leaves its dynamic routes to its Function`                                                     | `i18n` を削除するか、ゲートを使わないでください。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `a build with a middleware may declare no gate: …`                                                                                              | エッジが Proxy を実行するのは自身で配信するドキュメントだけです。それ以外は Function 内で Proxy が動くため、ゲート付きルートにリライトするとゲートを通らず到達します。Proxy を削除するか、ゲートを使わないでください。                                                                                                                                                                                                                                                                                                                                                        |
| `a build whose router reads a Pages Router data URL as the page it names (shouldNormalizeNextData) may declare no gate: …`                      | 上記と同じくミドルウェアに伴う制約です。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `gates names <route>, which the rewrite of <source> to <destination> may send a request to, served there with no gate asked`                    | `next.config` のリライトがゲート付きルートに到達する可能性があります。`/:path*` から `/$1` のようにマッチした部分を展開するリライトは全ルートに到達できるため、対象を絞るか転送先を変えてください。リダイレクトや別オリジンへのリライトはどのルートにも到達しません。:badge[次のリリース]{tone="next"} 256 KiB を超えるファイルへのリライトも、そのパスがゲート付きルートにも一致する場合は拒否されます。`app` Function はそのサイズのファイルを持たないため、`POST` のようにエッジが応答しないリクエストはルートに到達するからです。ファイルをルートの下から移してください。 |
| `gates names <route>, which the rewrite of <source> to <destination> may have the image optimizer fetch as its source, with no gate asked`      | `/_next/image` へのリライトで、ゲート付きルートを画像ソースとして取得する可能性があります。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `a build that declares a gate may judge no route on what its router is not handed as the visitor sent it: the rule of <source> asks for <what>` | ルーティングルールの `has` か `missing` が、エッジが Function に渡す前に削除または書き換えるヘッダー（転送ヘッダー、`host`、`via`、ホップバイホップヘッダー、プラットフォームのヘッダー）か、エッジ独自のバイパス Cookie を検査しています。エッジと Function で判定が食い違います。                                                                                                                                                                                                                                                                                           |
| `gates names <route>, and <pathname> may be served as <route> or <route>: …`                                                                    | 同じプリレンダリング済みパスを、片方にゲートがある 2 つのルートとして配信できるため、1 つのゲートが両方を判定してしまいます。                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

## エッジの処理

### 問い合わせの対象

エッジはルーターと同じ方法でリクエストの到達先を特定し、そのルートにゲートがあれば配信前に問い合わせます。**全メソッドが対象です。** Function はゲート付きルートにどのメソッドでアクセスしても応答し、App Router のページは `POST` でも `GET` と同様にレンダリングするためです。

| リクエスト                                                      | ゲートへの問い合わせ方法                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`, `HEAD`                                                   | 同じメソッドとヘッダーで問い合わせます。画面遷移の `GET`（ルーターペイロードではなくドキュメントの取得）には `x-upwind-gate-accept: shell` も付きます。                                                                                                                                                                                                                                   |
| その他のメソッド（`POST`、`PUT`、`DELETE`、`PATCH`、`OPTIONS`） | **プローブ**で問い合わせます。同じ URL への `GET` に訪問者のほかのヘッダーを付け、`x-upwind-gate-method` に元のメソッドを指定します。プローブには本文がなく、本文や保存済みのコピーを記述する `content-*`、`transfer-encoding`、`trailer`、`expect`、`digest`、`repr-digest`、`if-match`、`if-none-match`、`if-modified-since`、`if-unmodified-since`、`if-range`、`range` も付きません。 |

ゲートのために訪問者のリクエスト本文を読み取ったり、コピーしたり、保持したりすることはありません。ゲートがプローブを許可すると、元のリクエストは本文も含めてそのまま Function に渡ります。

:badge[次のリリース]{tone="next"} ビルドに含まれるファイルのパスがゲート付きルートにも一致する場合（`/docs/[...slug]` に対する `public/docs/logo.png` など）、`GET` と `HEAD` はエッジがストレージから応答するため、ゲートには問い合わせません。それ以外のメソッドはルートのゲートに問い合わせます。Function が持つファイルは一部だけで、残りのファイルへのリクエストはルートに到達するためです。

メソッドを区別する必要がなければ、そのルートの `GET` と同じようにプローブに応答できます。読み取りを許可していない人が通ることはありません。

**CORS プリフライトも対象です。** `OPTIONS` はルート（ルートハンドラー独自の `OPTIONS` またはページ）に到達するため、問い合わせを省けません。また、ブラウザーのプリフライトとクライアントが独自に送ったものは区別できません。プリフライトには Cookie も認証情報もないため、セッションで判定するゲートは拒否し、本来のクロスオリジンリクエストも送信されません。許可するには、`x-upwind-gate-method` が `OPTIONS` で `access-control-request-method` を含むプローブの `origin` を確認して通してください。同一オリジンのリクエストではプリフライトは発生しません。

### ゲートの応答

| ゲートの応答                                                 | 訪問者に返るもの                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `x-upwind-gate: pass`                                        | ゲートがない場合と同様に保存済みの内容か Function から配信します。ゲートの本文は破棄し、レスポンスをプライベートにします（後述）。                                                                                                                                                                                                                                                                                              |
| `x-upwind-gate: pass` と `x-upwind-gate-scope: documents`    | 通常の通過と同じです。加えて、エッジはこのゲートがこのルートのドキュメントだけを判定することを最長 1 時間記憶します（エッジの isolate ごとに最大 1,024 件）。以降、このルートの画面遷移以外の `GET` と `HEAD`（ルーターペイロードやプリフェッチ）は、**全訪問者について**問い合わせなしで通ります。画面遷移、プローブ、キャプチャーは引き続き毎回問い合わせます。ルートのデータ自体には保護が不要な場合に限って使ってください。 |
| `GET` で `x-upwind-gate: pass` と `x-upwind-gate-capture: 1` | 通常の通過に加え、ルートのキャプチャーとしてリクエストが Function に渡ります。ホスト向けの機能です。                                                                                                                                                                                                                                                                                                                            |
| `x-upwind-gate: shell`                                       | ゲート自身がプリレンダリングしたページのシェルを Function が完成させます。ホスト向けの機能です（[シェルによる応答](#shell-answers)）。                                                                                                                                                                                                                                                                                          |
| それ以外                                                     | **ゲートの応答がそのままレスポンスになります。** たとえば `/login` への `302`、`403`、ゲートがレンダリングしたページです。`next.config` の `headers()` で一致したルールのヘッダーを重ねて適用します（`Location` は除きます）。`x-upwind-gate*` ヘッダーはすべて削除し、プライベートにして `x-arkor-edge: gate;name=<gate>` を付けます。                                                                                         |

**プライベートなレスポンス。** ゲートが許可するのは特定の訪問者だけなので、ゲート付きルートの応答はアプリが `public` を指定していても共有キャッシュには保存しません。`Cache-Control` がなければ `private, no-store` を付けます。あれば `s-maxage` を削除し、`public` を `private` に変え、`CDN-Cache-Control`、`Cloudflare-CDN-Cache-Control`、`Surrogate-Control` を削除します。ブラウザー向けのディレクティブ（`max-age`）は残します。

### ゲートが応答できない場合

| 条件                                                                                         | レスポンス                                                          |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| ゲートの応答に 20 秒を超える時間がかかる                                                     | `503`                                                               |
| デプロイ先のエッジにゲートのバインディングがない                                             | `503`                                                               |
| ゲートが `101` または WebSocket を返す                                                       | `503`                                                               |
| `shell` 応答が不正、大きすぎる、別ルートのもの、または受け付けないリクエストに対して返された | `503`（`reason=gate-shell-malformed` または `gate-shell-unserved`） |
| エッジがアプリのパターン照合に使える処理量の上限内でルートを特定できない                     | `503`（`reason=gate-pattern-budget`）                               |

`503` は「Temporarily unavailable」と表示する小さな HTML ページで、`Cache-Control: private, no-store` と、別の理由が明示されない限り `x-arkor-edge: error;reason=gate-unavailable` が付きます。ゲートが停止してもルートは開放されず、保存済みの内容を返すことはありません。

### 画像

`/_next/image` はゲート付きルートを画像ソースに指定されると、何も取得せずに `400`（`"url" parameter is valid but internal response is invalid`）で拒否します。最適化結果はすべての訪問者向けに保存されるためです。ゲート付きルートの画像には `next/image` の `unoptimized` プロパティーを指定し、ブラウザーがゲートを通って対象ルートから直接取得するようにしてください。

### 開発時

`upwind dev` と `next dev` はゲートに問い合わせません。ゲートはエッジの機能で、開発サーバーではエッジを実行しないためです。

## ゲートを書く

HTTP に応答するサービスなら何でもゲートにできます。受け取るのは、訪問者のリクエストのメソッド（プローブの場合は `GET`）、URL のパスとクエリー、Cookie などのヘッダー、エッジの転送ヘッダー（`x-forwarded-for`、`x-forwarded-host`、`x-forwarded-proto`）に加え、次のヘッダーです。

| ヘッダー                   | 値                                                                                                                                                                                           |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `x-upwind-gate-route`      | 宣言したルート。例は `/dashboard/[team]`                                                                                                                                                     |
| `x-upwind-gate-method`     | プローブでのみ、元のメソッドを指定。`GET` や `HEAD` をそのまま問い合わせる場合は付きません                                                                                                   |
| `x-upwind-gate-accept`     | 画面遷移の `GET` では `shell`。エッジがシェル応答を配信できることを示します                                                                                                                  |
| `x-upwind-gate-deployment` | ビルドにデプロイ ID があればその値。別のデプロイ向けの応答は使えません                                                                                                                       |
| `x-upwind-gate-url`        | ローカル環境のようにホストが専用アドレスでゲートに接続する場合に、訪問者がリクエストした URL を示します。バインディング経由では付きません。リクエスト自体の URL よりこの値を優先してください |

訪問者が送った `x-upwind-gate` で始まる名前のヘッダーは最初にすべて削除されるため、これらのヘッダーを送れるのはエッジだけです。

次の Worker は、確認できたセッションを持つ訪問者を通します。それ以外の訪問者には、ページの取得ならログインへのリダイレクトを返し、ほかのメソッドは拒否します。CORS プリフライトはアプリ自身のオリジンを許可します。

```ts title="gate/src/index.ts"
interface Env {
  SESSIONS: KVNamespace;
}

const APP_ORIGIN = 'https://app.example.com';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // プローブは、ほかのメソッドの代わりに送る GET です。
    const method = request.headers.get('x-upwind-gate-method') ?? request.method;
    const url = new URL(request.headers.get('x-upwind-gate-url') ?? request.url);

    // CORS プリフライトには Cookie がないので、オリジンで判定します。
    if (method === 'OPTIONS' && request.headers.has('access-control-request-method')) {
      return request.headers.get('origin') === APP_ORIGIN ? pass() : refuse(403);
    }
    if (await isSignedIn(request, env)) {
      return pass();
    }
    if (method === 'GET' || method === 'HEAD') {
      const next = encodeURIComponent(url.pathname + url.search);
      return new Response(null, {
        status: 303,
        headers: { location: `/login?next=${next}`, 'cache-control': 'private, no-store' },
      });
    }
    return refuse(401);
  },
};

function pass(): Response {
  return new Response(null, { headers: { 'x-upwind-gate': 'pass' } });
}

function refuse(status: number): Response {
  return new Response(null, { status, headers: { 'cache-control': 'private, no-store' } });
}

async function isSignedIn(request: Request, env: Env): Promise<boolean> {
  const token = /(?:^|;\s*)session=([^;]+)/u.exec(request.headers.get('cookie') ?? '')?.[1];
  return token !== undefined && (await env.SESSIONS.get(`session:${token}`)) !== null;
}
```

リダイレクトには相対パスを使います。バインディング経由のゲートへのリクエスト URL はデプロイ固有のアドレスで、訪問者が使ったホスト名と一致するとは限らないためです。

### シェルによる応答

ホストは画面遷移に対してゲートからプリレンダリング済みのページのシェルを返し、ルートの Function で完成させることができます。ビルドの代わりにゲートが部分プリレンダリングを行う仕組みです。`x-upwind-gate-accept: shell` を持つリクエストだけが受け取れます。応答は `x-upwind-gate: shell`、`Content-Type: application/vnd.upwind.shell` で、コンテンツ符号化を行わず、次の形式で送ります。

```txt nocopy
"UPSH" | バージョン (u8, 1) | ヘッダー長 (u32, リトルエンディアン) | ヘッダー (JSON, UTF-8) | html | postponed
```

JSON ヘッダーには `status`（`200` のみ配信）、`headers`（名前は小文字）、`route`（Function が処理を再開するルート。ゲート付きの対象ルートと一致すること）、`htmlLength`、`postponedLength`（`0` は不可）、`resume`（任意。Function に渡す印字可能なトークン）、`seq`、`id` を格納します。シェルは最大 8 MiB、ヘッダーは最大 64 KiB です。[`packages/host/src/bindings/gate-shell.ts`](https://github.com/arkorlab/upwind/blob/main/packages/host/src/bindings/gate-shell.ts) にある `encodeGateShell` と `decodeGateShell` がこの形式の書き込みと読み取りを行います。

## ホスト向けの情報

ゲート付きビルドを配信するホストは、エッジを各ゲートにバインドし、旧版の読み取り側がゲートなしで配信できないようにデプロイを公開します。

- **バインディング。** 単独で動くエッジはサービスバインディング `GATE__<NAME>` でゲートに接続します。ゲート名を大文字にし、各 `-` を `_` に変換します（`content-rules` なら `GATE__CONTENT_RULES`）。バインディングがなければエッジはそのゲートのルートに `503` を返します。各デプロイが指定するすべてのゲートと一緒にエッジをデプロイしてください。
- **ポインター。** ゲート付きデプロイのポインターは `hasGates: true` を持ち、バージョンは `2` です。ゲートなしではバージョン `1` のままです。バージョン 1 だけに対応する読み取り側はゲート付きポインター全体を拒否し、新しい読み取り側はマーカーのないバージョン 2 とマーカー付きのバージョン 1 を拒否します。段階的に展開する際は、先に読み取り側をゲート対応版に更新してください。旧版は新たにゲートが付いたデプロイを一切配信しません。`requiresGate` を持つ旧形式のバージョン 1 ポインターは従来と同じ意味です。
- **マニフェストがない場合。** ゲート付きデプロイのルーティングマニフェストを読めないときは、すべてのリクエストに `503` を返します。ルーティングテーブルがないと、エッジがゲートなしのルートだと確かめられないためです。
- **処理コスト。** ゲートを宣言したデプロイだけに生じます。ゲートなしならエッジでの待機処理は増えません。
- **検証。** エッジがデプロイ検証として受理したリクエストはゲートに問い合わせずに配信します。それでもルートが画像ソースとして使えるようにはなりません。

プロトコルの名前は `@stayingupwind/host/bindings`（[ソース](https://github.com/arkorlab/upwind/blob/main/packages/host/src/bindings/index.ts)）からエクスポートされています。エッジ側の実装は [`packages/edge/src/handlers/gate.ts`](https://github.com/arkorlab/upwind/blob/main/packages/edge/src/handlers/gate.ts) です。

## ローカルで試す

リポジトリーのローカル環境は、デプロイ先と同じ構成（エッジ、Function、キャッシュ）でビルドを 1 台のマシン上で動かし、ゲートごとに URL をバインドできます。Node.js 24.10 以降とリポジトリーのチェックアウトが必要です。

:::steps
1. ゲートを宣言してアプリをビルドする

   ```sh
   UPWIND_ROUTE_GATES='{"/dashboard/[team]":"members"}' upwind build
   ```

2. 専用ポートでゲートを起動する

   HTTP サーバーなら何でも使えます。たとえば上の Worker を `wrangler dev` で起動し、`http://localhost:8787` で待ち受けます。

3. ゲートをバインドしてビルドを配信する

   ```sh
   cd /path/to/upwind
   pnpm install --frozen-lockfile
   pnpm local:serve --dir /path/to/app --port 3000 --gate members=http://localhost:8787
   ```

   エッジの各問い合わせは指定した URL そのものに送られ、末尾に訪問者のパスは付きません。問い合わせのメソッド、訪問者のヘッダーに加え、`x-upwind-gate-url` に訪問者が指定した URL が入ります。ゲートが `x-upwind-gate-url` からパスを読み取るのはこのためです。

4. ゲート付きページをリクエストする

   ```sh
   curl -sI http://localhost:3000/dashboard/acme
   ```

   セッションがなければゲートが `/login` への `303` を返します。ゲートが認識するセッション Cookie があれば、同じリクエストでページが配信されます。
:::

`--gate` はゲートごとに 1 回指定します。無効なゲート名（`<name> is no gate's name: a lowercase letter, then a-z, 0-9 or -`）、読み込んだビルドが宣言していないゲート（`the gate <name> is not declared by the loaded build`）、`http(s)` 以外の URL（`the gate <name> is to answer at an http(s) URL, not at <url>`）、ユーザー名やパスワードを含む URL（`… at an http(s) URL without credentials`）を指定すると環境は起動しません。ゲートに接続できない場合はデプロイ先と同様に `503` を返します。

## トラブルシューティング

| 症状                                                                   | 原因と対処法                                                                                                                                        |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| ビルドが `UPWIND_ROUTE_GATES` を無視する                               | アダプターが古くて読み取れません。`@stayingupwind/adapter` をアップグレードしてください。                                                           |
| `gates names …, which is no route of this build`                       | `.arkor/bundle.json` の `entrypoints` からルートをコピーしてください。グループフォルダーやスロットは含めません。                                    |
| `a build with a middleware may declare no gate`                        | アプリに Proxy があります。処理をゲートか各ルートに移してください。                                                                                 |
| `upwind deploy` がビルドを拒否する                                     | まだゲートをバインドできません。対応するホストでデプロイしてください。                                                                              |
| `upwind preview` でゲート付き全ルートが `503` を返す                   | プレビューはゲートをバインドしません。`--gate` を指定してローカル環境を使ってください。                                                             |
| ゲート付き全ルートが `reason=gate-unavailable` 付きの `503` を返す     | ゲートが未バインド、タイムアウト（20 秒）、または処理に失敗しています。ゲートのログを確認してください。                                             |
| ゲート付きページの画像に `/_next/image` が `400` を返す                | ゲート付きの画像ソースは最適化できません。その画像には `unoptimized` を使ってください。                                                             |
| ゲート付きルートへのクロスオリジン呼び出しが送信前に失敗する           | ゲートが CORS プリフライトを拒否しました。許可済みの `origin` から来た、`access-control-request-method` を含む `OPTIONS` プローブを通してください。 |
| ゲートに問い合わせずにゲート付きルートのルーターペイロードが配信される | ゲートが `x-upwind-gate-scope: documents` を返しています。ルートのデータも保護する必要があれば、このヘッダーを外してください。                      |

## 関連ページ

::::cards
:::card{title="キャッシュ" href="/docs/concepts/caching"}
エッジが保持するものと、ゲート付きルートの応答がプライベートになる理由を説明します。
:::

:::card{title="リクエストの処理" href="/docs/concepts/requests"}
エッジと Function の役割、ゲートへの問い合わせのタイミングを解説します。
:::

:::card{title="ほかのホスト" href="/docs/deploy/other-hosts"}
自分で管理するホストにバンドルをデプロイします。
:::

:::card{title="ホストプロトコル" href="/docs/reference/protocol"}
ホストがビルドから読み取る内容と配信方法を説明します。
:::
::::
