import { createHash } from 'node:crypto';
import { lstatSync, type Stats } from 'node:fs';
import type { Duplex } from 'node:stream';

/**
 * One connection carries everything between the developer's machine and the agent: file changes,
 * requests, logs, and every TCP connection the browser opens. A frame is a length, a type and the id
 * of the request, batch or stream it belongs to.
 *
 * A stream needs no answer before its first bytes: OPEN and DATA are sent together, so an HTTP
 * request costs one round trip and never two.
 */
export const Frame = {
  REQUEST: 1,
  RESPONSE: 2,
  FILES: 3,
  FILES_ACK: 4,
  OPEN: 5,
  DATA: 6,
  END: 7,
  RESET: 8,
  CREDIT: 9,
  LOG: 10,
  EVENT: 11,
  PUSH: 12,
} as const;

const HEADER = 9;
/** A large response is cut into pieces of this size, so that a file change waits behind one at most. */
const CHUNK = 32 * 1024;
/** What a stream may have in flight before the reader has taken it: enough for 160 Mbit/s at 200 ms. */
const WINDOW = 4 * 1024 * 1024;

export type FrameHandler = (type: number, id: number, payload: Buffer) => void;

export class Connection {
  readonly socket: Duplex;
  bytesIn = 0;
  bytesOut = 0;
  #pending: Buffer[] = [];
  #pendingBytes = 0;

  constructor(socket: Duplex, onFrame: FrameHandler) {
    this.socket = socket;
    socket.on('data', (chunk: Buffer) => {
      this.bytesIn += chunk.length;
      this.#pending.push(chunk);
      this.#pendingBytes += chunk.length;
      this.#read(onFrame);
    });
  }

  #read(onFrame: FrameHandler) {
    while (this.#pendingBytes >= HEADER) {
      if (this.#pending[0]!.length < HEADER) this.#pending = [Buffer.concat(this.#pending)];
      const size = HEADER + this.#pending[0]!.readUInt32BE(0);
      if (this.#pendingBytes < size) return;
      if (this.#pending[0]!.length < size) this.#pending = [Buffer.concat(this.#pending)];
      const first = this.#pending[0]!;
      if (first.length === size) this.#pending.shift();
      else this.#pending[0] = first.subarray(size);
      this.#pendingBytes -= size;
      onFrame(first.readUInt8(4), first.readUInt32BE(5), first.subarray(HEADER, size));
    }
  }

  send(type: number, id: number, payload: Uint8Array | string = '') {
    if (this.socket.destroyed || this.socket.writableEnded) return;
    const body = typeof payload === 'string' ? Buffer.from(payload) : payload;
    const header = Buffer.allocUnsafe(HEADER);
    header.writeUInt32BE(body.length, 0);
    header.writeUInt8(type, 4);
    header.writeUInt32BE(id, 5);
    this.bytesOut += HEADER + body.length;
    this.socket.cork();
    this.socket.write(header);
    if (body.length > 0) this.socket.write(body);
    // Everything one tick produced leaves in one write, so OPEN and its first DATA share a packet.
    process.nextTick(() => this.socket.uncork());
  }

  json(type: number, id: number, value: unknown) {
    this.send(type, id, JSON.stringify(value));
  }
}

interface Stream {
  socket: Duplex;
  credit: number;
  consumed: number;
}

/** The TCP connections carried over a `Connection`, with a window for each so that none starves the rest. */
export class Streams {
  readonly #connection: Connection;
  readonly #streams = new Map<number, Stream>();
  onChunk: ((id: number, direction: 'in' | 'out', chunk: Buffer) => void) | undefined;

  constructor(connection: Connection) {
    this.#connection = connection;
  }

  add(id: number, socket: Duplex) {
    const stream: Stream = { socket, credit: WINDOW, consumed: 0 };
    this.#streams.set(id, stream);
    socket.on('data', (chunk: Buffer) => {
      this.onChunk?.(id, 'out', chunk);
      for (let at = 0; at < chunk.length; at += CHUNK) {
        this.#connection.send(Frame.DATA, id, chunk.subarray(at, at + CHUNK));
      }
      stream.credit -= chunk.length;
      if (stream.credit <= 0) socket.pause();
    });
    socket.on('end', () => this.#connection.send(Frame.END, id));
    socket.on('error', () => {});
    socket.on('close', () => {
      if (this.#streams.delete(id)) this.#connection.send(Frame.RESET, id);
    });
  }

  /** Returns whether the frame belonged to a stream. */
  handle(type: number, id: number, payload: Buffer): boolean {
    if (type < Frame.DATA || type > Frame.CREDIT) return false;
    const stream = this.#streams.get(id);
    if (!stream) return true;
    if (type === Frame.DATA) {
      this.onChunk?.(id, 'in', payload);
      // Credit is given back once the socket has taken the bytes, not once they have arrived.
      stream.socket.write(payload, () => {
        stream.consumed += payload.length;
        if (stream.consumed < WINDOW / 4) return;
        const credit = Buffer.allocUnsafe(4);
        credit.writeUInt32BE(stream.consumed);
        stream.consumed = 0;
        this.#connection.send(Frame.CREDIT, id, credit);
      });
    } else if (type === Frame.CREDIT) {
      stream.credit += payload.readUInt32BE(0);
      if (stream.credit > 0) stream.socket.resume();
    } else if (type === Frame.END) {
      stream.socket.end();
    } else {
      this.#streams.delete(id);
      stream.socket.destroy();
    }
    return true;
  }

  closeAll() {
    const streams = [...this.#streams.values()];
    this.#streams.clear();
    for (const { socket } of streams) socket.destroy();
  }
}

/**
 * One change to the source tree. `write` carries a whole file. `patch` replaces the middle of a file
 * the agent already has, and names the hash of what it is made against: anything else is refused and
 * the whole file sent.
 */
export type Change =
  | { op: 'write'; path: string; mode: number; hash: string; size: number }
  | {
      op: 'patch';
      path: string;
      mode: number;
      hash: string;
      size: number;
      base: string;
      head: number;
      tail: number;
    }
  | { op: 'link'; path: string; target: string }
  | { op: 'delete'; path: string };

export function encodeFiles(changes: Change[], bodies: Uint8Array[]): Buffer {
  const header = Buffer.from(JSON.stringify(changes));
  const size = Buffer.allocUnsafe(4);
  size.writeUInt32BE(header.length);
  return Buffer.concat([size, header, ...bodies]);
}

export function decodeFiles(payload: Buffer): { change: Change; body: Buffer }[] {
  let at = 4 + payload.readUInt32BE(0);
  const changes = JSON.parse(payload.subarray(4, at).toString()) as Change[];
  return changes.map((change) => {
    const size = 'size' in change ? change.size : 0;
    const body = payload.subarray(at, at + size);
    at += size;
    return { change, body };
  });
}

/** What a file is known by on both sides. Whether it can be executed is part of it, as it is in git. */
export const hashOf = (body: Uint8Array, mode: number) =>
  createHash('sha1').update(body).digest('base64url') + (mode & 0o100 ? '+x' : '');

/** `lstat`, or undefined where there is nothing: also where a parent is a file, which `lstatSync` throws for. */
export function statOf(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
}
