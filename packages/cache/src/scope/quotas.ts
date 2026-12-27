import type { ScopeRow } from './rows.ts';
import { type Refusal, refuse } from './state.ts';
import type { TxInput } from './tx.ts';
import { wantRoom } from './wanted-room.ts';

/**
 * Per-scope ceilings: a deployment's renders are counted per minute, its entries and the bytes it
 * holds against fixed totals, so that one deployment's use cannot crowd out another's on the shared
 * storage and gateway.
 *
 * Anyone who can name a path can have it rendered, so a scope can be filled by whoever cares to.
 * What the scope has held before is told apart from what it never has (`heldBefore`), here and in
 * the minute's count: a page people read is not to wait behind paths made up a moment ago. What
 * makes room again in a scope that is full is `room.ts`.
 */

const MILLISECONDS_PER_MINUTE = 60_000;
/**
 * The part of a total kept past it for what the scope has held before: a sixteenth. An entry let go
 * of to make room is rendered again at its next request and comes back here, however many new paths
 * wait for the places that come free.
 */
const RETURNING_PART = 16;

/** The table a minute's renders are counted in: those of an entry held before, and first ones. */
const WINDOWS = { returning: 'regeneration_windows', first: 'quota_windows' } as const;

/** One render's place in the minute's count, by whether the scope has held the entry before. */
export interface AttemptSlot {
  readonly limit: number;
  readonly returning: boolean;
}

/** What a scope at one of its limits answers, with the limit: the Function's log repeats it. */
export function overQuota(what: 'bytes' | 'entries' | 'tags', limit: number): Refusal {
  return refuse('quota_exceeded', `the scope holds as many ${what} as it may: ${limit}`);
}

/** What a scope answers that has started all the renders of a kind it may this minute. */
export function overAttempts({ limit, returning }: AttemptSlot): Refusal {
  const renders = returning ? 'regenerations' : 'first renders';
  return refuse(
    'quota_exceeded',
    `the scope has started as many ${renders} this minute as it may: ${limit}`,
  );
}

function windowStart(now: number): number {
  return Math.floor(now / MILLISECONDS_PER_MINUTE) * MILLISECONDS_PER_MINUTE;
}

/**
 * Whether the scope has published a generation of the entry, as long as its history is kept: said
 * by the generation's row, which stays behind for that long after the entry has gone.
 */
export function heldBefore(sql: SqlStorage, entryId: string): boolean {
  return (
    sql.exec(`SELECT 1 FROM generations WHERE entry_id = ? LIMIT 1`, entryId).toArray().length > 0
  );
}

/** How far a total goes for what the scope has held before: past it, by its part. */
export function returningCeiling(total: number): number {
  return total + Math.floor(total / RETURNING_PART);
}

/**
 * Whether there is a place for an entry the scope does not hold; where there is none, one is noted
 * for the run that makes room (`wantRoom`).
 */
export function entryFits(
  { sql, limits }: Pick<TxInput, 'sql' | 'limits'>,
  scope: ScopeRow,
  returning: boolean,
): boolean {
  const total = limits.entriesPerScope;
  if (scope.entry_count < (returning ? returningCeiling(total) : total)) return true;
  wantRoom(sql, { entries: true });
  return false;
}

/**
 * Take one render's slot in the current minute, or say the minute is full. First renders and those
 * of what was held before are counted apart, each up to `limit`: counted together, requests for
 * paths nobody has asked for would leave no slot to refresh the pages people read.
 */
export function takeAttemptSlot(
  sql: SqlStorage,
  now: number,
  { limit, returning }: AttemptSlot,
): boolean {
  const table = returning ? WINDOWS.returning : WINDOWS.first;
  const start = windowStart(now);
  const used =
    sql
      .exec<{ attempts: number }>(`SELECT attempts FROM ${table} WHERE window_start = ?`, start)
      .toArray()[0]?.attempts ?? 0;
  if (used >= limit) {
    return false;
  }
  sql.exec(
    `INSERT INTO ${table} (window_start, attempts) VALUES (?, 1)
     ON CONFLICT (window_start) DO UPDATE SET attempts = attempts + 1`,
    start,
  );
  return true;
}

/** Windows older than the current one say nothing any more. */
export function pruneQuotaWindows(sql: SqlStorage, now: number): void {
  for (const table of Object.values(WINDOWS)) {
    sql.exec(`DELETE FROM ${table} WHERE window_start < ?`, windowStart(now));
  }
}
