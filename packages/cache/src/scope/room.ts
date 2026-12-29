import { heldGenerations, presentGenerations } from './generations.ts';
import { queueBehindReaders, releaseGeneration } from './release.ts';
import {
  dropUnusedEntries,
  planDeletions,
  PRUNE_BATCH,
  retireEntryValues,
  type RetentionInput,
  type RetentionPlan,
} from './retention.ts';
import type { EntryRow, GenerationRow, ScopeRow } from './rows.ts';
import { readScope } from './state.ts';
import { holdRoomUntil, renoteDeletions, takeWantedRoom, type WantedRoom } from './wanted-room.ts';

/**
 * Room in a scope that is full.
 *
 * A scope holds so many entries and so many bytes (`ScopeLimits`), and a write that does not fit is
 * refused. Were that all, whoever filled the scope would have decided for good which pages are
 * kept: a crawler with more paths than there are places, or anybody who cares to make some up. So
 * what a refused write wanted (`wanted-room.ts`) is answered here, a moment later, by letting go of
 * what can be missed least:
 *
 * - entries no render has published a value of, left alone for longer than any backoff, and the
 *   generations others have replaced: nothing is served from either;
 * - what the runtime made that is past its `expire`, or that an immediate invalidation condemned:
 *   the next request for it waits for a render, held or not;
 * - what the runtime made that was written the longest ago.
 *
 * What the build made is never let go of: an edge that finds no record of a page the build made
 * answers with the build's own copy, older than the one let go of.
 *
 * All but the last go a batch at a time, as fast as room is wanted. The last may be a page people
 * read, so it goes at a pace that takes a day to turn the scope over (`paceOf`; an hour in the cache
 * of one server, `native/limits.ts`), and it comes back faster than it goes: its next render is
 * counted apart from the first renders of new paths (`takeAttemptSlot`), and there is a place for it
 * past the ceiling those are held to (`returningCeiling`). At the defaults that is 34 entries a
 * minute against 600 renders, however many paths somebody makes up; and letting go of one costs a
 * deletion from KV, beside the writes that bring in the entry it makes room for.
 *
 * Pages and data values make room for each other, the side that holds more of what is short first:
 * one that could take only its own places would never have more than it held when the other filled
 * the scope.
 */

const MINUTE_MS = 60_000;
/** How soon a run may come back where a batch it let go of was full. */
const SOON_MS = 1000;
/** The longest backoff of a failed render: an entry left alone past it waits for nothing. */
const IDLE_MS = 300_000;
/** How long a page is kept past the last of its renders that failed, for the readers it still has. */
const FAILING_KEPT_MS = 3_600_000;
/** Entries with a value let go of in one run, each with the generations it holds. */
const LET_GO_BATCH = 100;
/** Rows an older version wrote, completed in one run. */
const COMPLETED_BATCH = 1000;
const DATA_KIND_PREFIX = 'data:';

/** What the runtime made and serves, in the words its indexes are declared in (`schema.ts`). */
const MADE = `publication = 'published' AND group_instance_id IS NULL AND seeded IS NOT 1`;
/**
 * Neither being rendered, nor kept while its renders fail, nor perhaps the build's: an entry an
 * older version wrote says no more of who made it than the prerender group its seed may have named.
 * It is the runtime's where it is a data value, which no build seeds, or where its first generation
 * is still there to say so. Retention drops that generation in time, whoever made it, and an entry
 * that has lost it is kept: a page of the build's that is let go of is served as the build wrote it.
 */
const FREE = `regeneration <> 'running' AND NOT (failed_count > 0 AND updated_at > ?)
  AND (seeded = 0 OR kind LIKE '${DATA_KIND_PREFIX}%' OR EXISTS (SELECT 1 FROM generations g
    WHERE g.entry_id = entries.entry_id AND g.seq = 1 AND g.source <> 'build'))`;

const MEASURES = ['entries', 'bytes'] as const;
type Measure = (typeof MEASURES)[number];
type Measured = Record<Measure, number>;

/** What a run let go of, as the object's log says it, and the bytes that came free by it. */
export interface RoomMade {
  readonly unusedEntries: number;
  readonly expiredEntries: number;
  readonly oldestEntries: number;
  readonly replacedGenerations: number;
  readonly freedBytes: number;
}

export interface RoomPlan extends RetentionPlan {
  /** Set where a write had wanted room there was not, whatever could be made of it. */
  readonly made?: RoomMade;
}

/** A run as it goes: what it is to free of each measure, and what it has. */
interface Making {
  readonly input: RetentionInput;
  readonly goal: Readonly<Measured>;
  readonly freed: Measured;
  readonly deletable: string[];
}

