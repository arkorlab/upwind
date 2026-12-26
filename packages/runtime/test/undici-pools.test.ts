import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  undiciClientKind,
  undiciClientMade,
  undiciClientPerRequest,
  undiciPipelining,
  undiciPoolPerRequest,
  undiciTimer,
} from '../src/connection-clients.ts';
import { hideRequests, publishRequests, servedRequest } from './served-request.ts';

/** The symbols undici keeps a pool's fields under: its own, known by what they are described as. */
const kClients = Symbol('clients');
const kQueue = Symbol('queue');
const kQueued = Symbol('queued');
const kNeedDrain = Symbol('needDrain');
const kUrl = Symbol('url');

/** Every client made, in the order they were: the runtime makes some itself. */
const clients: UndiciClient[] = [];

/**
 * A client as the build leaves undici's: its constructor tells the runtime what it is made with, and
 * the runtime is given each request it is to send and asked for its pipelining.
 */
class UndiciClient {
  static {
    undiciClientKind(this);
  }

  readonly made: readonly unknown[];
  readonly sent: unknown[] = [];
  readonly listeners: [event: string, listener: (...said: unknown[]) => void][] = [];
  closed = false;

  constructor(...made: readonly [origin: string, options?: { readonly pipelining?: number }]) {
    this.made = made;
    clients.push(this);
    undiciClientMade(this, made);
    undiciPipelining(this, made[1]?.pipelining ?? 1);
  }

  get pipelining(): unknown {
    return undiciPipelining(this);
  }

  dispatch(options: unknown, handler: unknown): boolean {
    return undiciClientPerRequest(this, [options, handler], () => {
      this.sent.push(options);
      return true;
    });
  }

  on(event: string, listener: (...said: unknown[]) => void): this {
    this.listeners.push([event, listener]);
    return this;
  }

  emit(event: string, ...said: unknown[]): boolean {
    for (const [heard, listener] of this.listeners) {
      if (heard === event) listener(...said);
    }
    return true;
  }
}

/** A class an application makes from undici's, whose constructor takes what it likes. */
class OwnClient extends UndiciClient {
  constructor(name: string) {
    super(`https://${name}.test`);
  }
}

/**
 * A pool as the build leaves undici's, taking each request it is given through the runtime. It first
 * says that it is full, in a field it did not have, when it is told so.
 */
class UndiciPool {
  [field: symbol]: unknown;
  [kClients]: string[] = [];
  [kQueue] = new Set<string>();
  [kQueued] = 0;
  readonly [kUrl] = new URL('https://origin.test');

  dispatch(request: string): this {
    return undiciPoolPerRequest(this, () => {
      this[kClients].push(`a client for ${request}`);
      this[kQueue].add(request);
      this[kQueued] += 1;
      if (request === 'full') this[kNeedDrain] = true;
      return this;
    });
  }
}

describe('undiciPoolPerRequest', () => {
  beforeEach(publishRequests);

  afterEach(hideRequests);

  it('has each request find the pool as it was made, and keep what it does with it', () => {
    const pool = new UndiciPool();
    const first = servedRequest();
    const second = servedRequest();
    first(() => pool.dispatch('one').dispatch('two'));
    second(() => pool.dispatch('three'));
    function held(): unknown[] {
      return [pool[kClients], [...pool[kQueue]], pool[kQueued], pool[kNeedDrain]];
    }

    expect(first(held)).toStrictEqual([
      ['a client for one', 'a client for two'],
      ['one', 'two'],
      2,
      undefined,
    ]);
    expect(second(held)).toStrictEqual([['a client for three'], ['three'], 1, undefined]);
    expect(servedRequest()(held)).toStrictEqual([[], [], 0, undefined]);
    // Of the kind the pool made, and what is no state of its connections is the one it was.
    expect(second(() => pool[kQueue])).toBeInstanceOf(Set);
    expect(second(() => pool[kUrl])).toBe(first(() => pool[kUrl]));
  });

  it("has a field the pool first sets while it takes a request be that request's", () => {
    const pool = new UndiciPool();
    const first = servedRequest();
    const second = servedRequest();
    first(() => pool.dispatch('one'));
    second(() => pool.dispatch('full'));
    const full = (): unknown => pool[kNeedDrain];

    // The one that set it, the one that was served before, and one that comes after.
    expect(second(full)).toBe(true);
    expect(first(full)).toBe(false);
    expect(servedRequest()(full)).toBe(false);

    // And each has it for itself from then on.
    first(() => pool.dispatch('full'));
    second(() => {
      pool[kNeedDrain] = false;
    });

    expect([first(full), second(full)]).toStrictEqual([true, false]);
  });
});

