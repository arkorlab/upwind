import { EventEmitter } from 'node:events';
import type { Server } from 'node:http';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { listen, MAX_PORT } from '../src/dev/listen.ts';

// Server uses EventEmitter; the fake must preserve its once/off listener behavior.
// eslint-disable-next-line unicorn/prefer-event-target
class FakeServer extends EventEmitter {
  readonly ports: number[] = [];
  readonly listeningCounts: number[] = [];
  readonly busy: number;

  constructor(busy: number) {
    super();
    this.busy = busy;
  }

  listen(port: number, _hostname: string | undefined, callback: () => void): this {
    this.ports.push(port);
    this.listeningCounts.push(this.listenerCount('listening'));
    this.once('listening', callback);
    queueMicrotask(() => {
      if (this.ports.length <= this.busy) {
        this.emit('error', Object.assign(new Error('port is busy'), { code: 'EADDRINUSE' }));
      } else {
        this.emit('listening');
      }
    });
    return this;
  }

  address(): null {
    return null;
  }
}

describe('port retry listeners', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('cleans up a failed attempt before retrying successfully', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const server = new FakeServer(1);
    const externalError = vi.fn();
    const externalListening = vi.fn();
    server.on('error', externalError);
    server.on('listening', externalListening);

    await expect(listen(server as unknown as Server, 3000, undefined)).resolves.toStrictEqual({
      port: 3001,
      address: undefined,
    });
    expect(server.ports).toStrictEqual([3000, 3001]);
    expect(externalListening).toHaveBeenCalledExactlyOnceWith();
    expect(server.listeningCounts).toStrictEqual([1, 1]);
    expect(server.listeners('error')).toStrictEqual([externalError]);
    expect(server.listeners('listening')).toStrictEqual([externalListening]);
  });

  it('cleans up all attempts when the retry budget is exhausted', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const server = new FakeServer(11);
    const externalError = vi.fn();
    const externalListening = vi.fn();
    server.on('error', externalError);
    server.on('listening', externalListening);

    await expect(listen(server as unknown as Server, 3000, undefined)).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });
    expect(server.ports).toHaveLength(11);
    expect(server.listeningCounts).toStrictEqual(Array.from({ length: 11 }, () => 1));
    expect(externalError).toHaveBeenCalledTimes(11);
    expect(externalListening).not.toHaveBeenCalled();
    expect(server.listeners('error')).toStrictEqual([externalError]);
    expect(server.listeners('listening')).toStrictEqual([externalListening]);
  });

  it('stops at the last valid port without retaining a listening callback', async () => {
    const server = new FakeServer(1);

    await expect(listen(server as unknown as Server, MAX_PORT, undefined)).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });
    expect(server.ports).toStrictEqual([MAX_PORT]);
    expect(server.listenerCount('listening')).toBe(0);
    expect(server.listenerCount('error')).toBe(0);
  });
});
