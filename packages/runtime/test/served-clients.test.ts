import { EventEmitter } from 'node:events';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { heldForOthers, mariadbPool } from '../src/connection-clients.ts';
import {
  hideRequests,
  publishRequests,
  type ServedContext,
  servedRequest,
} from './served-request.ts';

type Listener = (...args: unknown[]) => unknown;

/** Node.js's own, which says less of its listeners than the clients made of it do. */
// eslint-disable-next-line unicorn/prefer-event-target -- as the drivers' clients are.
class Emitter extends EventEmitter {
  override rawListeners(event: string | symbol): Listener[] {
    return super.rawListeners(event) as Listener[];
  }
}

describe('mariadbPool', () => {
  beforeEach(publishRequests);

  afterEach(hideRequests);

  interface Options {
    readonly connectionLimit: number;
    readonly minimumIdle?: number;
  }

  /**
   * The driver's pool: its state is private, and its constructor answers what serves it. It opens a
   * connection where fewer than `minimumIdle` are free, and for nothing else, as every release does
   * before 3.5.
   */
  class DriverPool extends Emitter {
    #free = 0;
    #opened = 0;
    #waiting = 0;
    readonly opts: Options;

    constructor(options: Options) {
      super();
      this.opts = options;
      // eslint-disable-next-line @typescript-eslint/unbound-method, vitest/unbound-method -- As the driver has it: the one function, to every pool.
      this.on('validateSize', this.fill);
      this.fill();
      // eslint-disable-next-line no-constructor-return -- What the build writes at the end of the driver's own.
      return mariadbPool<DriverPool>(this, this.opts);
    }

    fill(): void {
      const { minimumIdle, connectionLimit } = this.opts;
      while (this.#free < (minimumIdle ?? connectionLimit) && this.#opened < connectionLimit) {
        this.#free += 1;
        this.#opened += 1;
        if (this.#waiting === 0) continue;
        this.#waiting -= 1;
        this.#free -= 1;
        // The free one is a waiting query's at once, and the pool looks again at what it is to keep.
        this.emit('validateSize');
        return;
      }
    }

    /** The driver's wrapper sets one of its own on the pool it makes. */
    onNewConnection(): void {
      // Nothing to tell.
    }

    taskQueueSize(): number {
      return this.#waiting;
    }

    /** Take a connection and keep it, as a transaction does; how many are open once it has. */
    take(): number {
      if (this.#free > 0) this.#free -= 1;
      else this.#waiting += 1;
      this.emit('validateSize');
      if (this.#waiting > 0) throw new Error('The query waited for a connection nothing opens');
      this.onNewConnection();
      this.emit('acquire');
      return this.#opened;
    }
  }

  it('gives each request a pool of its own, which opens what it is asked for alone', () => {
    const heard: string[] = [];
    const pool = new DriverPool({ connectionLimit: 5 });
    pool.onNewConnection = () => {
      heard.push('connection');
    };
    pool.on('acquire', () => {
      heard.push('acquire');
    });

    // The application's own fills itself, as its options say.
    expect(pool.take()).toBe(5);

    const second = servedRequest();

    expect(second(() => pool.take())).toBe(1);
    expect(second(() => pool.take())).toBe(2);
    expect(servedRequest()(() => pool.take())).toBe(1);
    // What the application, or the driver's own wrapper, put on the pool it made is on each of them.
    expect(heard).toStrictEqual(Array.from({ length: 4 }, () => ['connection', 'acquire']).flat());
    expect(second(() => pool.listenerCount('validateSize'))).toBe(1);
    expect(pool).toBeInstanceOf(DriverPool);
  });

  it("holds a request's own to the application's limit", () => {
    const pool = new DriverPool({ connectionLimit: 1 });
    const second = servedRequest();

    expect(second(() => pool.take())).toBe(1);
    expect(() => second(() => pool.take())).toThrow('waited for a connection');
  });
});

/** A request, and what it has been given to hold. */
function holding(): { readonly run: <T>(run: () => T) => T; readonly held: Promise<unknown>[] } {
  const held: Promise<unknown>[] = [];
  const context: ServedContext = {
    waitUntil: (work) => {
      held.push(work);
    },
  };
  return { held, run: servedRequest(context) };
}

describe('heldForOthers', () => {
  beforeEach(publishRequests);

  afterEach(hideRequests);

  it('has the request that begins it hold it until it is done, and what follows it', async () => {
    const { held, run } = holding();
    const connection = Promise.withResolvers<string>();
    const steps: string[] = [];
    const ready = run(async () => {
      const client = await heldForOthers(connection.promise);
      steps.push('connected');
      return client;
    });
    const over = (async () => {
      await Promise.all(held);
      steps.push('let go');
    })();

    expect(held).toHaveLength(1);

    connection.resolve('client');

    await expect(ready).resolves.toBe('client');

    await over;

    expect(steps).toStrictEqual(['connected', 'let go']);
  });

  it('leaves a failure to whoever waits for it', async () => {
    const { held, run } = holding();
    const failing = run(async () => heldForOthers(Promise.reject(new Error('unreachable'))));

    await expect(failing).rejects.toThrow('unreachable');
    await expect(Promise.all(held)).resolves.toHaveLength(1);
  });

  it('leaves what nothing can hold to go on by itself', async () => {
    const over = servedRequest({
      waitUntil: () => {
        throw new Error('the request is over');
      },
    });

    await expect(over(async () => heldForOthers(Promise.resolve('late')))).resolves.toBe('late');
    await expect(heldForOthers(Promise.resolve('outside'))).resolves.toBe('outside');
  });
});
