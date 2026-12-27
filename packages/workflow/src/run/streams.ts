import { worldError } from '../failures.ts';
import { MAX_STREAMS_PER_RUN } from '../limits.ts';
import type { Sql } from '../schema-on-demand.ts';
import {
  bytesFrom,
  type ChunkRow,
  chunksIn,
  inRows,
  joined,
  placed,
  ROW_BYTES,
  type RowOfChunks,
  sizesOf,
  type StreamChunk,
} from './chunk-rows.ts';
import { PAGE_BYTES, pageLength } from './pages.ts';
import { requireRoom } from './room.ts';
import type { RunTables } from './tables.ts';

/**
 * A run's streams (`getWritable()` in a step, `run.readable` outside one): named sequences of byte
 * chunks, appended to until closed, read from any place in them.
 *
 * Each chunk is under one index, as the SDK numbers what its writer was handed, and lies in a row with
 * those it was written with, or in several where it is longer than one (`chunk-rows.ts`). A page of
 * chunks gives each back whole. A live reader hands on what a row holds at a time, which a reader of
 * the bytes cannot tell from the chunks they were: the SDK says in the bytes themselves where each
 * ends. A reader that comes to the end of what is written waits in the object for the next write, or
 * the close, rather than asking storage again and again (`StreamWaiters`).
 */

const encoder = new TextEncoder();

export interface StreamInfo {
  readonly tailIndex: number;
  readonly done: boolean;
}

/** A row as a live reader hands it on: the index it goes by, and its place among that index's rows. */
interface ReadRow {
  readonly index: number;
  readonly part: number;
  readonly data: Uint8Array;
}

/** A chunk by its size, and by the index of the row it is in. */
interface SizedChunk {
  readonly index: number;
  readonly size: number;
  readonly row: number;
}

/**
 * The most one write's chunks may come to together. Each is cut into rows, so it is the write as a
 * whole that is held to something: half of what one RPC message may carry.
 */
const MAX_WRITE_BYTES = 16_000_000;

/** A write's chunks as the bytes they are kept as, a write past the bound refused whole. */
export function chunkBytes(chunks: readonly (string | Uint8Array)[]): Uint8Array[] {
  const encoded = chunks.map((chunk) =>
    typeof chunk === 'string' ? encoder.encode(chunk) : chunk,
  );
  if (encoded.reduce((total, bytes) => total + bytes.byteLength, 0) > MAX_WRITE_BYTES) {
    throw worldError(
      `A stream write of more than ${String(MAX_WRITE_BYTES)} bytes is past what one may carry`,
      { status: 413, code: 'PAYLOAD_TOO_LARGE' },
    );
  }
  return encoded;
}

/** Where a live reader reads on from: a chunk's index, and the row of it next. */
interface Position {
  readonly index: number;
  readonly part: number;
}

export class Streams {
  readonly #sql: Sql;
  readonly #tables: RunTables;
  /** The names there are, once they were read: counted before another is taken. */
  #names: Set<string> | undefined;

  constructor(sql: Sql, tables: RunTables) {
    this.#sql = sql;
    this.#tables = tables;
  }

