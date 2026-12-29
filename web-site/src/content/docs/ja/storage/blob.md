---
title: オブジェクトストレージ（R2）
sidebar: Blob ストレージ
description: '`@stayingupwind/sdk/blob` でファイルを保存して配信します。Server Actions や Route Handler からのアップロード、範囲指定や ETag に対応したストリーミングダウンロード、一覧取得、マルチパートアップロード、制限、デプロイを扱います。'
---

`@stayingupwind/sdk/blob` はプロジェクトのオブジェクトストレージで、Cloudflare R2 バケットです。アップロードされたファイル、画像、エクスポートデータ、バックアップなどの大きな値を、キーごとに個別の HTTP メタデータと一緒に保存し、ストリームで返します。ローカルでは `upwind dev` と `upwind build` が各プロジェクトに 1 つずつ用意し、`.upwind/` に保存します。デプロイ先ではホストが割り当てたバケットを使います。このページではフォームや Route Handler からのアップロード、適切なヘッダーを付けてファイルを配信する方法、API 全体、デプロイ前の注意点を説明します。

```ts title="app/files/[...key]/route.ts"
import bucket from '@stayingupwind/sdk/blob';

export async function GET(_request: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const object = await bucket.get((await params).key.join('/'));
  if (object === null) return new Response('Not found', { status: 404 });
  return new Response(object.body as unknown as ReadableStream, {
    headers: {
      'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream',
      // アプリのページとして表示せず、必ずダウンロードさせる。ブラウザーでの表示は「ファイルを配信する」を参照。
      'content-disposition': 'attachment',
      'x-content-type-options': 'nosniff',
    },
  });
}
```

SDK では `blob` という名前を使います。`r2` と呼ばないのは、アプリの役割がバイナリーデータの保存で、どの製品に保存するかはデプロイ先が決めるためです。

## 始める前に

- **`upwind dev` と `upwind build` を実行するアプリ。** `next dev` や `next build` を直接実行してもバケットは公開されません。[ストレージとサービス](/docs/storage/overview)を参照してください。
- **`@stayingupwind/sdk` をインストール** します。`upwind` と同じバージョンを使ってください。

  ::pm{type="install" pkg="@stayingupwind/sdk"}

- **アカウントも設定も不要です。** `upwind dev` が起動すると、すぐに空のローカルバケットを使えます。

:::prompt{title="R2 を使ったファイルアップロードを追加する" description="`upwind dev` を使うアプリでコーディングエージェントに貼り付けてください。アップロードフォームと ETag や範囲指定に対応したファイル配信ルートを追加し、両方の動作を確認します。"}
この Next.js アプリにファイルアップロード機能を追加し、Upwind 組み込みのオブジェクトストレージに保存してください。

