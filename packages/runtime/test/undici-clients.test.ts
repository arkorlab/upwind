import type { PeerCertificate } from 'node:tls';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchingUndiciClient, knownConnectors } from '../src/undici-clients.ts';

/**
 * Release 5 of undici, as far as a client is made of it: its later ones are run as they are, in
 * workerd, by the adapter's suite.
 */
const symbols = {
  kBodyTimeout: Symbol('body timeout'),
  kClose: Symbol('close'),
  kConnected: Symbol('connected'),
  kConnector: Symbol('connector'),
  kDestroy: Symbol('destroy'),
  kDispatch: Symbol('dispatch'),
  kHeadersTimeout: Symbol('headers timeout'),
  kMaxResponseSize: Symbol('max response size'),
  kStrictContentLength: Symbol('strict content length'),
  kUrl: Symbol('url'),
};

/** undici's own, whose connections nothing here is sent over. */
const buildConnector = knownConnectors(() => vi.fn());
/** What a client that connects by itself was asked. */
const asUndici = vi.fn<(options: unknown) => boolean>(() => true);

class RealClient {
  readonly [key: symbol]: unknown;

  constructor(url: unknown, options: { readonly connect?: unknown } = {}) {
    Object.assign(this, {
      [symbols.kUrl]: new URL(String(url)),
      [symbols.kConnector]: buildConnector({
        ...(options.connect as Record<string, unknown> | undefined),
      }),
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

  [symbols.kDispatch](options: unknown): boolean {
    return asUndici(options);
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

/** A check of the one certificate an application takes. */
function pinned(_name: string, { fingerprint256 }: PeerCertificate): Error | undefined {
  return fingerprint256 === 'AB:CD' ? undefined : new Error('another certificate');
}

describe('a client of undici', () => {
  const Client = fetchingUndiciClient(RealClient, errors, Request, symbols);
  const fetch = vi.fn<typeof globalThis.fetch>();

  beforeEach(() => {
    fetch.mockResolvedValue(new Response('all of it'));
    vi.stubGlobal('fetch', fetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  /** Asks a server for its items, and answers with what the request is told, all of it. */
  async function told(client: InstanceType<typeof Client>, options = {}): Promise<unknown[][]> {
    const heard: unknown[][] = [];
    const dispatch = client[symbols.kDispatch] as (options: unknown, handler: unknown) => boolean;
    Reflect.apply(dispatch, client, [
      { path: '/items', method: 'GET', ...options },
      (what: unknown[]) => {
        heard.push(what);
      },
    ]);
    await vi.waitFor(() => {
      expect(heard.at(-1)?.[0] === 'complete' || asUndici.mock.calls.length > 0).toBe(true);
    });
    return heard;
  }

  it('asks with the headers it would have written, and is told by the names of its own', async () => {
    const heard = await told(new Client('https://api.test'));

    const [asked, options] = fetch.mock.calls[0] ?? [];

    expect(asked).toBe('https://api.test/items');
    expect([...new Headers(options?.headers)]).toStrictEqual([
      ['host', 'api.test'],
      ['x-one', '1, 2'],
      ['x-time', '10:30: late'],
    ]);
    expect(heard).toStrictEqual([['headers', 200], ['data', 'all of it'], ['complete']]);
  });

  it.each([
    ['looks up itself', 'http://api.test', { lookup: vi.fn() }],
    ['has a file for', 'http://localhost', { socketPath: '/run/api.sock' }],
    ['takes one certificate of', 'https://api.test', { checkServerIdentity: pinned }],
    ['has made a function to connect to', 'http://api.test', vi.fn()],
  ])('leaves a server to undici that the application %s', async (_how, url, connect) => {
    await told(new Client(url, { connect }));

    expect(asUndici).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('leaves a server to undici whose address is not the one its name has', async () => {
    await told(new Client('http://192.0.2.7'), { servername: 'api.test' });

    expect(asUndici).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['any certificate is taken of', 'https://api.test', { checkServerIdentity: vi.fn() }],
    ['no certificate is asked of', 'http://api.test', { checkServerIdentity: pinned }],
    ['nothing more is said of', 'https://api.test', { socketPath: null }],
  ])('asks a server that %s', async (_how, url, connect) => {
    await told(new Client(url, { connect }));

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(asUndici).not.toHaveBeenCalled();
  });
});
