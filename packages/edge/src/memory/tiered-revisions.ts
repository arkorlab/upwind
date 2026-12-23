import { kvGenerationKey } from '@stayingupwind/core/cache';
import { TtlCache } from '@stayingupwind/core/util';

import type { GenerationKey } from '../cache/generation-hold.ts';
import type { EdgeMemory } from './caches.ts';

const REVISION_TTL_MS = 3_600_000;
const MAX_REVISIONS = 10_000;

// A runtime only needs revision fences after the first public tier proof in this isolate.
const tieredRevisions = new WeakMap<EdgeMemory, TtlCache<string, number>>();

export function tieredRevisionOf(memory: EdgeMemory, recordKey: string): number | undefined {
  return tieredRevisions.get(memory)?.get(recordKey);
}

/** Recheck at delivery after waiting for bytes. Isolates without a tier proof allocate no record key. */
export function tierSupersedes(memory: EdgeMemory, key: GenerationKey, revision?: number): boolean {
  const revisions = tieredRevisions.get(memory);
  if (revisions === undefined) return false;
  const floor = revisions.get(kvGenerationKey(key.scopeId, key.entryId));
  return floor !== undefined && (revision === undefined || revision < floor);
}

export function rememberTieredRevision(
  memory: EdgeMemory,
  recordKey: string,
  revision: number,
  now: () => number,
): void {
  let revisions = tieredRevisions.get(memory);
  if (revisions === undefined) {
    revisions = new TtlCache(REVISION_TTL_MS, MAX_REVISIONS, now);
    tieredRevisions.set(memory, revisions);
  }
  revisions.set(recordKey, revision);
}
