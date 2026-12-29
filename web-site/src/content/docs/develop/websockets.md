---
title: WebSockets
description: Accept WebSocket connections in App Router Route Handlers — with Cloudflare's `WebSocketPair`, a Durable Object, or an existing `ws` or Socket.IO server — in `upwind dev`, a preview and a deployment.
---

A WebSocket Route Handler is an ordinary App Router `GET` that answers an upgrade request with status `101` and a socket, instead of an HTTP response. Upwind carries that `101` through Next.js's routing, middleware and cookies, and through the edge, to the client. The same route works in `upwind dev`, in `upwind preview` and on Cloudflare. This page shows the three ways to accept a connection, what runs before it, and the limits.

## Before you begin

- **`upwind`, `@stayingupwind/adapter` and `@stayingupwind/sdk` at the same version.**
- **An App Router project.** WebSocket handlers are App Router Route Handlers (`app/**/route.ts`). The Pages Router's API routes are not covered.
- **For a `ws` or Socket.IO server**: `ws` 8.23.4 or later 8.x, and for Socket.IO also `socket.io` and `engine.io`. Your copy of `ws` reads what each client sends, and a client can keep an [older one](https://github.com/websockets/ws/releases/tag/8.23.4) busy at little cost to itself. Upwind 0.10.0 raises the minimum version of `ws` from 8.22.0 to 8.23.4.

:::prompt{title="Add a WebSocket echo route" description="Paste into a coding agent in your Upwind project. It adds a native WebSocket Route Handler and checks it under `upwind dev`."}
Add a WebSocket echo endpoint to this Next.js app using Upwind's WebSocket Route Handlers, and check it works locally.

1. Check that the version in `node_modules/upwind/package.json` is 0.9.0 or later. If it is older, stop and tell me to upgrade Upwind.
2. Create `app/api/echo/route.ts`:
   - export an `async function GET(request: Request)`;
   - if `request.headers.get('upgrade')?.toLowerCase()` is not `'websocket'`, return `new Response('Upgrade required', { status: 426 })` — this also makes the route dynamic;
   - otherwise create `const pair = new WebSocketPair()`, call `pair[1].accept()`, add a `message` listener on `pair[1]` that sends `echo:` followed by the received string back, and `return new Response(null, { status: 101, webSocket: pair[0] })`.
   - If TypeScript does not know `WebSocketPair` or the `webSocket` response option, add the needed declarations from `@cloudflare/workers-types` in a `.d.ts` file rather than using `any`.
3. If the project has `proxy.ts` or `middleware.ts`, make sure its matcher does not answer `/api/echo` with its own response.
4. Start the `dev` script with the package manager this project uses, wait for `http://localhost:3000/__upwind/health` to answer 200, then connect to `ws://localhost:3000/api/echo` with a small Node.js script using the global `WebSocket`, send `hi`, and confirm the reply is `echo:hi`. Also confirm a plain `curl -i http://localhost:3000/api/echo` gets 426. Stop the dev server.

Do not change `next.config.*`, other routes or components. Report the files you added and the output of both checks.
:::

## Accept a connection

A WebSocket Route Handler must:

- **Be a `GET` in the App Router**, in `app/**/route.ts`.
- **Be dynamic.** Read the request's headers, or `await connection()` from `next/server`. An upgrade cannot be prerendered or cached as an HTTP response.
- **Return status `101` with a `webSocket`** to accept, or any other response to refuse.

### With `WebSocketPair`

Cloudflare's native API: make a pair, accept one end, and return the other.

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

TypeScript in a Next.js app knows neither `WebSocketPair` nor the `webSocket` option of a `Response`. Declare both with Cloudflare's types:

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

- **Headers and cookies on the `101` are kept.** A `set-cookie`, and cookies you set with `cookies()` from `next/headers`, reach the client with the handshake, merged by Next.js as for any response.
- **Name a subprotocol only when the client offers it.** The request's `sec-websocket-protocol` header lists what it offers; answer with one of them in the same header of the `101`. A browser closes a connection whose answer names one it did not offer.
- **The socket lives in this isolate.** It is held only as long as this Function instance holds it. Coordinating many connections — a chat room, broadcasts — needs a Durable Object.

### With a Durable Object

Forward the upgrade to a Durable Object and return what its `fetch()` answers. The object holds the socket, so every client of a room reaches the same object, and the [hibernation API](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) lets it sleep between messages.

```ts title="app/api/room/route.ts"
import { durableObject } from '@stayingupwind/sdk/durable-object';

import { auth } from '@/auth';

export async function GET(request: Request) {
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
    return new Response('Upgrade required', { status: 426 });
  }
  // The handshake carries the browser's cookies: only signed-in users join the room.
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  const rooms = durableObject('CHAT');
  if (!rooms) throw new Error('CHAT namespace not published');
  const response = await rooms
    .get(rooms.idFromName('lobby'))
    .fetch(request.url, { headers: request.headers });
  // Cloudflare's Response type is not the DOM's that `next build` checks a Route Handler against.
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

The class is registered with the host, and locally through `UPWIND_DURABLE_OBJECTS`. See [Durable Objects](/docs/storage/durable-objects).

### With an existing `ws` server

For code written against Node.js's `upgrade` event, `@stayingupwind/sdk/websocket` bridges a Node-style upgrade callback to a native socket. Install the optional peer, and its types:

::pm{type="install" pkg="ws"}

::pm{type="install" pkg="@types/ws" dev}

```ts title="app/api/socket/route.ts"
import { handleNodeWebSocket } from '@stayingupwind/sdk/websocket';
import { WebSocketServer } from 'ws';

const server = new WebSocketServer({ noServer: true, perMessageDeflate: false });

export function GET(request: Request) {
  // Check the request's Origin and the user's credentials before accepting.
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

| Situation                                                                | Answer                                                          |
| ------------------------------------------------------------------------ | --------------------------------------------------------------- |
| Not a `GET`, or no `upgrade: websocket`                                  | `426` `Expected a WebSocket upgrade`, with `upgrade: websocket` |
| `sec-websocket-version` is not `13`, or `sec-websocket-key` is malformed | `400` `Invalid WebSocket handshake`                             |
| The callback writes an HTTP rejection (say, a `401` from `verifyClient`) | That response: its status, headers, cookies and body            |
| The callback accepts                                                     | `101`, with the native socket                                   |
| The callback throws, or its promise rejects                              | The returned promise rejects, so Next.js reports the error      |

- **`ws` is loaded only after a valid upgrade request.** Importing other SDK entry points never loads it. A `ws` it loads that lacks the `Receiver` and `Sender` exports fails with `handleNodeWebSocket requires ws >=… <9 with Receiver and Sender exports`; with no `ws` installed, the import of `ws` itself fails.
- **It needs a Workers runtime or `upwind dev`.** Anywhere else: `handleNodeWebSocket requires a Workers runtime or upwind dev`.
- **`head` is always an empty `Buffer`.** Asynchronous `verifyClient` callbacks are awaited.
- :badge[Next release]{tone="next"} **`req.socket.remoteAddress` is the visitor's address**, the one [your app reads in a header](/docs/concepts/requests#the-visitors-address). In 0.11.0 and earlier it is `127.0.0.1` for everybody.
- **No server is opened.** The helper listens on no port and makes no extra network request.

If the build reports `a load the bundler could not follow` inside `ws`, list `ws` in `serverExternalPackages` in `next.config` (with `socket.io` and `engine.io` for Socket.IO), as Upwind's own WebSocket test app does.

### With Socket.IO

Socket.IO binds to an Engine.IO server you construct, with no HTTP server of its own. Install both beside `ws`, and the client:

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

The client must select the WebSocket transport too, and ask for the route's path as it is. By default it adds a slash to the path, which Next.js answers with a redirect, and a WebSocket handshake follows none:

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

With `trailingSlash: true` in `next.config`, leave `addTrailingSlash` out.

Engine.IO's own heartbeat packets work. HTTP long-polling and polling upgrades do not.

## What runs before the route

An upgrade request goes through the same routing as any request, in the same order:

1. **The edge.** An upgrade is never answered with a static file, an image or a prerendered shell; it is passed to the Function. [Route gates](/docs/develop/route-gates) still run.
2. **`proxy.ts` or `middleware.ts`.** It can read and rewrite the request, add request headers, and set cookies. **An HTTP response from it rejects the handshake**: return `new Response('not authorized', { status: 403 })` to refuse a connection.
3. **`next.config` rewrites and headers.**
4. **The Route Handler**, which accepts with `101` or refuses with anything else.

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

An upgrade always invokes the route directly. It never reads a prerender or a cached response, and it is never stored in one. Data caching and revalidation inside the handler work as they do elsewhere.

## In development, preview and deployment

| Where                            | How                                                                                                                                                                                                                                                                                                                              |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind dev`                     | Supported with no setup. `WebSocketPair` and the `101` response work as in a deployment, backed by the local runtime. Next.js handles its own HMR socket and development origin checks first; your upgrades then run through its routing, `proxy.ts` included. Accepted connections close when the dev server stops or restarts. |
| `next dev`                       | Needs the development preload, below.                                                                                                                                                                                                                                                                                            |
| `upwind preview`                 | The built Functions behind the edge, under Miniflare, as deployed.                                                                                                                                                                                                                                                               |
| `upwind deploy`                  | The edge passes the upgrade to the Function that holds the route. Cloudflare manages the accepted connection.                                                                                                                                                                                                                    |
| Node.js target (`--target=node`) | Not served. The native server treats `upgrade` as a hop-by-hop header and passes no upgrade to a route.                                                                                                                                                                                                                          |

To keep a plain `next dev`, preload the development bridge before Next.js starts:

```sh
NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--import upwind/websocket-dev" pnpm exec next dev
```

The preload starts local SDK resources once in the Next.js server process, Durable Objects included. It is development-only: deployed Functions and `next start` never import it. Under `upwind dev` you do not need it; if it is present anyway, both share the same local resources.

An external rewrite (to another origin) keeps Next.js's own WebSocket proxy, in development as elsewhere.

## Limits

| Limit                                        | Value                          |
| -------------------------------------------- | ------------------------------ |
| Handshake deadline (`handleNodeWebSocket`)   | 10 seconds                     |
| Handshake headers (`handleNodeWebSocket`)    | 16 KiB                         |
| One message, and the bridge's incoming queue | 32 MiB                         |
| Methods                                      | `GET` only                     |
| Router                                       | App Router Route Handlers only |

What `handleNodeWebSocket` does not support:

- **Compression and extensions.** `permessage-deflate` and any other negotiated extension fail before the upgrade is returned. Set `perMessageDeflate: false`.
- **Protocol `ping()` and `pong()`.** Sending one fails the connection explicitly; no pong is made up. Incoming protocol pings are answered by Cloudflare and are not surfaced as Node.js events. Use application-level heartbeats.
- **Raw TCP.** The `Duplex` the callback gets is a bridge to the native socket, not a TCP socket.
- **HTTP long-polling** (Socket.IO's polling transport).

And for every WebSocket route:

- **State is per isolate.** A `WebSocketServer`, an `io` instance, rooms and broadcasts live in one isolate. Different clients can reach different isolates. Coordinate across connections with a Durable Object.
- **No Node.js `upgrade` event.** There is no HTTP server to attach a listener to, and no listening port. The route is the only entry point.

## Troubleshooting

:::details[Socket.IO reports `websocket error`, and the server answered `308`]
The client asked for the path with a slash at its end, as it does by default. Set `addTrailingSlash: false`, as [above](#with-socketio).
:::

:::details[The client gets `426` or a normal page instead of a connection]
The request reached the route without `upgrade: websocket`, or the route is not the one answering. Check that the client connects with `ws://` or `wss://`, and that `proxy.ts` does not answer the path itself.
:::

:::details[The handshake fails with a status from `proxy.ts`]
Any HTTP response from middleware rejects the handshake. Let the request through with `NextResponse.next()` for allowed clients.
:::

:::details[The connection closes at once under `next dev`]
A plain `next dev` does not hand an upgrade to an App Router route: Next.js closes the connection without a handshake (the client sees close code `1006`), the route never runs, and nothing is logged. A plain `GET` of the same route still reaches it. Use `upwind dev`, or preload `upwind/websocket-dev` as shown above.
:::

:::details[Broadcasts reach only some clients]
Clients are spread over isolates, and each holds its own `ws` or Socket.IO server. Move the room into a Durable Object.
:::

## Related

::::cards
:::card{title="Durable Objects" href="/docs/storage/durable-objects"}
Hold connections for a room in one object.
:::

:::card{title="The dev server" href="/docs/develop/dev-server"}
What `upwind dev` runs locally.
:::

:::card{title="Route gates" href="/docs/develop/route-gates"}
Checks the edge runs before the Function, upgrades included.
:::

:::card{title="SDK reference" href="/docs/reference/sdk"}
Every export of `@stayingupwind/sdk`, `./websocket` included.
:::
::::