describe('undiciClientPerRequest', () => {
  beforeEach(() => {
    publishRequests();
    clients.length = 0;
  });

  afterEach(hideRequests);

  it('has each request served by a client of its own, made as the one it was given to', () => {
    const options = { pipelining: 3 };
    const client = new UndiciClient('https://origin.test', options);
    const first = servedRequest();
    first(() => client.dispatch('one', {}));
    first(() => client.dispatch('two', {}));
    servedRequest()(() => client.dispatch('three', {}));

    // None by the one the application made at module scope, where no request is served.
    expect(clients.map(({ sent }) => sent)).toStrictEqual([[], ['one', 'two'], ['three']]);
    expect(clients.map(({ made }) => made)).toStrictEqual(
      clients.map(() => ['https://origin.test', options]),
    );
    expect(clients[2]?.made[1]).toBe(options);
  });

  it('has the request a client is made in served by that client', () => {
    const first = servedRequest();
    const client = first(() => new UndiciClient('https://origin.test'));
    first(() => client.dispatch('one', {}));
    servedRequest()(() => client.dispatch('two', {}));

    expect(clients.map(({ sent }) => sent)).toStrictEqual([['one'], ['two']]);
    expect(clients[0]).toBe(client);
  });

  it('has the client the application made hear what each says of its connection', () => {
    const client = new UndiciClient('https://origin.test');
    const heard: unknown[][] = [];
    for (const event of ['connect', 'disconnect']) {
      client.on(event, (...said: unknown[]) => {
        heard.push([event, ...said]);
      });
    }
    servedRequest()(() => client.dispatch('one', {}));
    clients[1]?.emit('connect', 'origin');
    clients[1]?.emit('disconnect', 'origin', 'why');

    expect(heard).toStrictEqual([
      ['connect', 'origin'],
      ['disconnect', 'origin', 'why'],
    ]);
  });

  it('leaves a closed client to say so itself', () => {
    const client = new UndiciClient('https://origin.test');
    client.closed = true;
    servedRequest()(() => client.dispatch('one', {}));

    expect(clients.map(({ sent }) => sent)).toStrictEqual([['one']]);
  });

  it("makes no other of a class made from undici's, which stays one for every request", () => {
    const client = new OwnClient('origin');
    servedRequest()(() => client.dispatch('one', {}));
    servedRequest()(() => client.dispatch('two', {}));

    expect(clients.map(({ sent }) => sent)).toStrictEqual([['one', 'two']]);
    // And so keeps no connection for the next request to be given.
    expect(client.pipelining).toBe(0);
  });
});

describe('undiciPipelining', () => {
  beforeEach(publishRequests);

  afterEach(hideRequests);

  it('is what a client was told once it serves the request it was made in alone', () => {
    const first = servedRequest();
    const client = first(() => new UndiciClient('https://origin.test', { pipelining: 4 }));

    // Before it is given anything to send, nothing says that it does.
    expect(client.pipelining).toBe(0);

    first(() => client.dispatch('one', {}));

    expect(client.pipelining).toBe(4);

    undiciPipelining(client, 2);

    expect(client.pipelining).toBe(2);
  });

  it('is none for a client the runtime was never told of, whatever it is told', () => {
    const apart = { constructor: Object };
    undiciPipelining(apart, 4);

    expect(undiciPipelining(apart)).toBe(0);
  });
});

/** A timer as undici makes one: what it is asked for is its class's, until the runtime gives it. */
function timerOfUndici(heard: unknown[]): { refresh: () => unknown; clear: () => void } {
  const timer = {
    refresh: (): unknown => {
      heard.push('the list of undici');
      return timer;
    },
    clear: (): void => {
      heard.push('the list of undici');
    },
  };
  undiciTimer(
    timer,
    (told) => {
      heard.push(told);
    },
    1500,
    'told',
  );
  return timer;
}

describe('undiciTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('calls what the timer was made to call, with what it was told, when the time is over', () => {
    const heard: unknown[] = [];
    timerOfUndici(heard);
    vi.advanceTimersByTime(1499);

    expect(heard).toStrictEqual([]);

    vi.advanceTimersByTime(1);

    expect(heard).toStrictEqual(['told']);
  });

  it('begins again from when it is asked to, and once more after it has called', () => {
    const heard: unknown[] = [];
    const timer = timerOfUndici(heard);
    vi.advanceTimersByTime(1000);

    expect(timer.refresh()).toBe(timer);

    vi.advanceTimersByTime(1499);

    expect(heard).toStrictEqual([]);

    vi.advanceTimersByTime(1);
    timer.refresh();
    vi.advanceTimersByTime(1500);

    expect(heard).toStrictEqual(['told', 'told']);
  });

  it('calls nothing once it is stopped', () => {
    const heard: unknown[] = [];
    const timer = timerOfUndici(heard);
    timer.clear();
    vi.advanceTimersByTime(5000);

    expect(heard).toStrictEqual([]);
  });
});
