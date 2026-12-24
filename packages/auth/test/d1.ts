import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { setImmediate } from 'node:timers/promises';

import { RESOURCES_API_VERSION, RESOURCES_SYMBOL_KEY } from '@stayingupwind/core/paas';

const PUBLISHED = Symbol.for(RESOURCES_SYMBOL_KEY);

/** A statement of the database below, which only runs when it is asked for its rows. */
class Statement {
  readonly #database: MemoryD1;
  readonly #sql: string;
  readonly #values: readonly SQLInputValue[];

  constructor(database: MemoryD1, sql: string, values: readonly SQLInputValue[] = []) {
    this.#database = database;
    this.#sql = sql;
    this.#values = values;
  }

  bind(...values: SQLInputValue[]): Statement {
    return new Statement(this.#database, this.#sql, values);
  }

  async all(): Promise<unknown> {
    await setImmediate();
    return this.#database.answer(this.#sql, this.#values);
  }

  /** Read off a private field, which a statement that is not this one's own has not got. */
  now(): unknown {
    return this.#database.answer(this.#sql, this.#values);
  }
}

/**
 * A D1 database as an application is handed one, over SQLite in memory: a statement answers later
 * than it is asked, and a batch takes statements of the database's own alone.
 */
export class MemoryD1 {
  #sqlite = new DatabaseSync(':memory:');
  /** Refuse whatever is asked while this is set, as storage that is not up yet does. */
  down = false;

  /** Start over, with nothing in it. */
  clear(): void {
    this.#sqlite = new DatabaseSync(':memory:');
    this.down = false;
  }

  prepare(sql: string): Statement {
    return new Statement(this, sql);
  }

  async batch(statements: readonly Statement[]): Promise<unknown> {
    await setImmediate();
    return statements.map((statement) => Statement.prototype.now.call(statement));
  }

  async exec(sql: string): Promise<void> {
    await setImmediate();
    this.#sqlite.exec(sql);
  }

  answer(sql: string, values: readonly SQLInputValue[]): unknown {
    if (this.down) {
      throw new Error('the storage is not up yet');
    }
    const results = this.#sqlite.prepare(sql).all(...values);
    const meta = this.#sqlite
      .prepare('select changes() as changes, last_insert_rowid() as last_row_id')
      .get();
    return { meta, results, success: true };
  }

  /** The names of the tables it holds. */
  tables(): readonly unknown[] {
    return this.#sqlite
      .prepare("select name from sqlite_master where type = 'table' order by name")
      .all()
      .map((row) => row['name']);
  }
}

/**
 * Have this run publish `database` as its one D1, and answer what takes it back. The SDK keeps the
 * first one it finds, so a file of tests publishes one and clears it.
 */
export function publish(database: MemoryD1): () => void {
  const before = Object.getOwnPropertyDescriptor(globalThis, PUBLISHED);
  Object.defineProperty(globalThis, PUBLISHED, {
    configurable: true,
    value: {
      version: RESOURCES_API_VERSION,
      resources: { DB: { type: 'd1', binding: database } },
    },
  });
  return () => {
    if (before === undefined) {
      Reflect.deleteProperty(globalThis, PUBLISHED);
    } else {
      Object.defineProperty(globalThis, PUBLISHED, before);
    }
  };
}