1. `package.json` から `upwind dev` と `upwind build` が実行され、`@stayingupwind/sdk` が `upwind` と同じバージョンでインストールされていることを確認してください。未インストールならプロジェクトのパッケージマネージャーでインストールしてください。
2. `app/uploads/page.tsx` にページを作成し、`<Suspense>` の内側で Server Component をレンダリングしてください。この Server Component は `connection()`（`next/server` からインポート）を await し、`bucket.list({ prefix: 'uploads/' })` で一覧を取得して（`@stayingupwind/sdk/blob` のデフォルトエクスポートを `bucket` としてインポート）、各オブジェクトに `/files/<key>` へのリンクを付けます。`<input type="file" name="file">` を含むフォームを追加します。Server Action（`'use server'`）は `formData.get('file')` を取得し、空でない `File` 以外を拒否し、`bucket.put('uploads/' + crypto.randomUUID() + '-' + safeName, await file.arrayBuffer(), { httpMetadata })` で保存します。`safeName` は `file.name` から `[A-Za-z0-9._-]` に一致する文字だけを残したものです。その後 `revalidatePath('/uploads')` を呼び出してください。`httpMetadata` は、`file.type` が `image/png`、`image/jpeg`、`image/gif`、`image/webp`、`image/avif`、`application/pdf`、`text/plain` のいずれかの場合だけ `{ contentType: file.type }` とし、それ以外は `{ contentType: 'application/octet-stream', contentDisposition: 'attachment' }` とします。ファイルの種類はブラウザーの申告にすぎず、アップロードされた HTML や SVG をこのアプリのページとして配信してはいけません。
3. `app/files/[...key]/route.ts` に `GET` ハンドラーを作成してください。await して得た `params.key` を `/` で連結し、`bucket.get(key, { onlyIf: request.headers as never, range: request.headers as never })` を呼び出します。`null` なら 404、結果に `body` がなければリクエストに `If-Match` または `If-Unmodified-Since` がある場合に 412、それ以外では 304 を返します。本文があれば `object.body as unknown as ReadableStream` を渡した `Response` を返し、`object.writeHttpMetadata(headers as never)`、`etag: object.httpEtag`、`x-content-type-options: nosniff` でヘッダーを設定します。保存されたコンテンツタイプ（`;` より前を小文字に変換）が上記 7 種類に含まれない場合は `content-disposition: attachment` も追加します。リクエストに `Range` ヘッダーがあり `object.range` が設定されている場合は、ステータス 206 と `content-range` ヘッダーを返してください（`{ offset, length }` と `{ suffix }` の両方に対応）。バケットの型は DOM と異なる Cloudflare の型で、キャストを外すとビルド時の型チェックに通らないので、そのままにしてください。
4. 別途指示がない限り、Next.js の Server Action の本文サイズ上限はデフォルトの 1 MB のままにし、その旨を報告してください。また、`/uploads` にアクセスできる人なら誰でもファイルをアップロードし、すべてのファイルを読み取れるので、デプロイ前にこのアプリのサインインを必須にする必要があることも報告してください。
5. 開発スクリプトをバックグラウンドで起動し、`http://localhost:3000/__upwind/health` が 200 を返すまで待ち、`http://localhost:3000/uploads` にアクセスして 200 が返ることを確認してください。次に `http://localhost:3000/files/does-not-exist` にアクセスして 404 が返ることを確認し、サーバーを停止してください。

ほかのページ、レイアウト、設定ファイルは変更しないでください。作成したファイルと開発サーバーの出力で `upwind:` から始まる行をすべて報告してください。
:::

## バケットを取得する

| インポート                                                                          | 取得できるもの                                                                                                                                           |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import bucket from '@stayingupwind/sdk/blob'`                                      | 名前にかかわらず、今回の実行で公開された唯一の R2 バケット。0 個または複数の場合は初回使用時に例外を投げます。                                           |
| `import { blob } from '@stayingupwind/sdk/blob'` または `from '@stayingupwind/sdk'` | `blob(name: string): R2Bucket \| undefined`。指定した名前のバケットを返します。その名前がない場合や別の種類のストレージの場合は `undefined` を返します。 |

デフォルトエクスポートは [`db` と同じルール](/docs/storage/overview#the-rule-for-a-bare-db)に従い、初回使用時に参照先が決まります。ローカルのデフォルトのバインディング名は `UPWIND_R2` です。どちらの方法でも、ラッパーを介さずに Cloudflare の `R2Bucket` そのものを取得できます。仕様は [Cloudflare の R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/) を参照してください。

## フォームからアップロードする

Server Action はファイルを `File` として受け取ります。フォームがすでにメモリーに読み込んでいるバイト列を `put` に渡します（実行時は `File` 自体でも動作しますが、バケットが使う Cloudflare の `Blob` は DOM の型と異なるため型チェックに通りません）。

```tsx title="app/avatar/page.tsx"
import bucket from '@stayingupwind/sdk/blob';
import { revalidatePath } from 'next/cache';

import { currentUser } from '@/lib/session';

// `image/*` は使わない。画像の一種である SVG にはスクリプトを含められる。
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'];

async function upload(formData: FormData) {
  'use server';
  const user = await currentUser(); // Server Action は公開エンドポイントなので、まずサインインを確認する
  const file = formData.get('avatar');
  if (!(file instanceof File) || file.size === 0) return;
  if (!IMAGE_TYPES.includes(file.type))
    throw new Error('Choose a PNG, JPEG, GIF, WebP or AVIF image');

  await bucket.put(`avatars/${user.id}/${crypto.randomUUID()}`, await file.arrayBuffer(), {
    httpMetadata: { contentType: file.type, cacheControl: 'public, max-age=31536000, immutable' },
    customMetadata: { originalName: file.name },
  });
  revalidatePath('/avatar');
}

