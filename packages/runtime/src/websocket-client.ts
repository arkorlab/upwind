import { EventEmitter } from 'node:events';
import type { Socket } from 'node:net';
import { Readable } from 'node:stream';

/**
 * The request a WebSocket client of Node.js's begins its connection with, on Workers: `ws`, and what
 * is made of it, as Neon's driver is given it and `puppeteer-core` has it.
 *
 * `node:http` sends a request there with `fetch`. It takes no connection to send it over — `The
 * options.createConnection option is not implemented`, which every `new WebSocket()` of `ws` threw —
 * and hands none on once a server has switched protocols. A Function can open a connection itself, so
 * the request is written to the one the client makes, its answer's head is read off it, and the
 * connection is the client's from there, as Node.js has it.
 */

/** The options `ws` gives `http.request`, as far as they say what to send and over what. */
export interface UpgradeOptions {
  readonly host?: string | undefined;
  readonly port?: number | string | undefined;
  readonly defaultPort?: number | string | undefined;
  readonly path?: string | undefined;
  readonly headers?: Readonly<Record<string, HeaderValue | undefined>> | undefined;
  readonly auth?: string | undefined;
  readonly timeout?: number | undefined;
  readonly agent?: unknown;
  readonly createConnection?: Connect | undefined;
}

type HeaderValue = number | string | readonly string[];

/** Makes a connection, and gives it back or to `made`, as Node.js lets either do. */
type Connect = (
  options: UpgradeOptions,
  made: (error: Error | null, socket?: Socket) => void,
) => Socket | undefined;

/** What a request of either kind is to the client that made it: something to listen to and to end. */
type Request = EventEmitter & { end: () => unknown };

type Send = (options: UpgradeOptions) => Request;

/** The head of an answer, by the names Node.js's `IncomingMessage` has for its parts. */
interface Head {
  readonly httpVersion: string;
  readonly statusCode: number;
  readonly statusMessage: string;
  readonly headers: Readonly<Record<string, string[] | string>>;
  readonly rawHeaders: readonly string[];
}

const SWITCHING_PROTOCOLS = 101;
const NO_CONTENT = 204;
const NOT_MODIFIED = 304;
/** Below it, an answer is only on its way: `103 Early Hints`. */
const FIRST_FINAL_STATUS = 200;
/** As much of a head as Node.js reads. */
const MAX_HEAD_BYTES = 16_384;
const LINE_END = '\r\n';
const HEAD_END = `${LINE_END}${LINE_END}`;
const HEX = 16;

