import { TtlCache } from '@stayingupwind/core/util';

import type { EdgeMemory } from './caches.ts';

const REVISION_TTL_MS = 3_600_000;
const MAX_REVISIONS = 10_000;

// A runtime only needs revision fences after the first public tier proof in this isolate.
const tieredRevisions = new WeakMap<EdgeMemory, TtlCache<string, number>>();

export function tieredRevisionOf(memory: EdgeMemory, recordKey: string): number | undefined {
  return tieredRevisions.get(memory)?.get(recordKey);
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
