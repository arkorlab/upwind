import {
  type DecodedGenerationPack,
  decodeGenerationPack,
  evaluateFreshness,
  kvGenerationKey,
  staticPageHeadersAllowSharing,
  verifyGenerationPack,
} from '@stayingupwind/core/cache';

import { tieredRevisionOf } from '../memory/tiered-revisions.ts';
import type { EdgeContext } from '../strategies/context.ts';
import { isInvalidated } from './condemned.ts';
import { transportableIds } from './generation-identities.ts';

const KIB = 1024;
const PREFETCH_KIB = 256;
const HTTP_OK = 200;
export const MAX_PREFETCHED_RECORD_BYTES = PREFETCH_KIB * KIB;
export const RECORD_KV_CACHE_TTL_SECONDS = 30;
export const RECORD_READ_BUDGET_MS = 2000;

/** The exact route selected by middleware. The host binds the original URL and deployment. */
export interface DocumentRecordTarget {
  readonly pathname: string;
  readonly scopeId: string;
  readonly entryId: string;
  readonly revision: number;
}

export interface DocumentRecordHint {
  readonly candidate?: PrefetchedDocumentRecord | undefined;
  verified(target: DocumentRecordTarget, byteLength: number): void;
}

export function discardUnclaimedRecord(hint: DocumentRecordHint | undefined): void {
  const candidate = hint?.candidate;
  if (candidate !== undefined && !candidate.claimed) candidate.cancel();
}

type Decoded = Extract<ReturnType<typeof decodeGenerationPack>, { kind: 'ok' }>;

export function publicDocumentRecord(pack: DecodedGenerationPack, now: number): boolean {
  const { header } = pack;
  return (
    header.status === HTTP_OK &&
    (header.kind === 'app-page' || header.kind === 'pages') &&
    header.invalidation === undefined &&
    evaluateFreshness({ policy: header.policy, cacheTimestamp: header.cacheTimestamp, now })
      .validity === 'fresh' &&
    staticPageHeadersAllowSharing(Object.entries(header.headers))
  );
}

interface Transfer {
  readonly startedAt: number;
  firstByteAt?: number;
  endedAt?: number;
  bytes?: ArrayBuffer | undefined;
  finished: boolean;
}

async function boundedBody(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal,
  transfer: Transfer,
): Promise<void> {
  let body: Uint8Array<ArrayBuffer> | undefined;
  let length = 0;
  for (;;) {
    const chunk = await reader.read();
    signal.throwIfAborted();
    if (chunk.done) break;
    if (chunk.value.byteLength === 0) continue;
    transfer.firstByteAt ??= Date.now();
    if (chunk.value.byteLength > MAX_PREFETCHED_RECORD_BYTES - length) return;
    body ??= new Uint8Array(MAX_PREFETCHED_RECORD_BYTES);
    body.set(chunk.value, length);
    length += chunk.value.byteLength;
  }
  transfer.endedAt = Date.now();
  if (body !== undefined) transfer.bytes = body.slice(0, length).buffer;
}

async function readRaw(
  kv: KVNamespace,
  target: DocumentRecordTarget,
  signal: AbortSignal,
  transfer: Transfer,
): Promise<void> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let cancellation: Promise<void> | undefined;
  async function cancelBody(): Promise<void> {
    try {
      await reader?.cancel();
    } catch {
      // A stream already closed by a timeout may reject cancellation.
    }
  }
  const stop = () => {
    cancellation ??= cancelBody();
  };
  try {
    signal.throwIfAborted();
    const stream: ReadableStream<Uint8Array> | null = await kv.get(
      kvGenerationKey(target.scopeId, target.entryId),
      { type: 'stream', cacheTtl: RECORD_KV_CACHE_TTL_SECONDS },
    );
    if (stream === null) return;
    reader = stream.getReader();
    signal.addEventListener('abort', stop, { once: true });
    signal.throwIfAborted();
    await boundedBody(reader, signal, transfer);
  } catch {
    // A failed speculative read cannot supply an authoritative absence.
  } finally {
    transfer.finished = true;
    signal.removeEventListener('abort', stop);
    stop();
    await cancellation;
    reader?.releaseLock();
  }
}

interface TransferTiming {
  readonly startedAt: number;
  readonly firstByteAt: number | undefined;
  readonly endedAt: number | undefined;
}

