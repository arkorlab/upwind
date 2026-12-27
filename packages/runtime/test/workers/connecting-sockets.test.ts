import net, { type Socket } from 'node:net';
import { nextTick } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import tls from 'node:tls';

import { beforeAll, describe, expect, it } from 'vitest';

import { installConnectingSockets } from '../../src/connecting-sockets.ts';

/** A connection given up while it is made, on workerd. */

/** Nothing listens here. workerd learns that no sooner than it can wait for something. */
const NOWHERE = { host: '127.0.0.1', port: 9 };
/** By when it has learned it, and has told what it had to. */
const REFUSED_BY_MS = 500;

/** What `socket` tells of its end, in order. */
function heardFrom(socket: Socket): string[] {
  const heard: string[] = [];
  socket.on('error', ({ message }) => {
    heard.push(message);
  });
  socket.on('close', (hadError) => {
    heard.push(`closed${hadError ? ' with an error' : ''}`);
  });
  return heard;
}

/** Long enough for what is told on the next tick, and too short for anything to be waited for. */
async function twoTicks(): Promise<void> {
  await new Promise<void>((resolve) => {
    nextTick(() => {
      nextTick(resolve);
    });
  });
}

describe('a connection given up while it is made', () => {
  beforeAll(() => {
    installConnectingSockets();
  });

  it.each([
    ['net', () => net.connect(NOWHERE)],
    ['tls', () => tls.connect(NOWHERE)],
  ])('says so at once, and once: %s', async (_name, connect) => {
    const socket = connect();
    const heard = heardFrom(socket);
    socket.destroy(new Error('too late'));
    await twoTicks();

    expect(heard).toStrictEqual(['too late', 'closed with an error']);

    await sleep(REFUSED_BY_MS);

    expect(heard).toStrictEqual(['too late', 'closed with an error']);
  });

  it('says only that it is closed where it is given up for no reason', async () => {
    const socket = net.connect(NOWHERE);
    const heard = heardFrom(socket);
    socket.destroy();
    await twoTicks();

    expect(heard).toStrictEqual(['closed']);
  });

  it('tells of a server that refuses it as before', async () => {
    const socket = net.connect(NOWHERE);
    const heard = heardFrom(socket);
    // Not `once`, which rejects at the error that is told first.
    await new Promise((resolve) => {
      socket.once('close', resolve);
    });

    expect(heard).toStrictEqual([expect.stringContaining('ECONNREFUSED'), 'closed with an error']);
  });
});
