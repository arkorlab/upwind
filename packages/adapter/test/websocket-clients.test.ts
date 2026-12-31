import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  type Pipeline,
  type RunningApplication,
  startApplication,
} from './database-application.ts';
import { type OtherServer, startOtherServer } from './other-server.ts';

/**
 * `ws` in an application, as the client of another server: what it hears from workerd is what it
 * hears on Node.js.
 */

const APPLICATION = `
import net from 'node:net';
import WebSocket from 'ws';

const url = (path) => __OTHER_URL__.replace('http', 'ws') + path;

/** What a connection hears until it is over; \`answer\` is what is done at each message, in turn. */
const conversation = (socket, ...answers) =>
  new Promise((resolve) => {
    const heard = [];
    socket.on('message', (data) => {
      const bytes = Buffer.from(data);
      heard.push(bytes.length > 100 ? bytes.length : bytes.toString());
      answers[heard.length - 1]?.();
    });
    socket.on('pong', (data) => heard.push('pong ' + data));
    socket.on('error', ({ message }) => heard.push(message));
    socket.on('close', (code, reason) => resolve({ heard, code, reason: String(reason) }));
  });

const routes = {
  '/closed-there': () => {
    const socket = new WebSocket(url('/'));
    return conversation(
      socket,
      () => socket.send('this'),
      () => socket.send('close'),
    );
  },
  '/closed-here': () => {
    const socket = new WebSocket(url('/'));
    return conversation(socket, () => socket.close(4002, 'enough'));
  },
  '/broken-off': () => {
    const socket = new WebSocket(url('/'));
    return conversation(socket, () => socket.send('drop'));
  },
  '/bytes': () => {
    const socket = new WebSocket(url('/'));
    return conversation(
      socket,
      () => socket.send(Buffer.from('a few')),
      () => socket.send(Buffer.alloc(300)),
      () => socket.send(Buffer.alloc(70_000)),
      () => socket.close(),
    );
  },
  '/in-parts': () => {
    const socket = new WebSocket(url('/'));
    return conversation(
      socket,
      () => {
        socket.send('one ', { fin: false });
        socket.send('message', { fin: true });
      },
      () => socket.close(1000),
    );
  },
  '/ping': () => {
    const socket = new WebSocket(url('/'));
    socket.on('pong', () => socket.close(1000));
    return conversation(socket, () => socket.ping('there?'));
  },
  '/named': async () => {
    const headers = { 'x-asked': 'you' };
    const socket = new WebSocket(url('/'), ['first', 'second'], { headers });
    const { heard } = await conversation(socket, () => socket.close());
    return { heard, protocol: socket.protocol };
  },
  // Where the application makes the connection itself, it is to nobody here.
  '/own-connection': async () => {
    const createConnection = () => net.connect(9, '127.0.0.9');
    try {
      const socket = new WebSocket(url('/'), { createConnection });
      const { heard } = await conversation(socket, () => socket.close());
      return heard;
    } catch ({ message }) {
      return message;
    }
  },
  '/refused': () => conversation(new WebSocket(url('/refused'))),
  '/refusal': () =>
    new Promise((resolve) => {
      const socket = new WebSocket(url('/refused'));
      socket.on('unexpected-response', (_request, { statusCode, headers }) => {
        resolve({ statusCode, why: headers['x-why'] });
      });
    }),
};

export const route = (pathname) => routes[pathname]();
`;

interface Release {
  readonly copy: string;
  readonly pipeline: Pipeline;
  /** What comes of a connection the application would make itself. */
  readonly own: unknown;
}

const NOT_ITS_OWN = 'The options.createConnection option is not implemented';

const RELEASES: readonly Release[] = [
  { copy: 'ws', pipeline: 'app bundle', own: NOT_ITS_OWN },
  { copy: 'ws', pipeline: 'linked modules', own: NOT_ITS_OWN },
  // It takes none, and connects as ever.
  { copy: 'ws-7', pipeline: 'app bundle', own: ['hello whoever'] },
];

describe.each(RELEASES)('$copy on workerd, $pipeline', ({ copy, pipeline, own }) => {
  let server: OtherServer | undefined;
  let application: RunningApplication | undefined;

  beforeAll(async () => {
    server = await startOtherServer();
    application = await startApplication(pipeline, {
      source: APPLICATION,
      drivers: { ws: copy },
      servers: { __OTHER_URL__: server.url },
    });
  });

  afterAll(async () => {
    await application?.close();
    await server?.close();
  });

  async function answerOf(path: string): Promise<unknown> {
    const answer = await application?.get(path);
    return answer?.body;
  }

  it('talks to a server that ends the connection, in every request', async () => {
    const all = {
      heard: ['hello whoever', 'you said this'],
      code: 4001,
      reason: 'as asked',
    };

    await expect(answerOf('/closed-there')).resolves.toStrictEqual(all);
    await expect(
      Promise.all(Array.from({ length: 5 }, async () => answerOf('/closed-there'))),
    ).resolves.toStrictEqual(Array.from({ length: 5 }, () => all));
  });

  it('ends the connection itself, and hears of one that breaks off', async () => {
    await expect(answerOf('/closed-here')).resolves.toStrictEqual({
      heard: ['hello whoever'],
      code: 4002,
      reason: 'enough',
    });
    await expect(answerOf('/broken-off')).resolves.toStrictEqual({
      heard: ['hello whoever'],
      code: 1006,
      reason: '',
    });
  });

  it('sends bytes as many as it likes, and a message in parts', async () => {
    await expect(answerOf('/bytes')).resolves.toStrictEqual({
      heard: ['hello whoever', 'a few', 300, 70_000],
      code: 1005,
      reason: '',
    });
    await expect(answerOf('/in-parts')).resolves.toStrictEqual({
      heard: ['hello whoever', 'you said one message'],
      code: 1000,
      reason: '',
    });
  });

  it('asks whether the server is there', async () => {
    await expect(answerOf('/ping')).resolves.toStrictEqual({
      heard: ['hello whoever', 'pong there?'],
      code: 1000,
      reason: '',
    });
  });

  it('opens a connection with headers and protocols, and tells why none is opened', async () => {
    await expect(answerOf('/named')).resolves.toStrictEqual({
      heard: ['hello you'],
      protocol: 'first',
    });
    await expect(answerOf('/refused')).resolves.toStrictEqual({
      heard: ['Unexpected server response: 401'],
      code: 1006,
      reason: '',
    });
    await expect(answerOf('/refusal')).resolves.toStrictEqual({ statusCode: 401, why: 'none' });
  });

  it('connects to no server where the application would connect itself', async () => {
    await expect(answerOf('/own-connection')).resolves.toStrictEqual(own);
  });
});