/** Request-owned bytes only. The host tracks the native operation even after cancellation. */
export class PrefetchedDocumentRecord {
  #claimed = false;
  #used = false;
  #decoded?: Decoded;
  readonly #ownership: { controller: AbortController; signal: AbortSignal; transfer: Transfer };
  readonly target: DocumentRecordTarget;
  readonly settled: Promise<void>;

  constructor(
    target: DocumentRecordTarget,
    ownership: { controller: AbortController; signal: AbortSignal; transfer: Transfer },
    settled: Promise<void>,
  ) {
    this.target = target;
    this.#ownership = ownership;
    this.settled = settled;
  }

  get signal(): AbortSignal {
    return this.#ownership.signal;
  }

  get claimed(): boolean {
    return this.#claimed;
  }
  get used(): boolean {
    return this.#used;
  }

  /** The ordinary loader selected these verified bytes before a competing KV answer. */
  selected(): void {
    this.#used = true;
  }

  get timings(): TransferTiming {
    const { startedAt, firstByteAt, endedAt } = this.#ownership.transfer;
    return { startedAt, firstByteAt, endedAt };
  }

  cancel(): void {
    this.#ownership.controller.abort();
    this.#ownership.transfer.bytes = undefined;
  }

  get available(): boolean {
    const { signal, transfer } = this.#ownership;
    return !signal.aborted && (!transfer.finished || transfer.bytes !== undefined);
  }

  checked(decoded: Decoded): boolean {
    return this.#decoded === decoded;
  }

  verifiedBytes(bytes: ArrayBuffer | Uint8Array): Decoded | undefined {
    return bytes instanceof ArrayBuffer && bytes === this.#ownership.transfer.bytes
      ? this.#decoded
      : undefined;
  }

  /** No adoption, copy reconciliation, or absence handling until this request approved its route. */
  async take(edge: EdgeContext, recordKey: string): Promise<ArrayBuffer | undefined> {
    if (kvGenerationKey(this.target.scopeId, this.target.entryId) !== recordKey) return;
    this.#claimed = true;
    const { signal, transfer } = this.#ownership;
    if (!signal.aborted && !transfer.finished) {
      let stop: (() => void) | undefined;
      try {
        await Promise.race([
          this.settled,
          new Promise<void>((resolve) => {
            stop = () => {
              resolve();
            };
            signal.addEventListener('abort', stop, { once: true });
          }),
        ]);
      } finally {
        if (stop !== undefined) signal.removeEventListener('abort', stop);
      }
    }
    const bytes = transfer.bytes;
    if (bytes === undefined || signal.aborted) return;
    const decoded = decodeGenerationPack(new Uint8Array(bytes));
    if (decoded.kind !== 'ok') return;
    const { pack } = decoded;
    const { header } = pack;
    const targetRevision = this.target.revision;
    function minimumRevision(): number {
      return Math.max(targetRevision, tieredRevisionOf(edge.runtime.memory, recordKey) ?? -1);
    }
    if (
      header.scopeId !== this.target.scopeId ||
      header.entryId !== this.target.entryId ||
      header.revision < minimumRevision() ||
      header.pathname !== this.target.pathname ||
      !publicDocumentRecord(pack, edge.runtime.now()) ||
      !transportableIds(pack) ||
      !(await verifyGenerationPack(pack)) ||
      isInvalidated(edge.runtime.memory, pack, edge.app?.deploymentId)
    )
      return;
    // Another request may cancel the prediction or establish a higher revision during the digest.
    if (!this.available) return;
    if (header.revision < minimumRevision()) return;
    this.#decoded = decoded;
    return bytes;
  }
}

export function startDocumentRecordPrefetch(
  kv: KVNamespace,
  target: DocumentRecordTarget,
  signal: AbortSignal,
): PrefetchedDocumentRecord {
  const controller = new AbortController();
  const active = AbortSignal.any([
    signal,
    controller.signal,
    AbortSignal.timeout(RECORD_READ_BUDGET_MS),
  ]);
  const transfer: Transfer = { startedAt: Date.now(), finished: false };
  return new PrefetchedDocumentRecord(
    target,
    { controller, signal: active, transfer },
    readRaw(kv, target, active, transfer),
  );
}
