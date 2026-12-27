import { Blob, Buffer } from 'node:buffer';
import { isIP } from 'node:net';
import { ReadableStream as NodeReadableStream } from 'node:stream/web';

import { isLookedUp } from './named-hosts.ts';
import { perRequest } from './per-request.ts';
import { asksNoMore, type Check } from './tls-connections.ts';
import { type HandedWebSocket, openingHeaders, WebSocketFrames } from './websocket-frames.ts';

/**
 * The npm package `undici`, which the clients of Elasticsearch, Vercel Blob and Discord ask through.
 *
 * It speaks HTTP itself, over connections it opens and keeps, and on Workers that fails in three ways.
 * A connection belongs to the request that opened it, so every request after the first one of a pool
 * failed: "Cannot perform I/O on behalf of a different request". Over HTTPS none was made at all: "The
 * options.ALPNProtocols option is not implemented". And Cloudflare opens none to its own addresses,
 * where everything it proxies is
 * (https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/).
 *
 * Workers have `fetch` for HTTP, which reaches all of that, over connections it looks after itself. So
 * what a client of undici would write to a connection is asked with `fetch` here. Everything above the
 * client is undici's as it is: its agents and pools, its interceptors and retries, and its own
 * `fetch`. So are its errors, its events, and the time it allows for the headers and for each part of
 * the body.
 *
 * What `fetch` cannot ask is left to undici, over connections of the request that asks: a tunnel
 * (`CONNECT`), a request to a proxy, which names a whole URL, and a protocol other than WebSocket. So
 * is a server that the application finds or checks in a way of its own, since `fetch` would neither
 * go there nor ask: by a `connect` function, `lookup` or `socketPath`, by a certificate it pins
 * (`checkServerIdentity`), or at an address its `interceptors.dns` has from elsewhere than the name
 * server.
 */

/** A request, as undici keeps it for whoever made it (`lib/core/request.js`), as far as it is read here. */
interface UndiciRequest {
  readonly method: string;
  readonly path: string;
  readonly host: string | null;
  /** The lines of its head in release 5, and since then each name and its value, or its values. */
  readonly headers: string | readonly (string | readonly string[])[];
  readonly body: unknown;
  readonly contentLength: number | null;
  readonly upgrade: string | null;
  readonly headersTimeout?: number | null;
  readonly bodyTimeout?: number | null;
}

type RequestClass = new (origin: unknown, options: unknown, handler: unknown) => UndiciRequest;

interface DispatchOptions {
  readonly origin?: URL | string;
  readonly path?: unknown;
  readonly method?: string;
  readonly servername?: string | null;
  readonly upgrade?: unknown;
}

type Method = (...args: unknown[]) => unknown;

/** A client of undici's: an event emitter whose fields and inner methods are under symbols. */
interface Client {
  [key: symbol]: unknown;
  emit(name: string, ...args: unknown[]): boolean;
}

interface ClientOptions {
  readonly connect?: unknown;
}

type ClientClass = new (url: unknown, options?: ClientOptions) => Client;

type ErrorName =
  | 'BodyTimeoutError'
  | 'HeadersTimeoutError'
  | 'InformationalError'
  | 'RequestAbortedError'
  | 'RequestContentLengthMismatchError'
  | 'ResponseExceededMaxSizeError'
  | 'SocketError'
  | 'UndiciError';

type Errors = Readonly<Record<ErrorName, new (message?: string) => Error>>;

type InnerName =
  | 'kBodyTimeout'
  | 'kClose'
  | 'kConnected'
  | 'kConnector'
  | 'kDestroy'
  | 'kDispatch'
  | 'kHeadersTimeout'
  | 'kMaxResponseSize'
  | 'kStrictContentLength'
  | 'kUrl';

/** What a request is told, for its handler, by undici's names for it: since release 8, and before. */
const TOLD = {
  started: ['onRequestStart', 'onConnect'],
  partSent: ['onBodySent'],
  sent: ['onRequestSent'],
  answered: ['onResponseStarted'],
  headers: ['onResponseStart', 'onHeaders'],
  data: ['onResponseData', 'onData'],
  switched: ['onRequestUpgrade', 'onUpgrade'],
  ended: ['onResponseEnd', 'onComplete'],
  failed: ['onResponseError', 'onError'],
} as const;

