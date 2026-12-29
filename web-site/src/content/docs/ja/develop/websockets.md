---
title: WebSocket
description: Cloudflare の `WebSocketPair`、Durable Object、既存の `ws` や Socket.IO サーバーを使って、App Router の Route Handler で WebSocket 接続を受け付けます。`upwind dev`、プレビュー、デプロイ先で動作します。
---

WebSocket の Route Handler は通常の App Router の `GET` です。アップグレード要求を受けると通常の HTTP レスポンスの代わりにステータス `101` とソケットを返します。Upwind は Next.js のルーティング、ミドルウェア、Cookie の処理とエッジを通じて、その `101` をクライアントに届けます。同じルートが `upwind dev`、`upwind preview`、Cloudflare で動きます。ここでは接続を受け付ける 3 つの方法と、ルートに届く前の処理、制限を説明します。

## 始める前に

- **`upwind`、`@stayingupwind/adapter`、`@stayingupwind/sdk` のバージョンをそろえます。**
- **App Router のプロジェクトを使います。** WebSocket ハンドラーは App Router の Route Handler（`app/**/route.ts`）です。Pages Router の API ルートは対象外です。
- **`ws` や Socket.IO サーバーを使う場合**は `ws` 8.23.4 以降の 8.x が必要です。Socket.IO には `socket.io` と `engine.io` も必要です。クライアントが送る内容はプロジェクトの `ws` が読み取ります。[それより古い版](https://github.com/websockets/ws/releases/tag/8.23.4)では、クライアントがわずかな通信でサーバーに大きな負荷をかけられます。Upwind 0.10.0 で `ws` の最低バージョンが 8.22.0 から 8.23.4 に上がりました。

:::prompt{title="WebSocket のエコールートを追加する" description="Upwind プロジェクトで作業中のコーディングエージェントに貼り付けてください。ネイティブ WebSocket の Route Handler を追加し、`upwind dev` で動作を確認します。"}
この Next.js アプリに Upwind の WebSocket Route Handler を使ってエコーエンドポイントを追加し、ローカルで動作することを確認してください。

1. `node_modules/upwind/package.json` のバージョンが 0.9.0 以降か確認してください。それより古ければ作業を止め、Upwind を更新するよう私に知らせてください。
2. 次の内容で `app/api/echo/route.ts` を作成してください。
   - `async function GET(request: Request)` をエクスポートします。
   - `request.headers.get('upgrade')?.toLowerCase()` が `'websocket'` でなければ `new Response('Upgrade required', { status: 426 })` を返します。これでルートも動的になります。
   - それ以外は `const pair = new WebSocketPair()` でペアを作り、`pair[1].accept()` を呼び、`pair[1]` に `message` リスナーを追加します。リスナーは `echo:` の後に受信した文字列を付けて送り返します。最後に `return new Response(null, { status: 101, webSocket: pair[0] })` とします。
   - TypeScript が `WebSocketPair` やレスポンスオプションの `webSocket` を認識しなければ、`any` は使わず、`@cloudflare/workers-types` から必要な宣言を `.d.ts` ファイルに追加してください。
3. プロジェクトに `proxy.ts` や `middleware.ts` がある場合、マッチャーに該当して `/api/echo` に独自のレスポンスを返してしまわないことを確認してください。
4. このプロジェクトで使うパッケージマネージャーで `dev` スクリプトを起動し、`http://localhost:3000/__upwind/health` が 200 を返すまで待ってください。グローバルの `WebSocket` を使う短い Node.js スクリプトで `ws://localhost:3000/api/echo` に接続し、`hi` を送って `echo:hi` が返ることを確認してください。通常の `curl -i http://localhost:3000/api/echo` が 426 を返すことも確認し、開発サーバーを停止してください。

`next.config.*` やほかのルート、コンポーネントは変更しないでください。追加したファイルと 2 つの確認結果を報告してください。
:::

## 接続を受け付ける

WebSocket の Route Handler には次の条件があります。

- **App Router の `GET` であること。** `app/**/route.ts` に置きます。
- **動的であること。** リクエストヘッダーを読むか、`next/server` の `await connection()` を使います。アップグレードはプリレンダリングしたり、HTTP レスポンスとしてキャッシュしたりできません。
- **受け付けるときは `webSocket` とステータス `101` を返すこと。** それ以外のレスポンスは接続を拒否します。

### `WebSocketPair` を使う

Cloudflare のネイティブ API を使い、ペアを作成して片方で接続を受け付け、もう一方を返します。

```ts title="app/api/chat/[room]/route.ts"
export async function GET(request: Request, { params }: { params: Promise<{ room: string }> }) {
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
    return new Response('Upgrade required', { status: 426 });
  }
  const { room } = await params;
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.addEventListener('message', (event) => {
    server.send(typeof event.data === 'string' ? `${room}:${event.data}` : event.data);
  });
  return new Response(null, { status: 101, webSocket: client });
}
```

Next.js アプリの TypeScript は、`WebSocketPair` も `Response` の `webSocket` オプションも認識しません。どちらも Cloudflare の型を使って宣言します。

::pm{type="install" pkg="@cloudflare/workers-types" dev}

```ts title="workers-websocket.d.ts"
import type { WebSocket as WorkersWebSocket } from '@cloudflare/workers-types';

declare global {
  const WebSocketPair: new () => { 0: WorkersWebSocket; 1: WorkersWebSocket };

  interface ResponseInit {
    webSocket?: WorkersWebSocket | null;
  }
}
```

- **`101` のヘッダーと Cookie は維持されます。** `set-cookie` と、`next/headers` の `cookies()` で設定した Cookie は、ほかのレスポンスと同様に Next.js がマージし、ハンドシェイクとともにクライアントに届きます。
- **サブプロトコルは、クライアントが提示したものだけを返せます。** リクエストの `sec-websocket-protocol` ヘッダーに候補が並ぶので、その 1 つを `101` の同じ名前のヘッダーで返します。提示していないものが返ると、ブラウザーは接続を閉じます。
- **ソケットはこの isolate 内にあります。** この Function のインスタンスが保持している間だけ存在します。チャットルームやブロードキャストなど、多数の接続を連携させるには Durable Object が必要です。

### Durable Object を使う

アップグレード要求を Durable Object に転送し、`fetch()` の応答をそのまま返します。ソケットはオブジェクトが保持するため、同じルームの全クライアントが同じオブジェクトに接続できます。[ハイバネーション API](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) を使うと、次のメッセージが届くまでオブジェクトを休止できます。

```ts title="app/api/room/route.ts"
import { durableObject } from '@stayingupwind/sdk/durable-object';

import { auth } from '@/auth';

export async function GET(request: Request) {
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
    return new Response('Upgrade required', { status: 426 });
  }
  // ハンドシェイクにはブラウザーの Cookie が付く。サインイン済みのユーザーだけが入室できる
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  const rooms = durableObject('CHAT');
  if (!rooms) throw new Error('CHAT namespace not published');
  const response = await rooms
    .get(rooms.idFromName('lobby'))
    .fetch(request.url, { headers: request.headers });
  // Cloudflare の Response 型は `next build` が Route Handler の検証に使う DOM の型とは異なる
  return response as unknown as Response;
}
```

```ts title="src/chat.ts"
/// <reference types="@cloudflare/workers-types" />
import { DurableObject } from 'cloudflare:workers';

export class Chat extends DurableObject {
  fetch() {
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    for (const peer of this.ctx.getWebSockets()) peer.send(message);
  }
}
```

クラスはホストに登録し、ローカルでは `UPWIND_DURABLE_OBJECTS` で登録します。[Durable Objects](/docs/storage/durable-objects) を参照してください。

### 既存の `ws` サーバーを使う

Node.js の `upgrade` イベント向けに書いたコードでは、`@stayingupwind/sdk/websocket` が Node.js 形式のアップグレード用コールバックをネイティブソケットにつなぎます。オプションのピア依存関係と、その型をインストールします。

::pm{type="install" pkg="ws"}

::pm{type="install" pkg="@types/ws" dev}

```ts title="app/api/socket/route.ts"
import { handleNodeWebSocket } from '@stayingupwind/sdk/websocket';
import { WebSocketServer } from 'ws';

const server = new WebSocketServer({ noServer: true, perMessageDeflate: false });

export function GET(request: Request) {
  // 接続を受け付ける前にリクエストの Origin とユーザーの認証情報を確認する
  return handleNodeWebSocket(request, (req, socket, head) => {
    server.handleUpgrade(req, socket, head, (ws) => {
      ws.on('error', console.error);
      ws.on('message', (data, binary) => ws.send(data, { binary }));
    });
  });
}
```

```ts
function handleNodeWebSocket(
  request: Request,
  upgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => void | Promise<void>,
): Promise<Response>;
```

| 状況                                                                    | 応答                                                               |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `GET` 以外、または `upgrade: websocket` がない                          | `upgrade: websocket` を付けて `426` `Expected a WebSocket upgrade` |
| `sec-websocket-version` が `13` 以外、または `sec-websocket-key` が不正 | `400` `Invalid WebSocket handshake`                                |
| コールバックが HTTP で拒否を返す（`verifyClient` からの `401` など）    | そのレスポンスのステータス、ヘッダー、Cookie、ボディー             |
| コールバックが接続を受け付ける                                          | `101` とネイティブソケット                                         |
| コールバックが例外を投げる、または Promise が拒否される                 | 戻り値の Promise が拒否され、Next.js がエラーを報告                |

- **`ws` を読み込むのは有効なアップグレード要求が届いた後だけです。** ほかの SDK エントリーポイントをインポートしても読み込まれません。読み込んだ `ws` に `Receiver` と `Sender` のエクスポートがないと `handleNodeWebSocket requires ws >=… <9 with Receiver and Sender exports` で失敗します。`ws` がインストールされていなければ、`ws` 自体のインポートが失敗します。
- **Workers ランタイムか `upwind dev` が必要です。** ほかの環境では `handleNodeWebSocket requires a Workers runtime or upwind dev` で失敗します。
- **`head` は常に空の `Buffer` です。** 非同期の `verifyClient` コールバックは完了を待ちます。
- :badge[次のリリース]{tone="next"} **`req.socket.remoteAddress` は訪問者のアドレスです。** [アプリがヘッダーで読み取るアドレス](/docs/concepts/requests#the-visitors-address)と同じ値です。0.11.0 以前では、誰からの接続でも `127.0.0.1` になります。
- **サーバーは起動しません。** ヘルパーはポートで待ち受けず、追加のネットワークリクエストも送りません。

ビルド時に `ws` 内で `a load the bundler could not follow` と表示されたら、Upwind 自身の WebSocket テストアプリと同様、`next.config` の `serverExternalPackages` に `ws` を追加してください。Socket.IO の場合は `socket.io` と `engine.io` も追加します。

### Socket.IO を使う

Socket.IO は自分で作成した Engine.IO サーバーにバインドし、専用の HTTP サーバーは持ちません。この 2 つを、`ws` とクライアントとともにインストールします。

::pm{type="install" pkg="ws socket.io engine.io socket.io-client"}

```ts title="app/api/socketio/route.ts"
import { handleNodeWebSocket } from '@stayingupwind/sdk/websocket';
import { Server as Engine } from 'engine.io';
import { Server } from 'socket.io';

const engine = new Engine({
  transports: ['websocket'],
  allowUpgrades: false,
  perMessageDeflate: false,
});
const io = new Server({ serveClient: false });
io.bind(engine);
io.on('connection', (socket) => {
  socket.on('echo', (value) => socket.emit('echo', value));
});

export function GET(request: Request) {
  return handleNodeWebSocket(request, (req, socket, head) => {
    engine.handleUpgrade(req, socket, head);
  });
}
```

クライアントもトランスポートに WebSocket を選び、ルートのパスにそのまま接続する必要があります。既定ではパスの末尾にスラッシュを付けるため、Next.js がリダイレクトを返しますが、WebSocket のハンドシェイクはリダイレクトをたどりません。

```tsx title="app/chat/client.tsx"
'use client';

import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';

export function Echo() {
  const [last, setLast] = useState('');
  useEffect(() => {
    const socket = io({
      path: '/api/socketio',
      addTrailingSlash: false,
      transports: ['websocket'],
    });
    socket.on('connect', () => socket.emit('echo', 'hello'));
    socket.on('echo', setLast);
    return () => {
      socket.disconnect();
    };
  }, []);
  return <p>{last}</p>;
}
```

`next.config` で `trailingSlash: true` を設定している場合は、`addTrailingSlash` を外してください。

Engine.IO 自身のハートビートパケットは使えます。HTTP ロングポーリングとポーリングからのアップグレードには対応しません。

## ルートに届く前の処理

アップグレード要求も通常のリクエストと同じ順序でルーティングされます。

1. **エッジ。** アップグレード要求には静的ファイル、画像、プリレンダリング済みシェルでは応答せず、Function に渡します。[ルートゲート](/docs/develop/route-gates)は通常どおり実行されます。
2. **`proxy.ts` または `middleware.ts`。** リクエストの読み取りとリライト、リクエストヘッダーの追加、Cookie の設定ができます。**ここで HTTP レスポンスを返すとハンドシェイクを拒否します。** 接続を拒否するには `new Response('not authorized', { status: 403 })` を返します。
3. **`next.config` のリライトとヘッダー。**
4. **Route Handler。** `101` で接続を受け付け、ほかの応答で拒否します。

```ts title="proxy.ts"
import { NextResponse, type NextRequest } from 'next/server';

export function proxy(request: NextRequest) {
  if (!request.cookies.has('session')) {
    return new Response('not authorized', { status: 403 });
  }
  return NextResponse.next();
}

export const config = { matcher: ['/api/socket', '/api/room'] };
```

アップグレードでは常にルートを直接呼び出します。プリレンダリング結果やキャッシュ済みレスポンスから読み込むことも、そこに保存することもありません。ハンドラー内のデータキャッシュと再検証はほかと同様に動きます。

## 開発、プレビュー、デプロイ先での動作

| 実行場所                              | 動作                                                                                                                                                                                                                                                                                                      |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind dev`                          | 設定不要です。ローカルランタイムで `WebSocketPair` と `101` レスポンスがデプロイ先と同様に動きます。Next.js が自身の HMR ソケットと開発時のオリジン検査を先に処理し、その後アップグレード要求は `proxy.ts` を含むルーティングを通ります。開発サーバーを停止または再起動すると、受け付けた接続は閉じます。 |
| `next dev`                            | 後述の開発用プリロードが必要です。                                                                                                                                                                                                                                                                        |
| `upwind preview`                      | デプロイ先と同じ構成で、Miniflare 上のエッジの後ろにビルド済みの Function が置かれます。                                                                                                                                                                                                                  |
| `upwind deploy`                       | エッジはルートを含む Function にアップグレード要求を渡し、Cloudflare が受け付けた接続を管理します。                                                                                                                                                                                                       |
| Node.js ターゲット（`--target=node`） | 未対応です。ネイティブサーバーは `upgrade` をホップバイホップヘッダーとして扱い、アップグレード要求をルートに渡しません。                                                                                                                                                                                 |

通常の `next dev` を引き続き使う場合は、Next.js の起動前に開発用ブリッジを読み込みます。

```sh
NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--import upwind/websocket-dev" pnpm exec next dev
```

プリロード時に、Next.js のサーバープロセス内で Durable Objects を含むローカルの SDK リソースを一度だけ起動します。これは開発専用で、デプロイ先の Function や `next start` がインポートすることはありません。`upwind dev` では不要ですが、指定しても同じローカルリソースを共有します。

外部へのリライト（別オリジン宛て）には、開発時もほかの環境と同じく Next.js 自身の WebSocket プロキシーを使います。

## 制限

| 項目                                              | 上限・対応範囲                   |
| ------------------------------------------------- | -------------------------------- |
| ハンドシェイクの期限（`handleNodeWebSocket`）     | 10 秒                            |
| ハンドシェイクのヘッダー（`handleNodeWebSocket`） | 16 KiB                           |
| 1 メッセージおよびブリッジの受信キュー            | 32 MiB                           |
| メソッド                                          | `GET` のみ                       |
| ルーター                                          | App Router の Route Handler のみ |

`handleNodeWebSocket` では次の機能に対応しません。

- **圧縮と拡張。** `permessage-deflate` などの拡張をネゴシエートすると、アップグレードの応答が返る前に失敗します。`perMessageDeflate: false` に設定してください。
- **プロトコルの `ping()` と `pong()`。** 送信すると接続は明示的に失敗し、疑似的な pong も返しません。受信したプロトコルの ping には Cloudflare が応答し、Node.js のイベントとしては通知されません。アプリケーションレベルのハートビートを使ってください。
- **生の TCP。** コールバックが受け取る `Duplex` はネイティブソケットへのブリッジで、TCP ソケットとしては使えません。
- **HTTP ロングポーリング**（Socket.IO のポーリングトランスポート）。

また、すべての WebSocket ルートに次の制限があります。

- **状態は isolate ごとに独立します。** `WebSocketServer`、`io` インスタンス、ルーム、ブロードキャストは 1 つの isolate 内にあり、クライアントごとに異なる isolate に接続することがあります。接続間の連携には Durable Object を使ってください。
- **Node.js の `upgrade` イベントはありません。** リスナーを登録する HTTP サーバーも待ち受けポートもなく、ルートが唯一のエントリーポイントです。

## トラブルシューティング

:::details[Socket.IO が `websocket error` を報告し、サーバーは `308` を返している]
クライアントが、既定の動作でパスの末尾にスラッシュを付けて接続しています。[上の例](#with-socketio)のように `addTrailingSlash: false` を設定してください。
:::

:::details[接続できず、クライアントに `426` や通常のページが返る]
`upgrade: websocket` のないリクエストがルートに届いたか、ルート以外の処理が応答しています。クライアントが `ws://` または `wss://` で接続していることと、`proxy.ts` 自身がそのパスに応答していないことを確認してください。
:::

:::details[`proxy.ts` が返したステータスでハンドシェイクが失敗する]
ミドルウェアが HTTP レスポンスを返すと必ずハンドシェイクを拒否します。許可するクライアントのリクエストは `NextResponse.next()` で通してください。
:::

:::details[`next dev` で接続がすぐに閉じる]
通常の `next dev` は App Router のルートにアップグレード要求を渡しません。Next.js はハンドシェイクなしで接続を閉じ（クライアントには切断コード `1006` が見えます）、ルートは実行されず、ログも出ません。同じルートへの通常の `GET` は届きます。`upwind dev` を使うか、上記のように `upwind/websocket-dev` を事前に読み込んでください。
:::

:::details[ブロードキャストが一部のクライアントにしか届かない]
クライアントが複数の isolate に分散し、それぞれに独立した `ws` や Socket.IO のサーバーがあります。ルームを Durable Object に移してください。
:::

## 関連ページ

::::cards
:::card{title="Durable Objects" href="/docs/storage/durable-objects"}
ルームの接続を 1 つのオブジェクトで保持します。
:::

:::card{title="開発サーバー" href="/docs/develop/dev-server"}
`upwind dev` がローカルで実行する処理を説明します。
:::

:::card{title="ルートゲート" href="/docs/develop/route-gates"}
アップグレードを含む各リクエストで、Function より先にエッジが実行する検査を説明します。
:::

:::card{title="SDK リファレンス" href="/docs/reference/sdk"}
`./websocket` を含む `@stayingupwind/sdk` の全エクスポートを紹介します。
:::
::::
