import { statfsSync } from 'node:fs';

import { limitsOf, OWN_ACCOUNT_CACHE_VARS, parseVars, type ScopeLimits } from '../env.ts';
import { lastingBodyBytes } from '../scope/generations.ts';
import { readScope } from '../scope/state.ts';

/**
 * What the cache of one server is held to. A host's ceilings keep the projects that share its cache
 * from crowding each other out; here there is one, on a machine its owner sized, and `next start`
 * refuses it nothing. So its renders are not counted, nor its pages held to a number of ours. What
 * runs out is the disk: the cache keeps to a share of it, and there makes room as any full scope does
 * (`scope/room.ts`).
 */

/**
 * The part of the disk the bodies may take, of what is free and what they take already. The disk
 * holds more of a page than those: its record has its document again, and every file ends in part of
 * a block. App Router pages of 13 KB took 42 KB each, so that a cache whose bodies have their share
 * takes about as much as it leaves free. Of that, the images take up to half
 * (`native/image-cache.ts` in the runtime).
 */
const DISK_SHARE_DIVISOR = 4;
/**
 * What an entry takes beside its bodies: its rows, with their indexes. A redirect or a short value is
 * hardly more than those. Counted by their bodies alone, such entries filled the disk, one for each
 * path that anybody made up.
 */
const ENTRY_BYTES = 4096;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

const NATIVE_LIMITS: ScopeLimits = {
  // How much it holds where the filesystem does not say how large it is: as much as an account's.
  ...limitsOf(parseVars(OWN_ACCOUNT_CACHE_VARS)),
  attemptsPerMinute: Infinity,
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

/** Nothing where the filesystem does not say how large it is. */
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
 * the entries the build made, as many as `built`, and their later renders, is no part of the share:
 * counted in it, those of a large site left none, and no page made at runtime could stay.
 */
export function nativeLimits(
  directory: string,
  sql: SqlStorage | undefined,
  built = 0,
): ScopeLimits {
  const free = freeBytesOf(directory);
  if (free === undefined) {
    return { ...NATIVE_LIMITS, entriesPerScope: built + NATIVE_LIMITS.entriesPerScope };
  }
  const scope = sql === undefined ? undefined : readScope(sql);
  const held = scope?.body_bytes ?? 0;
  const made = Math.max(0, (scope?.entry_count ?? 0) - built);
  const shareWith = (taken: number) => Math.floor((free + taken) / DISK_SHARE_DIVISOR);
  // They are summed only where they could make a difference.
  const lasts = sql !== undefined && held > shareWith(held) ? lastingBodyBytes(sql) : 0;
  const lasting = Math.min(held, lasts);
  return {
    ...NATIVE_LIMITS,
    entriesPerScope: built + Math.floor(shareWith(made * ENTRY_BYTES) / ENTRY_BYTES),
    bodyBytesPerScope: lasting + shareWith(held - lasting),
  };
}
