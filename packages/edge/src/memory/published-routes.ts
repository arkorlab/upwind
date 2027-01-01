import { TtlCache } from '@stayingupwind/core/util';

// As long as a copy of an older record can outlive the write (memory/invalidations.ts).
const KEPT_MS = 3_600_000;
const MAX_SCOPES = 1024;
const MAX_ENTRIES_PER_SCOPE = 1024;
const KIB = 1024;
const MAX_KIB = 512;
const MAX_BYTES = MAX_KIB * KIB;
const SCOPE_BYTES = 128;
// A fixed-width entry id, its revision and their place in the map.
const ENTRY_BYTES = 128;

interface Published {
  readonly entries: ReadonlyMap<string, number>;
  /** An oversized response can drop held copies but has no revision to apply to future reads. */
  readonly unbounded: boolean;
  readonly until: number;
}

/**
 * A manual GET publication replaces precisely one entry. Adding its path to the scope's
 * invalidations could fold unrelated tags into an all-tags floor on the 65th publication.
 * Keep these hints separately. Under pressure the oldest entries go back to the usual
 * record refresh, without expiring other routes or evicting real invalidations.
 */
export class PublishedRoutes {
  readonly #now: () => number;
  #scopes: TtlCache<string, Published> | undefined;

  constructor(now: () => number) {
    this.#now = now;
  }

  #keep(scopeId: string, added: Published): void {
    this.#scopes ??= new TtlCache(KEPT_MS, MAX_SCOPES, this.#now, {
      maxBytes: MAX_BYTES,
      sizeOf: ({ entries }, key) => SCOPE_BYTES + key.length * 2 + entries.size * ENTRY_BYTES,
    });
    const before = this.#scopes.get(scopeId);
    const entries = new Map(before?.entries);
    for (const [entryId, revision] of added.entries) {
      if ((entries.get(entryId) ?? -1) >= revision) continue;
      entries.delete(entryId);
      entries.set(entryId, revision);
      if (entries.size > MAX_ENTRIES_PER_SCOPE) {
        const oldest = entries.keys().next();
        if (oldest.done !== true) entries.delete(oldest.value);
      }
    }
    const until = Math.max(added.until, before?.until ?? 0);
    const unbounded = added.unbounded || before?.unbounded === true;
    this.#scopes.set(scopeId, { entries, unbounded, until }, until - this.#now());
  }

  revisionOf(scopeId: string, entryId: string): number | undefined {
    return this.#scopes?.get(scopeId)?.entries.get(entryId);
  }

  take(scopeId: string, entries: ReadonlyMap<string, number> | undefined): void {
    this.#keep(scopeId, {
      entries: entries ?? new Map(),
      unbounded: entries === undefined,
      until: this.#now() + KEPT_MS,
    });
  }

  /** A cold manifest can identify the scope after the response has gone out. */
  move(from: string, to: string): Published | undefined {
    if (from === to || this.#scopes === undefined) return undefined;
    const source = this.#scopes.get(from);
    if (source === undefined) return undefined;
    this.#scopes.delete(from);
    this.#keep(to, source);
    return source;
  }
}