/** What the runtime made of one kind of entry. */
interface HeldKind extends Readonly<Measured>, Record<string, SqlStorageValue> {
  readonly kind: string;
}

/** A minute's part of what goes while the scope turns over (`ScopeLimits.turnoverMs`). */
function paceOf(total: number, { turnoverMs }: RetentionInput['limits']): number {
  return Math.max(1, Math.floor((total * MINUTE_MS) / turnoverMs));
}

/** What the writes that were refused still find no room in. */
function shortOf(scope: ScopeRow, wanted: WantedRoom, { limits }: RetentionInput): Measure[] {
  const full: Record<Measure, boolean> = {
    entries: wanted.entries && scope.entry_count >= limits.entriesPerScope,
    bytes: wanted.bytes > 0 && scope.body_bytes + wanted.bytes > limits.bodyBytesPerScope,
  };
  return MEASURES.filter((measure) => full[measure]);
}

function stillShort({ goal, freed }: Making): Measure[] {
  return MEASURES.filter((measure) => freed[measure] < goal[measure]);
}

function release(making: Making, generations: readonly GenerationRow[]): void {
  for (const generation of generations) {
    making.freed.bytes += releaseGeneration(making.input, generation, making.deletable);
  }
}

/** Let go of entries as retention lets go of expired data: record, bytes and row go together. */
function letGo(making: Making, entries: readonly EntryRow[]): number {
  retireEntryValues(making.input, entries);
  for (const entry of entries) {
    release(making, heldGenerations(making.input.sql, entry.entry_id));
  }
  making.freed.entries += entries.length;
  return entries.length;
}

/**
 * Say of entries an older version wrote when they expire and what they hold, as their generations
 * have it. Whether the batch was full, and more of them may wait.
 */
function completeEntries(sql: SqlStorage): boolean {
  const completed = sql
    .exec(
      `UPDATE entries SET held_bytes = g.body_bytes,
         expires_at = CASE json_extract(g.policy, '$.expireAfter.kind') WHEN 'finite' THEN
           g.cache_timestamp + json_extract(g.policy, '$.expireAfter.seconds') * 1000 END
       FROM generations g
       WHERE g.generation_id = entries.current_generation_id AND entries.entry_id IN (
         SELECT entry_id FROM entries INDEXED BY entries_made_by_age
         WHERE ${MADE} AND held_bytes IS NULL LIMIT ?)
       RETURNING 1 AS completed`,
      COMPLETED_BATCH,
    )
    .toArray();
  return completed.length === COMPLETED_BATCH;
}

function heldKinds(sql: SqlStorage): HeldKind[] {
  return sql
    .exec<HeldKind>(
      `SELECT kind, COUNT(*) AS entries, COALESCE(SUM(held_bytes), 0) AS bytes
       FROM entries INDEXED BY entries_made_by_age WHERE ${MADE} GROUP BY kind`,
    )
    .toArray();
}

/** Of these kinds, the entries written the longest ago; for bytes, of those that hold any. */
function oldestEntries(
  { sql, now }: RetentionInput,
  kinds: readonly HeldKind[],
  short: Measure,
): EntryRow[] {
  const ofEach = kinds.flatMap(({ kind }) => {
    return sql
      .exec<EntryRow>(
        `SELECT * FROM entries INDEXED BY entries_made_by_age
         WHERE ${MADE} AND kind = ? AND COALESCE(held_bytes, 0) >= ? AND ${FREE}
         ORDER BY committed_at LIMIT ?`,
        kind,
        short === 'bytes' ? 1 : 0,
        now - FAILING_KEPT_MS,
        LET_GO_BATCH,
      )
      .toArray();
  });
  return ofEach
    .toSorted((a, b) => (a.committed_at ?? 0) - (b.committed_at ?? 0))
    .slice(0, LET_GO_BATCH);
}

/**
 * Entries whose next request waits for a render, held or not: those past their `expire`, and of the
 * oldest those an immediate invalidation condemned. It leaves the time they expire as it was, which
 * would be one more row to write for each entry it touches while its caller waits.
 */
function spentEntries(input: RetentionInput, kinds: readonly HeldKind[]): EntryRow[] {
  const { sql, now } = input;
  const expired = sql
    .exec<EntryRow>(
      `SELECT * FROM entries INDEXED BY entries_made_by_expiry
       WHERE ${MADE} AND expires_at <= ? AND ${FREE} ORDER BY expires_at LIMIT ?`,
      now,
      now - FAILING_KEPT_MS,
      LET_GO_BATCH,
    )
    .toArray();
  const condemned = oldestEntries(input, kinds, 'entries').filter(
    (entry) =>
      entry.tombstone_revision !== null && (entry.expires_at === null || entry.expires_at > now),
  );
  return [...expired, ...condemned].slice(0, LET_GO_BATCH);
}

