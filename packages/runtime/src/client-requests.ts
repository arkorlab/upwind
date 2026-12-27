import { ClientRequest, type IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { nextTick } from 'node:process';

import { splitJoinedCookies } from '@stayingupwind/core/util';

import { installWebSocketRequests, sendingPastNext } from './client-fetches.ts';

/**
 * What a request an application makes with `node:http` tells the application, where workerd makes
 * it with a `fetch` and says less of it than Node.js. Packages that call other servers' APIs count
 * on each part:
 *
 * - The request is never given a socket. Stripe's client, up to its version 22, writes the request
 *   once it has one, so nothing was ever sent and no answer ever came. `follow-redirects`, which
 *   `axios` asks through, starts the clock of a `timeout` then, so there was none.
 * - A request that asks whether to send its body (`Expect: 100-continue`) is never told to go on.
 *   The AWS SDK asks so ahead of a file: each upload waited for six seconds, or for one, and with
 *   version 2 and some versions of 3 was never sent.
 * - A request that was given a header as a list failed as its body was written: "Cannot read
 *   properties of null (reading 'has')". `node-fetch` 2 gives every header so, and nothing that asks
 *   through it could send a body: `openai` 4 and `google-auth-library` 9, to name two.
 * - A request given up with `abort()` ends without the error "socket hang up". `urllib` 2 waits for it
 *   to tell its caller of a timeout.
 * - An answer does not say which request it is to (`req`), nor over which socket it came.
 *   `follow-redirects` reads the `Host` that was sent off the first, and `axios` failed at every
 *   redirect: "Cannot read properties of undefined (reading 'getHeader')". `urllib` 2 counts the
 *   answers of the second, and gave its caller none.
 * - An answer has no `rawHeaders`. `node-fetch` 3 takes every header from there, so it saw no
 *   `Location` and followed no redirect, and saw no `Content-Encoding` and handed on compressed
 *   bytes as text. Google's clients ask through it: exchanging a code for a token gave gzip.
 * - An answer's `set-cookie` is one string, where Node.js has a list. `got` could not parse two
 *   cookies, and `superagent` kept the first of them.
 *
 * `rawHeaders` has its names in lowercase, as an answer over HTTP/2 has them.
 */

type Listener = (...args: unknown[]) => void;
type Listen = (this: ClientRequest, name: string | symbol, listener: Listener) => ClientRequest;
type Emit = (this: ClientRequest, name: string | symbol, ...args: unknown[]) => boolean;
type WriteHeader = (this: ClientRequest) => void;

const COOKIES = 'set-cookie';
const SOCKET = 'socket';
const CONTINUE = 'continue';

/**
 * Stands for the connection a request is made over, open already, as one kept alive is. Its clock is
 * the request's own, which every chunk of the answer sets back, and to destroy it is to give up the
 * request.
 */
class RequestSocket extends Socket {
  readonly #request: ClientRequest;

  constructor(request: ClientRequest) {
    super();
    this.#request = request;
    request.on('timeout', () => this.emit('timeout'));
    // What goes wrong with the connection is the request's to report.
    this.on('error', (error) => request.destroy(error));
  }

  override setTimeout(milliseconds: number, listener?: () => void): this {
    if (listener !== undefined) this.once('timeout', listener);
    this.#request.setTimeout(milliseconds);
    return this;
  }

  override _destroy(error: Error | null, done: (error?: Error | null) => void): void {
    this.#request.destroy(error ?? undefined);
    super._destroy(error, done);
  }
}

function hangUp(): Error {
  return Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
}

function giveSocket(request: ClientRequest): Socket {
  // Null until then, whatever its type says.
  const given: Socket | null = request.socket;
  const socket = given ?? new RequestSocket(request);
  Object.assign(request, { socket });
  return socket;
}

/**
 * Tells a listener what Node.js tells once the request has its connection, a tick later as Node.js
 * does: the socket it was given and, to a request that asks before it sends its body, to go on. The
 * whole request is sent at once here, so there is no server to ask.
 */
function tellOnceConnected(request: ClientRequest, name: string, listener: Listener): void {
  nextTick(() => {
    if (request.destroyed || !request.rawListeners(name).includes(listener)) return;
    if (name === SOCKET) {
      Reflect.apply(listener, request, [giveSocket(request)]);
    } else if (String(request.getHeader('expect')).toLowerCase() === '100-continue') {
      Reflect.apply(listener, request, []);
    }
  });
}

/**
 * workerd looks a header given as a list up in the set of those the request is to send as one line
 * (`uniqueHeaders`), and has null for it where the application named none.
 */
function namingUniqueHeaders(writeHeader: WriteHeader): WriteHeader {
  function writingHeader(this: ClientRequest): void {
    const unique = Object.getOwnPropertySymbols(this).find(
      ({ description }) => description === 'kUniqueHeaders',
    );
    if (unique !== undefined && Reflect.get(this, unique) === null) {
      Reflect.set(this, unique, new Set<string>());
    }
    Reflect.apply(writeHeader, this, []);
  }
  return writingHeader;
}

/** Gives the request up as Node.js does, which reports the hang-up where no answer had come. */
function abort(this: ClientRequest): void {
  if (Reflect.get(this, 'aborted')) return;
  Object.assign(this, { aborted: true });
  nextTick(() => this.emit('abort'));
  const isAnswered = Reflect.get(this, 'res') !== undefined;
  this.destroy(isAnswered ? undefined : hangUp());
}

function partCookies(answer: IncomingMessage): void {
  const cookies: unknown = answer.headers[COOKIES];
  if (typeof cookies !== 'string') return;
  answer.headers[COOKIES] = splitJoinedCookies(cookies);
  answer.headersDistinct[COOKIES] = splitJoinedCookies(cookies);
}

function completeAnswer(request: ClientRequest, answer: IncomingMessage): void {
  // Its `socket` is read off its `connection`.
  Object.assign(answer, { req: request, connection: giveSocket(request) });
  partCookies(answer);
  if (answer.rawHeaders.length > 0) return;
  answer.rawHeaders = Object.entries(answer.headersDistinct).flatMap(([name, values = []]) =>
    values.flatMap((value) => [name, value]),
  );
}

function tellingOnceConnected(listen: Listen): Listen {
  function listening(
    this: ClientRequest,
    name: string | symbol,
    listener: Listener,
  ): ClientRequest {
    Reflect.apply(listen, this, [name, listener]);
    if (name === SOCKET || name === CONTINUE) tellOnceConnected(this, name, listener);
    return this;
  }
  return listening;
}

/**
 * Ahead of everything that listens: for the end of the request, at which workerd sends it, and for the
 * answer.
 */
function completing(emit: Emit): Emit {
  function emitting(this: ClientRequest, name: string | symbol, ...args: unknown[]): boolean {
    const emitted = (): boolean => Reflect.apply(emit, this, [name, ...args]);
    if (name === 'finish') return sendingPastNext(this, emitted);
    if (name === 'response') completeAnswer(this, args[0] as IncomingMessage);
    return emitted();
  }
  return emitting;
}

/** Completes every request made with `node:http` and `node:https`, whoever makes it. */
export function installClientRequests(): void {
  const { prototype } = ClientRequest;
  Object.assign(prototype, {
    // `once` and `prependOnceListener` go through these three.
    on: tellingOnceConnected(Reflect.get(prototype, 'on') as Listen),
    addListener: tellingOnceConnected(Reflect.get(prototype, 'addListener') as Listen),
    prependListener: tellingOnceConnected(Reflect.get(prototype, 'prependListener') as Listen),
    emit: completing(Reflect.get(prototype, 'emit') as Emit),
    abort,
    // Called by the first write.
    _implicitHeader: namingUniqueHeaders(Reflect.get(prototype, '_implicitHeader') as WriteHeader),
  });
  installWebSocketRequests();
}
