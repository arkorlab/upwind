import { once } from 'node:events';
import { createServer, type RequestListener, type ServerResponse } from 'node:http';
import { type AddressInfo, connect, type Socket } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

import { describe, expect, it, onTestFinished } from 'vitest';

import { NativeConnections } from '../src/native/connections.ts';

/** Well under the 5 s Node.js keeps an idle connection, and the 1 s a first request is waited for. */
const AT_ONCE_MS = 500;
/** More than the sockets of both ends hold, for some of it to be left in the server. */
const LARGE = 20_000_000;

interface Client {
  readonly socket: Socket;
  /** What the server has sent it. */
  readonly received: () => string;
  /** Settles once the connection is closed. */
  readonly closed: Promise<unknown>;
}

/** A server whose answers the test writes, with its connections and a way to open another. */
async function serving(answer: RequestListener) {
  const server = createServer();
  const connections = new NativeConnections(server);
  server.on('request', (req, res) => {
    connections.carry(res);
    answer(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(() => {
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  const client = async (): Promise<Client> => {
    const accepted = once(server, 'connection');
    const socket = connect(port, '127.0.0.1');
    const chunks: Buffer[] = [];
    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    await accepted;
    return {
      socket,
      received: () => Buffer.concat(chunks).toString('latin1'),
      closed: once(socket, 'close'),
    };
  };
  return { connections, client };
}

function requestOf(target: string): string {
  return `GET ${target} HTTP/1.1\r\nHost: app.test\r\n\r\n`;
}

/** Whether something was over well before a keep-alive timeout could have ended it. */
async function atOnce(work: Promise<unknown>): Promise<boolean> {
  const over = async (): Promise<true> => {
    await work;
    return true;
  };
  return await Promise.race([over(), sleep(AT_ONCE_MS, false)]);
}

function leave(): void {
  // Nothing of the answer is written yet.
}

function begin(answer: ServerResponse): void {
  answer.write('first,');
}

describe('the connections of a server that stops', () => {
  it('closes at once those that carry no answer', async () => {
    const { connections, client } = await serving((_req, res) => {
      res.end('answered');
    });
    const unused = await client();
    const kept = await client();
    kept.socket.write(requestOf('/'));

    await expect.poll(kept.received).toContain('answered');

    await expect(atOnce(connections.close())).resolves.toBe(true);
    await expect(atOnce(Promise.all([unused.closed, kept.closed]))).resolves.toBe(true);
  });

  it.each([
    ['before its headers', leave],
    ['in the middle of its body', begin],
  ])('sends an answer whole and closes with it, stopped %s', async (_when, prepare) => {
    const asked = Promise.withResolvers<ServerResponse>();
    const { connections, client } = await serving((_req, res) => {
      asked.resolve(res);
    });
    const visitor = await client();
    visitor.socket.write(requestOf('/'));
    const answer = await asked.promise;
    prepare(answer);

    const closing = connections.close();

    await expect(atOnce(closing)).resolves.toBe(false);

    answer.end('last');

    await expect(atOnce(closing)).resolves.toBe(true);

    await visitor.closed;

    expect(visitor.received()).toContain('last');
  });

  it('sends whole an answer that has ended, its last bytes still to be written', async () => {
    const { connections, client } = await serving((_req, res) => {
      res.setHeader('content-length', LARGE);
      res.end(Buffer.alloc(LARGE, 'x'));
    });
    const slow = await client();
    slow.socket.write(requestOf('/'));
    await once(slow.socket, 'data');
    slow.socket.pause();

    const closing = connections.close();

    await expect(atOnce(closing)).resolves.toBe(false);

    slow.socket.resume();
    await Promise.all([closing, slow.closed]);

    expect(slow.received().split('\r\n\r\n', 2)[1]).toHaveLength(LARGE);
  });

  it('answers a request that had arrived, unread, on a connection that was idle', async () => {
    const { connections, client } = await serving((req, res) => {
      res.setHeader('content-type', 'text/plain');
      res.end(`answered ${String(req.url)}`);
    });
    const kept = await client();
    kept.socket.write(requestOf('/first'));

    await expect.poll(kept.received).toContain('answered /first');

    kept.socket.write(requestOf('/second'));
    await connections.close();
    await kept.closed;

    expect(kept.received()).toContain('answered /second');
  });

  it('answers a first request that was still arriving, and gives up on one that never does', async () => {
    const { connections, client } = await serving((_req, res) => {
      res.end('answered');
    });
    const arriving = await client();
    const silent = await client();
    const [start = '', rest = ''] = requestOf('/').split(/(?<=1\.1\r\n)/u, 2);
    for (const { socket } of [arriving, silent]) socket.write(start);
    await sleep(50);

    const closing = connections.close();
    arriving.socket.write(rest);
    await Promise.all([closing, arriving.closed, silent.closed]);

    expect(arriving.received()).toContain('connection: close');
    expect(arriving.received()).toContain('answered');
    expect(silent.received()).toBe('');
  });

  it('answers a request sent ahead of the answer before it', async () => {
    const answers: ServerResponse[] = [];
    const { connections, client } = await serving((_req, res) => {
      answers.push(res);
    });
    const eager = await client();
    eager.socket.write(requestOf('/first'));

    await expect.poll(() => answers.length).toBe(1);

    answers[0]?.write('first;');

    const closing = connections.close();
    eager.socket.write(requestOf('/second'));

    await expect.poll(() => answers.length).toBe(2);

    answers[0]?.end();
    answers[1]?.end('second;');
    await Promise.all([closing, eager.closed]);

    expect(eager.received()).toMatch(/first;.*second;/su);
  });
});
