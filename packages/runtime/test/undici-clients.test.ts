import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchingUndiciClient } from '../src/undici-clients.ts';

/**
 * Release 5 of undici, as far as a client is made of it: its later ones are run as they are, in
 * workerd, by the adapter's suite.
 */
const symbols = {
  kBodyTimeout: Symbol('body timeout'),
  kClose: Symbol('close'),
  kConnected: Symbol('connected'),
  kDestroy: Symbol('destroy'),
  kDispatch: Symbol('dispatch'),
  kHeadersTimeout: Symbol('headers timeout'),
  kMaxResponseSize: Symbol('max response size'),
  kStrictContentLength: Symbol('strict content length'),
  kUrl: Symbol('url'),
};

class RealClient {
  readonly [key: symbol]: unknown;

  constructor(url: unknown) {
    Object.assign(this, {
      [symbols.kUrl]: new URL(String(url)),
      [symbols.kHeadersTimeout]: 1000,
      [symbols.kBodyTimeout]: 1000,
      [symbols.kMaxResponseSize]: -1,
      [symbols.kStrictContentLength]: true,
    });
  }

  /** Nobody listens to its events here. */
  emit(): boolean {
    return false;
  }
}

/** A request keeps its headers as the lines it would write, and names what it is told as `on…`. */
class Request {
  readonly #handler: (what: unknown[]) => void;
  readonly method = 'GET';
  readonly path = '/items';
  readonly host = 'api.test';
  readonly headers = 'x-one: 1\r\nx-time: 10:30: late\r\nx-one: 2\r\n';
  readonly body = null;
  readonly contentLength = null;
  readonly upgrade = null;

  constructor(_origin: unknown, _options: unknown, handler: unknown) {
    this.#handler = handler as (what: unknown[]) => void;
  }

  onHeaders(status: number): void {
    this.#handler(['headers', status]);
  }

  onData(part: Buffer): void {
    this.#handler(['data', part.toString()]);
  }

  onComplete(): void {
    this.#handler(['complete']);
  }

  onError(error: Error): void {
    this.#handler(['error', error]);
  }
}

class UndiciError extends Error {
  override readonly name = 'UndiciError';
}

const errors = {
  BodyTimeoutError: UndiciError,
  HeadersTimeoutError: UndiciError,
  InformationalError: UndiciError,
  RequestAbortedError: UndiciError,
  RequestContentLengthMismatchError: UndiciError,
  ResponseExceededMaxSizeError: UndiciError,
  SocketError: UndiciError,
  UndiciError,
};

describe('a client of undici 5', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks with the headers it would have written, and is told by the names of its own', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('all of it'));
    vi.stubGlobal('fetch', fetch);
    const Client = fetchingUndiciClient(RealClient, errors, Request, symbols);
    const client = new Client('https://api.test');
    const told: unknown[][] = [];
    const dispatch = client[symbols.kDispatch] as (options: unknown, handler: unknown) => boolean;
    Reflect.apply(dispatch, client, [
      { path: '/items', method: 'GET' },
      (what: unknown[]) => {
        told.push(what);
      },
    ]);
    await vi.waitFor(() => {
      expect(told.at(-1)).toStrictEqual(['complete']);
    });

    const [asked, options] = fetch.mock.calls[0] ?? [];

    expect(asked).toBe('https://api.test/items');
    expect([...new Headers(options?.headers)]).toStrictEqual([
      ['host', 'api.test'],
      ['x-one', '1, 2'],
      ['x-time', '10:30: late'],
    ]);
    expect(told).toStrictEqual([['headers', 200], ['data', 'all of it'], ['complete']]);
  });
});
