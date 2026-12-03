import { logWarn } from '../observability/logger.ts';
import type { EdgeContext } from '../strategies/context.ts';
import {
  type PrefetchedDocumentRecord,
  RECORD_KV_CACHE_TTL_SECONDS,
  RECORD_READ_BUDGET_MS,
} from './document-record-prefetch.ts';
import type { DocumentRecordSample } from './document-record-sample.ts';

/** What KV said: the record's bytes, that it holds none, or nothing at all, because it threw. */
export type KvAnswer =
  | { readonly kind: 'bytes'; readonly bytes: ArrayBuffer }
  | { readonly kind: 'none' }
  | { readonly kind: 'failed'; readonly detail: string };

/**
 * Bound the existing KV wait with one settlement observer, without another race/await stage.
 * KV cannot cancel this binding read. Late bytes/null and rejections are consumed here, before
 * any caller can note an answer, adopt bytes or change a copy. A failed read preserves held state.
 */
export function askKv(
  edge: EdgeContext,
  recordKey: string,
  sample: DocumentRecordSample | undefined,
  budgetMs = RECORD_READ_BUDGET_MS,
): Promise<KvAnswer> {
  return new Promise((resolve, reject) => {
    let finished = false;
    const timer = setTimeout(() => {
      sample?.finish('timeout');
      failed(new Error('delivery record read timed out'));
    }, budgetMs);
    function finish(answer: KvAnswer): void {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      sample?.finish(answer.kind);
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
    // The binding can throw before returning its Promise, as a host-provided shell read can.
    // eslint-disable-next-line sonarjs/no-try-promise
    try {
      const binding = edge.env.CACHE_STATE;
      const operation =
        sample === undefined
          ? binding.get(recordKey, { type: 'arrayBuffer', cacheTtl: RECORD_KV_CACHE_TTL_SECONDS })
          : sample.read(binding, recordKey, RECORD_KV_CACHE_TTL_SECONDS);
      // Both outcomes settle this owner; a following catch would add another observer.
      // eslint-disable-next-line unicorn/prefer-then-catch
      void operation.then((bytes) => {
        finish(bytes === null ? { kind: 'none' } : { kind: 'bytes', bytes });
        return null;
      }, failed);
    } catch (error) {
      failed(error);
    }
  });
}

export async function selectedKv(
  edge: EdgeContext,
  recordKey: string,
  prefetch: PrefetchedDocumentRecord,
  sample: DocumentRecordSample | undefined,
): Promise<KvAnswer> {
  const start = edge.runtime.now();
  let bytes: ArrayBuffer | undefined;
  try {
    bytes = await prefetch.take(edge, recordKey);
  } catch {
    // A failed speculative verification cannot bypass the ordinary lookup.
  }
  if (bytes === undefined) {
    const remaining = RECORD_READ_BUDGET_MS - (edge.runtime.now() - start);
    if (remaining > 0) return askKv(edge, recordKey, sample, remaining);
    sample?.finish('timeout');
    return { kind: 'failed', detail: 'delivery record read timed out' };
  }
  sample?.prefetched(prefetch.timings, bytes.byteLength);
  return { kind: 'bytes', bytes };
}
