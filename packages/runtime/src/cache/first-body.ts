import { MAX_PACK_BYTES } from '@stayingupwind/core/cache';
import { releaseStream } from '@stayingupwind/core/util';

// One delivery record's worth of unfinished first GETs across the isolate,
// including renders still publishing. During synchronous growth only one
// reader can also have its previous allocation, at most another record.
const budget = { reads: new Set<FirstBody>(), bytes: 0 };
const MAX_READS = 256;
const LIFETIME_MS = 30_000;
// A native request can outlive a Worker's waitUntil window. Never expire
// native accounting just because an upload has been slow.
const WORKER = typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';

export class FirstBodyFullError extends Error {
  constructor() {
    super('no room for another first GET');
    this.name = 'FirstBodyFullError';
  }
}

/** Never keep the request, its stream or a completed body in the accounting set. */
export class FirstBody {
  #bytes = 0;
  // Keep the working allocation here, not in a suspended read. Giving up an
  // idle reservation must also drop its bytes even if the next pull never lands.
  #partial: Uint8Array | undefined;
  #changed = 0;
  #closed = false;

  #full(size: number): boolean {
    return (
      (this.#bytes === 0 && budget.reads.size >= MAX_READS) ||
      budget.bytes - this.#bytes + size > MAX_PACK_BYTES
    );
  }

  // A Worker may abandon a read between chunks. Release only if we can
  // also drop the allocation here. Once read() returns, the publication
  // owns the bytes, even after the offer to other visitors has expired.
  #dropIdleReads(): void {
    const now = performance.now();
    for (const other of budget.reads) {
      if (other !== this && other.#partial !== undefined && now - other.#changed >= LIFETIME_MS) {
        other.release();
      }
    }
  }

  #charge(size: number): void {
    if (this.#full(size)) {
      if (WORKER) this.#dropIdleReads();
      if (this.#full(size)) throw new FirstBodyFullError();
    }
    budget.bytes += size - this.#bytes;
    this.#bytes = size;
    budget.reads.add(this);
  }

  #grow(bytes: Uint8Array | undefined, end: number, limit: number): Uint8Array {
    const room = MAX_PACK_BYTES - budget.bytes + this.#bytes;
    const capacity = Math.max(end, Math.min(limit, room, 2 * this.#bytes));
    this.#charge(capacity);
    const grown = new Uint8Array(capacity);
    if (bytes !== undefined) grown.set(bytes);
    return grown;
  }

  #complete(bytes: Uint8Array | undefined, size: number): Uint8Array {
    if (bytes === undefined) return new Uint8Array();
    if (bytes.byteLength === size) return bytes;
    const complete = bytes.slice(0, size);
    this.#charge(size);
    return complete;
  }

  release(): void {
    this.#closed = true;
    this.#partial = undefined;
    if (budget.reads.delete(this)) budget.bytes -= this.#bytes;
  }

  /**
   * Charge the full allocation before retaining any bytes. Copy small views
   * out of large backing buffers and coalesce tiny writes. An ordinary
   * one-chunk response needs exactly one allocation.
   */
  async read(stream: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array | undefined> {
    const reader = stream.getReader();
    let size = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (this.#closed) throw new FirstBodyFullError();
        if (next.done) return this.#complete(this.#partial, size);
        if (WORKER) this.#changed = performance.now();
        if (next.value.byteLength === 0) continue;
        const end = size + next.value.byteLength;
        if (end > limit) {
          releaseStream(reader, 'past what may be kept');
          return undefined;
        }
        if (this.#partial === undefined || end > this.#partial.byteLength) {
          this.#partial = this.#grow(this.#partial, end, limit);
        }
        this.#partial.set(next.value, size);
        size = end;
      }
    } catch (error) {
      releaseStream(reader, 'first GET capture ended');
      throw error;
    } finally {
      this.#partial = undefined;
    }
  }
}
