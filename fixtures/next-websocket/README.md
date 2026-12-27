# `fixtures/next-websocket`

Route Handlers that answer an upgrade, for the `websocket-response` patch: the `Response` a handler
returns has to keep its socket through Next.js's cookie merge and past the Node.js response every
other answer is written to.

| Path                 | What it is for                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------- |
| `/api/native/[slug]` | a `WebSocketPair`, with a protocol, a cookie on the response and one through `cookies()` |
| `/alias`             | the same handler, behind a rewrite `proxy.js` makes                                      |
| `/api/ws`            | the `ws` package, through `handleNodeWebSocket` (`@stayingupwind/sdk/websocket`)         |
| `/api/socketio`      | Socket.IO, through the same helper: its handshake, its heartbeat and an echo             |
| `/api/object`        | a socket a Durable Object accepts (`chat.js`), returned by the handler as it came        |
| `/api/denied`        | refused by `proxy.js` with a 403, before any handler runs                                |
| `/`                  | an ordinary page, which has to go on being served beside them                            |

`proxy.js` counts its own visits in a request header, which the native handler answers with, so that
a proxy run twice for one upgrade is seen.

`tools/next-matrix` opens each socket in Miniflare and exchanges messages with it. With
`UPWIND_WEBSOCKET_DEV_CHECK=1` it then does the same under `upwind dev`, and under `next dev` with
the development preload, both with a `basePath` and an `assetPrefix`, and checks that Next.js's own
hot-reload socket still connects and still refuses another origin. The fixture imports the built SDK
and that part runs the built CLI, so it takes `pnpm build` rather than the adapter's build alone.

```bash
pnpm build
UPWIND_WEBSOCKET_DEV_CHECK=1 pnpm check:matrix --fixture next-websocket --versions latest
```