/** The kinds of pages and those of data values, the side that holds more of what is short first. */
function givingWay(kinds: readonly HeldKind[], short: Measure): HeldKind[][] {
  const holding = (side: readonly HeldKind[]): number =>
    side.reduce((sum, kind) => sum + kind[short], 0);
  return [
    kinds.filter(({ kind }) => !kind.startsWith(DATA_KIND_PREFIX)),
    kinds.filter(({ kind }) => kind.startsWith(DATA_KIND_PREFIX)),
  ].toSorted((a, b) => holding(b) - holding(a));
}

/** Of these entries, as many from the first on as come to `missing`. */
function enoughOf(entries: readonly EntryRow[], short: Measure, missing: number): EntryRow[] {
  const chosen: EntryRow[] = [];
  let left = missing;
  for (const entry of entries) {
    if (left <= 0) break;
    left -= short === 'bytes' ? (entry.held_bytes ?? 0) : 1;
    chosen.push(entry);
  }
  return chosen;
}

/** Let go of the oldest entries, as far as anything is still short: how many, and what they held. */
function letGoOfOldest(making: Making, held: readonly HeldKind[]): Measured {
  const { input, goal, freed } = making;
  const gone: Measured = { entries: 0, bytes: 0 };
  for (const short of stillShort(making)) {
    const sides = givingWay(held, short);
    for (const kinds of sides) {
      const missing = goal[short] - freed[short];
      if (missing <= 0) break;
      const chosen = enoughOf(oldestEntries(input, kinds, short), short, missing);
      gone.entries += letGo(making, chosen);
      gone.bytes += chosen.reduce((sum, entry) => sum + (entry.held_bytes ?? 0), 0);
    }
  }
  return gone;
}

/**
 * Runs inside one transaction: answer what the writes since the last run found no room for, and
 * say which of the keys let go of before storage is to delete now.
 */
export function makeRoom(input: RetentionInput): RoomPlan {
  const { sql, limits, now } = input;
  const wanted = takeWantedRoom(sql, now);
  const scope = readScope(sql);
  const short =
    wanted === undefined || scope === undefined || scope.status === 'retired'
      ? []
      : shortOf(scope, wanted, input);
  if (wanted === undefined || short.length === 0) {
    renoteDeletions(sql, now);
    return planDeletions(input, false);
  }
  const { entriesPerScope, bodyBytesPerScope } = limits;
  const making: Making = {
    input,
    goal: {
      entries: short.includes('entries') ? paceOf(entriesPerScope, limits) : 0,
      bytes: short.includes('bytes')
        ? Math.max(paceOf(bodyBytesPerScope, limits), wanted.bytes)
        : 0,
    },
    freed: { entries: 0, bytes: 0 },
    deletable: [],
  };
  const unused = short.includes('entries') ? dropUnusedEntries(input, IDLE_MS) : 0;
  making.freed.entries += unused;
  const replaced = short.includes('bytes') ? presentGenerations(sql, PRUNE_BATCH) : [];
  release(making, replaced);
  let full = unused === PRUNE_BATCH || replaced.length === PRUNE_BATCH;
  let expired = 0;
  let oldest: Measured = { entries: 0, bytes: 0 };
  if (stillShort(making).length > 0) {
    full = completeEntries(sql) || full;
    const held = heldKinds(sql);
    expired = letGo(making, spentEntries(input, held));
    full ||= expired === LET_GO_BATCH;
    if (!full) oldest = letGoOfOldest(making, held);
  }
  // A batch that came back full has more behind it that nobody would miss. What went for its age
  // alone is paid for in minutes: as many as its part of the scope is of the time it turns over in.
  // One at the least, unless the batch held less than a minute's part of a scope this large.
  const batchFull = oldest.entries >= LET_GO_BATCH && stillShort(making).length > 0;
  const minutes = Math.max(
    batchFull ? 0 : 1,
    oldest.entries / paceOf(entriesPerScope, limits),
    oldest.bytes / paceOf(bodyBytesPerScope, limits),
  );
  holdRoomUntil(sql, now + (full ? SOON_MS : Math.max(SOON_MS, Math.ceil(minutes * MINUTE_MS))));
  queueBehindReaders(input, making.deletable);
  renoteDeletions(sql, now);
  return {
    ...planDeletions(input, false),
    made: {
      unusedEntries: unused,
      expiredEntries: expired,
      oldestEntries: oldest.entries,
      replacedGenerations: replaced.length,
      freedBytes: making.freed.bytes,
    },
  };
}
