import { REPAIR_PIN_PREFIX } from './repair-jobs.ts';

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

/**
 * A key written down for deletion that something refers to again is no longer one to delete.
 *
 * The bytes are content-addressed, so a later generation of the same content is stored under the
 * same key: a delete that storage refused, waiting here, would otherwise come back on a later
 * tick and take the blob out from under the generation that now refers to it. Route uploads
 * reserve their canonical key before R2 HEAD/PUT, so a retained uncommitted attempt also owns
 * its bytes. A committed attempt hands that protection over to its generation references.
 *
 * Asked of the keys that are due, as they are about to be deleted: one still held back behind its
 * readers is asked about when its time comes.
 */
export function forgetReferenced(sql: SqlStorage, now: number): void {
  sql.exec(
    `DELETE FROM pending_deletions
     WHERE queued_at <= ? AND (EXISTS (
          SELECT 1 FROM artifacts
          WHERE artifacts.storage_ref = pending_deletions.storage_ref AND refs > 0
        )
        OR EXISTS (
          SELECT 1 FROM artifacts a JOIN meta pin ON pin.key = ? || a.sha256
          WHERE a.storage_ref = pending_deletions.storage_ref
        )
        OR EXISTS (
          SELECT 1 FROM attempt_artifacts aa
          JOIN attempts a ON a.attempt_id = aa.attempt_id
          WHERE aa.storage_ref = pending_deletions.storage_ref AND a.status <> 'committed'
        ))`,
    now,
    REPAIR_PIN_PREFIX,
  );
}

/** The keys that are due by `now`, those written down first ahead of the others. */
export function pendingDeletions(sql: SqlStorage, now: number, limit: number): string[] {
  const rows = sql
    .exec<{ storage_ref: string }>(
      `SELECT storage_ref FROM pending_deletions WHERE queued_at <= ?
       ORDER BY queued_at, storage_ref LIMIT ?`,
      now,
      limit,
    )
    .toArray();
  return rows.map((row) => row.storage_ref);
}

/** Called once R2 has confirmed the deletes; what is not confirmed is asked for again. */
export function forgetDeletions(sql: SqlStorage, keys: readonly string[]): void {
  for (const key of keys) {
    sql.exec(`DELETE FROM pending_deletions WHERE storage_ref = ?`, key);
  }
}
