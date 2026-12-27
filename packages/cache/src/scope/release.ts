import { deleteArtifactRow, releaseArtifact } from './artifacts.ts';
import { markPruned } from './generations.ts';
import { generationOutputs, type GenerationRow } from './rows.ts';
import { commitRevision, readRevision } from './state.ts';
import type { TxInput } from './tx.ts';
import { noteDeletions } from './wanted-room.ts';

/** Letting go of a generation's bytes: what the scope counts of them, and what storage deletes. */

/**
 * How long a blob let go of to make room stays in storage. A reader may still hold the delivery
 * record that names it: a data center's KV answers with one for 30 seconds after another was
 * written, and may take a minute to be shown the other. Without the blob it falls back to a render.
 */
const READER_GRACE_MS = 120_000;

/** What letting go needs of whoever does it: a change that replaced something, or a run of retention. */
type ReleaseInput = Pick<TxInput, 'sql' | 'now' | 'history'>;

/**
 * Keys wait here until R2 says they are gone, and are first asked for at `from`.
 *
 * The metadata that named a blob is dropped in the same transaction that decides to delete it, so
 * a delete that fails afterwards would leave a key nothing could ever name again. Written down,
 * the next tick asks for it once more.
 */
export function queueDeletions(sql: SqlStorage, keys: readonly string[], from: number): void {
  for (const key of keys) {
    sql.exec(
      `INSERT OR IGNORE INTO pending_deletions (storage_ref, queued_at) VALUES (?, ?)`,
      key,
      from,
    );
  }
}

/** The same for what a full scope let go of, once no reader is likely to ask for it any more. */
export function queueBehindReaders(
  { sql, now }: Pick<TxInput, 'sql' | 'now'>,
  keys: readonly string[],
): void {
  if (keys.length === 0) return;
  queueDeletions(sql, keys, now + READER_GRACE_MS);
  noteDeletions(sql, now + READER_GRACE_MS);
}

/**
 * Let go of a generation's bytes, and keep its metadata: the bytes nothing refers to any more are
 * the scope's no longer, and their keys go to `deletable`. The bytes the scope is lighter by.
 */
export function releaseGeneration(
  input: ReleaseInput,
  generation: GenerationRow,
  deletable: string[],
): number {
  const { sql, now, history } = input;
  let freed = 0;
  for (const output of generationOutputs(generation)) {
    for (const artifact of output.artifacts) {
      const released = releaseArtifact(sql, artifact.sha256);
      if (released?.deletable === true) {
        deletable.push(released.storageRef);
        freed += released.byteLength;
        deleteArtifactRow(sql, released.sha256);
      }
    }
  }
  markPruned(sql, generation.generation_id, now);
  sql.exec(`UPDATE scope SET body_bytes = MAX(0, body_bytes - ?)`, freed);
  const revision = readRevision(sql) + 1;
  commitRevision(sql, revision);
  history.append(
    { sql, revision, now },
    {
      entityType: 'generation',
      entityId: generation.generation_id,
      kind: 'generation.pruned',
      payload: {
        generationId: generation.generation_id,
        entryId: generation.entry_id,
        prunedAt: now,
      },
    },
  );
  return freed;
}
