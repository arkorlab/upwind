import { statfsSync } from 'node:fs';

import { limitsOf, parseVars, type ScopeLimits } from '../env.ts';
import { lastingBodyBytes } from '../scope/generations.ts';
import { readScope } from '../scope/state.ts';

/**
 * What the cache of one server is held to. A host's ceilings keep the projects that share its cache
 * from crowding each other out; here there is one, on a machine its owner sized, and `next start`
 * refuses it nothing: neither a regeneration nor a page. What runs out is the disk. So the cache
 * keeps to a share of it, and past that lets go of what has gone longest without a new render,
 * which is rendered again when it is next asked for (`letGoOfOldest`).
 */

/**
 * The part of the disk the bodies may take, of what is free and what they take already. A page is
 * there about twice, as its record holds its document again, and the images take up to half of what
 * is free beside it (`native/image-cache.ts` in the runtime).
 */
const DISK_SHARE_DIVISOR = 4;
/** How much of it is left filled, so that not each page made from then on has to make its own room. */
const LEFT_FILLED = 0.9;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

const NATIVE_LIMITS: ScopeLimits = {
  ...limitsOf(parseVars({})),
  entriesPerScope: Infinity,
  attemptsPerMinute: Infinity,
  bodyBytesPerScope: Infinity,
  tagsPerScope: Infinity,
  // Nobody looks a server's history up. A replaced page is kept for the requests still reading it,
  // a finished render for a commit still under way, and an invalidation for the values made about
  // when it was asked for.
  retainNoncurrentUnrecordedMs: MINUTE_MS,
  retainHistoryUnrecordedMs: HOUR_MS,
  retainHistoryMs: DAY_MS,
  retentionIntervalMs: MINUTE_MS,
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
 * the later renders of the pages the build left, is no part of the share: counted in it, those of a
 * large site left none, and each page made at runtime went again at the next upkeep.
 */
export function nativeLimits(directory: string, sql: SqlStorage | undefined): ScopeLimits {
  const free = freeBytesOf(directory);
  if (free === undefined) return NATIVE_LIMITS;
  const held = sql === undefined ? 0 : (readScope(sql)?.body_bytes ?? 0);
  const shareWith = (made: number) => Math.floor((free + made) / DISK_SHARE_DIVISOR);
  // They are summed only where they could make a difference.
  const lasts = sql !== undefined && held > shareWith(held) ? lastingBodyBytes(sql) : 0;
  const lasting = Math.min(held, lasts);
  const share = shareWith(held - lasting);
  const keptBodyBytes = { most: lasting + share, after: lasting + share * LEFT_FILLED };
  return { ...NATIVE_LIMITS, keptBodyBytes };
}