export default function Avatar() {
  return (
    <form action={upload}>
      <input type="file" name="avatar" accept={IMAGE_TYPES.join(',')} />
      <button type="submit">アップロード</button>
    </form>
  );
}
```

- **コンテンツタイプは自分で `httpMetadata.contentType` に保存します。** `writeHttpMetadata` はここから値を読み取るため、保存しなければ配信時にも付きません。`file.type` はブラウザーが送信した値なので、許可する種類の場合だけ保存します。[ユーザーがアップロードするファイル](#files-people-upload)を参照してください。
- **ファイル名だけをキーにしないでください。** ブラウザーから送られた値なので、独自のキーを作成し、必要なら名前を `customMetadata` に保存してください。
- **アップロードするユーザーを確認します。** バケットはアプリから渡されたものをそのまま受け取ります。サイトにアクセスできる人なら誰でも Server Action を呼び出せます。`currentUser()` は[認証](/docs/storage/auth#check-who-is-asking-where-you-write)で紹介しているヘルパーです。キーにユーザー ID を含めるとユーザーごとにファイルを分けられます。
- **Next.js はデフォルトで Server Action の本文を 1 MB に制限します。** フォームのエンコード分も含みます。`next.config` の `experimental.serverActions.bodySizeLimit` で上限を引き上げるか（例として `'10mb'`）、大きなファイルは Route Handler 経由でアップロードしてください。

```ts title="next.config.ts"
import type { NextConfig } from 'next';

const config: NextConfig = {
  // プロジェクトの既存の adapterPath はそのまま残す
  experimental: { serverActions: { bodySizeLimit: '10mb' } },
};

export default config;
```

## Route Handler からアップロードする

Route Handler には Next.js 独自の本文サイズ制限がないので、自分で制限します。受信しながらバイト数を数え、上限を超えたら読み取りをやめます。読み取った内容は次のように保存します。

```ts title="app/api/uploads/[name]/route.ts"
import bucket from '@stayingupwind/sdk/blob';

import { auth } from '@/auth';

// ブラウザーが何も実行せずに表示できる種類。HTML と SVG は含めない。
const INLINE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'application/pdf',
  'text/plain',
]);

const MAX_BYTES = 10 * 1024 * 1024; // 10 MiB

