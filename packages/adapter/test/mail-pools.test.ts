import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  type Answer,
  PIPELINES,
  REQUEST_TIMEOUT_MS,
  type RunningApplication,
  startApplication,
} from './database-application.ts';
import { type SmtpWire, startSmtpWire } from './smtp-wire.ts';

/**
 * An application that sends its mail with one transport of nodemailer, made once, at module scope,
 * and with `pool: true`, as its documentation has it for many messages.
 */
const APPLICATION = `
import nodemailer from 'nodemailer';

const heard = [];
let transport;

/** What the application makes at module scope, evaluated in the first request that needs it. */
function mail() {
  if (transport === undefined) {
    const { hostname: host, port } = new URL(__SMTP_URL__);
    transport = nodemailer.createTransport({ host, port: Number(port), pool: true });
    transport.on('idle', () => heard.push('idle'));
  }
  return transport;
}

export async function route(pathname) {
  if (pathname === '/heard') return heard;
  if (pathname === '/verify') return await mail().verify();
  // Two of each request, which are sent at once, over two connections.
  const sent = await Promise.all(
    ['one', 'two'].map((subject) =>
      mail().sendMail({ from: 'a@example.com', to: 'b@example.com', subject, text: pathname }),
    ),
  );
  return sent.map(({ response }) => response);
}
`;

const REQUESTS = 4;

describe.each([
  // As it is since release 10, an ES module or a CommonJS one, and as it was before.
  ...PIPELINES.map((pipeline) => ({ pipeline, name: 'nodemailer' })),
  { pipeline: 'app bundle' as const, name: 'nodemailer-9' },
])('$name with a pool, in the $pipeline', { timeout: REQUEST_TIMEOUT_MS }, ({ pipeline, name }) => {
  let server: SmtpWire | undefined;
  let application: RunningApplication | undefined;

  beforeAll(async () => {
    server = await startSmtpWire();
    application = await startApplication(pipeline, {
      source: APPLICATION,
      drivers: { nodemailer: name },
      servers: { __SMTP_URL__: `smtp://127.0.0.1:${String(server.port)}` },
    });
  });

  afterAll(async () => {
    await application?.close();
    await server?.close();
  });

  async function get(pathname: string): Promise<Answer> {
    if (application === undefined) throw new Error('no application');
    return await application.get(pathname);
  }

  it('sends the messages of each request over connections of its own, in turn and at once', async () => {
    const inTurn = [await get('/first'), await get('/second')];
    const atOnce = await Promise.all(Array.from({ length: REQUESTS }, () => get('/at-once')));
    const requests = [inTurn, atOnce].flat();

    expect(requests).toStrictEqual(
      requests.map(() => ({ status: 200, body: ['250 taken', '250 taken'] })),
    );

    const messages = server?.messages ?? [];

    expect(messages).toHaveLength(2 * requests.length);
    expect(new Set(messages.map(({ connection }) => connection)).size).toBe(messages.length);
  });

  it('serves the rest of it: the check of the server, and what the application listens to', async () => {
    await expect(get('/verify')).resolves.toStrictEqual({ status: 200, body: true });

    const { body } = await get('/heard');

    expect(new Set(body as string[])).toStrictEqual(new Set(['idle']));
  });
});
