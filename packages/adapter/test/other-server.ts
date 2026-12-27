import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buffer } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';

import { type WebSocket, WebSocketServer } from 'ws';

/** The server of someone else's API, which an application asks: what it does is in the path. */
export interface OtherServer {
  readonly url: string;
  /** The requests that were given up before all of them was here, by method and path. */
  readonly abandoned: readonly string[];
  close(): Promise<void>;
}

const FOUND = 302;
const UNAVAILABLE = 503;
/** A body in parts, each of which arrives on its own. */
const PARTS = 5;
const PART = 'x'.repeat(20_000);

/** `before` is how often the path was asked for before. */
type Answer = (
  response: ServerResponse,
  request: IncomingMessage,
  before: number,
) => Promise<void> | void;

/** Answers with what it was asked. */
async function echo(response: ServerResponse, request: IncomingMessage): Promise<void> {
  const body = await buffer(request);
  const { headers, method, url } = request;
  const asked = headers['x-asked'] ?? null;
  response
    .writeHead(200, { 'content-type': 'application/json', 'set-cookie': ['a=1', 'b=2'] })
    .end(JSON.stringify({ method, url, body: body.toString(), asked }));
}

const ANSWERS: ReadonlyMap<string, Answer> = new Map<string, Answer>([
  [
    '/broken',
    async (response) => {
      response.writeHead(200, { 'content-length': PART.length * PARTS });
      response.write(PART);
      await sleep(20);
      response.destroy();
    },
  ],
  [
    '/flaky',
    // Every other time.
    (response, _request, before) => {
      if (before % 2 === 0) response.writeHead(UNAVAILABLE);
      response.end();
    },
  ],
  [
    '/never',
    () => {
      // Whoever asks gives up.
    },
  ],
  [
    '/parts',
    async (response) => {
      for (let part = 0; part < PARTS; part += 1) {
        response.write(PART);
        await sleep(5);
      }
      response.end();
    },
  ],
  [
    '/redirect',
    (response) => {
      response.writeHead(FOUND, { location: '/echo?redirected' }).end();
    },
  ],
  [
    '/stops',
    (response) => {
      response.writeHead(200, { 'content-length': PART.length * PARTS });
      response.write(PART);
    },
  ],
]);

/** Says hello, and then what it is told: `close` and `drop` it does. */
function converse(socket: WebSocket, request: IncomingMessage): void {
  socket.on('message', (data: Buffer, isBinary) => {
    const said = isBinary ? '' : data.toString();
    if (said === 'close') socket.close(4001, 'as asked');
    else if (said === 'drop') socket.terminate();
    else socket.send(isBinary ? data : `you said ${said}`);
  });
  socket.send(`hello ${request.headers['x-asked']?.toString() ?? 'whoever'}`);
}

const REFUSAL = 'HTTP/1.1 401 Unauthorized\r\ncontent-length: 4\r\nx-why: none\r\n\r\nnope';

export async function startOtherServer(): Promise<OtherServer> {
  const abandoned: string[] = [];
  const asked = new Map<string, number>();
  const server = createServer((request, response) => {
    const { method = '', url = '' } = request;
    request.on('close', () => {
      if (!request.complete) abandoned.push(`${method} ${url}`);
    });
    const { pathname } = new URL(url, 'http://other.test');
    const before = asked.get(pathname) ?? 0;
    asked.set(pathname, before + 1);
    const answer = ANSWERS.get(pathname) ?? echo;
    // A request that breaks off fails whatever waits for the rest of it.
    void Promise.resolve(answer(response, request, before)).catch(() => {
      response.destroy();
    });
  });
  const sockets = new WebSocketServer({ noServer: true, handleProtocols: ([first = '']) => first });
  server.on('upgrade', (request, socket, head) => {
    if (request.url === '/refused') {
      socket.end(REFUSAL);
      return;
    }
    sockets.handleUpgrade(request, socket, head, (opened) => {
      converse(opened, request);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    abandoned,
    close: async () => {
      for (const socket of sockets.clients) socket.terminate();
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    },
  };
}
