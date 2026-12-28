import { findArtifactBySha, HELD_WITHOUT_CHARGE } from './artifacts.ts';
import { heldGenerations } from './generations.ts';
import { heldBefore, returningCeiling } from './quotas.ts';
import { queueBehindReaders, releaseGeneration } from './release.ts';
import { generationOutputs, type ScopeRow } from './rows.ts';
import { readScope } from './state.ts';
import type { TxInput } from './tx.ts';
import { wantRoom } from './wanted-room.ts';

/**
 * The scope's total of bytes, and what a write may do at it.
 *
 * An entry's next generation is stored beside the one it replaces, which a reader may still be
 * given, so what a regeneration adds is all of its bytes. Judged by those alone, no page of a full
 * scope could be regenerated, though what the scope serves from would be as large after as before:
 * a write is judged by what it adds past what its own entry holds, and one that needed that to fit
 * lets go of the generations it replaced as it lands.
 */

/** The bytes a write brings, asked about before any of them is counted. */
export interface ByteClaim {
  readonly entryId: string;
  /** What the write adds to the bytes the scope counts. */
  readonly added: number;
  /** What live attempts have uploaded beside it, which their commits will add. */
  readonly reserved?: () => number;
  /** Of that, what the write's own attempt has: bytes of the same generation. */
  readonly own?: () => number;
  /** The content the entry's next generation names, by SHA-256, as far as it is known. */
  readonly names: () => Iterable<string>;
}

interface UploadedBytes extends Record<string, SqlStorageValue> {
  readonly sha256: string;
  readonly charged: number;
}

/**
 * What an attempt has uploaded beside the blob asked about, by its content, and what its commit
 * will add for each: nothing for one the scope holds already.
 */
export function uploadedBytes(sql: SqlStorage, attemptId: string, sha256: string): UploadedBytes[] {
  return sql
    .exec<UploadedBytes>(
      `SELECT aa.sha256, CASE WHEN EXISTS (
           SELECT 1 FROM artifacts WHERE sha256 = aa.sha256 AND (${HELD_WITHOUT_CHARGE})
         ) THEN 0 ELSE MAX(aa.byte_length) END AS charged
       FROM attempt_artifacts aa WHERE aa.attempt_id = ? AND aa.sha256 <> ? GROUP BY aa.sha256`,
      attemptId,
      sha256,
    )
    .toArray();
}

/**
 * The bytes only this entry's generations hold and its next one does not name: what the scope is
 * lighter by once they are let go of. A row counts a blob once for each output that refers to it.
 */
function bytesReplaced(sql: SqlStorage, entryId: string, names: Iterable<string>): number {
  const references = new Map<string, number>();
  const outputs = heldGenerations(sql, entryId).flatMap((row) => generationOutputs(row));
  for (const output of outputs) {
    for (const { sha256 } of output.artifacts) {
      references.set(sha256, (references.get(sha256) ?? 0) + 1);
    }
  }
  for (const sha256 of names) {
    references.delete(sha256);
  }
  let bytes = 0;
  for (const [sha256, count] of references) {
    const blob = findArtifactBySha(sql, sha256);
    if (blob?.owned === 1 && blob.refs === count) bytes += blob.byte_length;
  }
  return bytes;
}

/**
 * Whether the scope has room for a write's bytes; where it has not, what the write wanted is noted
 * for the run that makes room (`wantRoom`). What the write replaces is read only past the total.
 */
export function bytesFit(
  { sql, limits }: Pick<TxInput, 'sql' | 'limits'>,
  scope: ScopeRow,
  { entryId, added, reserved, own, names }: ByteClaim,
): boolean {
  if (added === 0) return true;
  const total = limits.bodyBytesPerScope;
  const bytes = scope.body_bytes + (reserved?.() ?? 0) + added;
  if (bytes <= total) return true;
  if (heldBefore(sql, entryId)) {
    const ceiling = returningCeiling(total);
    if (bytes <= ceiling) return true;
    const replaced = bytesReplaced(sql, entryId, names());
    if (bytes - replaced <= ceiling || added + (own?.() ?? 0) <= replaced) return true;
  }
  // No room there is will do for a write larger than the whole of it.
  if (added <= total) wantRoom(sql, { bytes: added });
  return false;
}

/**
 * After an entry's new generation: in a scope past its total, let go of the generations it replaced,
 * oldest first, until the scope is within it again or none is left. Within it, which this reads one
 * row to tell, they are kept for a while (`retention.ts`). A repair publishes with its revisions
 * held back until it is over, and leaves this to the entry's next generation.
 */
export function releaseReplaced(input: TxInput, entryId: string): void {
  const { sql, limits } = input;
  const over = (): boolean => (readScope(sql)?.body_bytes ?? 0) > limits.bodyBytesPerScope;
  if (input.stageRepairRecords === true || !over()) return;
  const deletable: string[] = [];
  const replaced = heldGenerations(sql, entryId).filter(
    (generation) => generation.publication !== 'published',
  );
  for (const generation of replaced.toReversed()) {
    if (!over()) break;
    releaseGeneration(input, generation, deletable);
  }
  queueBehindReaders(input, deletable);
}
