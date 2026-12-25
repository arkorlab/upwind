import { once } from 'node:events';
import http from 'node:http';
import { type AddressInfo, connect, createServer, type Server, type Socket } from 'node:net';
import type { Readable } from 'node:stream';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { upgradeGet, type UpgradeOptions, upgradeRequest } from '../src/websocket-client.ts';

const LOOPBACK = '127.0.0.1';
const HEAD_END = '\r\n\r\n';
const EMPTY = `HTTP/1.1 204 No Content${HEAD_END}`;
const SWITCHED =
  'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nX-Two: a\r\nx-two: b\r\n\r\n';

const servers: Server[] = [];
const sockets: Socket[] = [];

/** What a server does with a connection it has nothing more to say on, or that is dropped. */
function nothing(): void {
  // Whoever made it is asked what became of it.
}

function closeAll(): void {
  for (const socket of sockets.splice(0)) socket.destroy();
  for (const server of servers.splice(0)) server.close();
}

/** A server that has each connection answered by `answer`, with the head of what it was sent. */
async function serve(answer: (socket: Socket, head: string) => void): Promise<number> {
  const server = createServer((socket) => {
    sockets.push(socket);
    let head = '';
    socket.on('error', nothing);
    socket.on('data', (chunk) => {
      if (head.endsWith(HEAD_END)) return;
      head += chunk.toString('latin1');
      if (head.endsWith(HEAD_END)) answer(socket, head);
    });
  });
  servers.push(server);
  await once(server.listen(0, LOOPBACK), 'listening');
  return (server.address() as AddressInfo).port;
}

type Send = Parameters<typeof upgradeRequest>[0];
type Request = ReturnType<Send>;
/** An answer, as a client has it. */
type Message = Pick<
  http.IncomingMessage,
  'headers' | 'rawHeaders' | 'statusCode' | 'statusMessage'
> &
  Readable;

const byNode = http.request as unknown as Send;
/** What `ws` gives a request: where to, and what makes the connection. */
function to(port: number, more: UpgradeOptions = {}): UpgradeOptions {
  return {
    host: LOOPBACK,
    port,
    defaultPort: 80,
    path: '/',
    createConnection: ({ host, port: at }) => connect(Number(at), host ?? LOOPBACK),
    ...more,
  };
}

const OUTCOMES = ['upgrade', 'response', 'error', 'timeout'];

/** What becomes of `request` first: the event's name, and what came with it. */
async function outcomeOf(request: Request): Promise<unknown[]> {
  return new Promise((resolve) => {
    for (const event of OUTCOMES) {
      request.on(event, (...args: unknown[]) => {
        resolve([event, ...args]);
      });
    }
  });
}

/** The same of one that is sent with `options`. */
async function outcome(options: UpgradeOptions): Promise<unknown[]> {
  const request = upgradeRequest(byNode)(options);
  const first = outcomeOf(request);
  request.end();
  return first;
}

/** Writes each part of an answer by itself, as slow a server as there is, and echoes from there. */
function writeEach(socket: Socket, [part, ...rest]: readonly string[]): void {
  socket.setNoDelay(true);
  if (part === undefined) {
    socket.on('data', (data) => socket.write(`echo ${String(data)}`));
    return;
  }
  socket.write(part);
  setImmediate(() => {
    writeEach(socket, rest);
  });
}

async function textOf(message: Message): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of message) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString();
}