/** 本文を返す。`limit` バイトを超えたら `null` を返し、それ以上はメモリーに保持しない。 */
async function readAtMost(request: Request, limit: number): Promise<Uint8Array | null> {
  // 申告された長さは信用できないが、すでに上限を超えていれば読み取る前に拒否できる。
  if (Number(request.headers.get('content-length')) > limit) return null;
  if (request.body === null) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export async function PUT(request: Request, { params }: { params: Promise<{ name: string }> }) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  const { name } = await params;
  if (!/^[\w.-]{1,200}$/.test(name)) return new Response('Bad name', { status: 400 });

  const body = await readAtMost(request, MAX_BYTES);
  if (body === null) return new Response('Too large', { status: 413 });

  // 種類はクライアントが決める。許可したものだけを保持し、ほかはすべてダウンロードさせる。
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
  // ユーザー専用のプレフィックスを付け、別のユーザーのファイルを上書きできないようにする。
  const object = await bucket.put(`uploads/${session.user.id}/${name}`, body, {
    httpMetadata: INLINE_TYPES.has(type)
      ? { contentType: type }
      : { contentType: 'application/octet-stream', contentDisposition: 'attachment' },
  });
  return Response.json({ key: object.key, size: object.size, etag: object.etag }, { status: 201 });
}
```

```console
$ curl -X PUT --data-binary @report.pdf -H 'content-type: application/pdf' \
    -H "cookie: $SESSION_COOKIE" http://localhost:3000/api/uploads/report.pdf
{"key":"uploads/<user id>/report.pdf","size":48213,"etag":"…"}
```

`$SESSION_COOKIE` は、アプリにサインインしたブラウザーの開発者ツールからコピーした `cookie` ヘッダーの値です。これがないとルートは 401 を返します。

このルートは `put` の前に本文をメモリーに保持します。Function のメモリーには限りがあるため、クライアントの申告にかかわらず最大 `MAX_BYTES` までしか読み取らず、超過すると 413 を返します。サイズを制限していない本文に `await request.arrayBuffer()` を呼び出さないでください。一度に保持したいサイズを超えるファイルには、各パートに上限を設定した[マルチパートアップロード](#upload-in-parts)を使います。

:::note[`request.body` をそのまま `put` に渡さない理由]
R2 が `ReadableStream` を受け取れるのは、長さが事前に分かっている場合だけです。`upwind dev` ではリクエスト本文が長さ不明のストリームとしてローカルバケットに届くため、`put` が拒否します。`string`、`ArrayBuffer`、型付き配列、`Blob`（`File` も含む）なら常に使えます。
:::

:::caution[`upwind dev` では、ルートに一致する `proxy.ts` があると大きな本文が途中で切れます]
`proxy.ts` の実行中、Next.js のサーバーはリクエスト本文を最大 10 MB まで保持し、ルートはその保持された分だけを読み取ります。それより大きなアップロードは末尾が欠けて届き、`Content-Length` もそれに合わせて書き換えられるため、上のルートは欠けた内容をそのまま保存します。手がかりは、ログに出る `Request body exceeded 10MB for /api/uploads/…` という警告だけです。

`next.config` の `experimental.proxyClientMaxBodySize` を自分で設けた上限より大きくするか（ここでの 10 MiB なら `'11mb'`）、proxy の `matcher` からこのルートを外してください。デプロイした Function、`upwind preview`、Node.js ターゲットでは、ルートに本文全体が渡されます。
:::

アップロードを誰に許可するかは自分で決めます。上のルートのように、`put` の前にセッション、サイズ、種類を確認します。クライアントが設定する `Content-Length` に頼らず、実際に読み取ったバイト数を数えてください。

## ファイルを配信する

`get` で返されるオブジェクトの `body` はストリームなので、そのまま `Response` に渡せます。ファイルをメモリーに保持する必要はありません。リクエストのヘッダーを `onlyIf` と `range` に渡すと、R2 が条件付きリクエストと範囲リクエストに応答します。

```ts title="app/files/[...key]/route.ts"
import bucket from '@stayingupwind/sdk/blob';

// アップロードルートと同じ一覧。ブラウザーが何も実行せずに表示できる種類。
const INLINE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'application/pdf',
  'text/plain',
]);

