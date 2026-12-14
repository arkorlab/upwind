import { kvGenerationKey, MAX_TIERED_RECORD_BYTES } from '@stayingupwind/core/cache';
import { releaseStream } from '@stayingupwind/core/util';

import type { DocumentRecordTiming } from '../edge-runtime.ts';
import type { EdgeContext } from '../strategies/context.ts';
import type { GenerationKey, GenerationLoad } from './generation-hold.ts';

type Outcome = DocumentRecordTiming['outcome'];
const TIMED_OUT = 'delivery record read timed out';

/** Created only for a sampled foreground read. The cache race and KV finish independently. */
export class DocumentRecordSample {
  readonly #now: () => number;
  readonly #report: (timing: DocumentRecordTiming) => void;
  #startedAt: number;
  #firstByteAt: number | undefined;
  #endedAt: number | undefined;
  #eofAt: number | undefined;
  #reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  #outcome: Outcome | undefined;
  #source: DocumentRecordTiming['source'] | undefined;
  #abandoned: boolean | undefined;
  #copyRetention: 'standard' | 'extended' | undefined;
  #tiered = false;
  #tieredOutcome: DocumentRecordTiming['tieredOutcome'];
  #tieredSkip: DocumentRecordTiming['tieredSkipReason'];
  #bytes = 0;

  constructor(now: () => number, report: (timing: DocumentRecordTiming) => void) {
    this.#now = now;
    this.#report = report;
    this.#startedAt = now();
  }

