import { statfsSync } from 'node:fs';

import { limitsOf, parseVars, type ScopeLimits } from '../env.ts';
import { lastingBodyBytes } from '../scope/generations.ts';
import { readScope } from '../scope/state.ts';

/**
 * What the cache of one server is held to. A host's ceilings keep the projects that share its cache
 * from crowding each other out; here there is one, on a machine its owner sized, and `next start`
 * refuses it nothing. So neither its pages nor its renders are counted. What runs out is the disk:
 * the cache keeps to a share of it, and there makes room as any full scope does (`scope/room.ts`).
 */

/**
 * The part of the disk the bodies may take, of what is free and what they take already. A page is
 * there about twice, as its record holds its document again, and the images take up to half of what
 * is free beside it (`native/image-cache.ts` in the runtime).
 */
const DISK_SHARE_DIVISOR = 4;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

const NATIVE_LIMITS: ScopeLimits = {
  ...limitsOf(parseVars({})),
  entriesPerScope: Infinity,
  attemptsPerMinute: Infinity,
  bodyBytesPerScope: Infinity,
  // Nobody looks a server's history up. A replaced page is kept for the requests still reading it,
  // a finished render for a commit still under way, and an invalidation for the values made about
  // when it was asked for.
  retainNoncurrentUnrecordedMs: MINUTE_MS,
  retainHistoryUnrecordedMs: HOUR_MS,
  retainHistoryMs: DAY_MS,
  retentionIntervalMs: MINUTE_MS,
  // The disk is others' too, and a page let go of costs its next visitor one render.
  turnoverMs: HOUR_MS,
};

/** Nothing where the filesystem does not say how large it is: the cache then keeps all it is given. */
function freeBytesOf(directory: string): number | undefined {
  try {
    const { bavail, blocks, bsize } = statfsSync(directory);
    return blocks === 0 ? undefined : bavail * bsize;
  } catch {
    return undefined;
  }
}

/**
 * The limits as the disk stands, which others write to as well. What stays whatever is let go of,
 * the later renders of the pages the build made, is no part of the share: counted in it, those of a
 * large site left none, and no page made at runtime could stay.
 */
export function nativeLimits(directory: string, sql: SqlStorage | undefined): ScopeLimits {
  const free = freeBytesOf(directory);
  if (free === undefined) return NATIVE_LIMITS;
  const held = sql === undefined ? 0 : (readScope(sql)?.body_bytes ?? 0);
  const shareWith = (made: number) => Math.floor((free + made) / DISK_SHARE_DIVISOR);
  // They are summed only where they could make a difference.
  const lasts = sql !== undefined && held > shareWith(held) ? lastingBodyBytes(sql) : 0;
  const lasting = Math.min(held, lasts);
  return { ...NATIVE_LIMITS, bodyBytesPerScope: lasting + shareWith(held - lasting) };
}
