/** What a statement is bound with: bytes as a view of them too, which `SqlStorageValue` leaves out. */
type SqlBinding = SqlStorageValue | Uint8Array;

/**
 * A Durable Object's SQLite database whose tables are made the first time something is written to
 * them, and made again after `deleteAll()` — which takes the tables with the rows — rather than in
 * the object's constructor. An object emptied at the end of its life (a run past its retention, a
 * hook token given back) then holds no storage at all until somebody writes to it again.
 *
 * A read does not make them (`rows`): an object with no tables reads as one whose tables are empty. A
 * read of a run nobody wrote, or of a token nobody holds, would otherwise leave an object behind for
 * good — tables, and no deadline to go at — for every id anybody cared to ask about.
 */
export class SchemaOnDemand {
  readonly #storage: DurableObjectStorage;
  readonly #statements: readonly string[];
  /** A table the statements make: whether it is there says whether they were run. */
  readonly #probe: string;
  /** Whether this instance has run the statements since it last lost the tables. */
  #ready = false;
  /** Whether the tables were found made, by an earlier instance of the object. */
  #found = false;

  constructor(
    storage: DurableObjectStorage,
    schema: { readonly statements: readonly string[]; readonly probe: string },
  ) {
    this.#storage = storage;
    this.#statements = schema.statements;
    this.#probe = schema.probe;
  }

  /** Run a statement, the tables made first when they are not there: what a write goes through. */
  exec<T extends Record<string, SqlStorageValue>>(
    query: string,
    ...bindings: SqlBinding[]
  ): SqlStorageCursor<T> {
    if (!this.#ready) {
      for (const statement of this.#statements) {
        this.#storage.sql.exec(statement);
      }
      this.#ready = true;
    }
    return this.#storage.sql.exec<T>(query, ...bindings);
  }

  /** What a read finds: no rows in an object that holds no tables, and none are made for it. */
  rows<T extends Record<string, SqlStorageValue>>(query: string, ...bindings: SqlBinding[]): T[] {
    return this.exists() ? this.exec<T>(query, ...bindings).toArray() : [];
  }

  /** Whether the object holds its tables, found out without making them. */
  exists(): boolean {
    if (!this.#ready && !this.#found) {
      this.#found =
        this.#storage.sql
          .exec('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?', 'table', this.#probe)
          .toArray().length > 0;
    }
    return this.#ready || this.#found;
  }

  /**
   * `work` in one transaction. One that fails takes back all it wrote, the tables it made as well, so
   * the next use looks for them again rather than taking them for made.
   */
  transaction<T>(work: () => T): T {
    try {
      return this.#storage.transactionSync(work);
    } catch (error) {
      this.forget();
      throw error;
    }
  }

  /** The bytes the object's database holds, its free pages with them. */
  bytes(): number {
    return this.#storage.sql.databaseSize;
  }

  /** After `deleteAll()`: the tables are gone, and are made again on the next write. */
  forget(): void {
    this.#ready = false;
    this.#found = false;
  }
}

/** What the tables of an object are read and written through. */
export type Sql = Pick<SchemaOnDemand, 'bytes' | 'exec' | 'exists' | 'rows'>;
