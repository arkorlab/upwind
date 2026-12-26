---
title: Workers AI
sidebar: Workers AI
description: ルートや Durable Objects で `@stayingupwind/sdk/ai` から Cloudflare Workers AI のモデルを実行します。バインディングの宣言、`--remote-ai` での開発中の実推論、ストリーミング、機能の制限、推論を使わないテストを説明します。
---

`@stayingupwind/sdk/ai` を使うと、ルートから Cloudflare の [Workers AI](https://developers.cloudflare.com/workers-ai/models/) のモデル（テキスト生成、埋め込み、画像、音声など）を実行できます。バインディングを宣言するまで機能は公開されません。開発中に Cloudflare へ何かが送られるのも、自分のアカウントで `upwind dev --remote-ai` を指定した場合だけです。

**本番では、** ホストが AI バインディングを公開します。`upwind deploy` でデプロイする場合は、`deploy.secrets` に指定したトークンで [Workers AI の REST API](https://developers.cloudflare.com/workers-ai/get-started/rest-api/) を呼び出すか、AI バインディングを持つ専用の Worker を `deploy.bindings` に [`service` としてバインド](/docs/deploy/cloudflare#resources-already-on-your-account)します。

```ts title="app/api/summarise/route.ts"
import ai from '@stayingupwind/sdk/ai';

import { auth } from '@/auth';
import { takeModelCall } from '@/lib/model-calls';
import { readJsonObject } from '@/lib/read-json';

export async function POST(request: Request) {
  // 呼び出しごとに課金されるため、ログイン済みのユーザーに限り、1 日の回数も制限します（「モデルを実行できるユーザーを制限する」を参照）。
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  // 2 万文字はどの符号化でも 128 KiB に収まります。それより大きい本文は読み込まずに拒否します。
  const body = await readJsonObject(request, 128 * 1024);
  if (body === null) return new Response('Too large', { status: 413 });
  const { text } = body;
  if (typeof text !== 'string' || text.length === 0 || text.length > 20_000) {
    return new Response('text must be 1 to 20000 characters', { status: 400 });
  }
  if (!(await takeModelCall(session.user.id))) {
    return new Response('Daily limit reached', { status: 429 });
  }
  const result = await ai.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', {
    prompt: `Summarise in one sentence:\n\n${text}`,
  });
  return Response.json(result);
}
```

## 始める前に

- **同じリリースの `upwind` と `@stayingupwind/sdk`** を使います。

  ::pm{type="install" pkg="@stayingupwind/sdk"}

- **開発中に実際に推論する場合**は、Cloudflare アカウントとそのアカウント ID、Workers AI へのアクセス権と Wrangler のリモートバインディングセッションに必要な Worker プレビュー権限を持つ API トークンを用意します。推論はそのアカウントで実行され、料金もそのアカウントに請求されます。
- **アカウントがなくても**バインディングの宣言、コードの記述と実行ができます。呼び出すたびに有効化の方法を示すエラーが返ります。
- **他の人がアクセスできるルートにはログインを必須にします。** モデルの実行費用は実行元のアカウントに請求されます。ログイン済みのユーザーだけに利用を許可し、ユーザーごとに回数を制限してください。[モデルを実行できるユーザーを制限する](#limit-who-can-run-a-model)をご覧ください。ここでの例ではセッションの取得に[認証](/docs/storage/auth)を使います。

:::prompt{title="Workers AI のルートを追加する" description="`upwind dev` とログイン機能を使うアプリのコーディングエージェントに貼り付けてください。ログイン済みユーザーに限り、1 人あたりの 1 日の上限までモデルを実行する POST ルートを追加します。各リクエストは最大 32 KiB まで読み取り、未ログインでの利用を拒否することを確認します。"}
Upwind の AI 機能でこの Next.js アプリに Workers AI のルートを追加してください。モデルの呼び出しごとに課金されるため、ログイン済みユーザーだけに許可し、ユーザーごとに上限を設けてください。

1. `package.json` で `upwind dev` が実行されること、`@stayingupwind/sdk` が `upwind` と同じバージョンでインストールされていることを確認してください。なければプロジェクトのパッケージマネージャーでインストールしてください。`@stayingupwind/auth` でログインできることも確認してください。`app` と同じ階層に `auth` をエクスポートする `auth.ts` があるはずです。なければ作業を止め、先にログイン機能を追加するよう知らせてください。
2. `@stayingupwind/sdk/db` のデフォルトエクスポートを使い、`takeModelCall(userId: string): Promise<boolean>` をエクスポートする `lib/model-calls.ts` を作成してください。プロセスごとに 1 回だけ `create table if not exists model_calls (user_id text not null, day text not null, calls integer not null, primary key (user_id, day))` を実行してください（Promise を記憶し、失敗時は破棄します）。次に `insert into model_calls (user_id, day, calls) values (?, date('now'), 1) on conflict (user_id, day) do update set calls = calls + 1 returning calls` を `.bind(userId).first<number>('calls')` で実行し、結果が null でなく 50 以下かどうかを返してください。
3. `readJsonObject(request: Request, limit: number): Promise<Record<string, unknown> | null>` をエクスポートする `lib/read-json.ts` を作成してください。`content-length` ヘッダーが `limit` を超えていれば `null` を返します。そうでなければリーダーで `request.body` を読み、チャンクごとの `byteLength` を合計して、`limit` を超えた時点でリーダーをキャンセルし `null` を返します。1 つの `TextDecoder`（`{ stream: true }`）でチャンクをデコードし、`JSON.parse` の結果がプレーンオブジェクトならその結果を返してください。本文が空、JSON でない、またはオブジェクトでない場合は `{}` を返してください。検査前に本文全体を保持してしまう `request.json()`、`request.text()`、`request.arrayBuffer()` はこの関数でもルートでも使わないでください。
4. `app/api/generate/route.ts` を作成し、`POST` ハンドラーだけを次の順序で実装してください。`await auth.api.getSession({ headers: request.headers })` が `null` なら 401、`await readJsonObject(request, 32 * 1024)` が `null` なら 413 を返します。取得したオブジェクトの `prompt` が空でない 4000 文字以内の文字列でなければ 400、`await takeModelCall(session.user.id)` が true でなければ 429 を返します。次に `@stayingupwind/sdk/ai` のデフォルトエクスポートで `ai.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', { prompt })` を呼び、`Response.json(result)` を返してください。例外が発生したらエラーメッセージとともに 503 を返してください。
5. `.env` ファイルではなく起動時の環境に `UPWIND_AI_BINDINGS='["INFERENCE"]'` を設定して開発サーバーを起動してください。`http://localhost:3000/__upwind/health` が 200 を返すまで待ち、`http://localhost:3000/__upwind/auth/get-session` に一度アクセスしてください（新規プロジェクトではこのリクエストでログイン用テーブルが作られます）。次にログインせずに `/api/generate` に `{"prompt":"Say hello"}` を `POST` し、401 が返ることを確認してください。サーバーを停止してください。

ルートをループ内やビルド中に呼ばないでください。セッションなしの利用を許可せず、認証情報をファイルに書かないでください。作成したファイルと得られた応答を報告し、実際に試す方法（ログインし、`CLOUDFLARE_ACCOUNT_ID` と `CLOUDFLARE_API_TOKEN` を設定して `--remote-ai` 付きで dev スクリプトを実行）と、呼び出しごとにそのアカウントに課金されることを説明してください。
:::

## バインディングを宣言する

AI は `UPWIND_AI_BINDINGS` に JSON 配列で宣言した名前でだけ公開されます。

```sh
export UPWIND_AI_BINDINGS='["INFERENCE"]'
pnpm dev
```

- **名前**は `^[A-Za-z_$][\w$]{0,63}$` に一致し、大文字・小文字を問わず `arkor_` で始まらず、一意で、登録済みの Durable Object や Cloudflare Workflow の名前と重複しないものにします。宣言が不正だと AI だけが公開されず、`upwind: could not declare local AI bindings (TypeError: UPWIND_AI_BINDINGS contains an invalid or duplicate name: <name>)`、文字列配列でない場合は `… must be a JSON array of binding names` と表示されます。
- **コマンドの実行環境に設定します。** `.env` ファイルでは遅すぎます。`upwind dev` は起動時、Next.js が `.env` ファイルを読み込む前にこの変数を読み取ります。
- **`upwind dev` と `upwind build` の両方が読み取ります。** バインディングを 1 つ宣言すれば、どちらでもデフォルトエクスポートからその 1 つを取得できます。
- **宣言だけでは接続しません。** 起動時にはログイン、モデルの呼び出し、カタログの参照のいずれも行いません。

## 呼び出したときの動作

| 実行方法                                                    | `ai.run(…)` の動作                                                                                                                                                                           |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UPWIND_AI_BINDINGS` なし                                   | 何も公開されません。`ai('INFERENCE')` は `undefined` になり、デフォルトエクスポートは `` `ai` found no AI binding among the storage published in this run, … `` をスローします。             |
| `UPWIND_AI_BINDINGS` を設定した `upwind dev`                | `Workers AI is disabled locally; declare UPWIND_AI_BINDINGS and use upwind dev --remote-ai with CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN` をスローします。ローカルモデルはありません。 |
| 認証情報を設定した `upwind dev --remote-ai`                 | 自分の Cloudflare アカウントでモデルを実行します。                                                                                                                                           |
| `upwind dev --remote-ai` で認証情報がない、または接続に失敗 | `Workers AI could not connect locally; check CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN and permissions, then restart upwind dev --remote-ai` をスローします。                              |
| `UPWIND_AI_BINDINGS` を設定した `upwind build`              | 「disabled locally」エラーをスローします。別のプロセスで `--remote-ai` を指定していてもビルド時にモデルは動きません。                                                                        |
| ホストが AI を公開するデプロイ                              | ホストのアカウントでモデルを実行します。                                                                                                                                                     |

いずれの場合もデータベース、KV、バケット、Durable Objects は引き続き使えます。

## 開発中に実際のモデルを動かす

```sh
export CLOUDFLARE_ACCOUNT_ID=…
export CLOUDFLARE_API_TOKEN=…
export UPWIND_AI_BINDINGS='["INFERENCE"]'
pnpm dev --remote-ai
```

- **セッション**には自分のアカウントの Workers AI につなぐ Wrangler のリモートバインディングセッションを使います。接続のタイムアウトは 15 秒です。`upwind dev` の停止時や再起動時に閉じます。
- **認証情報**は `upwind dev` の起動時に環境から読み取り、アプリのロード前に環境から取り除くため、コードから `process.env` を見ても取得できません（`.env` ファイルで再設定した場合を除きます）。認証情報が渡るのはセッションだけです。
- **両方の設定が必要です。** 不足すると `upwind dev` が `upwind: remote AI requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN; local storage remains available` と表示し、AI の呼び出しには「could not connect」エラーが返ります。
- **セッションを開始できない場合**（トークンの誤り、権限不足、ネットワーク未接続など）は、`upwind dev` が `upwind: could not connect remote AI; check Cloudflare credentials and permissions; local storage remains available` と表示します。プロバイダーのエラーにはトークンが含まれる可能性があるため表示しません。
- **`UPWIND_AI_BINDINGS` なしで `--remote-ai` を指定しても**接続しません。
- **呼び出しごとにアカウントに課金されます。** `--remote-ai` は本物の出力が必要なときだけ使い、テストや CI ではテストダブルを使ってください（[Workers AI を使わずにテストする](#test-without-workers-ai)を参照）。

## モデルを呼び出す

| インポート                                                                      | 取得できるもの                                                                                                                                              |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import ai from '@stayingupwind/sdk/ai'`                                        | 今回の実行で公開された唯一の AI バインディング。最初の `run` 呼び出し時に解決します。                                                                       |
| `import { ai } from '@stayingupwind/sdk'` または `from '@stayingupwind/sdk/ai'` | `ai(name: string): AiInference \| undefined`。指定した名前で取得します。その名前で何も公開されていないか AI 以外のものが公開されていれば `undefined` です。 |
| `import type { AiInference } from '@stayingupwind/sdk'`                         | 上記 2 つに共通の型です。                                                                                                                                   |

`AiInference` のメソッドは `run(model, inputs)` の 1 つだけです。

- **Cloudflare の型定義にあるモデル**（`@cloudflare/workers-types` の `AiModels`）では、入力と結果に型が付きます。
- 入力で **`stream: true`** を指定すると、戻り値は `Promise<ReadableStream>` になります。
- **型定義より新しいモデル**も名前で指定できます。結果の型は `unknown` で、モデルが存在するかは Cloudflare が判定します。

```ts title="lib/embed.ts"
import ai from '@stayingupwind/sdk/ai';

export async function embed(texts: string[]) {
  const result = await ai.run('@cf/baai/bge-base-en-v1.5', { text: texts });
  if (!('data' in result) || result.data === undefined) throw new Error('No embeddings returned');
  return result.data; // テキストごとに 1 つのベクトル
}
```

### 応答をストリーミングする

`stream: true` を指定すると、結果は Server-Sent Events のストリームになります。Route Handler はこれをそのまま返し、SDK はバッファリングせずに転送します。

```ts title="app/api/chat/route.ts"
import ai from '@stayingupwind/sdk/ai';

import { auth } from '@/auth';
import { takeModelCall } from '@/lib/model-calls';
import { readJsonObject } from '@/lib/read-json';

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  const body = await readJsonObject(request, 32 * 1024);
  if (body === null) return new Response('Too large', { status: 413 });
  const { prompt } = body;
  if (typeof prompt !== 'string' || prompt.length === 0 || prompt.length > 4000) {
    return new Response('prompt must be 1 to 4000 characters', { status: 400 });
  }
  if (!(await takeModelCall(session.user.id))) {
    return new Response('Daily limit reached', { status: 429 });
  }
  const stream = await ai.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', { prompt, stream: true });
  // TypeScript 用のキャストです。SDK の `ReadableStream` 型は DOM ではなく Cloudflare の型です。
  return new Response(stream as unknown as ReadableStream, {
    headers: { 'content-type': 'text/event-stream' },
  });
}
```

### リクエスト時に呼び出す

モデルの呼び出しには料金と数秒の時間がかかります。閲覧者から要求されたときに限り、`POST` の Route Handler や Server Action から実行してください。プリレンダリング中には呼び出さないでください。ビルド中は AI が常に無効なので、呼び出すとビルドに失敗します。Server Component では `<Suspense>` の内側で、先に `next/server` の `await connection()` を実行してください。

## モデルを実行できるユーザーを制限する

呼び出しごとに実行元のアカウントに課金されます。Route Handler や Server Action は公開されており、アプリにアクセスできる人なら誰でも何度でもリクエストを送れます。誰でもモデルを実行できるようにすると、すべての利用料を自分が負担することになります。デプロイしたり開発サーバーを他の人に公開したりする前に、呼び出しの手前に次の 3 つのチェックを入れてください。

- **ログイン。** セッションのないリクエストには 401 を返します。[認証](/docs/storage/auth)を使う場合は、Route Handler では `auth.api.getSession({ headers: request.headers })`、Server Action では `{ headers: await headers() }` を使います。
- **本文の上限。** 受け付ける最長の入力に合わせたサイズを超えたら、解析前に 413 を返します。[上限を設けて本文を読み取る](#read-the-body-with-a-limit)をご覧ください。
- **ユーザーごとの上限。** 誰でも登録できる場合、ログインだけでは回数を制限できません。ユーザーごとに呼び出しを数え、上限を超えたら 429 を返します。

回数はプロジェクトの[データベース](/docs/storage/database)に保存できます。1 つの文で回数を加算してその日の合計を返すので、同時に来た 2 件がどちらも上限チェックをすり抜けることはありません。

```ts title="lib/model-calls.ts"
import db from '@stayingupwind/sdk/db';

const DAILY_LIMIT = 50;

let ready: Promise<unknown> | undefined;

function ensureTable() {
  ready ??= db
    .prepare(
      `create table if not exists model_calls (
        user_id text not null,
        day text not null,
        calls integer not null,
        primary key (user_id, day)
      )`,
    )
    .run()
    .catch((error: unknown) => {
      ready = undefined; // 次回の呼び出しで再試行
      throw error;
    });
  return ready;
}

/** このユーザーの本日のモデル呼び出しを 1 回加算し、上限以内かどうかを返します。 */
export async function takeModelCall(userId: string): Promise<boolean> {
  await ensureTable();
  const calls = await db
    .prepare(
      `insert into model_calls (user_id, day, calls) values (?, date('now'), 1)
       on conflict (user_id, day) do update set calls = calls + 1
       returning calls`,
    )
    .bind(userId)
    .first<number>('calls');
  return calls !== null && calls <= DAILY_LIMIT;
}
```

- **リクエストを検証した後、モデルを呼ぶ前に数えます。** 形式が不正で拒否したリクエストは枠を消費しません。モデルの呼び出しが途中で失敗しても費用はかかるため、回数に含めます。
- **上限超過で拒否したリクエストも数えます。** 上限を超えて試し続けても、超過したままです。`date('now')` は UTC の日付なので、UTC の午前 0 時に集計が新しくなります。
- **ユーザーごとの上限が効くのは 1 アカウントだけです。** 誰でも登録できる場合は、アプリ全体の行も用意し（`user_id` を `'*'` などに固定）、同様に集計して独自の上限を設けてください。

### 上限を設けて本文を読み取る

`await request.json()` はコードが 1 つでもフィールドを確認できるようになる前に、本文全体をメモリーに保持します。Function のメモリーには限りがあります。長すぎて拒否したリクエストは前述の回数制限に含まれないので、本文の上限がなければログイン済みの 1 人が大きな本文を何度でも送れます。本文は受信したバイト数を数えながら自分で読み取ってください。

```ts title="lib/read-json.ts"
/**
 * JSON オブジェクトの本文からフィールドを取得します。JSON オブジェクトでなければ `{}`、
 * `limit` バイトを超えたら `null` を返します。それ以上のデータをメモリーに保持しません。
 */
export async function readJsonObject(
  request: Request,
  limit: number,
): Promise<Record<string, unknown> | null> {
  // 申告された長さは保証されませんが、すでに上限を超えていれば読み取る前に拒否できます。
  if (Number(request.headers.get('content-length')) > limit) return null;
  if (request.body === null) return {};
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
```

上限は受け付ける最長の入力から決めます。JSON では 1 文字を最大 6 バイト（`\u00e9`）で表せるため、文字数の 6 倍にフィールド名の分を少し足せば十分です。4,000 文字のプロンプトなら 32 KiB、20,000 文字なら 128 KiB です。本文が JSON オブジェクトでなければ `{}` となり、その後のフィールド検査で 400 が返ります。チャンク形式の本文には `Content-Length` がないため、ヘッダーに頼らず実際のバイト数を数えます。Server Action ではこのヘルパーは不要です。実行前に Next.js が `experimental.serverActions.bodySizeLimit`（デフォルト 1 MB）を超える本文を拒否します。ただし各フィールドの長さは同様に確認してください。

## この機能が受け付けないもの

バインディングが提供するのは推論機能だけで、Cloudflare の `Ai` オブジェクト全体ではありません。使えるのは `run` だけです。AI Gateway、AI Search、モデル管理、サードパーティープロバイダー、WebSockets は使えません。

| 呼び出し                                                                        | エラー                                                                                                         |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `run` の引数が 2 つ以外（JavaScript から第 3 引数にオプションを渡す場合も含む） | `AI inference accepts only run(model, inputs)`                                                                 |
| `inputs` に `lora` キーがある                                                   | `AI inference cannot include private LoRA adapters`（または `AI inputs cannot include private LoRA adapters`） |
| `inputs` に `request_id` または `requests` がある（バッチ処理）                 | `AI inference cannot access batch requests`                                                                    |
| モデル名が `@cf/` または `@hf/` で始まらない                                    | `Only public Workers AI models are supported`                                                                  |
| `inputs` が文字列、オブジェクト、バイナリーデータ、ストリームのいずれでもない   | `AI inputs must be a string, object, binary or stream`                                                         |
| Cloudflare の公開カタログにないモデル                                           | `Unknown public Workers AI model`                                                                              |

以上はローカルでの検査です。最初の 3 つは SDK が他の処理に先立って確認します。残りは `--remote-ai` のセッションが接続した後、ローカルの推論ワーカーが確認します。接続前は「disabled」または「could not connect」のエラーが返ります。Durable Object のバインディングは SDK を経由せずにこのワーカーに届くため、オブジェクト内でそのエラーより先に確認するのは引数の数だけです。ホストは独自に検査し、対応モデルを決めます。ローカルでは `@cf/moonshotai/kimi-k2.5` は Cloudflare が登録している `@cf/moonshotai/kimi-k2.6` として受け付けます。

## Durable Object で使う

[Durable Object](/docs/storage/durable-objects) の `env` には、宣言した名前で同じ制限付きの機能が渡されます。アカウント全体の `Ai` バインディングは渡りません。

```ts title="src/objects/assistant.ts"
/// <reference types="@cloudflare/workers-types" />
import { DurableObject } from 'cloudflare:workers';

type Env = { INFERENCE: { run(model: string, inputs: unknown): Promise<unknown> } };

export class Assistant extends DurableObject<Env> {
  async answer(prompt: string) {
    return this.env.INFERENCE.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', { prompt });
  }
}
```

ここではローカル推論ワーカーの規則とエラーが適用され、SDK 独自の検査は行われません（[この機能が受け付けないもの](#what-the-capability-refuses)を参照）。

## Workers AI を使わずにテストする

推論機能を引数で受け取るようにして、テスト時にはテストダブルを渡します。

```ts title="lib/summarise.ts"
import ai, { type AiInference } from '@stayingupwind/sdk/ai';

export async function summarise(text: string, inference: Pick<AiInference, 'run'> = ai) {
  return inference.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', {
    prompt: `Summarise: ${text}`,
  });
}
```

```ts title="lib/summarise.test.ts"
import { expect, test } from 'vitest';

import { summarise } from './summarise';

test('asks the model for a summary', async () => {
  const calls: unknown[] = [];
  const fake = { run: async (...args: unknown[]) => (calls.push(args), { response: 'Short.' }) };
  expect(await summarise('A long text', fake as never)).toEqual({ response: 'Short.' });
  expect(calls).toHaveLength(1);
});
```

テスト内で SDK をインポートしても安全です。デフォルトエクスポートは `run` が呼ばれるまで何も解決しません。

## デプロイ

Workers AI を提供するホストは各 Function に名前付きのバインディングを公開し、SDK はローカルストレージと同じように読み取ります。呼び出し料金はホストのアカウントに請求されるので、デプロイするルートには[モデルを実行できるユーザーを制限する](#limit-who-can-run-a-model)で説明したログインと回数制限が必要です。

`upwind deploy` のデプロイと Node.js サーバーには、AI バインディングがありません。デフォルトエクスポートはそこでは例外をスローします。代わりに [Workers AI の REST API](https://developers.cloudflare.com/workers-ai/get-started/rest-api/) を `fetch` で呼び出してください。使えるモデルと入力は同じです。

## トラブルシューティング

| 症状                                                                      | 原因                                                                                 | 対処方法                                                                                                |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `Workers AI is disabled locally; …`                                       | バインディングは宣言済みですが `--remote-ai` が無効か、ビルド中です。                | 認証情報を指定して `upwind dev --remote-ai` を実行し、モデルはリクエスト時だけ呼びます。                |
| `Workers AI could not connect locally; …`                                 | `--remote-ai` を指定したもののセッションが開始できなかったか、認証情報が未設定です。 | アカウント ID、トークンと権限を確認して `upwind dev --remote-ai` を再起動します。                       |
| `` `ai` found no storage published in this run, … ``                      | 通常の `next dev`、`next build`、またはテストランナーを使っています。                | `upwind dev` を使い、テストではテストダブルを渡します。                                                 |
| `` `ai` found no AI binding among the storage published in this run, … `` | コマンドの実行環境に `UPWIND_AI_BINDINGS` が設定されていません。                     | `.env` ではなく実行環境に設定してください。                                                             |
| `` `ai` found 2 AI bindings published — … ``                              | 名前を 2 つ宣言しています。                                                          | `ai('NAME')` を使います。                                                                               |
| `upwind: could not declare local AI bindings (…)`                         | 宣言が、有効かつ未使用の名前の配列になっていません。                                 | JSON を修正します。                                                                                     |
| `Unknown public Workers AI model`                                         | 名前の誤り、廃止されたモデル、非公開モデルのいずれかです。                           | [Cloudflare のモデルカタログ](https://developers.cloudflare.com/workers-ai/models/)で名前を確認します。 |

## 関連ページ

::::cards
:::card{title="ストレージとサービス" href="/docs/storage/overview"}
SDK が公開済みのリソースを見つける仕組みと、デフォルトエクスポートの規則を説明します。
:::

:::card{title="Durable Objects" href="/docs/storage/durable-objects"}
`env` で同じ AI 機能を受け取るクラスについて説明します。
:::

:::card{title="環境変数" href="/docs/develop/environment-variables"}
`UPWIND_AI_BINDINGS` と Cloudflare の認証情報がいつ読み込まれるかを説明します。
:::

:::card{title="SDK リファレンス" href="/docs/reference/sdk"}
`ai`、`AiInference` をはじめとする全エクスポートを紹介します。
:::
::::
