import { r2CachePrefix } from '@stayingupwind/core/cache';

import type { ScopeLimits } from '../env.ts';
import { detailOf, type Logger } from '../logger.ts';
import { controlFenceSweepPending } from './control-fences.ts';
import { dataUploadScanPending, type DataUploadPage, queueDataUploads } from './data-uploads.ts';
import type { ScopeHistory } from './history.ts';
import type { BlobStore } from './io.ts';
import type { ScopeQueue } from './mutations.ts';
import { forgetDeletions } from './pending-deletions.ts';
import { readRepairJob } from './repair-jobs.ts';
import {
  applyRetention,
  letGoOfWithdrawn,
  type RetentionPlan,
  retiredWithdrawing,
  scopeErasable,
} from './retention.ts';
import { makeRoom } from './room.ts';
import { deleteMeta, readMeta, readScope, writeMeta } from './state.ts';
import { deleteMoreAt, nextRoomAt } from './wanted-room.ts';

export interface TickOptions {
  /** Run retention now rather than when its hour is up. */
  readonly retention?: boolean;
}

/**
 * When the scope's retention last began, by the clock it was handed: a run that takes up what one
 * before it left (`continues`) begins nothing.
 */
const META_LAST_RETENTION = 'last_retention_at';
/**
 * Set by a run that let go of a full batch and found no failure, or by a letting go of withdrawn
 * entries whose batch came back full (`letGoOfRetired`): more is left (`more`).
 */
const META_RETENTION_BACKLOG = 'retention_backlog';
/** When it was last said that the scope is full, which each run that makes room in it could. */
const META_ROOM_SAID = 'room_said_at';
const ROOM_SAID_AGAIN_MS = 60_000;
/** How soon a run comes back for what one before it left. */
const SOON_MS = 1000;

/** Whether a run left more than it lets go of at once: a listing under way, or a full batch. */
function moreLeft(sql: SqlStorage): boolean {
  return dataUploadScanPending(sql) || readMeta(sql, META_RETENTION_BACKLOG) !== undefined;
}

function lastBegun(sql: SqlStorage): number {
  return Number(readMeta(sql, META_LAST_RETENTION) ?? '0');
}

export function retentionDue(
  sql: SqlStorage,
  now: number,
  forced: boolean,
  interval: number,
): boolean {
  return (
    forced || moreLeft(sql) || controlFenceSweepPending(sql) || now - lastBegun(sql) >= interval
  );
}

/**
 * When retention runs next: once its interval is up, or within a second where a run left more than
 * it lets go of at once. A retired scope with tens of thousands of bodies, or a busy one whose
 * former generations come faster than a batch an interval, would otherwise wait days for them.
 */
export function nextRetentionAt(sql: SqlStorage, now: number, interval: number): number {
  const due = Math.max(now, lastBegun(sql) + interval);
  return moreLeft(sql) || controlFenceSweepPending(sql) ? Math.min(due, now + SOON_MS) : due;
}

/** Whether to say that the scope is full: once a minute, however many runs make room in it. */
function saysRoom(sql: SqlStorage, now: number): boolean {
  const said = readMeta(sql, META_ROOM_SAID);
  if (said !== undefined && now - Number(said) < ROOM_SAID_AGAIN_MS) return false;
  writeMeta(sql, META_ROOM_SAID, String(now));
  return true;
}

export interface RetentionRun {
  readonly sql: SqlStorage;
  readonly scopeId: string;
  readonly limits: ScopeLimits;
  readonly blobs: BlobStore;
  readonly history: ScopeHistory;
  readonly log: Logger;
  readonly transaction: <T>(body: () => T) => T;
}

/**
 * One run of retention: the data uploads a listing found are queued, what retention lets go of is
 * written down and its blobs deleted, and what was deleted is forgotten. Whether the scope's
 * storage may now be erased whole — never while blobs it wrote down are left to delete.
 *
 * A run that comes for what the one before it left takes that up alone, until the interval is up
 * again: `forced`, it begins anew, as whoever asks for one now would have it.
 */
