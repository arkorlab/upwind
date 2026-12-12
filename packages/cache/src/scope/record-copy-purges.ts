import { EXTENDED_RECORD_COPY_MS } from '@stayingupwind/core/cache';

import { detailOf } from '../logger.ts';
import type { SettleDeps } from './settle.ts';

/** A revision tag only evicts bytes of that revision; newer copies keep serving. */
interface RecordCopyRevision {
  readonly entryId: string;
  readonly revision: number;
}

export interface RecordCopyOwner {
  readonly projectId: string;
  readonly deploymentId: string;
}

export type RecordCopyPurger = (
  scopeId: string,
  records: readonly RecordCopyRevision[],
  organizationId: string,
) => Promise<void>;

const BATCH = 100;
// Recover a hand-off interrupted by a reset, within the lease and independently of hourly maintenance.
const PURGE_WATCHDOG_MS = 300_000;
// Covers clock skew between the authority granting a copy and the edge expiring it.
const EXPIRY_GRACE_MS = 60_000;

/** A shared cache hit may serve only a currently published revision with live purge coverage. */
export function currentPublishedRevision(
  sql: SqlStorage,
  entryId: string,
  owner: RecordCopyOwner,
  now: number,
): number | undefined {
  const [current] = sql
    .exec<{ revision: number }>(
      `SELECT c.revision FROM record_copy_interests c
     JOIN entries e ON e.entry_id = c.entry_id AND e.record_revision = c.revision
     WHERE c.entry_id = ? AND c.obsolete = 0 AND c.expires_at > ?
       AND e.publication = 'published' AND e.kind IN ('app-page','pages')
       AND e.current_generation_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM scope WHERE status = 'active' AND project_id = ? AND deployment_id = ?)`,
      entryId,
      now,
      owner.projectId,
      owner.deploymentId,
    )
    .toArray();
  return current?.revision;
}

/** The revision comparison and interest registration are one SQLite statement. */
export function confirmRecordCopy(
  sql: SqlStorage,
  entryId: string,
  revision: number,
  { now, owner }: { now: number; owner?: RecordCopyOwner | undefined },
): boolean {
  const result = sql.exec(
    `INSERT INTO record_copy_interests (entry_id,revision,expires_at)
     SELECT entry_id, record_revision, ? FROM entries
     WHERE entry_id = ? AND record_revision = ? AND publication = 'published'
       AND kind IN ('app-page','pages') AND current_generation_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM scope WHERE status = 'active'
         AND (? IS NULL OR (project_id = ? AND deployment_id = ?)))
     ON CONFLICT(entry_id,revision) DO UPDATE SET expires_at = MAX(expires_at,excluded.expires_at)
     WHERE obsolete = 0 RETURNING revision`,
    now + EXTENDED_RECORD_COPY_MS + EXPIRY_GRACE_MS,
    entryId,
    revision,
    owner?.projectId ?? null,
    owner?.projectId ?? null,
    owner?.deploymentId ?? null,
  );
  return result.toArray().length === 1;
}

/** Called in the transaction acknowledging the KV write/delete at its exact authority revision. */
export function retireRecordCopyRevisions(
  sql: SqlStorage,
  written: readonly { readonly entryId: string; readonly kvRevision: number }[],
): void {
  sql.exec(
    `UPDATE record_copy_interests AS copy SET obsolete = 1
     FROM json_each(?) AS changed
     WHERE copy.entry_id = json_extract(changed.value, '$.entryId')
       AND copy.revision < json_extract(changed.value, '$.kvRevision') AND copy.obsolete = 0`,
    JSON.stringify(written),
  );
}

/** The alarm retries obsolete revisions until every granted copy has exceeded its lifetime. */
export async function deliverRecordCopyPurges(
  deps: SettleDeps,
  purge: RecordCopyPurger,
): Promise<'done' | 'more' | 'failed'> {
  try {
    const { sql } = deps;
    sql.exec('DELETE FROM record_copy_interests WHERE expires_at <= ?', deps.now());
    const copies = sql
      .exec<Record<string, SqlStorageValue> & RecordCopyRevision>(
        'SELECT entry_id AS entryId, revision FROM record_copy_interests WHERE obsolete = 1 ORDER BY entry_id, revision LIMIT ?',
        BATCH,
      )
      .toArray();
    if (copies.length === 0) return 'done';
    const { organization_id: organizationId } = sql
      .exec<{ organization_id: string }>(
        'SELECT organization_id FROM scope WHERE scope_id = ?',
        deps.scopeId,
      )
      .one();
    await deps.continueSoon(PURGE_WATCHDOG_MS);
    await purge(deps.scopeId, copies, organizationId);
    sql.exec(
      `DELETE FROM record_copy_interests WHERE (entry_id,revision) IN
     (SELECT json_extract(value,'$.entryId'),json_extract(value,'$.revision') FROM json_each(?))
     AND obsolete = 1`,
      JSON.stringify(copies),
    );
    return copies.length === BATCH ? 'more' : 'done';
  } catch (error) {
    deps.log.warn('record copy purge failed', { detail: detailOf(error) });
    return 'failed';
  }
}