  /** The index of the stream's last chunk; -1 where it has none. */
  #tail(name: string): number {
    return (
      this.#sql.rows<{ tail: number | null }>(
        'SELECT max(idx) AS tail FROM stream_chunks WHERE stream = ?',
        name,
      )[0]?.tail ?? -1
    );
  }

  /**
   * Note a stream that is written for the first time. A run's streams are listed whole, as the SDK
   * asks for them (`streams.list` takes no pages), so there are only so many of them.
   */
  #open(name: string): void {
    this.#names ??= new Set(this.names());
    const names = this.#names;
    if (names.has(name)) {
      return;
    }
    if (names.size >= MAX_STREAMS_PER_RUN) {
      throw worldError(`A run holds at most ${String(MAX_STREAMS_PER_RUN)} streams`, {
        status: 400,
        code: 'STREAM_LIMIT',
      });
    }
    names.add(name);
  }

  /** The chunks from `from` on by their sizes, none of them read: more than `limit`, if there are. */
  #sized(name: string, from: number, limit: number): SizedChunk[] {
    // Each row holds a chunk at least, or the end of one, so that so many rows hold enough of them.
    const rows = this.#sql.rows<Record<string, SqlStorageValue> & RowOfChunks & { size: number }>(
      `SELECT idx, max(sizes) AS sizes, sum(length(data)) AS size FROM stream_chunks
       WHERE stream = ? AND idx >= ? GROUP BY idx ORDER BY idx LIMIT ?`,
      name,
      from,
      limit + 1,
    );
    const sized: SizedChunk[] = [];
    for (const row of rows) {
      if (sized.length > limit) {
        break;
      }
      for (const { end, index, start } of placed(row, row.size)) {
        if (index >= from) {
          sized.push({ index, size: end - start, row: row.idx });
        }
      }
    }
    return sized;
  }

  /** Append chunks in order, and end the stream after them where asked: one that ended takes none. */
  write(name: string, chunks: readonly Uint8Array[], close: boolean): void {
    if (this.#tables.streamEnded(name)) {
      return;
    }
    requireRoom(this.#sql);
    this.#open(name);
    if (this.#tables.erased()) {
      // First written by a step that outlived the run, once the run's data was gone, or by a start
      // that was turned down: nothing of it is kept, and whoever reads it is told that no more comes.
      this.#tables.endStream(name);
      return;
    }
    let index = this.#tail(name);
    // One that holds nothing is left out: the SDK's reader counts the chunks it was handed to tell
    // whether it has them all, and would go on asking for one it could not see.
    const written = chunks.filter((chunk) => chunk.byteLength > 0);
    for (const row of inRows(written)) {
      index += row.length;
      const sizes = sizesOf(row);
      const bytes = joined(row);
      for (let at = 0, part = 0; at < bytes.byteLength; at += ROW_BYTES, part += 1) {
        this.#sql.exec(
          'INSERT INTO stream_chunks (stream, idx, part, sizes, data) VALUES (?, ?, ?, ?, ?)',
          name,
          index,
          part,
          sizes,
          bytes.subarray(at, at + ROW_BYTES),
        );
      }
    }
    if (close) {
      this.#tables.endStream(name);
    }
  }

  /** How far a stream is written. All of a run's end with its data, one nobody wrote to as well. */
  info(name: string): StreamInfo {
    const done = this.#tables.streamEnded(name) || this.#tables.erased();
    return { tailIndex: this.#tail(name), done };
  }

  /**
   * The names of the run's streams: of those that hold a chunk, each found past the one before it in
   * the table's own order rather than by reading every chunk, and of those that ended with none.
   */
  names(): string[] {
    const written = this.#sql.rows<{ name: string }>(
      `WITH RECURSIVE names (name) AS (
         SELECT min(stream) FROM stream_chunks
         UNION ALL
         SELECT (SELECT min(stream) FROM stream_chunks WHERE stream > name)
         FROM names WHERE name IS NOT NULL
       )
       SELECT name FROM names WHERE name IS NOT NULL`,
    );
    const names = [...written.map(({ name }) => name), ...this.#tables.endedStreams()];
    return [...new Set(names)];
  }

  /**
   * A page of the chunks from `from` on, each whole: at most `limit` of them and `PAGE_BYTES`
   * together, and at least one, read by their sizes first so that a row past the page never is.
   */
  chunks(
    name: string,
    from: number,
    limit: number,
  ): { readonly chunks: StreamChunk[]; readonly more: boolean } {
    const sized = this.#sized(name, from, limit);
    const taken = pageLength(sized, limit, PAGE_BYTES);
    const last = sized[taken - 1];
    if (last === undefined) {
      return { chunks: [], more: false };
    }
    const rows = this.#sql.rows<ChunkRow>(
      `SELECT idx, part, sizes, data FROM stream_chunks
       WHERE stream = ? AND idx >= ? AND idx <= ? ORDER BY idx, part`,
      name,
      from,
      last.row,
    );
    return {
      chunks: chunksIn(rows).filter(({ index }) => index >= from && index <= last.index),
      more: sized.length > taken,
    };
  }

  /** The rows from `from` on, as a live reader hands them on: at least one, `budget` bytes at most. */
  read(name: string, from: Position, limit: number, budget: number): ReadRow[] {
    const sized = this.#sql.rows<{ idx: number; part: number; size: number }>(
      `SELECT idx, part, length(data) AS size FROM stream_chunks
       WHERE stream = ? AND (idx, part) >= (?, ?) ORDER BY idx, part LIMIT ?`,
      name,
      from.index,
      from.part,
      limit + 1,
    );
    return this.#sql
      .rows<ChunkRow>(
        `SELECT idx, part, sizes, data FROM stream_chunks
         WHERE stream = ? AND (idx, part) >= (?, ?) ORDER BY idx, part LIMIT ?`,
        name,
        from.index,
        from.part,
        pageLength(sized, limit, budget),
      )
      .map((row) => ({ index: row.idx, part: row.part, data: bytesFrom(row, from.index) }));
  }

  /** Delete what every stream holds, and end each: the run's data is gone. */
  erase(): void {
    for (const name of this.names()) {
      this.#tables.endStream(name);
    }
    if (this.#sql.exists()) {
      this.#sql.exec('DELETE FROM stream_chunks');
    }
  }

  /** After a transaction that was taken back, or a purge: the names are read again. */
  forget(): void {
    this.#names = undefined;
  }
}

/** Ends a reader's wait at the end of a stream. */
type Wake = () => void;

/** Readers waiting at the end of a stream, woken by the next write to it or its close. */
export class StreamWaiters {
  readonly #waiting = new Map<string, Set<Wake>>();
  #closed = false;

