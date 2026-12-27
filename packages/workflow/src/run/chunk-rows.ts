/**
 * How the chunks of a stream lie in rows. Every row written is paid for, and what a stream is for,
 * the output of a model, is a great many small chunks. The SDK hands over together those that were
 * written while its last request was under way, or within the time it was told to gather them for
 * (`WORKFLOW_STREAM_FLUSH_INTERVAL_MS`), and those that came together are kept in one row.
 *
 * A row goes by the index of the last chunk in it. So the first row at or past an index is the one
 * that holds the chunk of that index, and the last row there is says where the stream ends.
 */

/** The most one row holds of what was written. */
export const ROW_BYTES = 1_000_000;
/** The most that saying how long one chunk is adds to a row: its digits, and what sets them apart. */
const SIZE_BYTES = 8;

export interface StreamChunk {
  readonly index: number;
  readonly data: Uint8Array;
}

/** Which chunks a row holds: `sizes` their lengths, as JSON, and nothing for a chunk or part alone. */
export interface RowOfChunks {
  readonly idx: number;
  readonly sizes: string | null;
}

export interface ChunkRow extends Record<string, SqlStorageValue>, RowOfChunks {
  readonly idx: number;
  readonly part: number;
  readonly sizes: string | null;
  readonly data: ArrayBuffer;
}

/** Chunks in order as the rows they are written in: as many to one as fit, one that does not alone. */
export function inRows(chunks: readonly Uint8Array[]): readonly (readonly Uint8Array[])[] {
  const rows: Uint8Array[][] = [];
  let bytes = 0;
  for (const chunk of chunks) {
    bytes += chunk.byteLength + SIZE_BYTES;
    const row = rows.at(-1);
    if (row === undefined || bytes > ROW_BYTES) {
      rows.push([chunk]);
      bytes = chunk.byteLength + SIZE_BYTES;
    } else {
      row.push(chunk);
    }
  }
  return rows;
}

/** What `sizes` holds for a row of these chunks. */
export function sizesOf(chunks: readonly Uint8Array[]): string | null {
  return chunks.length > 1 ? JSON.stringify(chunks.map((chunk) => chunk.byteLength)) : null;
}

export function joined(pieces: readonly Uint8Array[]): Uint8Array {
  const [only] = pieces;
  if (only !== undefined && pieces.length === 1) {
    return only;
  }
  const data = new Uint8Array(pieces.reduce((total, piece) => total + piece.byteLength, 0));
  let offset = 0;
  for (const piece of pieces) {
    data.set(piece, offset);
    offset += piece.byteLength;
  }
  return data;
}

/** A chunk of a row by its index, and by where its bytes are in the row. */
interface Placed {
  readonly index: number;
  readonly start: number;
  readonly end: number;
}

/** The chunks of a row that holds `bytes`, all its parts' together where it is a part of one. */
export function placed({ idx, sizes }: RowOfChunks, bytes: number): readonly Placed[] {
  const lengths = sizes === null ? [bytes] : (JSON.parse(sizes) as readonly number[]);
  let end = 0;
  return lengths.map((length, at) => {
    const start = end;
    end += length;
    return { index: idx - lengths.length + 1 + at, start, end };
  });
}

/** What a row holds from the chunk `from` on: all of it, but where a reader starts within it. */
export function bytesFrom(row: ChunkRow, from: number): Uint8Array {
  const data = new Uint8Array(row.data);
  if (row.sizes === null) {
    return data;
  }
  const first = placed(row, data.byteLength).find(({ index }) => index >= from);
  return data.subarray(first?.start ?? 0);
}

/** The chunks these rows hold, each whole and in memory of its own, the parts of one put together. */
export function chunksIn(rows: readonly ChunkRow[]): StreamChunk[] {
  return [...Map.groupBy(rows, (row) => row.idx)].flatMap(([idx, parts]) => {
    const data = joined(parts.map((part) => new Uint8Array(part.data)));
    const sizes = parts[0]?.sizes ?? null;
    if (sizes === null) {
      return [{ index: idx, data }];
    }
    const chunks = placed({ idx, sizes }, data.byteLength);
    return chunks.map(({ end, index, start }) => ({ index, data: data.slice(start, end) }));
  });
}