  #finished(): boolean {
    return this.#endedAt !== undefined;
  }

  #publish(): void {
    if (
      this.#endedAt === undefined ||
      this.#outcome === undefined ||
      this.#source === undefined ||
      this.#abandoned === undefined
    ) {
      return;
    }
    if (this.#tiered && this.#tieredOutcome === undefined) {
      if (this.#abandoned) this.tierSkipped('abandoned');
      else if (this.#copyRetention === undefined) this.tierResult('kv-first');
      else this.tierSkipped('local-hit');
    }
    const start = this.#firstByteAt;
    try {
      this.#report({
        firstByteMs: start === undefined ? undefined : start - this.#startedAt,
        bodyMs:
          start !== undefined && this.#outcome === 'bytes' ? this.#endedAt - start : undefined,
        kvMs: this.#endedAt - this.#startedAt,
        bytes: this.#bytes,
        outcome: this.#outcome,
        source: this.#source,
        abandoned: this.#abandoned,
        ...(this.#tieredOutcome !== undefined && { tieredOutcome: this.#tieredOutcome }),
        ...(this.#tieredSkip !== undefined && { tieredSkipReason: this.#tieredSkip }),
        ...(this.#copyRetention === 'extended' &&
          !this.#abandoned &&
          this.#source === 'cache-api' && {
            usedExtendedRetention: true,
          }),
      });
    } catch {
      // Losing a diagnostic must preserve the existing response and background copy confirmation.
    }
  }

  /** Empty chunks do not mark first byte, and EOF is timed before materializing the result. */
  async #next(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<Uint8Array | undefined> {
    for (;;) {
      const chunk = await reader.read();
      if (this.#finished()) return undefined;
      if (chunk.done) {
        this.#eofAt = this.#now();
        return undefined;
      }
      if (chunk.value.byteLength > 0) {
        this.#firstByteAt ??= this.#now();
        this.#bytes += chunk.value.byteLength;
        return chunk.value;
      }
    }
  }

  /** Workerd buffers a multi-chunk value natively, without also holding every chunk in JS. */
  #remaining(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    first: Uint8Array,
    second: Uint8Array,
  ): Promise<ArrayBuffer> {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(first);
        controller.enqueue(second);
      },
      pull: async (controller) => {
        const chunk = await this.#next(reader);
        if (chunk === undefined) controller.close();
        else controller.enqueue(chunk);
      },
    });
    return new Response(body).arrayBuffer();
  }

  tierRefused(bytes: number | undefined): void {
    if (bytes === undefined) this.tierResult('miss');
    else if (bytes > MAX_TIERED_RECORD_BYTES) this.tierSkipped('size');
    else this.tierResult('verification-failed');
  }

  tierSkipped(reason: NonNullable<DocumentRecordTiming['tieredSkipReason']>): void {
    if (this.#tieredOutcome !== undefined) return;
    this.#tieredSkip = reason;
    this.#tieredOutcome = 'skipped';
  }

  tierResult(outcome: Exclude<DocumentRecordTiming['tieredOutcome'], 'skipped' | undefined>): void {
    this.#tieredOutcome ??= outcome;
  }

  async read(kv: KVNamespace, key: string, cacheTtl: number): Promise<ArrayBuffer | null> {
    // The ordinary binding may start after a speculative transfer was given a head start.
    this.#startedAt = this.#now();
    const stream: ReadableStream<Uint8Array> | null = await kv.get(key, {
      type: 'stream',
      cacheTtl,
    });
    if (stream === null) return null;
    if (this.#finished()) {
      releaseStream(stream, TIMED_OUT);
      return null;
    }
    const reader = stream.getReader();
    this.#reader = reader;
    try {
      const first = await this.#next(reader);
      if (first === undefined) return new ArrayBuffer(0);
      const second = await this.#next(reader);
      if (second !== undefined) return await this.#remaining(reader, first, second);
      if (this.#finished()) return null;
      if (first.buffer instanceof ArrayBuffer && first.byteLength === first.buffer.byteLength) {
        return first.buffer;
      }
      return new Uint8Array(first).buffer;
    } catch (error) {
      releaseStream(reader, 'delivery record stream failed');
      throw error;
    } finally {
      reader.releaseLock();
      this.#reader = undefined;
    }
  }

  prefetched(
    times: { startedAt: number; firstByteAt: number | undefined; endedAt: number | undefined },
    byteLength: number,
  ): void {
    releaseStream(this.#reader, 'verified document record selected');
    if (this.#tiered) this.tierSkipped('prediction');
    this.#startedAt = times.startedAt;
    this.#firstByteAt = times.firstByteAt;
    this.#eofAt = times.endedAt;
    this.#bytes = byteLength;
    this.finish('bytes');
  }

  finish(outcome: Outcome): void {
    if (this.#finished()) return;
    this.#endedAt = outcome === 'bytes' ? (this.#eofAt ?? this.#now()) : this.#now();
    this.#outcome = outcome;
    if (outcome === 'timeout') releaseStream(this.#reader, TIMED_OUT);
    this.#publish();
  }

  /** The local read can win even when a newer memory generation supplies the bytes. */
  copySelected(keptAt: number, readStartedAt: number, standardMaxAgeMs: number): void {
    this.#copyRetention = readStartedAt - keptAt >= standardMaxAgeMs ? 'extended' : 'standard';
  }

  /** A guess may finish before middleware either uses or abandons it. */
  routed(decision: 'selected' | 'abandoned'): void {
    if (this.#abandoned !== undefined) return;
    this.#abandoned = decision === 'abandoned';
    this.#publish();
  }

  observe(load: Promise<GenerationLoad>, tiered = false): void {
    this.#tiered = tiered;
    void load
      .then((result) => {
        this.#source = result.kind === 'generation' ? result.source : result.kind;
        this.#publish();
        return null;
      })
      .catch(() => {
        // A rejected lookup has no foreground result. The caller still receives its rejection.
      });
  }
}

/** Called after the ordinary document hold misses; a zero hold can still have a memory record. */
export function sampleDocumentRecord(
  edge: EdgeContext,
  key: GenerationKey,
): DocumentRecordSample | undefined {
  const trace = edge.runtime.traceDocumentRecord;
  if (trace === undefined || edge.validated) return undefined;
  const id = kvGenerationKey(key.scopeId, key.entryId);
  const { memory } = edge.runtime;
  return memory.generations.get(id) === undefined && memory.kvAnswered.get(id) === undefined
    ? new DocumentRecordSample(edge.runtime.now, trace)
    : undefined;
}
