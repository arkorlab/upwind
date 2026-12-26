import net from 'node:net';
import process from 'node:process';
import tls from 'node:tls';

import { beforeAll, describe, expect, it } from 'vitest';

import { installConnectingSockets } from '../../src/connecting-sockets.ts';

/**
 * A socket destroyed inside workerd before it is connected, as a client destroys one when its own
 * timeout for connecting is over: undici, and every driver with such a timeout, then waits for
 * `error` or `close`.
 */

/** Nothing listens here: workerd learns that the attempt has ended only after a turn of I/O. */
const NOWHERE = { host: '127.0.0.1', port: 9 };

/** How long the refusal takes to come back at the very most. */
const REFUSED_BY_MS = 500;

/** What a socket tells of, in order. */
function heardFrom(socket: net.Socket): string[] {
  const heard: string[] = [];
  socket.on('error', (error) => {
    heard.push(`error: ${error.message}`);
  });
  socket.on('close', (hadError) => {
    heard.push(`close: ${String(hadError)}`);
  });
  return heard;
}

/** Two ticks and no I/O: what is told by then was not waiting for a server. */
async function withoutWaiting(): Promise<void> {
  await new Promise<void>((resolve) => {
    process.nextTick(() => {
      process.nextTick(resolve);
    });
  });
}

describe('installConnectingSockets', () => {
  beforeAll(installConnectingSockets);

  it.each([
    ['a plain socket', () => net.connect(NOWHERE)],
    ['a socket over TLS', () => tls.connect(NOWHERE)],
  ])('tells at once of %s that is destroyed with an error while it connects', async (_, begin) => {
    const socket = begin();
    const heard = heardFrom(socket);
    socket.destroy(new Error('given up'));
    await withoutWaiting();

    expect(heard).toStrictEqual(['error: given up', 'close: true']);
  });

  it('tells of close alone where the socket is destroyed with no error', async () => {
    const socket = net.connect(NOWHERE);
    const heard = heardFrom(socket);
    socket.destroy();
    await withoutWaiting();

    expect(heard).toStrictEqual(['close: false']);
  });

  it('does not tell of close again once workerd has closed what it was opening', async () => {
    const socket = net.connect(NOWHERE);
    const heard = heardFrom(socket);
    socket.destroy(new Error('given up'));
    await new Promise((resolve) => {
      setTimeout(resolve, REFUSED_BY_MS);
    });

    expect(heard).toStrictEqual(['error: given up', 'close: true']);
  });

  it('leaves a socket that was refused to workerd, which tells of that itself', async () => {
    const socket = net.connect(NOWHERE);
    const heard = heardFrom(socket);
    await new Promise((resolve) => {
      socket.once('close', resolve);
    });

    expect(heard.at(-1)).toBe('close: true');
    expect(heard).toHaveLength(2);
  });
});
