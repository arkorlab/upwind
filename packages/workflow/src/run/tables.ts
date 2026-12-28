import type { Event, Hook, Step, Wait, WorkflowRun } from '@workflow/world';

import { decode, encode } from '../codec.ts';
import { hasEnded, payloadOf, slotOf } from '../events.ts';
import { WITHOUT_RUN_RETENTION_MS } from '../limits.ts';
import type { Sql } from '../schema-on-demand.ts';
import { dateOf, msOf } from '../time.ts';
import { EVENT_SIZE, type Page, PAGE_BYTES, pageLength } from './pages.ts';
import { isFull } from './room.ts';

/**
 * The run's rows, read and written as the SDK's own objects (`schema.ts` for the tables, `codec.ts`
 * for how an object is kept in a row). Every method is synchronous: SQLite inside a Durable Object
 * answers in-process, and a write path that never awaits is one no other request can interleave
 * with.
 */

/**
 * An entity as its row keeps it: without its payloads, and with where each of them is — the field of
 * the entity's it is, and the place in the log of the event that carried it. A step's input is its
 * `step_created`'s, its output its `step_completed`'s: kept once, in the log, where a second copy
 * would double what a run holds and grow a step's row with every value it was given.
 */
export interface Kept<T> {
  readonly entity: T;
  readonly payloads: Readonly<Record<string, number>>;
}

export interface KeptRun extends Kept<WorkflowRun> {
  /** How many times the run's status has changed since it was made. */
  readonly changes: number;
  /** How many of those changes the project's list of runs has been told of (`books.ts`). */
  readonly told: number;
  /** When the object empties itself: set as the run ends. */
  readonly purgeAt?: number | undefined;
}

/**
 * Why no run is ever made of a start that asked for a hook (`writer.ts`): another run's holds the
 * token, or the start was cancelled.
 */
export type TurnedDown = 'cancelled' | { readonly heldBy: string };

/** What came of a start so far, in an object that holds no run. */
export interface UnmadeStart {
  /** The deployment its first turn was let onto, which a `run_started` may make the run on. */
  readonly startOn?: string | undefined;
  /** The token of the hook it asks for. */
  readonly token?: string | undefined;
  readonly turnedDown?: TurnedDown | undefined;
}

/** What an object that holds no run is kept for: which run's it would be, and until when. */
export interface Unmade extends UnmadeStart {
  readonly runId: string;
  readonly purgeAt: number;
}

/** A resume written under an id (`resumeId`): the event it made, and what it was given. */
export interface Resume {
  readonly slot: number;
  readonly hookId: string;
  readonly digest?: string | undefined;
}

/** The hook was not disposed of: the run holds it, and its token with it (`#held` for how long). */
const HELD = 0;
/** The hook is gone, and its token still to be given back. */
const OWED = 1;
/** The hook is gone and its token given back. Its row stays: a hook is never made twice. */
const GONE = 2;

/** What the names of a kind of entity begin with, each ending in `:`. */
const RUN = 'run';
const UNMADE = 'unmade';
const STEP = 'step:';
const HOOK = 'hook:';
const WAIT = 'wait:';
const RESUME = 'resume:';
const ATTRIBUTES = 'attributes:';
const STREAM = 'stream:';

/** What sorts after every name with this prefix, and before any other: `:` is followed by `;`. */
function past(prefix: string): string {
  return `${prefix.slice(0, -1)};`;
}

interface EntityRow extends Record<string, SqlStorageValue> {
  name: string;
  json: string;
}

/** Which rows of a kind a read takes: a condition of SQL's, and what its `?` stand for. */
interface Filter {
  readonly sql: string;
  readonly values: readonly SqlStorageValue[];
}

const EVERY: Filter = { sql: 'TRUE', values: [] };

interface EventRow extends Record<string, SqlStorageValue> {
  json: string;
  blob: ArrayBuffer | null;
}

/** A page of entities, or of events, as a call asked for it. */
export interface PageQuery {
  readonly order: 'asc' | 'desc';
  readonly limit: number;
  readonly after?: string | undefined;
}

/** An entity's fields, whichever entity it is. */
type Fields = Readonly<Record<string, unknown>>;

/** A step or a hook, and the id its page goes on from. */
interface Listed {
  readonly id: string;
  readonly kept: Kept<Fields>;
}

export class RunTables {
  readonly #sql: Sql;
  /** The run as its row holds it, once read; `none` for an object that holds no run. */
  #run: KeptRun | 'none' | undefined;

  constructor(sql: Sql) {
    this.#sql = sql;
  }

