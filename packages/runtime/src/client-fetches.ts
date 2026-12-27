import http, { type ClientRequest, IncomingMessage } from 'node:http';
import https from 'node:https';
import type { Socket } from 'node:net';

import { type HandedWebSocket, openingHeaders, WebSocketFrames } from './websocket-frames.ts';

/**
 * The `fetch` that workerd sends a request of `node:http` with: the global one, as it is when the
 * request is finished. It has the request do two things that it does not do on Node.js.
 *
 * It asks through Next.js. While a route is served the global `fetch` is Next.js's own, which keeps
 * answers in its data cache as the route has it, and it kept those of `node:http` as well: with
 * `fetchCache = 'force-cache'`, `axios` was given one answer for good. A request goes past that cache
 * here, by the word Next.js has for its own requests.
 *
 * And it cannot be asked for a WebSocket. `ws`, and what is made on it, asks for one with a request of
 * `node:http` over a connection of its own, which workerd refuses: "The options.createConnection
 * option is not implemented". `fetch` does open one, and what a client that speaks the protocol itself
 * is to have of it is made here: the event `upgrade`, with a stream of frames (`websocket-frames.ts`).
 */

type Ask = typeof http.request;

/** What Next.js marks its own requests with, for its `fetch` to leave them to the one it wraps. */
const PAST_NEXT = { next: { internal: true } } as RequestInit;

const SWITCHING_PROTOCOLS = 101;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function isWebSocket(upgrade: unknown): boolean {
  return String(upgrade).toLowerCase() === 'websocket';
}

/**
 * Hands the request the connection that was opened for it. Nothing else will be told of the request:
 * its timeout, which was for the answer, is taken off.
 */
function switchProtocols(request: ClientRequest, answer: Response, given: HandedWebSocket): void {
  const socket = new WebSocketFrames(given);
  if (request.destroyed) {
    socket.destroy();
    return;
  }
  request.setTimeout(0);
  const headers = openingHeaders(answer, String(request.getHeader('sec-websocket-key')));
  const message = new IncomingMessage(socket as unknown as Socket);
  const addHeaders = Reflect.get(message, '_addHeaderLines') as (
    lines: readonly string[],
    count: number,
  ) => void;
  Reflect.apply(addHeaders, message, [headers, headers.length]);
  Object.assign(message, {
    statusCode: SWITCHING_PROTOCOLS,
    statusMessage: 'Switching Protocols',
    req: request,
    // Its `socket` is read off its `connection`.
    connection: socket,
  });
  // As Node.js does where nobody listens for it.
  if (!request.emit('upgrade', message, socket, Buffer.alloc(0))) socket.destroy();
}

/** Without the offer to compress frames, which are put together and taken apart here as they are. */
function uncompressed(headers: HeadersInit | undefined): Headers {
  const own = new Headers(headers);
  own.delete('sec-websocket-extensions');
  return own;
}

/** Asks for what `request` is for, past Next.js, with the `fetch` the application has. */
async function ask(
  request: ClientRequest,
  application: typeof fetch,
  [url, init]: Parameters<typeof fetch>,
): Promise<Response> {
  const isUpgrade = isWebSocket(request.getHeader('upgrade'));
  const answer = await application(url, {
    ...init,
    ...(isUpgrade && { headers: uncompressed(init?.headers) }),
    ...PAST_NEXT,
  });
  const given = Reflect.get(answer, 'webSocket') as HandedWebSocket | null | undefined;
  if (given === null || given === undefined) return answer;
  switchProtocols(request, answer, given);
  // That was the request's answer: workerd, which would make a `response` of this one, is given none.
  return Promise.withResolvers<never>().promise;
}

/**
 * Has `request` sent as described above by `send`, in which workerd calls the global `fetch`: at
 * once, so that nothing else can be calling it.
 */
export function sendingPastNext(request: ClientRequest, send: () => boolean): boolean {
  const application = globalThis.fetch;
  const restore = (): void => {
    Reflect.set(globalThis, 'fetch', application);
  };
  Reflect.set(globalThis, 'fetch', async (...args: Parameters<typeof fetch>) => {
    restore();
    return ask(request, application, args);
  });
  try {
    return send();
  } finally {
    restore();
  }
}

/**
 * What the functions `ws` connects with have in common in every release that has any: they say first
 * which file the server may listen on (`options.path = options.socketPath`). One without it is the
 * application's own (`createConnection`), which connects where it means to: workerd still refuses it.
 */
const OF_WS = /\.path\s*=/u;

/** The options of a request for a WebSocket without the connection `ws` would make for it. */
function withoutConnection(value: unknown): unknown {
  if (!isRecord(value) || !isRecord(value['headers'])) return value;
  const { createConnection, ...options } = value;
  const upgrade = Object.entries(value['headers']).find(([name]) => /^upgrade$/iu.test(name));
  return OF_WS.test(String(createConnection)) && isWebSocket(upgrade?.[1]) ? options : value;
}

function askingForWebSockets(request: Ask): Ask {
  return (...given: unknown[]): ClientRequest => {
    const args = given.map((value) => withoutConnection(value));
    return Reflect.apply(request, undefined, args) as ClientRequest;
  };
}

/** Has clients that open a connection for a WebSocket themselves, as `ws` does, ask for one. */
export function installWebSocketRequests(): void {
  for (const module of [http, https]) {
    Object.assign(module, {
      request: askingForWebSockets(module.request),
      get: askingForWebSockets(module.get),
    });
  }
}
