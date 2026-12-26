import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  cloudflareSocketDestroyed,
  monitorPerRequest,
  statePerRequest,
} from '../src/connection-clients.ts';
import { hideRequests, publishRequests, servedRequest } from './served-request.ts';

/** What ioredis reaches a server through: made of the client's options. */
class Connector {
  readonly options: Pool['options'];
  emitter?: Pool;
  stream: string | undefined;

  constructor(options: Pool['options']) {
    this.options = options;
  }
}

/** A client that keeps its connections in fields, as `mysql2`'s, MongoDB's, `tarn`'s and ioredis do. */
class Pool {
  readonly options = { max: 2 };
  readonly connector: Connector;
  opened = 0;
  free: string[] = [];
  waiting = new Set<string>();
  state = { name: 'closed' };
  readonly ofRequest: () => boolean;

  constructor() {
    this.connector = new Connector(this.options);
    this.connector.emitter = this;
    this.ofRequest = statePerRequest(this, ['connector', 'opened', 'free', 'waiting', 'state']);
  }

  connect(): string {
    this.opened += 1;
    this.state.name = 'open';
    this.free.push(`connection ${String(this.opened)}`);
    return this.free[0] ?? '';
  }
}

describe('statePerRequest', () => {
  beforeEach(publishRequests);

  afterEach(hideRequests);

  it('has a request find the client as its constructor left it, whatever another has done', () => {
    const first = servedRequest();
    const pool = first(() => new Pool());
    first(() => {
      pool.connect();
      pool.waiting.add('a query');
      pool.connector.stream = 'the first request’s';
    });
    const { free, waiting, opened, state, connector, ofRequest } = servedRequest()(
      () => Object.fromEntries(Object.entries(pool)) as Pool,
    );

    expect({ free, waiting, opened, state }).toStrictEqual({
      free: [],
      waiting: new Set(),
      opened: 0,
      state: { name: 'closed' },
    });
    expect(connector).toBeInstanceOf(Connector);
    expect(connector).not.toBe(first(() => pool.connector));
    expect(connector.stream).toBeUndefined();
    // Of the client's options, and for the client it was made for, as the constructor has it.
    expect(connector.options).toBe(pool.options);
    expect(connector.emitter).toBe(pool);
    expect(servedRequest()(ofRequest)).toBe(true);
  });

  it('keeps for each request what it does with the client, which is one object to both', () => {
    const first = servedRequest();
    const second = servedRequest();
    const pool = first(() => new Pool());
    first(() => pool.connect());
    second(() => pool.connect());
    second(() => pool.connect());

    expect(first(() => pool.free)).toStrictEqual(['connection 1']);
    expect(second(() => pool.free)).toStrictEqual(['connection 1', 'connection 2']);
    expect(first(() => pool.ofRequest())).toBe(false);
  });

  it('keeps two requests served at once apart', async () => {
    const pool = new Pool();
    const seen = await Promise.all(
      [1, 2, 3].map(async (count) => {
        return servedRequest()(async () => {
          for (let opened = 0; opened < count; opened += 1) {
            pool.connect();
            await Promise.resolve();
          }
          return pool.opened;
        });
      }),
    );

    expect(seen).toStrictEqual([1, 2, 3]);
    // Made outside every request, where nothing has used it.
    expect(pool.opened).toBe(0);
  });
});

describe('monitorPerRequest', () => {
  beforeEach(publishRequests);

  afterEach(hideRequests);

  class Monitor {
    s = { state: 'closed' };
    asked: string[] = [];

    constructor() {
      monitorPerRequest(this, ['s', 'asked']);
    }

    connect(): void {
      this.s = { state: 'monitoring' };
      this.asked.push('connected');
    }

    requestCheck(): void {
      // The driver's: nothing while a check is under way, however long ago its request ended.
      if (this.s.state !== 'monitoring') this.asked.push('checked');
    }
  }

  it("starts a request's own the first time it asks for a check, and not before", () => {
    const first = servedRequest();
    const monitor = first(() => new Monitor());
    first(() => {
      monitor.connect();
      monitor.requestCheck();

      expect(monitor.asked).toStrictEqual(['connected']);
    });
    servedRequest()(() => {
      expect(monitor.s.state).toBe('closed');

      monitor.requestCheck();
      monitor.requestCheck();

      expect(monitor.asked).toStrictEqual(['connected']);
      expect(monitor.s.state).toBe('monitoring');
    });
  });

  it('leaves a monitor its own request closed closed', () => {
    const first = servedRequest();
    const monitor = first(() => new Monitor());
    first(() => {
      monitor.requestCheck();

      expect(monitor.asked).toStrictEqual(['checked']);
    });
  });
});

