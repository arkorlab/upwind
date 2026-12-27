import { deleteMeta, readMeta, writeMeta } from './state.ts';

/**
 * What a full scope could not take, written down for the run that makes room for it (`room.ts`).
 *
 * The write that found the scope full is refused as it stands, and leaves this note in its own
 * transaction: letting go of an entry means withdrawing its record from KV and its bytes from
 * storage, which is no part of answering a lease or a commit. The object's alarm comes for the note
 * at once, or, where a run has just been, once that run's time is up (`holdRoomUntil`).
 */

const META_WANTED = 'room_wanted';
const META_NOT_BEFORE = 'room_not_before';
const META_DELETIONS_AT = 'room_deletions_at';

export interface WantedRoom {
  /** A place for an entry, in a scope that holds as many as it may. */
  readonly entries: boolean;
  /** The most bytes one write asked for that the scope had no room for; none where none did. */
  readonly bytes: number;
}

function readWanted(sql: SqlStorage): WantedRoom | undefined {
  const noted = readMeta(sql, META_WANTED);
  return noted === undefined ? undefined : (JSON.parse(noted) as WantedRoom);
}

/**
 * Note what a write found no room for. Written only where it asks for more than the note already
 * does, so that the writes a full scope refuses by the hundred come to one row between two runs.
 */
export function wantRoom(sql: SqlStorage, want: Partial<WantedRoom>): void {
  const noted = readWanted(sql);
  const wanted: WantedRoom = {
    entries: want.entries === true || noted?.entries === true,
    bytes: Math.max(want.bytes ?? 0, noted?.bytes ?? 0),
  };
  if (noted?.entries === wanted.entries && noted.bytes === wanted.bytes) return;
  writeMeta(sql, META_WANTED, JSON.stringify(wanted));
}

function heldUntil(sql: SqlStorage): number {
  return Number(readMeta(sql, META_NOT_BEFORE) ?? '0');
}

/** Take the note, for a run that answers it; none while the run before has its time still. */
export function takeWantedRoom(sql: SqlStorage, now: number): WantedRoom | undefined {
  const wanted = readWanted(sql);
  if (wanted === undefined || heldUntil(sql) > now) return undefined;
  deleteMeta(sql, META_WANTED);
  return wanted;
}

/** Nothing more is let go of before `at`, whatever is wanted meanwhile. */
export function holdRoomUntil(sql: SqlStorage, at: number): void {
  writeMeta(sql, META_NOT_BEFORE, String(at));
}

/** Storage has keys to delete from `at` on; a run noted before then takes what is due by then. */
export function noteDeletions(sql: SqlStorage, at: number): void {
  if (readMeta(sql, META_DELETIONS_AT) === undefined) {
    writeMeta(sql, META_DELETIONS_AT, String(at));
  }
}

/** After a run has taken the keys that are due: the next comes for all that wait, or none does. */
export function renoteDeletions(sql: SqlStorage, now: number): void {
  const { last } = sql
    .exec<{ last: number | null }>(
      `SELECT MAX(queued_at) AS last FROM pending_deletions WHERE queued_at > ?`,
      now,
    )
    .one();
  deleteMeta(sql, META_DELETIONS_AT);
  if (last !== null) noteDeletions(sql, last);
}

/** Storage deleted as many as one run asks it for: the rest that is due waits only until `at`. */
export function deleteMoreAt(sql: SqlStorage, at: number): void {
  writeMeta(sql, META_DELETIONS_AT, String(at));
}

/** When the next run is due: never while no write wants room and no key waits to be deleted. */
export function nextRoomAt(sql: SqlStorage, now: number): number | undefined {
  const deletions = readMeta(sql, META_DELETIONS_AT);
  const due = [
    ...(readMeta(sql, META_WANTED) === undefined ? [] : [heldUntil(sql)]),
    ...(deletions === undefined ? [] : [Number(deletions)]),
  ];
  return due.length === 0 ? undefined : Math.max(now, Math.min(...due));
}