  #entity(name: string, only: Filter = EVERY): EntityRow | undefined {
    return this.#sql.rows<EntityRow>(
      `SELECT name, json FROM entities WHERE name = ? AND ${only.sql}`,
      name,
      ...only.values,
    )[0];
  }

  #put(name: string, value: unknown): void {
    this.#sql.exec(
      `INSERT INTO entities (name, json) VALUES (?, ?)
       ON CONFLICT (name) DO UPDATE SET json = excluded.json`,
      name,
      encode(value).json,
    );
  }

  /** What the event in that place carried that is an entity's `field`, and its row's bytes. */
  #payload(slot: number, field: string): { readonly value: unknown; readonly bytes: number } {
    const row = this.#eventRow(slot);
    if (row === undefined) {
      return { value: undefined, bytes: 0 };
    }
    return {
      value: payloadOf(decode(row.json, row.blob) as Event, field),
      bytes: row.json.length + (row.blob?.byteLength ?? 0),
    };
  }

  #eventRow(slot: number): EventRow | undefined {
    return this.#sql.rows<EventRow>('SELECT json, blob FROM events WHERE slot = ?', slot)[0];
  }

  /** `kept` with its payloads read back, and the bytes they came to. */
  #whole<T extends Fields>(
    kept: Kept<T>,
    resolveData: string | undefined,
  ): { readonly entity: T; readonly bytes: number } {
    const payloads: Record<string, unknown> = {};
    let bytes = 0;
    for (const [field, slot] of Object.entries(kept.payloads)) {
      // What an entity ended in is kept for a caller that asked for no payloads, as every World of
      // the SDK's keeps it.
      if (resolveData !== 'none' || field === 'error') {
        const payload = this.#payload(slot, field);
        payloads[field] = payload.value;
        bytes += payload.bytes;
      }
    }
    return { entity: { ...kept.entity, ...payloads }, bytes };
  }

  /**
   * The hooks the run holds at `now`: not one that was disposed of, and once the run is over, only
   * those that asked to be kept past it (`minRetention`), for as long as they did.
   */
  #held(now: number): Filter {
    return this.over()
      ? { sql: 'state = ? AND ifnull(kept_until, 0) > ?', values: [HELD, now] }
      : { sql: 'state = ?', values: [HELD] };
  }

  /** Steps or hooks in the order they were made, their payloads read until the page is full. */
  #page(prefix: string, query: PageQuery, only = EVERY): { rows: Listed[]; more: boolean } {
    const after = query.after === undefined ? undefined : `${prefix}${query.after}`;
    const [low, high] =
      query.order === 'asc' ? [after ?? prefix, past(prefix)] : [prefix, after ?? past(prefix)];
    const rows = this.#sql.rows<EntityRow>(
      `SELECT name, json FROM entities WHERE name > ? AND name < ? AND ${only.sql}
       ORDER BY name ${query.order === 'asc' ? 'ASC' : 'DESC'} LIMIT ?`,
      low,
      high,
      ...only.values,
      query.limit + 1,
    );
    return {
      rows: rows.slice(0, query.limit).map((row) => {
        return {
          id: row.name.slice(prefix.length),
          kept: decode(row.json, null) as Kept<Fields>,
        };
      }),
      more: rows.length > query.limit,
    };
  }

  #wholePage<T>(
    page: { readonly rows: readonly Listed[]; readonly more: boolean },
    resolveData: string | undefined,
  ): Page<T> {
    const data: T[] = [];
    let last: string | undefined;
    let bytes = 0;
    for (const { id, kept } of page.rows) {
      const whole = this.#whole(kept, resolveData);
      if (data.length > 0 && bytes + whole.bytes > PAGE_BYTES) {
        return { data, cursor: last ?? null, hasMore: true };
      }
      bytes += whole.bytes;
      last = id;
      data.push(whole.entity as T);
    }
    return { data, cursor: last ?? null, hasMore: page.more };
  }

  /** After a transaction that was taken back, or a purge: what was read is read again. */
  forget(): void {
    this.#run = undefined;
  }

  run(): KeptRun | undefined {
    if (this.#run === undefined) {
      const row = this.#entity(RUN);
      this.#run = row === undefined ? 'none' : (decode(row.json, null) as KeptRun);
    }
    return this.#run === 'none' ? undefined : this.#run;
  }

  putRun(run: KeptRun): void {
    this.#put(RUN, run);
    this.#run = run;
  }

  /** Whether the run's object holds as much as it may (`room.ts`). */
  full(): boolean {
    return isFull(this.#sql);
  }

  /** Whether the object holds a run that has ended. */
  over(): boolean {
    const run = this.run();
    return run !== undefined && hasEnded(run.entity);
  }

  /**
   * Whether the run's data was deleted, or none is kept from the start, as no run is ever made here:
   * what is still written of it is kept without any.
   */
  erased(): boolean {
    return this.run()?.entity.expiredAt !== undefined || this.turnedDown() !== undefined;
  }

  unmade(): Unmade | undefined {
    const row = this.#entity(UNMADE);
    return row === undefined ? undefined : (decode(row.json, null) as Unmade);
  }

  /** Keep the object though it holds no run, for `start`, or for a stream that came before one. */
  keepUnmade(runId: string, now: number, start: UnmadeStart): void {
    const purgeAt = now + WITHOUT_RUN_RETENTION_MS;
    this.#put(UNMADE, { runId, purgeAt, ...start } satisfies Unmade);
  }

  /** Why no run is ever made here; nothing where one is, or still may be. */
  turnedDown(): TurnedDown | undefined {
    return this.run() === undefined ? this.unmade()?.turnedDown : undefined;
  }

  /** An entity as the SDK reads one, its payloads read back from the log. */
  whole<T extends Fields>(kept: Kept<T>, resolveData?: string): T {
    return this.#whole(kept, resolveData).entity;
  }

  step(stepId: string): Kept<Step> | undefined {
    const row = this.#entity(`${STEP}${stepId}`);
    return row === undefined ? undefined : (decode(row.json, null) as Kept<Step>);
  }

  putStep(step: Kept<Step>): void {
    this.#put(`${STEP}${step.entity.stepId}`, step);
  }

  /** A page of the run's steps. Their ids sort as they were made, which the SDK numbers them by. */
  steps(query: PageQuery, resolveData?: string): Page<Step> {
    return this.#wholePage(this.#page(STEP, query), resolveData);
  }

  /** The hook of this id, where the run holds it. */
  hook(hookId: string, now: number): Kept<Hook> | undefined {
    const row = this.#entity(`${HOOK}${hookId}`, this.#held(now));
    return row === undefined ? undefined : (decode(row.json, null) as Kept<Hook>);
  }

  /** Whether a hook of this id was ever made: one that is gone is not made again. */
  hadHook(hookId: string): boolean {
    return this.#entity(`${HOOK}${hookId}`) !== undefined;
  }

  /**
   * Whether the hook holds `token`: `held`; `gone` for good — the hook holds another, was disposed
   * of, or was let go with the run, which takes no hook again once it is over; or its run is never
   * made — or `unknown`: no such hook here, which is what one still being written looks like as well.
   */
  hookState(hookId: string, token: string, now: number): 'held' | 'gone' | 'unknown' {
    if (!this.hadHook(hookId)) {
      return this.over() || this.turnedDown() !== undefined ? 'gone' : 'unknown';
    }
    return this.hook(hookId, now)?.entity.token === token ? 'held' : 'gone';
  }

  putHook(hook: Kept<Hook>): void {
    const { hookId, tokenRetentionUntil } = hook.entity;
    this.#sql.exec(
      'INSERT INTO entities (name, state, kept_until, json) VALUES (?, ?, ?, ?)',
      `${HOOK}${hookId}`,
      HELD,
      tokenRetentionUntil === undefined ? null : msOf(tokenRetentionUntil),
      encode(hook).json,
    );
  }

  /** Let a hook go for good, its token owed to the next that asks for it (`owedTokens`). */
  disposeHook(hookId: string): void {
    this.#sql.exec('UPDATE entities SET state = ? WHERE name = ?', OWED, `${HOOK}${hookId}`);
  }

  /** A page of the hooks the run holds. */
  hooks(query: PageQuery, now: number, resolveData?: string): Page<Hook> {
    return this.#wholePage(this.#page(HOOK, query, this.#held(now)), resolveData);
  }

  /**
   * Tokens of hooks the run no longer holds at `now` and has not given back, at most `limit`. Nothing
   * says so but the hooks' own rows, so that a run that ends with thousands of them writes none of
   * theirs as it does.
   */
  owedTokens(limit: number, now: number): { readonly hookId: string; readonly token: string }[] {
    const held = this.#held(now);
    return this.#sql
      .rows<EntityRow>(
        `SELECT name, json FROM entities WHERE name > ? AND name < ?
           AND state != ? AND NOT (${held.sql}) LIMIT ?`,
        HOOK,
        past(HOOK),
        GONE,
        ...held.values,
        limit,
      )
      .map((row) => {
        const { entity } = decode(row.json, null) as Kept<Hook>;
        return { hookId: entity.hookId, token: entity.token };
      });
  }

  /** A hook's token has been given back. */
  tokenGivenBack(hookId: string): void {
    this.#sql.exec('UPDATE entities SET state = ? WHERE name = ?', GONE, `${HOOK}${hookId}`);
  }

  /** A wait of the run's: gone once the run is over. */
  wait(waitId: string): Wait | undefined {
    const row = this.over() ? undefined : this.#entity(`${WAIT}${waitId}`);
    return row === undefined ? undefined : (decode(row.json, null) as Wait);
  }

  putWait(waitId: string, wait: Wait): void {
    this.#put(`${WAIT}${waitId}`, wait);
  }

  resume(resumeId: string): Resume | undefined {
    const row = this.#entity(`${RESUME}${resumeId}`);
    return row === undefined ? undefined : (decode(row.json, null) as Resume);
  }

  putResume(resumeId: string, resume: Resume): void {
    this.#put(`${RESUME}${resumeId}`, resume);
  }

  /** Whether the workflow has written the attributes it does at this place in its code. */
  attributesWritten(correlationId: string): boolean {
    return this.#entity(`${ATTRIBUTES}${correlationId}`) !== undefined;
  }

  putAttributesWritten(correlationId: string): void {
    this.#put(`${ATTRIBUTES}${correlationId}`, {});
  }

  /** Whether the stream was closed, or ended with its run's data: it takes nothing more. */
  streamEnded(name: string): boolean {
    return this.#entity(`${STREAM}${name}`) !== undefined;
  }

  endStream(name: string): void {
    if (!this.streamEnded(name)) {
      this.#put(`${STREAM}${name}`, {});
    }
  }

  endedStreams(): string[] {
    return this.#sql
      .rows<{ name: string }>(
        'SELECT name FROM entities WHERE name > ? AND name < ?',
        STREAM,
        past(STREAM),
      )
      .map(({ name }) => name.slice(STREAM.length));
  }

  /** The place of the newest event; 0 for a log with none. */
  lastSlot(): number {
    return (
      this.#sql.rows<{ slot: number | null }>('SELECT max(slot) AS slot FROM events')[0]?.slot ?? 0
    );
  }

  appendEvent(event: Event): void {
    const { json, blob } = encode(event);
    this.#sql.exec(
      'INSERT INTO events (slot, correlation_id, json, blob) VALUES (?, ?, ?, ?)',
      slotOf(event.eventId) ?? null,
      event.correlationId ?? null,
      json,
      blob,
    );
  }

  event(slot: number): Event | undefined {
    const row = this.#eventRow(slot);
    return row === undefined ? undefined : (decode(row.json, row.blob) as Event);
  }

  /**
   * A page of events in log order, past `after` (exclusive) going up or below it going down, and only
   * those about one step, hook or wait when one is named: read by their sizes first (`pageLength`),
   * and then the events the page takes, by the places they span.
   */
  events(query: {
    readonly order: 'asc' | 'desc';
    readonly limit: number;
    readonly after?: number | undefined;
    readonly correlationId?: string | undefined;
  }): { readonly rows: Event[]; readonly more: boolean } {
    const direction = query.order === 'asc' ? 'ASC' : 'DESC';
    const about = query.correlationId === undefined ? '' : 'AND correlation_id = ?';
    const subject = query.correlationId === undefined ? [] : [query.correlationId];
    const sized = this.#sql.rows<{ slot: number; size: number }>(
      `SELECT slot, ${EVENT_SIZE} AS size FROM events
       WHERE slot ${query.order === 'asc' ? '>' : '<'} ? ${about} ORDER BY slot ${direction} LIMIT ?`,
      query.after ?? (query.order === 'asc' ? 0 : Number.MAX_SAFE_INTEGER),
      ...subject,
      query.limit + 1,
    );
    const taken = pageLength(sized, query.limit);
    const ends = [sized[0]?.slot ?? 0, sized[taken - 1]?.slot ?? 0];
    const rows = this.#sql.rows<EventRow>(
      `SELECT json, blob FROM events WHERE slot BETWEEN ? AND ? ${about} ORDER BY slot ${direction}`,
      Math.min(...ends),
      Math.max(...ends),
      ...subject,
    );
    return {
      rows: rows.map((row) => decode(row.json, row.blob) as Event),
      more: sized.length > taken,
    };
  }

  /**
   * Delete what the run's events carried, and leave the log and the entities as they are: the run
   * reads as one whose data expired (`expiredAt`), as it did from the first time on. Every payload of
   * a run is bytes, which the SDK serializes each of an application's values into first, and all of an
   * event's bytes are its blob. What a hook was resumed with goes by its digest too, which a short
   * payload could be guessed by.
   */
  erase(now: number): void {
    const run = this.run();
    if (run !== undefined && run.entity.expiredAt === undefined) {
      this.putRun({ ...run, entity: { ...run.entity, expiredAt: dateOf(now) } });
    }
    this.#sql.exec('UPDATE events SET blob = NULL WHERE blob IS NOT NULL');
    this.#sql.exec(
      `UPDATE entities SET json = json_remove(json, '$.digest')
       WHERE name > ? AND name < ? AND json_type(json, '$.digest') IS NOT NULL`,
      RESUME,
      past(RESUME),
    );
  }
}