/** An attempt at a connection that goes on: nothing is told of it. */
const OPENING = new Promise<never>(() => {
  // Never settled.
});

/**
 * A socket as `pg-cloudflare` makes one, as far as its `destroy()` goes, on a connection of Workers
 * that says by `opened` whether it is open. What it emits is `heard`.
 */
function cloudflareSocket(
  opened: PromiseLike<unknown> | undefined,
  heard: string[],
): {
  emit: (event: string, ...args: unknown[]) => boolean;
  destroy: (reason?: unknown) => void;
} {
  const socket = {
    destroyed: false,
    _cfSocket: opened === undefined ? null : { opened },
    emit: (event: string, ...args: unknown[]): boolean => {
      const [told] = args;
      heard.push(told instanceof Error ? `${event}: ${told.message}` : event);
      return true;
    },
    destroy: (reason?: unknown): void => {
      cloudflareSocketDestroyed(socket, reason);
      socket.destroyed = true;
    },
  };
  return socket;
}

/**
 * The turn a socket is destroyed in, to its end: what the socket tells of, it has told by then, with
 * no timer run and nothing heard from a server.
 */
async function sameTurn(): Promise<void> {
  await Promise.resolve();
}

describe('cloudflareSocketDestroyed', () => {
  it('tells of the reason and of `close` at once, where the connection is not open yet', async () => {
    const heard: string[] = [];
    cloudflareSocket(OPENING, heard).destroy(new Error('timeout expired'));

    expect(heard).toStrictEqual([]);

    await sameTurn();

    expect(heard).toStrictEqual(['error: timeout expired', 'close']);
  });

  it('tells of `close` alone where it is given no reason, as a pool of `pg` gives none', async () => {
    const heard: string[] = [];
    cloudflareSocket(OPENING, heard).destroy();
    await sameTurn();

    expect(heard).toStrictEqual(['close']);
  });

  it('passes on nothing of the attempt once it has told of the socket', async () => {
    const heard: string[] = [];
    const socket = cloudflareSocket(OPENING, heard);
    socket.destroy();
    await sameTurn();

    // What the package tells of when Workers end the attempt, minutes later.
    expect(socket.emit('error', new Error('connect failed'))).toBe(false);
    expect(socket.emit('close')).toBe(false);
    expect(heard).toStrictEqual(['close']);
  });

  it('tells once of a socket destroyed twice, as by a pool and then by its client', async () => {
    const heard: string[] = [];
    const socket = cloudflareSocket(OPENING, heard);
    socket.destroy();
    socket.destroy(new Error('timeout expired'));
    await sameTurn();

    expect(heard).toStrictEqual(['close']);
  });

  it.each([
    ['is open', (): Promise<unknown> => Promise.resolve({ remoteAddress: '127.0.0.1:5432' })],
    ['could not be opened', (): Promise<unknown> => Promise.reject(new Error('refused'))],
  ])(
    'tells of the reason alone, and leaves `close` to the package, where the connection %s',
    async (_state, opened) => {
      const heard: string[] = [];
      const socket = cloudflareSocket(opened(), heard);
      socket.destroy(new Error('timeout expired'));
      await sameTurn();

      expect(heard).toStrictEqual(['error: timeout expired']);

      // The package's own word, when Workers have closed the connection.
      socket.emit('close');

      expect(heard).toStrictEqual(['error: timeout expired', 'close']);
    },
  );

  it('tells of nothing where a connection that is open is destroyed for no reason', async () => {
    const heard: string[] = [];
    cloudflareSocket(Promise.resolve({}), heard).destroy();
    await sameTurn();

    expect(heard).toStrictEqual([]);
  });

  it('is nothing to a socket that has no connection', async () => {
    const heard: string[] = [];
    cloudflareSocket(undefined, heard).destroy(new Error('timeout expired'));
    await sameTurn();

    expect(heard).toStrictEqual([]);
  });
});
