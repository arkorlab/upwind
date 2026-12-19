import { EventEmitter } from 'node:events';
import type { Server } from 'node:http';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { listen, MAX_PORT } from '../../src/dev/listen.ts';

function addressInUse(port: number): NodeJS.ErrnoException {
  const error = new Error(
    `listen EADDRINUSE: address already in use :::${port}`,
  ) as NodeJS.ErrnoException;
  error.code = 'EADDRINUSE';
  return error;
}

// eslint-disable-next-line unicorn/prefer-event-target -- models node:http.Server, which extends EventEmitter
class FakeServer extends EventEmitter {
  readonly #occupied: ReadonlySet<number>;
  #boundPort: number | undefined;
  #boundAddress: string | undefined;
  readonly attempts: number[] = [];
  peakListeningListeners = 0;

  constructor(occupied: Iterable<number>) {
    super();
    this.#occupied = new Set(occupied);
  }

  listen(port: number, hostname?: string, callback?: () => void): this {
    if (callback !== undefined) {
      this.once('listening', callback);
    }
    this.peakListeningListeners = Math.max(
      this.peakListeningListeners,
      this.listenerCount('listening'),
    );
    this.attempts.push(port);
    queueMicrotask(() => {
      if (this.#occupied.has(port)) {
        this.emit('error', addressInUse(port));
        return;
      }
      this.#boundPort = port;
      this.#boundAddress = hostname ?? '::';
      this.emit('listening');
    });
    return this;
  }

  address(): { port: number; address: string } | null {
    if (this.#boundPort === undefined || this.#boundAddress === undefined) {
      return null;
    }
    return { port: this.#boundPort, address: this.#boundAddress };
  }
}

describe('listen', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('cleans up failed attempt listeners before succeeding and preserves existing listeners', async () => {
    vi.spyOn(console, 'warn').mockReturnValue();
    const server = new FakeServer([3000, 3001]);
    const externalListening = vi.fn();
    const externalError = vi.fn();
    server.on('listening', externalListening);
    server.on('error', externalError);
    const baselineLimit = server.getMaxListeners();

    const bound = await listen(server as unknown as Server, 3000, '127.0.0.1');

    expect(bound).toStrictEqual({ port: 3002, address: '127.0.0.1' });
    expect(server.attempts).toStrictEqual([3000, 3001, 3002]);
    expect(server.listeners('listening')).toStrictEqual([externalListening]);
    expect(server.listeners('error')).toStrictEqual([externalError]);
    expect(server.peakListeningListeners).toBe(2);
    expect(server.getMaxListeners()).toBe(baselineLimit);
    expect(externalListening).toHaveBeenCalledTimes(1);
  });

  it('exhausts all 10 retries without leaking listeners or emitting MaxListenersExceededWarning', async () => {
    vi.spyOn(console, 'warn').mockReturnValue();
    const warnings: Error[] = [];
    const onWarning = (warning: Error): void => {
      warnings.push(warning);
    };
    process.on('warning', onWarning);
    try {
      const occupied = Array.from({ length: 11 }, (_, offset) => 4000 + offset);
      const server = new FakeServer(occupied);
      const externalListening = vi.fn();
      const externalError = vi.fn();
      server.on('listening', externalListening);
      server.on('error', externalError);
      const baselineLimit = server.getMaxListeners();

      await expect(listen(server as unknown as Server, 4000, '127.0.0.1')).rejects.toMatchObject({
        code: 'EADDRINUSE',
        message: 'listen EADDRINUSE: address already in use :::4010',
      });

      expect(server.attempts).toStrictEqual(occupied);
      expect(server.listeners('listening')).toStrictEqual([externalListening]);
      expect(server.listeners('error')).toStrictEqual([externalError]);
      expect(server.peakListeningListeners).toBe(2);
      expect(server.getMaxListeners()).toBe(baselineLimit);
      expect(
        warnings.filter((warning) => warning.name === 'MaxListenersExceededWarning'),
      ).toStrictEqual([]);
    } finally {
      process.off('warning', onWarning);
    }
  });

  it('removes only its own listeners when listen throws synchronously', async () => {
    const server = new FakeServer([]);
    const externalListening = vi.fn();
    const externalError = vi.fn();
    server.on('listening', externalListening);
    server.on('error', externalError);
    const error = new RangeError('Invalid port');
    vi.spyOn(server, 'listen').mockImplementationOnce(() => {
      throw error;
    });

    await expect(listen(server as unknown as Server, -1, '127.0.0.1')).rejects.toBe(error);

    expect(server.listeners('listening')).toStrictEqual([externalListening]);
    expect(server.listeners('error')).toStrictEqual([externalError]);
  });

  it('stops at MAX_PORT and restores listener counts to baseline', async () => {
    vi.spyOn(console, 'warn').mockReturnValue();
    const server = new FakeServer([MAX_PORT]);
    const externalListening = vi.fn();
    server.on('listening', externalListening);

    await expect(listen(server as unknown as Server, MAX_PORT, '127.0.0.1')).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });

    expect(server.attempts).toStrictEqual([MAX_PORT]);
    expect(server.listeners('listening')).toStrictEqual([externalListening]);
    expect(server.listenerCount('error')).toBe(0);
  });
});