export async function GET(request: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const key = (await params).key.join('/');
  // `as never` を使うのは、バケットが使う Cloudflare の `Headers` が DOM の型と異なるため。
  const conditions = request.headers as never;
  const object = await bucket.get(key, { onlyIf: conditions, range: conditions });
  if (object === null) return new Response('Not found', { status: 404 });

  const headers = new Headers();
  object.writeHttpMetadata(headers as never); // 保存された content-type、cache-control などを設定
  headers.set('etag', object.httpEtag);
  // 保存内容にかかわらず、ファイルをアプリのページとして実行させない。種類の自動判別を無効にし、
  // 許可した種類以外はダウンロードさせる。
  headers.set('x-content-type-options', 'nosniff');
  const type = object.httpMetadata?.contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!INLINE_TYPES.has(type)) headers.set('content-disposition', 'attachment');

  // 条件により本文がない。If-Match または If-Unmodified-Since の条件を満たさない場合は 412。
  // If-None-Match が一致、または If-Modified-Since 以降の更新がなければクライアント側が最新なので 304。
  if (!('body' in object)) {
    const precondition =
      request.headers.has('if-match') || request.headers.has('if-unmodified-since');
    return new Response(null, { status: precondition ? 412 : 304, headers });
  }

  // Range ヘッダーが送信され、R2 がオブジェクトの一部を返した。
  if (request.headers.has('range') && object.range) {
    const { range } = object;
    const start = 'suffix' in range ? object.size - range.suffix : (range.offset ?? 0);
    const length = 'suffix' in range ? range.suffix : (range.length ?? object.size - start);
    headers.set('content-range', `bytes ${start}-${start + length - 1}/${object.size}`);
    return new Response(object.body as unknown as ReadableStream, { status: 206, headers });
  }
  return new Response(object.body as unknown as ReadableStream, { headers });
}
```

- **キャストが必要なのは TypeScript のためだけです。** SDK が返す Cloudflare の型（`@cloudflare/workers-types`）の `Headers` と `ReadableStream` は、Next.js アプリの `Request` と `Response` で使う DOM の型と異なるため、キャストがないと `next build` に通りません。実行時は同じオブジェクトです。

- **`writeHttpMetadata(headers)`** は保存済みの `contentType`、`contentLanguage`、`contentDisposition`、`contentEncoding`、`cacheControl`、`cacheExpiry` を対応する HTTP ヘッダーとして書き込みます。
- **`httpEtag`** は HTTP 用に引用符を付けた ETag です。`etag` は同じ値から引用符を外したものです。
- **読み取りはクライアントに合わせて進みます。** ファイルは、クライアントが受け取る速さに合わせて R2 から読み取られます。0.9.0 までの Node.js ランタイムのルートは R2 が送る速さで読み取るため、受け取りの遅いクライアントにまだ渡していない分が Function のメモリーに残ります。
- **バケットは非公開です。** 中身にはアプリのルートを通じてしかアクセスできないため、誰が何を読み取れるかはルートで決めます。

### ユーザーがアップロードするファイル

ブラウザーはアプリと同じオリジンから配信されたファイルを、そのアプリのページとして扱います。誰かがアップロードした HTML や SVG をインラインで配信すると、そのスクリプトがユーザーの Cookie を使い、アプリの一部として実行されます。上の例では 2 か所でこれを防いでいます。

- **アップロード時** は、クライアントが送った種類のうち、ブラウザーが何も実行せずに表示できる PNG、JPEG、GIF、WebP、AVIF、PDF、プレーンテキストだけを保持します。ほかはすべて `application/octet-stream` に `contentDisposition: 'attachment'` を付けて保存します。`image/*` だけでは不十分です。`image/svg+xml` は画像ですが、スクリプトを含められるからです。
- **配信時** は、すべてのファイルに `x-content-type-options: nosniff` を付けてブラウザーに保存済みの種類を守らせ、上記以外の種類には `content-disposition: attachment` も付けます。チェックの導入前や別のコードで保存されたオブジェクトも保護できます。

ほかの種類のファイルをブラウザーで表示するには、アプリの Cookie を持たない別のオリジンから配信してください。また、アップロードを誰に許可するかを決め、`put` の前にセッションを確認してください。

- **本文の読み取りは 1 回だけです。** `object.body` はストリームです。コード内で内容を使いたい場合は、代わりに `await object.text()`、`.json()`、`.arrayBuffer()`、`.bytes()`、`.blob()` のいずれかで読み取ります。読み取り済みかどうかは `bodyUsed` で分かります。

`head(key)` は本文を除く同じオブジェクトか `null` を返します。キーの存在確認やサイズ、メタデータの取得を低コストで行えます。

## API

| メソッド                               | 戻り値                                                                                    | 動作                                                                    |
| -------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `head(key)`                            | `Promise<R2Object \| null>`                                                               | メタデータだけを取得。                                                  |
| `get(key, options?)`                   | `Promise<R2ObjectBody \| null>`。`onlyIf` の条件を満たさない場合は `R2Object`（本文なし） | オブジェクトと本文を取得。                                              |
| `put(key, value, options?)`            | `Promise<R2Object>`。`onlyIf` の条件を満たさない場合は `null`                             | キーの既存の内容を置き換えて保存。                                      |
| `delete(keys)`                         | `Promise<void>`                                                                           | キーを 1 つ、または配列で複数削除。キーがなくてもエラーにはなりません。 |
| `list(options?)`                       | `Promise<R2Objects>`                                                                      | キーの順に 1 ページずつ取得。                                           |
| `createMultipartUpload(key, options?)` | `Promise<R2MultipartUpload>`                                                              | マルチパートアップロードを開始。                                        |
| `resumeMultipartUpload(key, uploadId)` | `R2MultipartUpload`                                                                       | 別のリクエストで再開。                                                  |

`put` は `string`、`ArrayBuffer`、`ArrayBufferView`、`Blob`、長さが分かっている `ReadableStream`、または `null` と、次のオプションを受け取ります。

| `put` のオプション                          | 型                                                                                                                        | 動作                                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `httpMetadata`                              | `{ contentType?, contentLanguage?, contentDisposition?, contentEncoding?, cacheControl?, cacheExpiry? }` または `Headers` | 保存され、`writeHttpMetadata` で取り出せます。                                              |
| `customMetadata`                            | `Record<string, string>`                                                                                                  | 独自のキーと値のペア。オブジェクトと一緒に返ります。                                        |
| `onlyIf`                                    | `{ etagMatches?, etagDoesNotMatch?, uploadedBefore?, uploadedAfter? }` または `Headers`                                   | 現在のオブジェクトが条件に一致する場合だけ保存し、それ以外では `put` が `null` を返します。 |
| `md5`、`sha1`、`sha256`、`sha384`、`sha512` | `ArrayBuffer` または 16 進数の `string`                                                                                   | R2 が内容を照合し、不一致なら拒否します。指定できるのは 1 つだけです。                      |
| `storageClass`                              | `string`                                                                                                                  | オブジェクトの Cloudflare ストレージクラス。                                                |
| `ssecKey`                                   | `ArrayBuffer` または `string`                                                                                             | 独自の鍵で暗号化します。読み取り時にも同じ鍵が必要になります。                              |

`get` は `onlyIf`（上記と同じ）、`range`（`{ offset, length? }`、`{ offset?, length }`、`{ suffix }`、または `Range` ヘッダー付きの `Headers`）、`ssecKey` を受け取ります。

`R2Object` は `key`、`version`、`size`、`etag`、`httpEtag`、`checksums`、`uploaded`（`Date`）、`httpMetadata`、`customMetadata`、`range`（範囲指定した `get` の場合）、`storageClass`、`writeHttpMetadata(headers)` を持ちます。

## オブジェクトを一覧表示する

| `list` のオプション | 型                                       | 動作                                                                                                              |
| ------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `prefix`            | `string`                                 | 指定した文字列で始まるキーだけを取得します。                                                                      |
| `delimiter`         | `string`                                 | この文字を区切りとしてフォルダーのようにキーをまとめます。配下のキーは `delimitedPrefixes` にまとめて返されます。 |
| `limit`             | `number`                                 | 1 ページのオブジェクト数。上限とデフォルトはどちらも 1000 です。                                                  |
| `cursor`            | `string`                                 | 前のページの `cursor` を指定します。                                                                              |
| `startAfter`        | `string`                                 | 指定したキーより後のキーだけを取得します。                                                                        |
| `include`           | `('httpMetadata' \| 'customMetadata')[]` | 各オブジェクトに指定した項目を含めます。指定しなければ省略されます。                                              |

戻り値は `{ objects, delimitedPrefixes, truncated, cursor }` です。`cursor` は `truncated` が `true` の間だけ含まれます。

```ts title="lib/folders.ts"
import bucket from '@stayingupwind/sdk/blob';

/** `folder/` の直下にあるファイルとサブフォルダー。 */
export async function browse(folder: string) {
  const files: { key: string; size: number }[] = [];
  const folders: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: `${folder}/`, delimiter: '/', cursor });
    files.push(...page.objects.map(({ key, size }) => ({ key, size })));
    folders.push(...page.delimitedPrefixes);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
  return { files, folders };
}
```

## マルチパートアップロード

マルチパートアップロードでは、大きなオブジェクトを複数のパートに分けて送信し、最後に結合します。パートごとに別のリクエストを使うこともできます。最後以外のパートはすべて 5 MiB 以上で同じサイズにし、最後のパートはそれ以下にしてください。

```ts title="lib/multipart.ts"
import bucket from '@stayingupwind/sdk/blob';