export async function runRetention(
  run: RetentionRun,
  now: number,
  page: DataUploadPage | undefined,
  forced = false,
): Promise<boolean> {
  const { sql, limits, history } = run;
  const continues = !forced && now - lastBegun(sql) < limits.retentionIntervalMs;
  const plan = run.transaction(() => {
    if (page !== undefined) {
      queueDataUploads({ sql, scopeId: run.scopeId, now, page });
    }
    const result = applyRetention({ sql, limits, now, history, continues });
    if (!continues) writeMeta(sql, META_LAST_RETENTION, String(now));
    // Set again only once this run's deletes are confirmed: a storage that refuses them is not
    // asked again every second.
    deleteMeta(sql, META_RETENTION_BACKLOG);
    return result;
  });
  return deletePlanned(run, now, plan, () => {
    if (plan.more) writeMeta(sql, META_RETENTION_BACKLOG, '1');
  });
}

/** Whether a write wants room that a full scope is to make now, or what it let go of is to go. */
export function roomDue(sql: SqlStorage, now: number): boolean {
  return (nextRoomAt(sql, now) ?? Infinity) <= now;
}

/**
 * One run that makes room in a full scope (`room.ts`), beside retention and not in its place: it
 * lists nothing of storage, and the hour's retention comes when it would have. Said in the
 * object's log, once a minute at the most: a scope that lets go of entries for their age alone, or
 * finds none it may, holds less than its deployment asks for.
 */
export async function runRoom(run: RetentionRun, now: number): Promise<boolean> {
  const { sql, limits } = run;
  const plan = run.transaction(() => {
    const made = makeRoom({ sql, limits, now, history: run.history });
    return { ...made, said: made.made !== undefined && saysRoom(sql, now) };
  });
  if (plan.said) {
    const scope = readScope(sql);
    run.log.warn('the scope is full', {
      entries: scope?.entry_count,
      entriesPerScope: limits.entriesPerScope,
      bytes: scope?.body_bytes,
      bytesPerScope: limits.bodyBytesPerScope,
      ...plan.made,
    });
  }
  return deletePlanned(run, now, plan, () => {
    if (plan.more) deleteMoreAt(sql, now + SOON_MS);
  });
}

/** Ask storage to delete what a run planned, and forget what it did; `after` if it did. */
async function deletePlanned(
  run: RetentionRun,
  now: number,
  plan: RetentionPlan,
  after: () => void,
): Promise<boolean> {
  try {
    await run.blobs.delete(plan.deletable);
  } catch (error) {
    // The keys stay written down, so the next tick asks for them again rather than losing them
    // with the rows that named them.
    run.log.warn('pruned blobs not deleted', {
      count: plan.deletable.length,
      detail: detailOf(error),
    });
    return false;
  }
  // Asked again once the deletes are forgotten: where they were the last of the scope's bytes, this
  // run erases it, rather than the run an interval later.
  return run.transaction(() => {
    forgetDeletions(run.sql, plan.deletable);
    after();
    return scopeErasable({ sql: run.sql, limits: run.limits, now });
  });
}

/**
 * Let go of the entries whose value a run retired as the settles after it withdraw them
 * (`letGoOfWithdrawn`), under the lock a change takes: asked after each settle an alarm runs, for as
 * long as any of them waits. A run that came back for them instead would come before most were
 * withdrawn, and runs that each did would come one after another for as long as values expired.
 * A batch that came back full leaves the rest to a run that comes soon, as a run's own does: the
 * next alarm may otherwise be an interval away.
 */
export async function letGoOfRetired(
  run: Pick<RetentionRun, 'sql' | 'transaction'>,
  lock: ScopeQueue,
): Promise<void> {
  if (!retiredWithdrawing(run.sql)) {
    return;
  }
  await lock.run(() => {
    if (readRepairJob(run.sql) !== undefined) return;
    run.transaction(() => {
      if (letGoOfWithdrawn(run.sql)) {
        writeMeta(run.sql, META_RETENTION_BACKLOG, '1');
      }
    });
  });
}

/** Remove all scope blobs only once no unsettled records or retention obligations remain. */
export async function eraseScopeStorage(
  scopeId: string,
  blobs: BlobStore,
  log: Logger,
  repairNamespace?: string,
): Promise<boolean> {
  try {
    await blobs.deletePrefix(r2CachePrefix(scopeId));
    if (repairNamespace !== undefined) await blobs.deletePrefix(`r/${repairNamespace}/`);
    return true;
  } catch (error) {
    log.warn('scope storage not erased', { detail: detailOf(error) });
    return false;
  }
}
