/**
 * The room an isolate of the gateway keeps for the bodies it reads whole for a write: a value to
 * store (`PUT /data`) and an artifact's upload (`PUT /attempts/:attemptId/artifacts/:sha256`). Each
 * may be as long as an artifact may be, 25 MiB by default, and is held until storage has it —
 * hashed first, since its key there is its digest, and an upload counted against its scope by the
 * authority. An isolate serves every deployment whose requests reach it: six such writes at once,
 * whoever made them, held more than its 128 MB, and its reset failed every request it was
 * answering. Other request bodies are bounded by the contract at a mebibyte or less —
 * a commit, a batch of small artifacts — and is read beside these as before, and so is a write
 * whose body is no longer (`UNCOUNTED_BODY_BYTES`).
 *
 * An unrecognized delivery record is also buffered, for its caller to judge. Those compatibility
 * reads share this room, held through sending or discarding their buffered response. Native
 * recognized records stream without this room. A non-byte adapter stream reserves it before its
 * first unbounded chunk and holds it through sending or discarding (`record-answer.ts`).
 *
 * The room is the isolate's (`IsolateRoom`): a write waits for it in its own request's time, asking
 * again every few milliseconds, and a write whose request the runtime cancels, its sender gone,
 * gives its place and its room up once its claim lapses rather than holding the room for good.
 */

import { type GiveBack, IsolateRoom } from '../isolate-room.ts';

const KIB = 1024;
const BODY_ROOM_MIB = 32;
/**
 * As much as one write alone holds of a body, near enough, and no more: the largest value's body,
 * some 33 MiB, is parsed whole into as much again twice over before its value is decoded, which
 * leaves the isolate no room for a second beside it. A write alone always has room, whatever its
 * body's length: its claim is the whole budget at the most.
 */
export const BODY_ROOM_BYTES = BODY_ROOM_MIB * KIB * KIB;
const UNCOUNTED_MIB = 1;
/**
 * A write whose body may hold no more than this takes no room, and is read as it comes: no more
 * than a commit's (`COMMIT_BODY_BYTES`, `routes/attempts.ts`), which is read without any already.
 * Most values and many artifacts are this small, and they go ahead of a large write that waits for
 * room rather than behind it.
 */
export const UNCOUNTED_BODY_BYTES = UNCOUNTED_MIB * KIB * KIB;
/** The module's room for buffered write bodies and compatibility record reads. */
const room = new IsolateRoom(BODY_ROOM_BYTES);
const LEAST_PACE_MIB = 4;
/**
 * The least that comes of a body in a second for it to keep its room while another write waits, and
 * for how many seconds in a row less may: one alone may be the isolate's own, busy with other work.
 * The largest body is whole within another's wait (`ROOM_WAIT_MS`, `body.ts`) at this pace, and one
 * whose sender has it in memory, as a Worker does, comes many times as fast.
 */
const LEAST_PACE_BYTES = LEAST_PACE_MIB * KIB * KIB;
const SLOW_SECONDS = 2;

/**
 * Whether a body read in room goes on being read, asked every second of it with how many bytes have
 * come (`BoundedReadOptions.goesOn`). A body holds the room of its whole length from before its first
 * byte, so that one that stops, or that comes a few bytes at a time, would keep others out for as long
 * as a slow body may take. While none waits it may take that long; while one does, it has to keep
 * coming, or it is given up and the room with it.
 */
export function keepsComing(): (byteLength: number) => boolean {
  let before = 0;
  let { askings } = room;
  let slow = 0;
  return (byteLength) => {
    const wanted = room.askings !== askings;
    slow = wanted && byteLength - before < LEAST_PACE_BYTES ? slow + 1 : 0;
    before = byteLength;
    askings = room.askings;
    return slow < SLOW_SECONDS;
  };
}

/**
 * Room for bytes a compatibility record must buffer: the same pool as large writes, without the
 * write-only small-body bypass. A free claim is synchronous; only pressure adds a wait. Its owner
 * gives it back after the buffered response is sent or discarded, not when reading it finishes.
 */
export function takeBodyRoom(
  bytes: number,
  waitMs: number,
): GiveBack | Promise<GiveBack | undefined> {
  return room.takeAtOnce(bytes) ?? room.takeWithin(bytes, waitMs);
}

/** A non-byte record stream must own room before its first unbounded chunk, without waiting. */
export function tryBodyRoom(bytes: number): GiveBack | undefined {
  return room.takeAtOnce(bytes);
}

/**
 * What `write` comes to, made once the isolate has room for the `bytes` its body may hold, and the
 * room given back as it ends, whatever it came to; what `refuse` makes, and nothing written, where
 * none came within `waitMs`. Room is taken at once where there is some and no write waits ahead;
 * otherwise the write waits in the order it asked. A body of `UNCOUNTED_BODY_BYTES` or less takes
 * none, and the write is made at once.
 */
export async function withBodyRoom<T>(
  bytes: number,
  waitMs: number,
  write: () => Promise<T>,
  refuse: () => T,
): Promise<T> {
  if (bytes <= UNCOUNTED_BODY_BYTES) {
    return write();
  }
  const giveBack = await room.takeWithin(bytes, waitMs);
  if (giveBack === undefined) {
    return refuse();
  }
  try {
    return await write();
  } finally {
    giveBack();
  }
}