const PART = 10 * 1024 * 1024;

export async function putLarge(key: string, data: Uint8Array, contentType: string) {
  const upload = await bucket.createMultipartUpload(key, { httpMetadata: { contentType } });
  try {
    const parts = [];
    for (let offset = 0, number = 1; offset < data.byteLength; offset += PART, number += 1) {
      parts.push(await upload.uploadPart(number, data.subarray(offset, offset + PART)));
    }
    return await upload.complete(parts);
  } catch (error) {
    await upload.abort();
    throw error;
  }
}
```

ブラウザーから 1 リクエストにつき 1 パートずつ送るなど、複数のリクエストに分ける場合は、最初のリクエストでアップロードを作成して `uploadId` を返します。各パートのリクエストで `bucket.resumeMultipartUpload(key, uploadId).uploadPart(n, body)` を呼び出し、得られた `{ partNumber, etag }` を返します。最後のリクエストでそれらをまとめて `complete(parts)` に渡します。パート番号は 1 から始まります。

## ローカルでの動作

- **デフォルトのバケットは `UPWIND_R2` です。** `.upwind/` に保存され、`upwind dev` と `upwind build` で共有されます。再起動してもオブジェクトは残ります。空の状態からやり直すには `.upwind/` を削除します。
- **設定ファイルに書いたバケットも使えます。** `deploy.storage` と `deploy.bindings` の R2 バケットは、`UPWIND_R2` の代わりに、それぞれの名前でローカルにバインドされます。そのうち 1 つが `UPWIND_R2` のオブジェクトを引き継ぎます。[1 つのプロジェクトで 2 つのデータベースを使う](/docs/storage/overview#two-databases-in-one-project)を参照してください。
- **API は同じです。** 条件や範囲を指定した読み取り、メタデータ、区切り文字付きの `list`、マルチパートアップロードはデプロイ先と同じように動作し、R2 が拒否するものはローカルランタイムも拒否します（[制限](#limits)を参照）。
- **一度に使えるのは 1 プロセスだけです。** `upwind dev` の実行中に同じプロジェクトで `upwind build` を実行すると、ストレージは使えません。ビルド前に開発サーバーを停止してください。
- **`next dev` や `next build` の直接実行、テストランナーではバケットが使えません。** デフォルトエクスポートは `` `blob` found no storage published in this run, so there is no R2 bucket to reach: … `` という例外を投げます。
- **S3 API や署名付き URL は使えません。** バインディングは署名付き URL を生成できません。自作のルートを通じてアップロードとダウンロードを行ってください。

## デプロイ

既存の R2 バケットを使う場合は、[`deploy.bindings` に指定します](/docs/deploy/cloudflare#stores-you-already-have)。`upwind deploy` で新しく作る場合は、次の例のように `deploy.storage` に指定します。

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    storage: { UPWIND_R2: 'r2' },
  },
};
```