function tell(request: UndiciRequest, what: keyof typeof TOLD, ...args: unknown[]): unknown {
  const name = TOLD[what].find((each) => Reflect.has(request, each));
  if (name === undefined) return undefined;
  return Reflect.apply(Reflect.get(request, name) as Method, request, args);
}

const SWITCHING_PROTOCOLS = 101;
const NAME_END = ': ';

function headersOf({ headers, host, upgrade }: UndiciRequest): Headers {
  const sent = new Headers();
  if (typeof headers === 'string') {
    const lines = headers.split('\r\n').filter((line) => line !== '');
    for (const line of lines) {
      const [name = '', ...value] = line.split(NAME_END);
      sent.append(name, value.join(NAME_END));
    }
  } else {
    for (let at = 0; at < headers.length; at += 2) {
      for (const value of [headers[at + 1] ?? ''].flat()) sent.append(String(headers[at]), value);
    }
  }
  if (host !== null) sent.set('host', host);
  if (upgrade !== null) {
    sent.set('upgrade', upgrade);
    // Frames are put together and taken apart here as they are, not compressed.
    sent.delete('sec-websocket-extensions');
  }
  return sent;
}

/** Whether `fetch` takes a body as it is. It takes any other as a stream of bytes. */
function isWhole(body: unknown): body is Blob | Buffer | null {
  return body === null || Buffer.isBuffer(body) || body instanceof Blob;
}

function isForm(body: unknown): body is FormData {
  return Object.prototype.toString.call(body) === '[object FormData]';
}

/** A form as one of Workers' own: undici has a class for it as well. */
function ownForm(form: FormData): FormData {
  const own = new FormData();
  for (const [name, value] of form) own.append(name, value);
  return own;
}

/** What `fetch` decodes for whoever has named no encoding, and what is not true of the body then. */
const DECODED = /^(?:br|gzip)$/iu;
const OF_THE_ENCODED = new Set(['content-encoding', 'content-length']);

/** The headers of an answer as undici reads them off a connection: a name and a value in turn. */
function rawHeaders({ headers }: Response, isEncoded: boolean): Buffer[] {
  const isDecoded = !isEncoded && DECODED.test(headers.get('content-encoding') ?? '');
  return [...headers]
    .filter(([name]) => !isDecoded || !OF_THE_ENCODED.has(name))
    .flat()
    .map((part) => Buffer.from(part));
}

/** Has a body sent as long as it is said to be, without the chunks of one that is not. */
declare const FixedLengthStream: new (length: number) => TransformStream<Uint8Array, Uint8Array>;

/** How long a request waits, for the headers and for each part of the body, and how much it takes. */
interface Limits {
  readonly headers: number;
  readonly body: number;
  readonly bytes: number;
  /** Whether its own body has to be as long as it is said to be. */
  readonly isExact: boolean;
}

/**
 * One request, from where undici would write it to a connection until its handler has been told of the
 * end.
 */
class Exchange {
  readonly #request: UndiciRequest;
  readonly #origin: string;
  readonly #limits: Limits;
  readonly #errors: Errors;
  readonly #headers: Headers;
  /** Whether the application has named the encodings it takes, and decodes the body itself. */
  readonly #isEncoded: boolean;
  readonly #controller = new AbortController();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #failure: Error | undefined;
  /** Has the body read on, while whoever reads it has enough of it. */
  #readOn: (() => void) | undefined;

  constructor(request: UndiciRequest, origin: string, limits: Limits, errors: Errors) {
    this.#request = request;
    this.#origin = origin;
    this.#limits = limits;
    this.#errors = errors;
    this.#headers = headersOf(request);
    this.#isEncoded = this.#headers.has('accept-encoding');
  }