const STATUS_LINE = /^HTTP\/(?<version>1\.[01]) (?<code>\d{3})(?: (?<message>.*))?$/u;
const HEADER_NAME = /^[!#$%&'*+.^`|~\w-]+$/u;
/** What would end a header's line, or the request's, before it is over. */
const NOT_IN_A_VALUE = /[^\t\u{20}-\u{7E}\u{80}-\u{FF}]/u;
const NOT_IN_A_PATH = /[^\u{21}-\u{FF}]/u;

function refused(message: string, code: string): TypeError {
  return Object.assign(new TypeError(message), { code });
}

function hungUp(): Error {
  return Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
}

/** Hears the error of a connection that is given up, which is thrown where nobody does. */
function unheard(): void {
  // It is over either way.
}

/** `host:port` as a request names it, the port left out where it is the protocol's own. */
function hostOf({ host = 'localhost', port, defaultPort }: UpgradeOptions): string {
  const name = host.includes(':') ? `[${host}]` : host;
  return port === undefined || Number(port) === Number(defaultPort)
    ? name
    : `${name}:${String(port)}`;
}

/** The answer's head that `text` is, or nothing where it is none of HTTP/1. */
function headOf(text: string): Head | undefined {
  const [first = '', ...lines] = text.split(LINE_END);
  const status = STATUS_LINE.exec(first)?.groups;
  if (status === undefined || lines.some((line) => !line.includes(':'))) return undefined;
  const pairs = lines.map((line) => {
    const colon = line.indexOf(':');
    return { name: line.slice(0, colon), value: line.slice(colon + 1).trim() };
  });
  const byName = Map.groupBy(pairs, ({ name }) => name.toLowerCase());
  return {
    httpVersion: status['version'] ?? '',
    statusCode: Number(status['code']),
    statusMessage: status['message'] ?? '',
    headers: Object.fromEntries(
      [...byName].map(([name, same]) => {
        const values = same.map(({ value }) => value);
        return [name, name === 'set-cookie' ? values : values.join(', ')];
      }),
    ),
    rawHeaders: pairs.flatMap(({ name, value }) => [name, value]),
  };
}

/** The body `received` holds whole, sent in chunks; nothing where more of it is to come. */
function unchunked(received: Buffer): Buffer | undefined {
  const parts: Buffer[] = [];
  let at = 0;
  for (;;) {
    const line = received.indexOf(LINE_END, at);
    if (line === -1) return undefined;
    const size = Number.parseInt(received.toString('latin1', at, line), HEX);
    if (size === 0 || Number.isNaN(size)) return Buffer.concat(parts);
    const start = line + LINE_END.length;
    if (received.length < start + size) return undefined;
    parts.push(received.subarray(start, start + size));
    at = start + size + LINE_END.length;
  }
}

/** The body an answer has once it is all there, and nothing before: its end may be the connection's. */
function bodyIn({ headers, statusCode }: Head, received: Buffer): Buffer | undefined {
  if (statusCode === NO_CONTENT || statusCode === NOT_MODIFIED) return Buffer.alloc(0);
  if (/\bchunked\b/iu.test(String(headers['transfer-encoding']))) return unchunked(received);
  const length = Number(headers['content-length'] ?? Infinity);
  return received.length < length ? undefined : received.subarray(0, length);
}

/** A request for another protocol, over a connection of its own. It has no body. */
// eslint-disable-next-line unicorn/prefer-event-target -- in the place of Node.js's `ClientRequest`, which is one.
class UpgradeRequest extends EventEmitter {
  readonly #options: UpgradeOptions;
  readonly #connect: Connect;
  readonly #headers = new Map<string, readonly [name: string, value: HeaderValue]>();
  readonly #timer: ReturnType<typeof setTimeout> | undefined;
  #received: Buffer = Buffer.alloc(0);
  #isSent = false;

  readonly #failed = (error: Error): void => {
    this.destroy(error);
  };

  readonly #closed = (): void => {
    this.destroy(hungUp());
  };

  readonly #read = (chunk: Buffer): void => {
    this.#received = Buffer.concat([this.#received, chunk]);
    // Whoever hears of an answer that is on its way may give the request up.
    while (!this.destroyed) {
      const end = this.#received.indexOf(HEAD_END);
      if (end === -1) {
        if (this.#received.length > MAX_HEAD_BYTES) {
          this.destroy(new Error('Parse Error: Header overflow'));
        }
        return;
      }
      const head = headOf(this.#received.toString('latin1', 0, end));
      this.#received = this.#received.subarray(end + HEAD_END.length);
      if (head === undefined) {
        this.destroy(new Error('Parse Error: Expected HTTP/'));
        return;
      }
      if (head.statusCode === SWITCHING_PROTOCOLS || head.statusCode >= FIRST_FINAL_STATUS) {
        this.#answer(head);
        return;
      }
      this.emit('information', head);
    }
  };

  socket: Socket | null = null;
  aborted = false;
  destroyed = false;

  constructor(options: UpgradeOptions, connect: Connect) {
    super();
    this.#options = options;
    this.#connect = connect;
    const { headers = {}, timeout = 0 } = options;
    for (const [name, value] of Object.entries(headers)) {
      if (value !== undefined) this.setHeader(name, value);
    }
    if (timeout > 0) this.#timer = setTimeout(() => this.emit('timeout'), timeout);
  }

  #send(head: string, socket: Socket): void {
    this.socket = socket;
    if (this.destroyed) {
      this.#giveUp();
      return;
    }
    socket.on('error', this.#failed);
    socket.on('close', this.#closed);
    socket.on('data', this.#read);
    socket.write(head, 'latin1');
  }

  #head(): string {
    const { path = '/', auth = '' } = this.#options;
    if (NOT_IN_A_PATH.test(path)) {
      throw refused('Request path contains unescaped characters', 'ERR_UNESCAPED_CHARACTERS');
    }
    if (this.getHeader('host') === undefined) this.setHeader('Host', hostOf(this.#options));
    if (auth !== '' && this.getHeader('authorization') === undefined) {
      this.setHeader('Authorization', `Basic ${Buffer.from(auth).toString('base64')}`);
    }
    const lines = [...this.#headers.values()].flatMap(([name, value]) =>
      [value].flat().map((each) => `${name}: ${String(each)}`),
    );
    return [`GET ${path} HTTP/1.1`, ...lines, '', ''].join(LINE_END);
  }

  /** Listens to the connection no more: its answer is here, or none is waited for. */
  #leave(): void {
    clearTimeout(this.#timer);
    this.socket?.off('error', this.#failed);
    this.socket?.off('close', this.#closed);
    this.socket?.off('data', this.#read);
  }

  #giveUp(): void {
    this.socket?.on('error', unheard);
    this.socket?.destroy();
  }

  #answer(head: Head): void {
    const { socket } = this;
    if (socket === null) return;
    this.#leave();
    const body = new Readable({
      read: () => {
        // It is given whole, below.
      },
    });
    const message = Object.assign(body, head, { socket });
    if (head.statusCode === SWITCHING_PROTOCOLS) {
      message.push(null);
      // Whoever listens has the connection now, and what came on it after the head.
      if (!this.emit('upgrade', message, socket, this.#received)) this.#giveUp();
      return;
    }
    let isGiven = false;
    const give = (whole: Buffer | undefined): void => {
      if (isGiven || whole === undefined) return;
      isGiven = true;
      message.push(whole);
      message.push(null);
      this.#giveUp();
    };
    // A server that refuses may drop the connection before its body is whole. The close that follows
    // gives what came; the `ECONNRESET` before it had nobody listening, and was thrown uncaught.
    socket.on('error', unheard);
    socket.on('close', () => {
      give(this.#received);
    });
    socket.on('data', (chunk) => {
      this.#received = Buffer.concat([this.#received, chunk]);
      give(bodyIn(head, this.#received));
    });
    this.emit('response', message);
    give(bodyIn(head, this.#received));
  }

  getHeader(name: string): HeaderValue | undefined {
    return this.#headers.get(name.toLowerCase())?.[1];
  }

  setHeader(name: string, value: HeaderValue): this {
    if (!HEADER_NAME.test(name)) {
      throw refused(`Header name must be a valid HTTP token ["${name}"]`, 'ERR_INVALID_HTTP_TOKEN');
    }
    if ([value].flat().some((each) => NOT_IN_A_VALUE.test(String(each)))) {
      throw refused(`Invalid character in header content ["${name}"]`, 'ERR_INVALID_CHAR');
    }
    this.#headers.set(name.toLowerCase(), [name, value]);
    return this;
  }

  removeHeader(name: string): void {
    this.#headers.delete(name.toLowerCase());
  }

  /** Opens the connection and sends the request. */
  end(): this {
    if (this.#isSent || this.destroyed) return this;
    this.#isSent = true;
    const head = this.#head();
    const made = (error: Error | null, socket?: Socket): void => {
      if (error !== null) {
        this.destroy(error);
      } else if (socket !== undefined && this.socket === null) {
        this.#send(head, socket);
      }
    };
    // A copy: `ws` clears the path of what it is given, which `net.connect` would take for a socket's.
    const socket = this.#connect({ ...this.#options }, made);
    if (socket !== undefined) made(null, socket);
    return this;
  }

  abort(): void {
    this.aborted = true;
    this.destroy();
  }

  destroy(error?: Error): this {
    if (this.destroyed) return this;
    this.destroyed = true;
    this.#leave();
    this.#giveUp();
    if (error !== undefined) queueMicrotask(() => this.emit('error', error));
    return this;
  }
}

/**
 * `send`, `http.request` or `https.request`, for a client that asks a server to switch protocols over
 * a connection it makes. One that has an agent make it is left to `send`: the agents of Node.js, and
 * what proxies make of them, are nothing Workers know.
 */
export function upgradeRequest(send: Send): Send {
  return (options) => {
    const { agent, createConnection } = options;
    return createConnection === undefined || (agent !== undefined && agent !== false)
      ? send(options)
      : new UpgradeRequest(options, createConnection);
  };
}

/** The same for `ws` 7, which has `http.get` or `https.get` end the request it makes. */
export function upgradeGet(send: Send): Send {
  const request = upgradeRequest(send);
  return (options) => {
    const made = request(options);
    return made instanceof UpgradeRequest ? made.end() : made;
  };
}
