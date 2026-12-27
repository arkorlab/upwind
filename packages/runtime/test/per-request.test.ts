import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { lastingOperation } from '../src/mongo-clients.ts';
import { begin, eachRequest, lasting, perRequest } from '../src/per-request.ts';
import { lastingConnections } from '../src/sequelize-pools.ts';

const REQUEST_CONTEXT = Symbol.for('@vercel/request-context');
const HALF_A_MINUTE_MS = 30_000;

/** A request, as the runtime publishes it, and what it has been told to do once it is answered. */
class Served {
  readonly #running: Promise<void>[] = [];
  readonly tasks: (() => Promise<void>)[] = [];
  /** How many of those are done. */
  done = 0;

  async #run(task: () => Promise<void>): Promise<void> {
    await task();
    this.done += 1;
  }

  afterResponse(task: () => Promise<void>): void {
    this.tasks.push(task);
  }

  /** Answers it, after which it lasts for as long as its tasks. */
  async answer(): Promise<void> {
    for (const task of this.tasks) this.#running.push(this.#run(task));
    // What is done as it is asked is done by now.
    await vi.advanceTimersByTimeAsync(0);
  }
}

interface Client {
  busy: boolean;
}

const isInUse = vi.fn(({ busy }: Client) => busy);

describe('how long a request lasts', () => {
  let request: Served;

  beforeEach(() => {
    vi.useFakeTimers();
    request = new Served();
    Reflect.set(globalThis, REQUEST_CONTEXT, { get: () => request });
  });

  afterEach(() => {
    vi.useRealTimers();
    isInUse.mockClear();
    Reflect.deleteProperty(globalThis, REQUEST_CONTEXT);
  });

  describe('a request that has a client of its own', () => {
    it('ends with its answer, where the client has nothing under way', async () => {
      const current = eachRequest<Client>({ busy: false }, () => ({ busy: false }), isInUse);

      expect(current()).toBe(current());
      // Asked once, however often the request uses its client.
      expect(request.tasks).toHaveLength(1);

      await request.answer();

      expect(request.done).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('lasts until the client is done, and with what follows from that', async () => {
      const client = { busy: true };
      eachRequest<Client>({ busy: false }, () => client, isInUse)();
      await request.answer();
      await vi.advanceTimersByTimeAsync(400);

      expect(request.done).toBe(0);

      client.busy = false;
      await vi.advanceTimersByTimeAsync(350);
      // Looked at once since, and asked something more before it is again.
      client.busy = true;
      await vi.advanceTimersByTimeAsync(1000);

      expect(request.done).toBe(0);

      client.busy = false;
      await vi.advanceTimersByTimeAsync(1000);

      expect(request.done).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('looks less and less often at a client that is never done', async () => {
      eachRequest<Client>({ busy: false }, () => ({ busy: true }), isInUse)();
      await request.answer();
      await vi.advanceTimersByTimeAsync(HALF_A_MINUTE_MS);

      expect(request.done).toBe(0);
      expect(isInUse.mock.calls.length).toBeLessThan(15);
    });

    it("lasts for what the application's client is told as it is made", async () => {
      const template = { busy: true };
      const current = perRequest<Client>(template, () => ({ busy: false }), isInUse);

      expect(current()).toBe(template);

      await request.answer();

      expect(request.done).toBe(0);

      // Another has one of its own.
      request = new Served();

      expect(current()).not.toBe(template);

      await request.answer();

      expect(request.done).toBe(1);
    });
  });

  describe('a request that has begun what no client can be asked about', () => {
    it('lasts until each of it has ended', async () => {
      const ends = [begin(), begin()];
      await request.answer();
      ends.pop()?.();
      await vi.advanceTimersByTimeAsync(1000);

      expect(request.tasks).toHaveLength(1);
      expect(request.done).toBe(0);

      ends.pop()?.();
      await vi.advanceTimersByTimeAsync(5000);

      expect(request.done).toBe(1);
    });

    it('lasts until a promise has settled, whichever way, and hands it on', async () => {
      const failing = Promise.withResolvers<never>();
      const failed = lasting(failing.promise);
      const answered = lasting(Promise.resolve('its answer'));
      await request.answer();

      await expect(answered).resolves.toBe('its answer');

      await vi.advanceTimersByTimeAsync(1000);

      expect(request.done).toBe(0);

      failing.reject(new Error('its failure'));

      await expect(failed).rejects.toThrow('its failure');

      await vi.advanceTimersByTimeAsync(5000);

      expect(request.done).toBe(1);
    });

    it("lasts until an operation of MongoDB's client has called back, as up to release 5", async () => {
      const callbacks: ((error: null, found: string) => void)[] = [];
      const find = lastingOperation((_client, _operation, callback) => {
        callbacks.push(callback as (typeof callbacks)[number]);
      });
      const told = vi.fn<(error: null, found: string) => void>();
      find('a client', 'an operation', told);
      await request.answer();
      await vi.advanceTimersByTimeAsync(1000);

      expect(request.done).toBe(0);

      callbacks.pop()?.(null, 'what it found');
      await vi.advanceTimersByTimeAsync(5000);

      expect(told).toHaveBeenCalledExactlyOnceWith(null, 'what it found');
      expect(request.done).toBe(1);
    });

    it('lasts until Sequelize has the connection it asks for, handed on as it is', async () => {
      const asked = Promise.withResolvers<string>();
      // Release 5 has promises of its own kind, whose methods it goes on to call.
      const connection = Object.assign(asked.promise, { tap: () => 'tapped' });
      const Manager = lastingConnections(
        class {
          getConnection(): typeof connection {
            return connection;
          }
        },
      );

      expect(new Manager().getConnection()).toBe(connection);

      await request.answer();
      await vi.advanceTimersByTimeAsync(1000);

      expect(request.done).toBe(0);

      asked.resolve('a connection');
      await vi.advanceTimersByTimeAsync(5000);

      expect(request.done).toBe(1);
    });
  });

  describe('outside a request', () => {
    it('nothing is waited for', async () => {
      Reflect.deleteProperty(globalThis, REQUEST_CONTEXT);
      const template = { busy: true };

      expect(eachRequest(template, () => ({ busy: true }), isInUse)()).toBe(template);
      await expect(lasting(Promise.resolve('its answer'))).resolves.toBe('its answer');
      expect(isInUse).not.toHaveBeenCalled();
    });
  });
});
