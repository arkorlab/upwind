import { decode, type Encoded } from '../codec.ts';
import type { Sql } from '../schema-on-demand.ts';
import { DAY_MS, MINUTE_MS } from '../time.ts';
import { requireRoom } from './room.ts';

/**
 * A run's queue: the messages the SDK sent for it (`Queue.queue`), each kept until the deployment's
 * workflow Function has taken it.
 *
 * A message is delivered at least once, under one id however often. What the SDK rests on besides is
 * that the count of its deliveries never says one where there were two: a first delivery replays
 * without reading the run's log, and a step that may not be tried twice is run on one alone. So a
 * delivery is counted as it begins, in the same write that marks the message out, and leaves the
 * object only once that write is kept: one that died with the object it was made from comes back as
 * the next.
 *
 * The SDK also gives a message up whose count is past 48, for one that fails again and again. A
 * message its handler wants again, which is how it waits to retry a step, has not failed: it is
 * counted from two anew (`wanted`), as it is by the SDK's own hosted World, which queues another in
 * its place. A step may be retried a hundred times.
 *
 * The messages not taken yet are held in memory as well, all but what they carry, so that finding
 * what is due reads no rows. The rows are what counts: `forget` has them read again.
 */

/** Waiting to fall due, or for room beside the ones out. */
const WAITING = 0;
/** A delivery of it has begun, and nothing has come of it yet. */
const OUT = 1;
/** Taken. Kept, emptied, where it was sent under an idempotency key, for a repeat to be known by. */
const TAKEN = 2;

/** How long the key of a message that was taken keeps a repeat of it from being queued again. */
const KEY_KEPT_MS = DAY_MS;

/** The most messages out at once. */
const MAX_OUT = 32;
/**
 * The most the messages out at once carry together, as their rows keep it: each is held in the
 * object's memory while it is out, which has 128 MB in all. Two of the largest a message may be; more
 * of smaller ones, up to the count.
 */
const MAX_BYTES_OUT = 16_777_216;

/**
 * How long a message found out by an object that did not send it is left alone. The object that did
 * is gone, and the Function it was calling with it, but not at once: a Worker whose caller went away
 * may go on for half a minute (`waitUntil`), and a step run in it with it.
 */
const LOST_AFTER_MS = MINUTE_MS;
/**
 * How often the object is woken while a message is out: what brings back a message whose delivery
 * died with the object, which nothing else would come for.
 */
const HEARTBEAT_MS = MINUTE_MS;

/** What a queued message holds, as `queuedPayload` keeps it. */
export interface QueuedPayload {
  readonly queueName: string;
  readonly message: unknown;
  readonly deploymentId: string;
}

/** A delivery that has begun: which it is of its message's, and what it carries. */
export interface Delivery extends QueuedPayload {
  readonly key: string;
  readonly messageId: string;
  readonly attempt: number;
  /** How many before it found no Function to see them. */
  readonly misses: number;
}

/** A message not taken yet, all but what it carries. */
interface Open {
  readonly id: string;
  readonly dueAt: number;
  readonly attempt: number;
  readonly misses: number;
  readonly bytes: number;
}

interface OpenRow extends Record<string, SqlStorageValue> {
  key: string;
  id: string;
  due_at: number;
  attempt: number;
  misses: number;
  state: number;
  bytes: number;
}

/** What a message's row is known by: its idempotency key, or its own id where it has none. */
const KEYED = 'key:';
const UNKEYED = 'id:';

export class RunQueue {
  readonly #sql: Sql;
  #open: Map<string, Open> | undefined;
  /** The deliveries this instance of the object began and has heard nothing of, and their bytes. */
  readonly #out = new Map<string, number>();

  constructor(sql: Sql) {
    this.#sql = sql;
  }

