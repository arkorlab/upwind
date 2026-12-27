import { EventEmitter } from 'node:events';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { scopedCloudflareSocket } from '../../src/pg-sockets.ts';

/** A connection of `pg` given up, on workerd. */

/** Not done before the attempt to connect has ended, which with a silent server it does not. */
const close = vi.fn<() => Promise<void>>(async () => Promise.withResolvers<never>().promise);

/** `pg-cloudflare`'s socket, as far as it goes here, over connections that never come to be. */
// eslint-disable-next-line unicorn/prefer-event-target -- it is one of Node.js's.
class CloudflareSocket extends EventEmitter {
  destroyed = false;
  readonly _cfSocket: { close(): Promise<void> } | null = null;

  async connect(): Promise<this> {
    // It loads what it connects with first.
    await Promise.resolve();
    return Object.assign(this, { _cfSocket: { close } });
  }

  destroy(): this {
    this.destroyed = true;
    return this;
  }
}

type SocketClass = Parameters<typeof scopedCloudflareSocket>[0];

const Socket = scopedCloudflareSocket(CloudflareSocket as SocketClass);

/** What `socket` tells of its end, in order. */
function heardFrom(socket: EventEmitter): string[] {
  const heard: string[] = [];
  socket.on('error', ({ message }: Error) => {
    heard.push(message);
  });
  socket.on('close', () => {
    heard.push('closed');
  });
  return heard;
}

async function aTick(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve);
  });
}

describe("pg's socket", () => {
  afterEach(() => {
    close.mockClear();
  });

  it('says that it is closed when it is destroyed, and why, once', async () => {
    const socket = new Socket();
    const heard = heardFrom(socket);
    await socket.connect();
    socket.destroy(new Error('timeout expired'));

    // As with a socket of Node.js, whoever destroys it can still listen.
    expect(heard).toStrictEqual([]);

    await aTick();
    socket.destroy(new Error('again'));
    socket.emit('error', new Error('later'));
    socket.emit('close');
    await aTick();

    expect(heard).toStrictEqual(['timeout expired', 'closed']);
    expect(close).toHaveBeenCalledExactlyOnceWith();
  });

  it('closes a connection that is asked for only after it was destroyed', async () => {
    const socket = new Socket();
    const heard = heardFrom(socket);
    const connecting = socket.connect();
    socket.destroy();
    await connecting;
    await aTick();

    expect(heard).toStrictEqual(['closed']);
    expect(close).toHaveBeenCalledExactlyOnceWith();
  });
});