  /** The run was deleted: every reader waiting is woken, to end rather than wait for good. */
  close(): void {
    this.#closed = true;
    this.wakeAll();
  }

  /** The run's data was deleted, or none is ever kept of it, and every stream ended with that. */
  wakeAll(): void {
    for (const name of this.#waiting.keys()) {
      this.wake(name);
    }
  }

  get closed(): boolean {
    return this.#closed;
  }

  /**
   * Wait for the next write or close of `name`. `drop` ends the wait, for a reader that went away:
   * one left behind would be held for a write that a stream nobody writes to again never gets.
   */
  wait(name: string): { readonly woken: Promise<undefined>; readonly drop: Wake } {
    const { promise, resolve } = Promise.withResolvers<undefined>();
    const wake = (): void => {
      resolve(undefined);
    };
    const waiting = this.#waiting.get(name) ?? new Set<Wake>();
    waiting.add(wake);
    this.#waiting.set(name, waiting);
    return {
      woken: promise,
      drop: () => {
        waiting.delete(wake);
        if (waiting.size === 0 && this.#waiting.get(name) === waiting) {
          this.#waiting.delete(name);
        }
        wake();
      },
    };
  }

  wake(name: string): void {
    const waiting = this.#waiting.get(name) ?? [];
    this.#waiting.delete(name);
    for (const wake of waiting) {
      wake();
    }
  }
}

/** How many rows a reader takes from storage at a time. */
const READ_BATCH = 64;
/** The most a reader holds of what it read ahead of its consumer: a mebibyte. */
const READ_AHEAD_BYTES = 1_048_576;
/**
 * How little a reader's queue holds before it is asked to read on: below this, the largest row kept
 * fits beneath the mebibyte. A read is asked for whenever the queue is below its mark, so a mark of
 * the mebibyte itself would let one more whole row in past it, every time.
 */
const READ_MORE_BELOW = READ_AHEAD_BYTES - ROW_BYTES + 1;

/** Where a reader that asked for `startIndex` starts: a negative one counts back from the end. */
function firstIndex(info: StreamInfo, startIndex: number): number {
  return startIndex < 0 ? Math.max(0, info.tailIndex + 1 + startIndex) : startIndex;
}

/** What a live reader is handed next, and that there is nothing more to come. */
interface Read {
  readonly rows: readonly ReadRow[];
  readonly ended: boolean;
}

/** One reader of a stream, from where it asked to start to where the stream was closed. */
class LiveReader implements UnderlyingSource<Uint8Array> {
  readonly #streams: Streams;
  readonly #waiters: StreamWaiters;
  readonly #name: string;
  #next: Position;
  #drop: Wake | undefined;
  #cancelled = false;

  constructor(streams: Streams, waiters: StreamWaiters, name: string, startIndex: number) {
    this.#streams = streams;
    this.#waiters = waiters;
    this.#name = name;
    this.#next = { index: firstIndex(streams.info(name), startIndex), part: 0 };
  }

  /** At most `room` bytes of what is written so far. */
  #read(room: number): Read {
    // The run was deleted while this waited, and its streams with it.
    if (this.#waiters.closed) {
      return { rows: [], ended: true };
    }
    const rows = this.#streams.read(this.#name, this.#next, READ_BATCH, room);
    return { rows, ended: rows.length === 0 && this.#streams.info(this.#name).done };
  }

  /** What there is to read, once there is any: nothing at the stream's end, or for one cancelled. */
  async #readOrWait(room: number): Promise<readonly ReadRow[]> {
    while (!this.#cancelled) {
      const { ended, rows } = this.#read(room);
      if (ended || rows.length > 0) {
        return rows;
      }
      const { drop, woken } = this.#waiters.wait(this.#name);
      this.#drop = drop;
      await woken;
    }
    return [];
  }

  async pull(controller: ReadableStreamDefaultController<Uint8Array>): Promise<void> {
    // As much as the queue has room for beneath the mebibyte: always one row at least.
    const queued = READ_MORE_BELOW - (controller.desiredSize ?? 0);
    const rows = await this.#readOrWait(READ_AHEAD_BYTES - queued);
    for (const { data, index, part } of rows) {
      controller.enqueue(data);
      this.#next = { index, part: part + 1 };
    }
    // One that was cancelled is closed already.
    if (rows.length === 0 && !this.#cancelled) {
      controller.close();
    }
  }

  /**
   * The reader went away: its caller cancelled, or the connection it was read over dropped. The wait
   * it was in is ended, and the read it held with it.
   */
  cancel(): void {
    this.#cancelled = true;
    this.#drop?.();
  }
}

/**
 * A live reader of one stream from `startIndex` on, that ends once the stream was closed and
 * everything written to it has been read.
 */
export function liveStream(
  streams: Streams,
  waiters: StreamWaiters,
  name: string,
  startIndex: number,
): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>(
    new LiveReader(streams, waiters, name, startIndex),
    new ByteLengthQueuingStrategy({ highWaterMark: READ_MORE_BELOW }),
  );
}
