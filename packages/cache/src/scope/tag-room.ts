import { MAX_TAGS_PER_CALL } from '@stayingupwind/core/cache';

import { raiseControlFenceFloor } from './control-fences.ts';
import { dropFolds } from './folded-invalidations.ts';
import { forgetTagHistories } from './tag-history.ts';
import { tagsProjectedThrough } from './tag-projection.ts';
import { dropTagRows, heldTags } from './tags.ts';

/**
 * Room for the tag an invalidation names. A scope keeps a row of each tag it was told to invalidate,
 * as many as it may (`QUOTA_TAGS_PER_SCOPE`). Holding that many, it refused the invalidation of any
 * tag it had no row of, for as long as it was served, and an application is not told: what carried
 * the tag was served as it was. So a tag past the ceiling takes the place of the one invalidated the
 * longest ago, and every invalidation is recorded.
 *
 * Nothing the invalidations of a tag let go of did is undone, and nothing they would still do is lost:
 *
 * - The entries that had the tag were condemned as each was recorded, and their records say so.
 * - The tag's own record stays in KV, which is what a value is judged by where it is read. Only a tag
 *   whose record is out is let go of (`tagsProjectedThrough`).
 * - Its invalidations stay in the ledger for the history window. A render or a value from before one
 *   is weighed against it as it was, an edge is told of it (`recentDelta`), and the tag, invalidated
 *   again, has its earlier deadlines back from there (`ledgerHistory`).
 * - Past the history window a floor stands for them (`raiseControlFenceFloor`), which refuses what was
 *   begun before them and comes in after.
 *
 * What is lost is the delta's word of it, to a reader that stands behind the tag's last invalidation
 * (`tagsLetGoThrough`). The delta tells it so (`floor`), and a Function's commit says how far its
 * render knew of each tag: one that knew less of a tag than the ledger does is judged by what it
 * missed (`missedInvalidations`), as KV may have answered it with the tag's record from before. And a
 * render begun before the tag was let go of is judged as if its view held none.
 */

/** How many tags one invalidation lets go of at the most: a table past its ceiling comes back to it. */
const MOST_LET_GO = 2 * MAX_TAGS_PER_CALL;
/**
 * How many times its ceiling the table may hold while KV refuses the records of the tags that would
 * make room. Past it an invalidation of another tag is refused: nothing else bounds what an outage
 * leaves behind.
 */
const MOST_CEILINGS = 2;

/** What the tags an invalidation names take: whether they fit, and which are to go for them. */
export interface TagRoom {
  readonly fits: boolean;
  readonly going: readonly GoingTag[];
}

interface GoingTag extends Record<string, SqlStorageValue> {
  readonly tag_id: string;
  readonly revision: number;
}

/**
 * The room there is for a row of each of these tags. One that has a row already takes none. Asked
 * before anything is written, since a refusal leaves the transaction committed; and none of the
 * tags named here is among those to go.
 */
export function roomForTags(sql: SqlStorage, tagIds: readonly string[], ceiling: number): TagRoom {
  const named = JSON.stringify(tagIds);
  const known = sql
    .exec<{ count: number }>(
      `SELECT COUNT(*) AS count FROM tags WHERE tag_id IN (SELECT value FROM json_each(?))`,
      named,
    )
    .one().count;
  const added = new Set(tagIds).size - known;
  const held = added === 0 ? 0 : heldTags(sql);
  const excess = held + added - ceiling;
  if (added === 0 || excess <= 0) {
    return { fits: true, going: [] };
  }
  const going = sql
    .exec<GoingTag>(
      `SELECT tag_id, revision FROM tags INDEXED BY tags_by_revision
       WHERE revision <= ? AND tag_id NOT IN (SELECT value FROM json_each(?))
       ORDER BY revision LIMIT ?`,
      tagsProjectedThrough(sql),
      named,
      Math.min(excess, MOST_LET_GO),
    )
    .toArray();
  // A table far past a ceiling that was lowered since takes the tags all the same: it does not grow.
  const most = Math.max(held, ceiling * MOST_CEILINGS);
  return { fits: held + added - going.length <= most, going };
}

/** Let go of `going`, in the transaction whose tags take their places (`roomForTags`). */
export function letGoOfTags(sql: SqlStorage, going: readonly GoingTag[]): void {
  const latest = going.at(-1);
  if (latest === undefined) {
    return;
  }
  const tagIds = going.map((tag) => tag.tag_id);
  const folded = dropFolds(sql, tagIds);
  if (folded !== undefined) {
    raiseControlFenceFloor(sql, { revision: folded.revision, timestamp: folded.staleAt });
  }
  forgetTagHistories(sql, tagIds, latest.revision);
  dropTagRows(sql, tagIds);
}
