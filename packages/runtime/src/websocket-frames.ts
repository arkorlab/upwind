import { createHash } from 'node:crypto';
import { Duplex } from 'node:stream';

/**
 * A WebSocket as a package that speaks the protocol itself has it on Node.js, `ws` above all: a
 * connection that frames go over.
 *
 * Workers give a WebSocket whole, as messages, with the answer to a `fetch`. Here each message is put
 * in a frame for the package to read, and the frames it writes are put together to a message and
 * sent. Opening a connection for the package to speak over would be less work, and would not reach
 * many a server: Cloudflare opens none to its own addresses, where all it proxies is
 * (https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/).
 */

/** The WebSocket `fetch` hands a Worker, which hears nothing until it is accepted. */
export interface HandedWebSocket extends WebSocket {
  accept(): void;
}

/** What a frame's first byte says it is, of its lower half. */
const CONTINUATION = 0;
const TEXT = 1;
const BINARY = 2;
const CLOSE = 8;
const PING = 9;
const PONG = 10;
const OPCODES = 16;

/** The bit of the first byte that ends a message, and that of the second that masks the payload. */
const HIGHEST_BIT = 0x80;

/** What the second byte says of a payload longer than it can say: in how many bytes the length is. */
const IN_TWO_BYTES = 126;
const IN_EIGHT_BYTES = 127;
const MOST_IN_TWO_BYTES = 0xff_ff;

const HEAD_BYTES = 2;
const TWO_BYTES = 2;
const EIGHT_BYTES = 8;
const MASK_BYTES = 4;

/** A connection closed with no code, and one that broke off: no frame carries either. */
const NO_CODE = 1005;
const BROKEN_OFF = 1006;

interface Frame {
  readonly opcode: number;
  readonly isLast: boolean;
  readonly payload: Buffer;
  /** How much of the bytes it was read from it took. */
  readonly size: number;
}

/** How long a payload is, in how many bytes after the first two that is said, if they are here yet. */
function lengthOf(bytes: Buffer): { length: number; saidIn: number } | undefined {
  const said = (bytes[1] ?? 0) % HIGHEST_BIT;
  if (said < IN_TWO_BYTES) return { length: said, saidIn: 0 };
  const saidIn = said === IN_EIGHT_BYTES ? EIGHT_BYTES : TWO_BYTES;
  if (bytes.length < HEAD_BYTES + saidIn) return undefined;
  const length =
    saidIn === TWO_BYTES
      ? bytes.readUInt16BE(HEAD_BYTES)
      : Number(bytes.readBigUInt64BE(HEAD_BYTES));
  return { length, saidIn };
}

/** Takes the mask off a payload, where it is: the protocol masks one with an exclusive or. */
function unmask(payload: Buffer, mask: Buffer): void {
  for (let at = 0; at < payload.length; at += 1) {
    // eslint-disable-next-line no-bitwise -- As the protocol has it.
    payload[at] = (payload[at] ?? 0) ^ (mask[at % MASK_BYTES] ?? 0);
  }
}

/** The frame `bytes` begin with, or nothing where more of it is to come. */
function firstFrame(bytes: Buffer): Frame | undefined {
  if (bytes.length < HEAD_BYTES) return undefined;
  const [first = 0, second = 0] = bytes;
  const said = lengthOf(bytes);
  if (said === undefined) return undefined;
  const isMasked = second >= HIGHEST_BIT;
  const start = HEAD_BYTES + said.saidIn + (isMasked ? MASK_BYTES : 0);
  const size = start + said.length;
  if (bytes.length < size) return undefined;
  const payload = bytes.subarray(start, size);
  if (isMasked) unmask(payload, bytes.subarray(start - MASK_BYTES, start));
  return { opcode: first % OPCODES, isLast: first >= HIGHEST_BIT, payload, size };
}

/** What goes ahead of a payload of `length` bytes in a frame of its own, as a server sends it. */
function headOf(opcode: number, length: number): Buffer {
  const first = HIGHEST_BIT + opcode;
  if (length < IN_TWO_BYTES) return Buffer.from([first, length]);
  if (length <= MOST_IN_TWO_BYTES) {
    const head = Buffer.from([first, IN_TWO_BYTES, 0, 0]);
    head.writeUInt16BE(length, HEAD_BYTES);
    return head;
  }
  const head = Buffer.concat([Buffer.from([first, IN_EIGHT_BYTES]), Buffer.alloc(EIGHT_BYTES)]);
  head.writeBigUInt64BE(BigInt(length), HEAD_BYTES);
  return head;
}

/** What a frame says of the end of a connection. */
function closing({ code, reason }: CloseEvent): Buffer {
  if (code === NO_CODE) return Buffer.alloc(0);
  const payload = Buffer.concat([Buffer.alloc(TWO_BYTES), Buffer.from(reason)]);
  payload.writeUInt16BE(code);
  return payload;
}

