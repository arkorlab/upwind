import { EventEmitter } from 'node:events';
import type { Server } from 'node:http';

import { describe, expect, it, vi } from 'vitest';

import { listen, MAX_PORT } from '../src/dev/listen.ts';

function inUse(): Error & { readonly code: string } {
  return Object.assign(new Error('listen EADDRINUSE: address already in use'), {
    code: 'EADDRINUSE',
  });
}

/**
 * The `Server` surface `listen` uses, scripted: each attempt reports as a real `listen` does —
 * its callback registered once for `listening`, a failed bind emitting `error` and never
 * `listening`, so a callback an attempt leaves behind is still there for the next attempt to
 * stack on. No port is ever bound, so the tests need no free range to run.
 */
// eslint-disable-next-line unicorn/prefer-event-target -- A fake Server needs EventEmitter's once/off/listenerCount semantics, which EventTarget does not have.
class FakeServer extends EventEmitter {
  private failuresLeft: number;
  private readonly throwsSync: boolean;
  private boundPort: number | undefined;
  readonly attempts: number[] = [];
  /** `listening` listeners registered when each attempt begins, before its own callback is added. */
  readonly listeningCountsAtAttempt: number[] = [];

  constructor(failures: number, throwsSync = false) {
    super();
    this.failuresLeft = failures;
    this.throwsSync = throwsSync;
  }

  listen(port: number, _hostname: string | undefined, callback?: () => void): this {
    this.attempts.push(port);
    this.listeningCountsAtAttempt.push(this.listenerCount('listening'));
    if (callback !== undefined) this.once('listening', callback);
    if (this.throwsSync) {
      throw Object.assign(new Error('listen: port is out of range'), {
        code: 'ERR_SOCKET_BAD_PORT',
      });
    }
    queueMicrotask(() => {
      if (this.failuresLeft > 0) {
        this.failuresLeft -= 1;
        this.emit('error', inUse());
      } else {
        this.boundPort = port;
        this.emit('listening');
      }
    });
    return this;
  }

  address(): { readonly port: number; readonly address: string; readonly family: string } | null {
    return this.boundPort === undefined
      ? null
      : { port: this.boundPort, address: '127.0.0.1', family: 'IPv4' };
  }
}

function asServer(server: FakeServer): Server {
  return server as unknown as Server;
}

function expectOnlyForeign(
  server: FakeServer,
  foreignListening: () => void,
  foreignError: (error: Error) => void,
): void {
  expect(server.listeners('listening')).toStrictEqual([foreignListening]);
  expect(server.listeners('error')).toStrictEqual([foreignError]);
}

const PORT = 41_000;

describe('the port upwind dev binds', () => {
  it('takes a failed attempt’s listening callback off before the attempt that binds', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
      /* Expected port-in-use retries. */
    });
    const server = new FakeServer(2);
    const foreignListening = vi.fn<() => void>();
    const foreignError = vi.fn<(error: Error) => void>();
    server.on('listening', foreignListening);
    server.on('error', foreignError);

    const bound = await listen(asServer(server), PORT, '127.0.0.1');

    expect(bound).toStrictEqual({ port: PORT + 2, address: '127.0.0.1' });
    expect(server.attempts).toStrictEqual([PORT, PORT + 1, PORT + 2]);
    // Between attempts, not only at the end: a leaked callback fires (and so removes itself)
    // when a later attempt succeeds, which would hide it from a final count alone.
    expect(server.listeningCountsAtAttempt).toStrictEqual([1, 1, 1]);
    expect(warn.mock.calls).toStrictEqual([
      [`upwind: port ${PORT} is in use, trying ${PORT + 1} instead`],
      [`upwind: port ${PORT + 1} is in use, trying ${PORT + 2} instead`],
    ]);
    expect(foreignListening).toHaveBeenCalledTimes(1);

    expectOnlyForeign(server, foreignListening, foreignError);
  });

  it('takes every attempt’s listening callback off when every retry fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
      /* Expected port-in-use retries. */
    });
    const server = new FakeServer(Infinity);
    const foreignListening = vi.fn<() => void>();
    const foreignError = vi.fn<(error: Error) => void>();
    server.on('listening', foreignListening);
    server.on('error', foreignError);

    await expect(listen(asServer(server), PORT, '127.0.0.1')).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });

    expect(server.attempts).toStrictEqual(Array.from({ length: 11 }, (_attempt, at) => PORT + at));
    expect(server.listeningCountsAtAttempt).toStrictEqual(Array.from({ length: 11 }, () => 1));
    expect(warn).toHaveBeenCalledTimes(10);
    expect(foreignListening).not.toHaveBeenCalled();

    expectOnlyForeign(server, foreignListening, foreignError);
  });

  it('stops at the last port instead of trying past it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
      /* Expected port-in-use retry. */
    });
    const server = new FakeServer(Infinity);
    const foreignListening = vi.fn<() => void>();
    const foreignError = vi.fn<(error: Error) => void>();
    server.on('listening', foreignListening);
    server.on('error', foreignError);

    await expect(listen(asServer(server), MAX_PORT - 1, '127.0.0.1')).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });

    expect(server.attempts).toStrictEqual([MAX_PORT - 1, MAX_PORT]);
    expect(server.listeningCountsAtAttempt).toStrictEqual([1, 1]);
    expect(warn.mock.calls).toStrictEqual([
      [`upwind: port ${MAX_PORT - 1} is in use, trying ${MAX_PORT} instead`],
    ]);

    expectOnlyForeign(server, foreignListening, foreignError);
  });

  it('takes its callbacks off when listen itself throws', async () => {
    const server = new FakeServer(0, true);
    const foreignListening = vi.fn<() => void>();
    const foreignError = vi.fn<(error: Error) => void>();
    server.on('listening', foreignListening);
    server.on('error', foreignError);

    await expect(listen(asServer(server), PORT, '127.0.0.1')).rejects.toMatchObject({
      code: 'ERR_SOCKET_BAD_PORT',
    });

    expect(server.attempts).toStrictEqual([PORT]);

    expectOnlyForeign(server, foreignListening, foreignError);
  });
});