  /** How long the body has to be, where undici holds it to what the application said of it. */
  get #length(): number | null {
    return this.#limits.isExact ? this.#request.contentLength : null;
  }

  async #ask(): Promise<Response> {
    const { method, path } = this.#request;
    return fetch(`${this.#origin}${path}`, {
      method,
      headers: this.#headers,
      body: this.#body(),
      signal: this.#controller.signal,
      redirect: 'manual',
      ...(this.#isEncoded && { encodeResponseBody: 'manual' }),
      // Past Next.js's data cache, which is for its own `fetch` and for no other client.
      next: { internal: true },
    } as RequestInit);
  }

  // eslint-disable-next-line sonarjs/function-return-type -- what `fetch` takes as a body is of many a type.
  #body(): BodyInit | null {
    const { body } = this.#request;
    if (isForm(body)) {
      this.#sent();
      return ownForm(body);
    }
    if (!isWhole(body)) return this.#streamed(body as AsyncIterable<unknown>);
    const size = Buffer.isBuffer(body) ? body.length : (body?.size ?? 0);
    if (size > 0) this.#measure(size, true);
    if (Buffer.isBuffer(body)) tell(this.#request, 'partSent', body);
    this.#sent();
    return body as BodyInit | null;
  }

  #streamed(body: AsyncIterable<unknown>): ReadableStream<Uint8Array> {
    const parts = NodeReadableStream.from(this.#parts(body));
    const bytes = parts as unknown as ReadableStream<Uint8Array>;
    const length = this.#length;
    return length === null ? bytes : bytes.pipeThrough(new FixedLengthStream(length));
  }

  /** The parts of a body as they are sent. What goes wrong with them is the application's to be told. */
  async *#parts(body: AsyncIterable<unknown>): AsyncGenerator<Uint8Array> {
    let size = 0;
    try {
      for await (const part of body) {
        const bytes = typeof part === 'string' ? Buffer.from(part) : (part as Uint8Array);
        size += bytes.length;
        this.#measure(size, false);
        tell(this.#request, 'partSent', bytes);
        if (bytes.length > 0) yield bytes;
      }
      this.#measure(size, true);
    } catch (error) {
      this.fail(error as Error);
      throw error;
    }
    this.#sent();
  }

  /** Refuses a body that is longer than it has to be or, once it is all there, shorter. */
  #measure(size: number, isAll: boolean): void {
    const length = this.#length;
    if (length === null || size === length || (!isAll && size < length)) return;
    throw new this.#errors.RequestContentLengthMismatchError();
  }

  #sent(): void {
    tell(this.#request, 'sent');
    this.#await(this.#limits.headers, 'HeadersTimeoutError');
  }

  /** Has the request given up unless something comes of it within so many milliseconds. */
  #await(milliseconds: number, late: 'BodyTimeoutError' | 'HeadersTimeoutError'): void {
    clearTimeout(this.#timer);
    if (milliseconds === 0 || this.#failure !== undefined) return;
    this.#timer = setTimeout(() => {
      this.fail(new this.#errors[late]());
    }, milliseconds);
  }

  async #handOn(answer: Response): Promise<void> {
    clearTimeout(this.#timer);
    const request = this.#request;
    if (request.upgrade !== null) {
      this.#switchProtocols(answer);
      return;
    }
    tell(request, 'answered');
    const headers = rawHeaders(answer, this.#isEncoded);
    const readOn = (): void => {
      this.#readOn?.();
    };
    const { status, statusText } = answer;
    await this.#pausedBy(tell(request, 'headers', status, headers, readOn, statusText));
    if (answer.body !== null) await this.#read(answer.body);
    if (this.#failure === undefined) tell(request, 'ended', []);
  }

  #switchProtocols(answer: Response): void {
    const given = Reflect.get(answer, 'webSocket') as HandedWebSocket | null | undefined;
    if (given === null || given === undefined) throw new this.#errors.SocketError('bad upgrade');
    const key = this.#headers.get('sec-websocket-key') ?? '';
    const headers = openingHeaders(answer, key).map((part) => Buffer.from(part));
    tell(this.#request, 'switched', SWITCHING_PROTOCOLS, headers, new WebSocketFrames(given));
  }

  async #read(body: ReadableStream<Uint8Array>): Promise<void> {
    const { bytes, body: allowed } = this.#limits;
    let size = 0;
    this.#await(allowed, 'BodyTimeoutError');
    for await (const { buffer, byteLength, byteOffset } of body) {
      clearTimeout(this.#timer);
      size += byteLength;
      if (bytes >= 0 && size > bytes) throw new this.#errors.ResponseExceededMaxSizeError();
      const part = Buffer.from(buffer, byteOffset, byteLength);
      await this.#pausedBy(tell(this.#request, 'data', part));
      if (this.#failure !== undefined) return;
      this.#await(allowed, 'BodyTimeoutError');
    }
  }

  /** Waits until the body is to be read on, where a handler has answered that it has enough of it. */
  async #pausedBy(answered: unknown): Promise<void> {
    if (answered !== false || this.#failure !== undefined) return;
    await new Promise<void>((resolve) => {
      this.#readOn = resolve;
    });
    this.#readOn = undefined;
  }

  /** An error as undici tells it: the connection's, but where a request was not one to be sent. */
  #asUndici(error: unknown): Error {
    const { SocketError, UndiciError } = this.#errors;
    if (error instanceof TypeError || error instanceof UndiciError) return error;
    const { message } = error as Error;
    return Object.assign(new SocketError(message), { cause: error });
  }

  /** Sends the request and hands on what is answered. What it failed with, if it did, is the result. */
  async run(): Promise<Error | undefined> {
    const abort = (reason?: Error): void => {
      this.fail(reason ?? new this.#errors.RequestAbortedError());
    };
    try {
      tell(this.#request, 'started', abort, null);
      if (this.#failure === undefined) await this.#handOn(await this.#ask());
    } catch (error) {
      this.fail(this.#asUndici(error));
    }
    clearTimeout(this.#timer);
    return this.#failure;
  }

  /** Gives the request up, which its handler is told once. */
  fail(error: Error): void {
    if (this.#failure !== undefined) return;
    this.#failure = error;
    clearTimeout(this.#timer);
    // Ahead of the body's end, which would pass for the whole of it.
    this.#controller.abort(error);
    tell(this.#request, 'failed', error);
    const { body } = this.#request;
    if (typeof body === 'object' && body !== null && 'destroy' in body) {
      Reflect.apply(body.destroy as Method, body, []);
    }
    this.#readOn?.();
  }
}

/** What says which server a connection is to, among the options of undici's own that make them. */
interface ConnectorOptions {
  readonly checkServerIdentity?: Check | null;
  readonly lookup?: unknown;
  readonly socketPath?: string | null;
}

/** What each function of undici's own that connects was made with. */
const CONNECTORS = new WeakMap<Method, ConnectorOptions>();

/** undici's `buildConnector`, whose functions are told from an application's own by what they are given. */
export function knownConnectors(
  buildConnector: (options: ConnectorOptions) => Method,
): typeof buildConnector {
  return (options) => {
    const connect = buildConnector(options);
    CONNECTORS.set(connect, options);
    return connect;
  };
}

/** Whether the application finds the server of a client, or checks it, in a way of its own. */
function isOwn(connect: Method, { hostname, protocol }: URL): boolean {
  const options = CONNECTORS.get(connect);
  if (options === undefined) return true;
  const { checkServerIdentity, lookup, socketPath } = options;
  if ((lookup ?? socketPath ?? undefined) !== undefined) return true;
  const check = protocol === 'https:' ? checkServerIdentity : undefined;
  return typeof check === 'function' && !asksNoMore(check, hostname);
}

function isForFetch({ method, path, upgrade }: DispatchOptions): boolean {
  if (method === 'CONNECT' || typeof path !== 'string' || !path.startsWith('/')) return false;
  const protocol = upgrade ?? '';
  return protocol === '' || (typeof protocol === 'string' && /^websocket$/iu.test(protocol));
}

/**
 * Whom to ask, if `fetch` can. An address that undici has looked up ahead (`interceptors.dns`) comes with
 * the name it is of, which Cloudflare finds it by, and which its certificate is for. One that the name
 * server did not give for that name is where the application means to go instead.
 */
function originOf({ origin, servername }: DispatchOptions, client: URL): string | undefined {
  const asked = new URL(origin ?? client);
  const address = asked.hostname.replaceAll(/[[\]]/gu, '');
  if (typeof servername === 'string' && isIP(address) !== 0) {
    if (!isLookedUp(servername, address)) return undefined;
    asked.hostname = servername;
  }
  return asked.origin;
}

/**
 * undici's `Client`, which every other dispatcher of its sends with, asking with `fetch`. The other
 * three are undici's own as well: `lib/core/errors.js`, `request.js` and `symbols.js` of its release.
 */
export function fetchingUndiciClient(
  RealClient: ClientClass,
  errors: Errors,
  Request: RequestClass,
  symbols: Readonly<Record<InnerName, symbol>>,
): ClientClass {
  const { kClose, kConnected, kConnector, kDestroy, kDispatch, kUrl } = symbols;
  return class Client extends RealClient {
    /** What each request of the application's has under way here, which goes with that request. */
    readonly #underWay = perRequest<Map<Exchange, Promise<unknown>>>(new Map(), () => new Map());
    /** The client each request has for what is left to undici: connections are that request's. */
    readonly #connecting: () => Client;
    /** Whether connections are the application's own to make, or to check. */
    readonly #isOwn: boolean;

    constructor(url: unknown, options?: ClientOptions) {
      super(url, options);
      // A function is given by an agent, or by the application. Of anything else undici has made one.
      const given = options?.connect;
      const connect = typeof given === 'function' ? given : this[kConnector];
      this.#isOwn = isOwn(connect as Method, this[kUrl] as URL);
      this.#connecting = perRequest<Client>(this, () => {
        const client = new RealClient(url, options);
        client.emit = (name, ...args) => this.emit(name, ...args);
        return client as Client;
      });
    }

    /** Has the client tell of one request as of a connection that is made for it, and closed with it. */
    async #carry(exchange: Exchange, url: URL): Promise<void> {
      const underWay = this.#underWay();
      this.emit('connect', url, [this]);
      const over = exchange.run();
      underWay.set(exchange, over);
      const failure = await over;
      underWay.delete(exchange);
      this.emit('disconnect', url, [this], failure ?? new errors.InformationalError('reset'));
    }

    /** An agent lets go of a client that has nothing under way, once it hears that one is done. */
    get [kConnected](): unknown {
      return this.#underWay().size > 0 || super[kConnected];
    }

    [kDispatch](options: DispatchOptions, handler: unknown): unknown {
      const url = this[kUrl] as URL;
      const origin = originOf(options, url);
      if (origin === undefined || this.#isOwn || !isForFetch(options)) {
        return Reflect.apply(super[kDispatch] as Method, this.#connecting(), [options, handler]);
      }
      const request = new Request(origin, options, handler);
      const limits = {
        headers: request.headersTimeout ?? (this[symbols.kHeadersTimeout] as number),
        body: request.bodyTimeout ?? (this[symbols.kBodyTimeout] as number),
        bytes: this[symbols.kMaxResponseSize] as number,
        isExact: this[symbols.kStrictContentLength] as boolean,
      };
      const exchange = new Exchange(request, origin, limits, errors);
      // Only what listens to the client's events can fail here.
      void this.#carry(exchange, url).catch((error: unknown) => {
        reportError(error);
      });
      // It takes as many at once as it is given.
      return true;
    }

    async [kClose](): Promise<void> {
      await Promise.all(this.#underWay().values());
      await Reflect.apply(super[kClose] as Method, this.#connecting(), []);
    }

    async [kDestroy](error: Error): Promise<void> {
      for (const exchange of this.#underWay().keys()) exchange.fail(error);
      await Reflect.apply(super[kDestroy] as Method, this.#connecting(), [error]);
    }
  };
}
