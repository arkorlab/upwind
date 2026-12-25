import type { ScopeLimits } from '../env.ts';
import type { ScopeRow } from './rows.ts';
import { type Refusal, refuse } from './state.ts';

/**
 * Per-scope ceilings: a deployment's regenerations are counted per minute, its entries and the
 * bytes it holds against fixed totals, so that one deployment's use cannot crowd out another's on
 * the shared storage and gateway.
 */

const MILLISECONDS_PER_MINUTE = 60_000;
/** How much of a limit a scope holds before retention comes sooner to make room (`pressed`). */
const PRESSED_SHARE = 0.9;
/**
 * How often retention comes then: sooner than the regenerations a minute may bring fill what is
 * left, and no oftener, as each time it looks through all the scope holds.
 */
const PRESSED_INTERVAL_MS = 300_000;
/** And in a scope past what it keeps: the disk it is on fills until the oldest entries are gone. */
const ROOM_INTERVAL_MS = 1000;

/** What a scope at one of its limits answers, with the limit: the Function's log repeats it. */
export function overQuota(what: 'bytes' | 'entries' | 'tags', limit: number): Refusal {
  return refuse('quota_exceeded', `the scope holds as many ${what} as it may: ${limit}`);
}

/** What a scope answers that has started all the regenerations it may this minute. */
export function overAttempts(limit: number): Refusal {
  return refuse(
    'quota_exceeded',
    `the scope has started as many regenerations this minute as it may: ${limit}`,
  );
}

/** Whether the scope holds more than it keeps, where the host has it make room (`keptBodyBytes`). */
function pastKept(scope: Pick<ScopeRow, 'body_bytes'>, limits: ScopeLimits): boolean {
  return limits.keptBodyBytes !== undefined && scope.body_bytes > limits.keptBodyBytes.most;
}

/** Whether the scope nears a limit it would refuse at, or is past what it makes room from. */
export function pressed(
  scope: Pick<ScopeRow, 'body_bytes' | 'entry_count'>,
  limits: ScopeLimits,
): boolean {
  return (
    scope.entry_count >= limits.entriesPerScope * PRESSED_SHARE ||
    scope.body_bytes >= limits.bodyBytesPerScope * PRESSED_SHARE ||
    pastKept(scope, limits)
  );
}

/**
 * How often the scope's retention runs. Sooner in one that nears a limit: what has expired there or
 * was superseded has to be gone before anything is refused for want of its room, and an hourly run
 * left a full scope refusing for the rest of its hour.
 */
export function retentionIntervalOf(scope: ScopeRow | undefined, limits: ScopeLimits): number {
  if (scope === undefined || !pressed(scope, limits)) return limits.retentionIntervalMs;
  const sooner = pastKept(scope, limits) ? ROOM_INTERVAL_MS : PRESSED_INTERVAL_MS;
  return Math.min(sooner, limits.retentionIntervalMs);
}

function windowStart(now: number): number {
  return Math.floor(now / MILLISECONDS_PER_MINUTE) * MILLISECONDS_PER_MINUTE;
}

/** Take one regeneration slot in the current minute, or say the minute is full. */
export function takeAttemptSlot(sql: SqlStorage, now: number, limit: number): boolean {
  const start = windowStart(now);
  const used =
    sql
      .exec<{ attempts: number }>(
        `SELECT attempts FROM quota_windows WHERE window_start = ?`,
        start,
      )
      .toArray()[0]?.attempts ?? 0;
  if (used >= limit) {
    return false;
  }
  sql.exec(
    `INSERT INTO quota_windows (window_start, attempts) VALUES (?, 1)
     ON CONFLICT (window_start) DO UPDATE SET attempts = attempts + 1`,
    start,
  );
  return true;
}

/** Windows older than the current one say nothing any more. */
export function pruneQuotaWindows(sql: SqlStorage, now: number): void {
  sql.exec(`DELETE FROM quota_windows WHERE window_start < ?`, windowStart(now));
}