type Done = (error?: Error | null) => void;

export class WebSocketFrames extends Duplex {
  readonly #webSocket: HandedWebSocket;
  /** What was written of a frame that is not all here yet. */
  #written: Buffer = Buffer.alloc(0);
  /** The payloads so far of a message sent in several frames, and what it is one of. */
  #parts: Buffer[] = [];
  #isText = false;
  /**
   * What this side has said of the end. The other side repeats it, and ends the connection at once,
   * which workerd may hear of first: "Network connection lost".
   */
  #said: Buffer | undefined;
  #isOver = false;

  constructor(webSocket: HandedWebSocket) {
    super({ allowHalfOpen: false });
    this.#webSocket = webSocket;
    webSocket.binaryType = 'arraybuffer';
    webSocket.addEventListener('message', ({ data }: MessageEvent<ArrayBuffer | string>) => {
      if (typeof data === 'string') this.#hand(TEXT, Buffer.from(data));
      else this.#hand(BINARY, Buffer.from(data));
    });
    webSocket.addEventListener('close', (event) => {
      this.#end(event.code === BROKEN_OFF ? this.#said : closing(event));
    });
    webSocket.addEventListener('error', () => {
      this.#end(this.#said);
    });
    webSocket.accept();
  }

  #hand(opcode: number, payload: Buffer): void {
    this.push(headOf(opcode, payload.length));
    this.push(payload);
  }

  /** Ends what there is to read, with a frame that says so unless the connection has broken off. */
  #end(payload: Buffer | undefined): void {
    if (this.#isOver) return;
    this.#isOver = true;
    if (payload !== undefined) this.#hand(CLOSE, payload);
    this.push(null);
  }

  #send({ opcode, isLast, payload }: Frame): void {
    switch (opcode) {
      case CLOSE: {
        this.#close(payload);
        break;
      }
      case PING: {
        // A Worker's WebSocket can send no ping and tells of no pong, like a browser's. The pong is
        // given here: without one, the usual heartbeat of a `ws` client ends every sound connection.
        this.#hand(PONG, payload);
        break;
      }
      case PONG: {
        break;
      }
      default: {
        if (opcode !== CONTINUATION) this.#isText = opcode === TEXT;
        this.#parts.push(payload);
        if (isLast) this.#sendMessage();
      }
    }
  }

  #sendMessage(): void {
    const message = Buffer.concat(this.#parts);
    this.#parts = [];
    this.#webSocket.send(this.#isText ? message.toString() : message);
  }

  #close(payload: Buffer): void {
    if (this.#webSocket.readyState !== WebSocket.OPEN) return;
    this.#said = payload;
    if (payload.length === 0) this.#webSocket.close();
    else this.#webSocket.close(payload.readUInt16BE(), payload.toString('utf8', TWO_BYTES));
  }

  /** What is asked of a socket, which Workers see to or have nothing like. */
  setTimeout(): this {
    return this;
  }

  setNoDelay(): this {
    return this;
  }

  setKeepAlive(): this {
    return this;
  }

  /** As of a socket that is not connected: Workers do not tell where a WebSocket leads. */
  address(): Readonly<Record<string, never>> {
    return {};
  }

  override _read(): void {
    // A message is handed on as it comes.
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: Done): void {
    this.#written = Buffer.concat([this.#written, chunk]);
    try {
      let frame = firstFrame(this.#written);
      while (frame !== undefined) {
        this.#written = this.#written.subarray(frame.size);
        this.#send(frame);
        frame = firstFrame(this.#written);
      }
    } catch (error) {
      done(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    done();
  }

  override _destroy(error: Error | null, done: Done): void {
    if (this.#webSocket.readyState === WebSocket.OPEN) this.#webSocket.close();
    done(error);
  }
}

/** What a server is to add to the key of a client that asks it for a WebSocket. */
const ANSWERED_WITH = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/**
 * The headers of the answer that opened a WebSocket, name and value in turn, as the client that asked
 * with `key` looks for them. Workers ask with a key of their own.
 */
export function openingHeaders(answer: Response, key: string): string[] {
  // eslint-disable-next-line sonarjs/hashing -- the protocol's own handshake (RFC 6455, 4.2.2), no secret.
  const accept = createHash('sha1').update(`${key}${ANSWERED_WITH}`).digest('base64');
  const own = new Set([
    'connection',
    'sec-websocket-accept',
    'sec-websocket-extensions',
    'upgrade',
  ]);
  const others = [...answer.headers].filter(([name]) => !own.has(name)).flat();
  const opened = ['upgrade', 'websocket', 'connection', 'Upgrade', 'sec-websocket-accept', accept];
  return [...others, ...opened];
}