  #messages(now: number): Map<string, Open> {
    this.#open ??= new Map(
      this.#sql
        .rows<OpenRow>(
          `SELECT key, id, due_at, attempt, misses, state,
             octet_length(json) + ifnull(length(blob), 0) AS bytes
           FROM messages WHERE state != ? ORDER BY due_at`,
          TAKEN,
        )
        .map((row) => {
          const { attempt, bytes, id, key, misses } = row;
          const lost = row.state === OUT && !this.#out.has(key);
          const dueAt = lost ? this.#lost(key, now) : row.due_at;
          return [key, { id, dueAt, attempt, misses, bytes }] as const;
        }),
    );
    return this.#open;
  }

  /**
   * Have a message wait that another instance of the object sent, and say until when. That is
   * written down: Cloudflare lets an object go which nothing calls for ten seconds, and the instance
   * its alarm wakes would take the message for lost only then, and put it off anew, every time.
   */
  #lost(key: string, now: number): number {
    const dueAt = now + LOST_AFTER_MS;
    this.#sql.exec('UPDATE messages SET state = ?, due_at = ? WHERE key = ?', WAITING, dueAt, key);
    return dueAt;
  }

  /** The waiting message that is due first. */
  #first(now: number): { readonly key: string; readonly message: Open } | undefined {
    let first: { readonly key: string; readonly message: Open } | undefined;
    for (const [key, message] of this.#messages(now)) {
      if (!this.#out.has(key) && (first === undefined || message.dueAt < first.message.dueAt)) {
        first = { key, message };
      }
    }
    return first;
  }

  /** Whether a message may go out beside the ones out: the first always may, whatever it carries. */
  #fits(message: Open): boolean {
    let bytes = message.bytes;
    for (const each of this.#out.values()) {
      bytes += each;
    }
    return this.#out.size === 0 || (this.#out.size < MAX_OUT && bytes <= MAX_BYTES_OUT);
  }

  /** Have a message that was out wait for another delivery, as `change` leaves it. */
  #putBack(key: string, now: number, change: (message: Open) => Partial<Open>): void {
    this.#out.delete(key);
    const messages = this.#messages(now);
    const message = messages.get(key);
    if (message !== undefined) {
      const waiting = { ...message, ...change(message) };
      messages.set(key, waiting);
      this.#sql.exec(
        'UPDATE messages SET state = ?, due_at = ?, attempt = ?, misses = ? WHERE key = ?',
        WAITING,
        waiting.dueAt,
        waiting.attempt,
        waiting.misses,
        key,
      );
    }
  }

  /** The message queued under this key already, or taken within the day. */
  existing(idempotencyKey: string | undefined, now: number): string | undefined {
    if (idempotencyKey === undefined) {
      return undefined;
    }
    return this.#sql.rows<{ id: string }>(
      'SELECT id FROM messages WHERE key = ? AND (state != ? OR due_at > ?)',
      `${KEYED}${idempotencyKey}`,
      TAKEN,
      now,
    )[0]?.id;
  }

  /** Queue a message, and answer its id. One queued under the same key goes for it (`existing`). */
  add(message: {
    readonly payload: Encoded;
    readonly bytes: number;
    readonly dueAt: number;
    readonly idempotencyKey: string | undefined;
    readonly now: number;
  }): string {
    requireRoom(this.#sql);
    const messages = this.#messages(message.now);
    const id = `msg_${crypto.randomUUID()}`;
    const key =
      message.idempotencyKey === undefined
        ? `${UNKEYED}${id}`
        : `${KEYED}${message.idempotencyKey}`;
    this.#sql.exec(
      `INSERT INTO messages (key, id, due_at, attempt, misses, state, json, blob)
       VALUES (?, ?, ?, 0, 0, ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET id = excluded.id, due_at = excluded.due_at,
         attempt = excluded.attempt, misses = excluded.misses, state = excluded.state,
         json = excluded.json, blob = excluded.blob`,
      key,
      id,
      message.dueAt,
      WAITING,
      message.payload.json,
      message.payload.blob,
    );
    messages.set(key, { id, dueAt: message.dueAt, attempt: 0, misses: 0, bytes: message.bytes });
    return id;
  }

  /** Whether a message of the run's is waiting or out: a turn of it that something will make. */
  hasOpen(now: number): boolean {
    return this.#messages(now).size > 0;
  }

  /** Whether a delivery this instance began is still under way. */
  hasOut(): boolean {
    return this.#out.size > 0;
  }

  /** Begin the delivery that is due, if there is one and room for it. */
  begin(now: number): Delivery | undefined {
    const first = this.#first(now);
    if (first === undefined || first.message.dueAt > now || !this.#fits(first.message)) {
      return undefined;
    }
    const { key, message } = first;
    const row = this.#sql.rows<{ json: string; blob: ArrayBuffer | null }>(
      'SELECT json, blob FROM messages WHERE key = ?',
      key,
    )[0];
    if (row === undefined) {
      this.#messages(now).delete(key);
      return undefined;
    }
    const attempt = message.attempt + 1;
    this.#sql.exec('UPDATE messages SET state = ?, attempt = ? WHERE key = ?', OUT, attempt, key);
    this.#messages(now).set(key, { ...message, attempt });
    this.#out.set(key, message.bytes);
    const payload = decode(row.json, row.blob) as QueuedPayload;
    return { ...payload, key, messageId: message.id, attempt, misses: message.misses };
  }

  /** The message was taken: it goes, and its key stays for a day where it was sent under one. */
  taken(key: string, now: number): void {
    this.#out.delete(key);
    this.#messages(now).delete(key);
    if (key.startsWith(KEYED)) {
      this.#sql.exec(
        "UPDATE messages SET state = ?, due_at = ?, json = '', blob = NULL WHERE key = ?",
        TAKEN,
        now + KEY_KEPT_MS,
        key,
      );
    } else {
      this.#sql.exec('DELETE FROM messages WHERE key = ?', key);
    }
  }

  /** The message is to be delivered again at `dueAt`: its delivery failed. */
  again(key: string, dueAt: number, now: number): void {
    this.#putBack(key, now, () => ({ dueAt, misses: 0 }));
  }

  /** The same, for one its handler took and wants again: what comes next is no retry. */
  wanted(key: string, dueAt: number, now: number): void {
    this.#putBack(key, now, () => ({ dueAt, attempt: 1, misses: 0 }));
  }

  /** The same, for a delivery that no Function was there to see: it is not one the SDK counts. */
  missed(key: string, dueAt: number, now: number): void {
    this.#putBack(key, now, ({ attempt, misses }) => {
      return {
        dueAt,
        attempt: Math.max(0, attempt - 1),
        misses: misses + 1,
      };
    });
  }

  /**
   * Let the messages go as the run ends: the SDK's handler does nothing on one for a run that has
   * ended. One that is out is still waited for, and what it carries is not kept until it is back.
   */
  drop(now: number): void {
    const messages = this.#messages(now);
    for (const key of messages.keys()) {
      this.#sql.exec('DELETE FROM messages WHERE key = ?', key);
    }
    messages.clear();
  }

  /**
   * When the object is to be woken for the queue: as the first message falls due, unless there is no
   * room for it, which the end of one that is out makes; and every so often while any is out.
   */
  wakeAt(now: number): number | undefined {
    const first = this.#first(now)?.message;
    const due = first !== undefined && this.#fits(first) ? first.dueAt : undefined;
    const beat = this.#out.size > 0 ? now + HEARTBEAT_MS : undefined;
    return due === undefined || beat === undefined ? (due ?? beat) : Math.min(due, beat);
  }

  /** After a transaction that was taken back, or a purge: the messages are read from their rows. */
  forget(): void {
    this.#open = undefined;
  }
}