- **初回に空の非公開 R2 バケットがアカウント内に作成されます。** プロジェクト名が `shop` なら、`UPWIND_R2` はバケット `shop-r2-upwind-r2` に対応します。以降のデプロイでは毎回このバケットを見つけ、新しいデプロイのすべての Function にバインドします。`.upwind/` は一切アップロードされません。
- **トークンには Workers R2 Storage: Edit 権限が必要です。** これはすべてのデプロイに必要な権限です。[Cloudflare にデプロイする](/docs/deploy/cloudflare)を参照してください。
- **デプロイ用のバケットとは別です。** `upwind deploy` は各デプロイのファイルを専用のバケット（`shop-artifacts`）に保存します。アプリのバケットにはアプリのコードで保存したものだけが入ります。
- **プロジェクトのデプロイを削除しても残ります。** `upwind destroy --yes` で中のすべてのオブジェクトごと削除されるのは `--include-storage` を付けた場合だけです。
- **`upwind preview` は同じ名前で新しい空のバケットをバインドします。** プレビューを停止すると消えます。

`upwind deploy` 以外のホストは独自のバケットを割り当て、SDK はそれを同じ方法で読み取ります。ネイティブ Node.js ターゲットには R2 バケットがなく、`deploy.storage` を指定するとビルドが拒否されます。

## 制限

