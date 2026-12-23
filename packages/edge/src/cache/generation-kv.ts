import { withDeadline } from '@stayingupwind/core/util';

import { logWarn } from '../observability/logger.ts';
import { heldBehind } from '../preview/storage.ts';
import type { EdgeContext } from '../strategies/context.ts';
import {
  type PrefetchedDocumentRecord,
  RECORD_KV_CACHE_TTL_SECONDS,
  RECORD_READ_BUDGET_MS,
} from './document-record-prefetch.ts';
import type { DocumentRecordSample } from './document-record-sample.ts';
import type { LoadOptions } from './generation-hold.ts';
import { trackTieredCleanup } from './tiered-budget.ts';

const PREFETCH_HEAD_START_MS = 100;
interface CompetingRead {
  readonly tiered: LoadOptions['tiered'];
  readonly record: PrefetchedDocumentRecord;
  readonly taking: Promise<ArrayBuffer | undefined>;
}

/** What KV said: the record's bytes, that it holds none, or nothing at all, because it threw. */
export type KvAnswer =
  | { readonly kind: 'bytes'; readonly bytes: ArrayBuffer }
  | { readonly kind: 'none' }
  | { readonly kind: 'failed'; readonly detail: string };

async function acceptNative(
  operation: Promise<ArrayBuffer | null>,
  finish: (answer: KvAnswer) => void,
  failed: (error: unknown) => void,
): Promise<void> {
  try {
    const bytes = await operation;
    finish(bytes === null ? { kind: 'none' } : { kind: 'bytes', bytes });
  } catch (error) {
    failed(error);
  }
}

async function acceptVerified(
  competing: CompetingRead,
  finish: (answer: KvAnswer, winner: PrefetchedDocumentRecord) => void,
  unavailable: () => void,
): Promise<void> {
  const bytes = await competing.taking;
  if (bytes === undefined || competing.record.signal.aborted) unavailable();
  else finish({ kind: 'bytes', bytes }, competing.record);
}

/**
 * Bound the existing KV wait with one settlement observer, without another race/await stage.
 * KV cannot cancel this binding read. Late bytes/null and rejections are consumed here, before
 * any caller can note an answer, adopt bytes or change a copy. A failed read preserves held state.
 */
export function askKv(
  edge: EdgeContext,
  recordKey: string,
  sample: DocumentRecordSample | undefined,
  options?: { readonly budgetMs: number; readonly competing?: CompetingRead | undefined },
): Promise<KvAnswer> {
  const competing = options?.competing;
  return new Promise((resolve, reject) => {
    let finished = false;
    let predictionEnded = competing === undefined;
    let nativeFailure: { error: unknown } | undefined;
    const timer = setTimeout(() => {
      if (nativeFailure === undefined) {
        sample?.finish('timeout');
        failed(new Error('delivery record read timed out'));
      } else failed(nativeFailure.error);
    }, options?.budgetMs ?? RECORD_READ_BUDGET_MS);
    function finish(answer: KvAnswer, winner?: PrefetchedDocumentRecord): void {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (winner !== undefined && answer.kind === 'bytes') {
        winner.selected();
        sample?.prefetched(winner.timings, answer.bytes.byteLength);
      } else {
        competing?.record.cancel();
        sample?.finish(answer.kind);
      }
      resolve(answer);
    }
    function failed(error: unknown): void {
      if (finished) return;
      try {
        const detail = error instanceof Error ? error.message : String(error);
        logWarn('delivery record read failed', { key: recordKey, detail });
        finish({ kind: 'failed', detail });
      } catch (error_) {
        finished = true;
        clearTimeout(timer);
        reject(
          error_ instanceof Error
            ? error_
            : new Error('record failure handling failed', { cause: error_ }),
        );
      }
    }
    function nativeFailed(error: unknown): void {
      // A transport failure permits the earlier read to answer until the same shared deadline.
      if (predictionEnded) failed(error);
      else nativeFailure = { error };
    }
    if (competing !== undefined) {
      void acceptVerified(competing, finish, () => {
        predictionEnded = true;
        if (nativeFailure !== undefined) failed(nativeFailure.error);
      }).catch(failed);
    }
    // The binding can throw before returning its Promise, as a host-provided shell read can.
    try {
      const binding = edge.env.CACHE_STATE;
      const operation =
        sample === undefined
          ? binding.get(recordKey, { type: 'arrayBuffer', cacheTtl: RECORD_KV_CACHE_TTL_SECONDS })
          : sample.read(binding, recordKey, RECORD_KV_CACHE_TTL_SECONDS);
      const native = trackTieredCleanup(edge.ctx, acceptNative(operation, finish, nativeFailed));
      if (competing !== undefined) {
        // The native binding can outlive a response won by the earlier, verified read.
        heldBehind(edge.ctx, competing.tiered?.signal)(native);
      }
    } catch (error) {
      nativeFailed(error);
    }
  });
}

async function verifiedBytes(
  edge: EdgeContext,
  recordKey: string,
  prefetch: PrefetchedDocumentRecord,
) {
  let bytes: ArrayBuffer | undefined;
  try {
    bytes = await prefetch.take(edge, recordKey);
  } catch {
    // A failed prediction has no authority; the regular KV result still owns the lookup.
  }
  return bytes;
}

export async function selectedKv(
  edge: EdgeContext,
  recordKey: string,
  prefetch: PrefetchedDocumentRecord,
  options: Pick<LoadOptions, 'tiered' | 'documentSample'> = {},
): Promise<KvAnswer> {
  const sample = options.documentSample;
  const start = edge.runtime.now();
  const taking = verifiedBytes(edge, recordKey, prefetch);
  let bytes: ArrayBuffer | undefined;
  let competing: CompetingRead | undefined;
  try {
    bytes = await withDeadline(taking, PREFETCH_HEAD_START_MS, 'document record prefetch');
  } catch {
    // A late positive may still save the first byte while ordinary KV is waiting for headers.
    competing = { record: prefetch, taking, tiered: options.tiered };
  }
  if (bytes === undefined) {
    const remaining = RECORD_READ_BUDGET_MS - (edge.runtime.now() - start);
    if (remaining > 0) {
      const native = askKv(edge, recordKey, sample, { budgetMs: remaining, competing });
      options.tiered?.ordinaryStarted();
      return native;
    }
    prefetch.cancel();
    sample?.finish('timeout');
    return { kind: 'failed', detail: 'delivery record read timed out' };
  }
  prefetch.selected();
  sample?.prefetched(prefetch.timings, bytes.byteLength);
  return { kind: 'bytes', bytes };
}
