import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { monitorPerRequest, statePerRequest } from '../src/connection-clients.ts';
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