以下は R2 の制限です。ローカルバケットにも同じ制限が適用されます。最新の情報は [Cloudflare の R2 の制限](https://developers.cloudflare.com/r2/platform/limits/)で確認してください。

| 制限項目                           | 値                                                                          |
| ---------------------------------- | --------------------------------------------------------------------------- |
| キーのサイズ                       | 1024 バイト                                                                 |
| 1 回の `put`                       | 5 GiB から 5 MiB を引いたサイズ。超える場合はマルチパートアップロードが必要 |
| マルチパートの各パート             | 最後以外はすべて 5 MiB 以上で同じサイズ。最後のパートはそれ以下             |
| `customMetadata`（キーと値の合計） | 8 KiB                                                                       |
| `list` の 1 ページのオブジェクト数 | 1000                                                                        |

R2 に届く前に 2 つの制限も適用されます。Next.js の Server Action の本文サイズ上限（デフォルト 1 MB）と、プランによって異なる Cloudflare の Function のリクエスト本文サイズ上限（[Workers の制限](https://developers.cloudflare.com/workers/platform/limits/)）です。また、`arrayBuffer()` で読み取った本文は Function のメモリー使用量に含まれます。

## トラブルシューティング

| 表示や症状                                                                                                                                                        | 原因                                                                                                                        | 対処方法                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `` `blob` found no storage published in this run, … ``                                                                                                            | `next dev` や `next build` の直接実行、テストランナー、またはデプロイ時のビルドによるプリレンダリング中に実行されています。 | `upwind dev` と `upwind build` を使い、デプロイ先ではリクエスト時に読み取ってください。                                                                                                     |
| `` `blob` found 2 R2 buckets published — … — and will not choose between them ``                                                                                  | バケットが 2 つ公開されています。                                                                                           | `blob('NAME')` を使ってください。                                                                                                                                                           |
| `put` で `TypeError: Provided readable stream must have a known length (request/response body or readable half of FixedLengthStream)`                             | ストリームの長さが不明です。                                                                                                | [Route Handler からアップロードする](#upload-from-a-route-handler)のようにサイズを制限して本文を読み取るか、`await file.arrayBuffer()` を渡すか、マルチパートアップロードを使ってください。 |
| Server Action で大きなファイルのアップロードに失敗する                                                                                                            | Next.js の Server Action の本文サイズ上限が 1 MB です。                                                                     | `experimental.serverActions.bodySizeLimit` を引き上げるか、Route Handler 経由でアップロードしてください。                                                                                   |
| `upwind dev` で、10 MB を超えるアップロードが末尾の欠けた状態で保存される                                                                                         | ルートに一致する `proxy.ts` があり、Next.js がその実行中に本文を 10 MB までしか保持しません。                               | [Route Handler からアップロードする](#upload-from-a-route-handler)のように `experimental.proxyClientMaxBodySize` を引き上げてください。                                                     |
| ファイルがダウンロードされたり、テキストとして表示されたりする                                                                                                    | `contentType` が保存されていないか、ルートがインライン表示する種類ではありません。                                          | 許可された `httpMetadata.contentType` を保存してください。[ユーザーがアップロードするファイル](#files-people-upload)を参照してください。                                                    |
| `list` のオブジェクトで `httpMetadata` と `customMetadata` が空                                                                                                   | 指定しなければ省略されます。                                                                                                | `include: ['httpMetadata', 'customMetadata']` を渡してください。                                                                                                                            |
| 型チェックで `Argument of type 'Headers' is not assignable …` または `Argument of type 'ReadableStream<any>' is not assignable to parameter of type 'BodyInit …'` | バケットの型は Cloudflare のもので DOM の型と異なります。                                                                   | [ファイルを配信する](#serve-a-file)のように受け渡し部分でキャストしてください。                                                                                                             |

## 関連ページ

::::cards
:::card{title="ストレージとサービス" href="/docs/storage/overview"}
SDK がストレージを見つける仕組み、`.upwind/`、ビルド時のストレージ、`deploy.storage`。
:::

:::card{title="キーバリューストア（KV）" href="/docs/storage/kv"}
各地から読み取られる小さな値を、利用者の近くでキャッシュします。
:::

:::card{title="データベース（D1）" href="/docs/storage/database"}
ファイルごとの所有者、名前、サイズなどの情報を SQL で管理します。
:::

:::card{title="SDK リファレンス" href="/docs/reference/sdk"}
`blob`、`published` をはじめとするすべてのエクスポートとシグネチャー。
:::
::::
