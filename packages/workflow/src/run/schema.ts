import { SchemaOnDemand } from '../schema-on-demand.ts';

/**
 * One run's tables: one SQLite database per run, inside its Durable Object.
 *
 * The event log is the record (`events`), and the run, its steps, hooks and waits are what the log
 * folds to, kept beside it (`entities`) so that a read is a lookup rather than a replay. Every write
 * appends to the log and updates what it touched in one synchronous transaction — a Durable Object
 * runs one request's code at a time, and nothing awaits between the read a write decides on and the
 * write itself — so a reader never sees an entity the log does not account for.
 *
 * Every row written is paid for, and making a table counts as two of them, for each run there is. So
 * there are few tables, no index beside a table's own key, and one row for each thing kept: what a
 * step was given and what it answered are read off the events that carried them, which hold them
 * anyway, rather than written again beside the step (`Kept`, in `tables.ts`).
 */

const RUN_STATEMENTS: readonly string[] = [
  // The log. `slot` is the event's place in it, from 1 on with none left out, and the number its id
  // spells (`eventIdOf`). The event as the SDK's object, its bytes in `blob` (`codec.ts`).
  `CREATE TABLE IF NOT EXISTS events (
    slot INTEGER PRIMARY KEY,
    correlation_id TEXT,
    json TEXT NOT NULL,
    blob BLOB
  )`,
  // The run itself (`run`), its steps, hooks and waits (`step:<id>`, …), the resumes written under an
  // id (`resume:<id>`), the places its workflow has set attributes at (`attributes:<id>`), the
  // streams that have ended (`stream:<name>`), and, in an object that holds no run, what it is kept
  // for (`unmade`). `state` is a hook's (`tables.ts`), as `kept_until` is, for one that is to outlast
  // its run, and both are nothing for the rest.
  `CREATE TABLE IF NOT EXISTS entities (
    name TEXT PRIMARY KEY,
    state INTEGER,
    kept_until INTEGER,
    json TEXT NOT NULL
  ) WITHOUT ROWID`,
  // The run's queue (`queue.ts`): each message until it is taken, and one sent under an idempotency
  // key for a day after, emptied. `key` is that key, or the message's own id. `attempt` counts its
  // deliveries as the SDK does, and `misses` the ones that found no Function to make them to.
  `CREATE TABLE IF NOT EXISTS messages (
    key TEXT PRIMARY KEY,
    id TEXT NOT NULL,
    due_at INTEGER NOT NULL,
    attempt INTEGER NOT NULL,
    misses INTEGER NOT NULL,
    state INTEGER NOT NULL,
    json TEXT NOT NULL,
    blob BLOB
  ) WITHOUT ROWID`,
];

const STREAM_STATEMENTS: readonly string[] = [
  // The chunks of the run's streams, made only for a run that writes to one (`chunk-rows.ts`): `idx`
  // is the index of the last chunk in the row, `sizes` the length of each where it holds several, and
  // `part` the row's place among those of a chunk that does not fit in one.
  `CREATE TABLE IF NOT EXISTS stream_chunks (
    stream TEXT NOT NULL,
    idx INTEGER NOT NULL,
    part INTEGER NOT NULL,
    sizes TEXT,
    data BLOB NOT NULL,
    PRIMARY KEY (stream, idx, part)
  ) WITHOUT ROWID`,
];

/** The run's database, its tables made on the first write (`SchemaOnDemand`). */
export function runDatabase(storage: DurableObjectStorage): SchemaOnDemand {
  return new SchemaOnDemand(storage, { statements: RUN_STATEMENTS, probe: 'events' });
}

/** The same database, as its streams' chunks are read and written. */
export function streamDatabase(storage: DurableObjectStorage): SchemaOnDemand {
  return new SchemaOnDemand(storage, { statements: STREAM_STATEMENTS, probe: 'stream_chunks' });
}
