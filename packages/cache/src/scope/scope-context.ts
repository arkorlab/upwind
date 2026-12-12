import type { ScopeHistory } from './history.ts';
import { initializeScope, scopeName } from './mutations.ts';
import {
  confirmRecordCopy,
  currentPublishedRevision,
  type RecordCopyOwner,
  type RecordCopyPurger,
} from './record-copy-purges.ts';
import { readScope } from './state.ts';

/** Table presence and the immutable build identity travel together for this object instance. */
export class ScopeContext {
  readonly #ctx: DurableObjectState;
  #buildId: string | undefined;
  #packSchemaVersion: 1 | 2 = 1;
  #repairNamespace: string | undefined;
  readonly recordCopyPurger: RecordCopyPurger | undefined;
  tables: boolean;

  constructor(ctx: DurableObjectState, history: ScopeHistory, recordCopyPurger?: RecordCopyPurger) {
    this.#ctx = ctx;
    this.recordCopyPurger = recordCopyPurger;
    this.tables = initializeScope(ctx.storage.sql, Date.now(), history);
    this.#hydrateBuildId();
  }

  #hydrateBuildId(): void {
    if (!this.tables || this.#buildId !== undefined) return;
    const scope = readScope(this.#ctx.storage.sql);
    if (scope?.scope_id === this.scopeId) {
      this.#buildId = scope.build_id;
      this.#packSchemaVersion = scope.pack_schema_version === 2 ? 2 : 1;
      this.#repairNamespace =
        typeof scope.repair_namespace === 'string' ? scope.repair_namespace : undefined;
    }
  }

  get scopeId(): string {
    return scopeName(this.#ctx);
  }

  get buildId(): string | undefined {
    return this.#buildId;
  }

  get packSchemaVersion(): 1 | 2 {
    return this.#packSchemaVersion;
  }

  get repairNamespace(): string | undefined {
    return this.#repairNamespace;
  }

  /** The immutable identity already hydrated by the existing scope-row read. */
  get identity(): {
    readonly scopeId: string;
    readonly buildId: string | undefined;
    readonly packSchemaVersion: 1 | 2;
    readonly repairNamespace: string | undefined;
  } {
    return {
      scopeId: this.scopeId,
      buildId: this.buildId,
      packSchemaVersion: this.packSchemaVersion,
      repairNamespace: this.repairNamespace,
    };
  }

  currentPublishedRevision(entryId: string, owner: RecordCopyOwner): number | undefined {
    if (!this.tables || this.recordCopyPurger === undefined) return undefined;
    return currentPublishedRevision(this.#ctx.storage.sql, entryId, owner, Date.now());
  }

  confirmRecordCopy(entryId: string, revision: number, owner?: RecordCopyOwner): boolean {
    if (this.recordCopyPurger === undefined) throw new Error('record copy purging unavailable');
    return (
      this.tables &&
      confirmRecordCopy(this.#ctx.storage.sql, entryId, revision, { now: Date.now(), owner })
    );
  }

  /** A first seed persisted its scope row before any settle can project its generations. */
  committed(tables: boolean): void {
    this.tables = tables;
    this.#hydrateBuildId();
  }

  /** Only successful storage erasure gives up the immutable identity. */
  erased(): void {
    this.#buildId = undefined;
    this.#packSchemaVersion = 1;
    this.#repairNamespace = undefined;
  }
}
