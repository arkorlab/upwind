import type { CommitResponse } from '@stayingupwind/host/cache';
import type { CommitOutcome } from '@stayingupwind/runtime/cache-host';

/**
 * The authority can report the revision of a record too large to travel back. A later write
 * or an invalidation may already have rewritten it. Only an unchanged, uncondemned record
 * confirms that the Function can still answer a concurrent miss from its own render.
 */
export function publishedCommit(
  committed: Extract<CommitResponse, { kind: 'published' }>,
  record: Uint8Array | undefined,
): CommitOutcome {
  const { generationId, revision, recordRevision, condemned } = committed;
  if (record !== undefined) return { kind: 'published', generationId, record };
  return {
    kind: 'published',
    generationId,
    ...(recordRevision !== undefined && { recordRevision }),
    ...(recordRevision === revision && condemned === null && { standing: true }),
  };
}