describe('upgradeRequest', () => {
  afterEach(closeAll);

  it.each<[string, UpgradeOptions]>([
    ['the headers it is given', { headers: { Upgrade: 'websocket', Connection: 'Upgrade' } }],
    ['one header twice', { headers: { Connection: 'Upgrade', 'X-Many': ['a', 'b'] } }],
    ['a path and its query', { path: '/v1?address=db%3A5432', headers: { Connection: 'Upgrade' } }],
    ['who asks', { auth: 'user:pass:word', headers: { Connection: 'Upgrade' } }],
    ['a host of its own', { headers: { Connection: 'Upgrade', host: 'other.test' } }],
    ['IPv6', { host: '::1', headers: { Connection: 'Upgrade' } }],
  ])('sends %s as Node.js does', async (_name, options) => {
    const heads: string[] = [];
    const port = await serve((socket, head) => {
      heads.push(head);
      socket.end(EMPTY);
    });
    const given = to(port, {
      ...options,
      createConnection: () => connect(port, LOOPBACK),
    });

    for (const request of [byNode({ ...given }), upgradeRequest(byNode)(given)]) {
      const answered = outcomeOf(request);
      request.end();

      await expect(answered).resolves.toStrictEqual(['response', expect.anything()]);
    }

    expect(heads).toHaveLength(2);
    expect(heads[1]).toBe(heads[0]);
  });

  it('leaves the port out where it is the protocol’s own', async () => {
    let asked = '';
    const port = await serve((socket, head) => {
      asked = head;
      socket.end(EMPTY);
    });
    await outcome(
      to(443, {
        host: 'db.test',
        defaultPort: 443,
        createConnection: () => connect(port, LOOPBACK),
      }),
    );

    expect(asked).toBe('GET / HTTP/1.1\r\nHost: db.test\r\n\r\n');
  });

  it.each([
    ['at once', [`${SWITCHED}first`]],
    ['a byte at a time', `${SWITCHED}first`.split('')],
    ['after hints', [`HTTP/1.1 103 Early Hints\r\nLink: </a>\r\n\r\n${SWITCHED}`, 'first']],
  ])('hands on the connection of a server that switches %s', async (_name, parts) => {
    const port = await serve((socket) => {
      writeEach(socket, parts);
    });
    const request = upgradeRequest(byNode)(to(port));
    let received = '';
    const information = vi.fn();
    request.on('information', information);
    const upgraded = new Promise<[Message, Socket]>((resolve) => {
      request.on('upgrade', (message: Message, socket: Socket, head: Buffer) => {
        // As `ws` does, in the listener: what came with the answer first, then what follows.
        if (head.length > 0) socket.unshift(head);
        socket.on('data', (data) => (received += String(data)));
        resolve([message, socket]);
      });
    });
    request.end();
    const [message, socket] = await upgraded;

    expect(message.statusCode).toBe(101);
    expect(message.statusMessage).toBe('Switching Protocols');
    expect(message.headers).toStrictEqual({ upgrade: 'websocket', 'x-two': 'a, b' });
    expect(message.rawHeaders).toStrictEqual(['Upgrade', 'websocket', 'X-Two', 'a', 'x-two', 'b']);
    expect(information).toHaveBeenCalledTimes(parts[0]?.includes('103') === true ? 1 : 0);

    await vi.waitFor(() => {
      expect(received).toBe('first');
    });
    socket.write('second');
    await vi.waitFor(() => {
      expect(received).toBe('firstecho second');
    });
  });

  it.each([
    ['its length', ['HTTP/1.1 401 Unauthorized\r\nContent-Length: 6\r\n\r\nno', ' key and more']],
    [
      'its chunks',
      [
        'HTTP/1.1 401 Unauthorized\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nno\r\n',
        '4;x=y\r\n key\r\n0\r\n\r\n',
      ],
    ],
  ])('gives a refusal’s body by %s, on a connection left open', async (_name, parts) => {
    const port = await serve((socket) => {
      for (const part of parts) socket.write(part);
    });
    const [event, message] = (await outcome(to(port))) as [string, Message];

    expect(event).toBe('response');
    expect(message.statusCode).toBe(401);
    await expect(textOf(message)).resolves.toBe('no key');
  });

  it('gives a refusal’s body by the end of the connection', async () => {
    const port = await serve((socket) => {
      socket.write('HTTP/1.0 503 Busy\r\n\r\n');
      setTimeout(() => socket.end('come back'), 20);
    });
    const [, message] = (await outcome(to(port))) as [string, Message];

    expect(message.statusMessage).toBe('Busy');
    await expect(textOf(message)).resolves.toBe('come back');
  });

  it('gives what came of a refusal’s body where the connection is reset, and throws nothing', async () => {
    const uncaught = vi.fn();
    process.on('uncaughtException', uncaught);
    const port = await serve((socket) => {
      socket.write('HTTP/1.1 403 Forbidden\r\nContent-Length: 100\r\n\r\nnot');
      setTimeout(() => {
        socket.resetAndDestroy();
      }, 20);
    });
    const [event, message] = (await outcome(to(port))) as [string, Message];

    expect(event).toBe('response');
    // The body ends with the connection, after the error that ended it.
    await expect(textOf(message)).resolves.toBe('not');

    process.off('uncaughtException', uncaught);

    expect(uncaught).not.toHaveBeenCalled();
  });

  it.each([
    ['closes', (socket: Socket) => socket.end(), 'socket hang up'],
    ['closes half way', (socket: Socket) => socket.end('HTTP/1.1 101 Swi'), 'socket hang up'],
    ['speaks something else', (socket: Socket) => socket.write('SSH-2.0-x\r\n\r\n'), 'Parse Error'],
    [
      'never ends its head',
      (socket: Socket) => socket.write('x'.repeat(20_000)),
      'Header overflow',
    ],
  ])('fails where a server %s', async (_name, answer, why) => {
    const [event, error] = await outcome(to(await serve(answer)));

    expect(event).toBe('error');
    expect(String(error)).toContain(why);
  });

  it('fails as the connection does', async () => {
    const port = await serve(nothing);
    servers.pop()?.close();
    const [event, error] = await outcome(to(port));

    expect(event).toBe('error');
    expect(error).toHaveProperty('code', 'ECONNREFUSED');
  });

  it('says when no answer came in time, and is over once it is aborted', async () => {
    const closed = vi.fn();
    const port = await serve((socket) => socket.on('close', closed));
    const request = upgradeRequest(byNode)(to(port, { timeout: 30 }));
    const seen = vi.fn();
    for (const event of ['upgrade', 'response', 'error']) request.on(event, seen);
    const timedOut = once(request, 'timeout');
    request.end();
    await timedOut;
    (request as Request & { abort: () => void }).abort();

    await vi.waitFor(() => {
      expect(closed).toHaveBeenCalledTimes(1);
    });

    expect(request).toHaveProperty('aborted', true);
    expect(seen).not.toHaveBeenCalled();
  });

  it('is over where an answer on its way has it given up', async () => {
    const port = await serve((socket) => {
      socket.write(`HTTP/1.1 100 Continue${HEAD_END}${SWITCHED}`);
    });
    const request = upgradeRequest(byNode)(to(port));
    const upgraded = vi.fn();
    request.on('upgrade', upgraded);
    const informed = new Promise<void>((resolve) => {
      request.on('information', () => {
        (request as Request & { abort: () => void }).abort();
        resolve();
      });
    });
    request.end();
    await informed;

    expect(upgraded).not.toHaveBeenCalled();
  });

  it('takes a connection that is made later, or says why none was', async () => {
    const port = await serve((socket) => socket.end(EMPTY));
    const later: UpgradeOptions['createConnection'] = (_options, made) => {
      setImmediate(() => {
        made(null, connect(port, LOOPBACK));
      });
    };
    const failed: UpgradeOptions['createConnection'] = (_options, made) => {
      made(new Error('no way there'));
    };

    await expect(outcome(to(port, { createConnection: later }))).resolves.toContain('response');
    await expect(outcome(to(port, { createConnection: failed }))).resolves.toStrictEqual([
      'error',
      new Error('no way there'),
    ]);
  });

  it.each([
    ['a header', { headers: { 'x-key': 'a\r\nX-Other: b' } }, 'ERR_INVALID_CHAR'],
    ['a header’s name', { headers: { 'x key': 'a' } }, 'ERR_INVALID_HTTP_TOKEN'],
    ['a path', { path: '/a HTTP/1.1\r\nX-Other: b' }, 'ERR_UNESCAPED_CHARACTERS'],
  ])('refuses %s that would write a line of its own', async (_name, options, code) => {
    const port = await serve(nothing);

    expect(() => upgradeRequest(byNode)(to(port, options)).end()).toThrow(
      expect.objectContaining({ code }),
    );
  });

  it('leaves a request to Node.js that has an agent, or nothing to connect by', () => {
    const made = { end: vi.fn() } as unknown as Request;
    const send = vi.fn(() => made);
    const request = upgradeRequest(send);
    const agent = new http.Agent();

    expect(request(to(80, { agent }))).toBe(made);
    expect(request(to(80, { createConnection: undefined }))).toBe(made);
    expect(send).toHaveBeenCalledTimes(2);
    expect(request(to(80, { agent: false }))).not.toBe(made);
  });
});

describe('upgradeGet', () => {
  afterEach(closeAll);

  it('sends a request nobody ends, as `http.get` does', async () => {
    const port = await serve((socket) => socket.write(SWITCHED));
    const request = upgradeGet(http.get as unknown as Send)(to(port));

    await expect(outcomeOf(request)).resolves.toContain('upgrade');
  });
});
