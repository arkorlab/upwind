import { EventEmitter } from 'node:events';
import type { Server } from 'node:http';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { listen, MAX_PORT } from '../src/dev/listen.ts';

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

  it.each([1, 11])('cleans up each attempt with %s busy ports', async (busy) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const server = new FakeServer(busy);
    const externalError = vi.fn();
    const externalListening = vi.fn();
    server.on('error', externalError);
    server.on('listening', externalListening);
    const result = listen(server as unknown as Server, 3000, undefined);

    if (busy === 1) {
      await expect(result).resolves.toEqual({ port: 3001, address: undefined });
      expect(server.ports).toEqual([3000, 3001]);
      expect(externalListening).toHaveBeenCalledOnce();
    } else {
      await expect(result).rejects.toMatchObject({ code: 'EADDRINUSE' });
      expect(server.ports).toHaveLength(11);
      expect(externalListening).not.toHaveBeenCalled();
    }
    expect(externalError).toHaveBeenCalledTimes(busy);
    expect(server.listeningCounts).toEqual(server.ports.map(() => 1));
    expect(server.listeners('error')).toEqual([externalError]);
    expect(server.listeners('listening')).toEqual([externalListening]);
  });

  it('stops at the last valid port without retaining a listening callback', async () => {
    const server = new FakeServer(1);
    await expect(listen(server as unknown as Server, MAX_PORT, undefined)).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });
    expect(server.ports).toEqual([MAX_PORT]);
    expect(server.listenerCount('listening')).toBe(0);
    expect(server.listenerCount('error')).toBe(0);
  });
});
