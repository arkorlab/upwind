import {
  ENTRY_SUFFIX_LENGTH,
  MAX_ENTRY_SUFFIXES,
  type StartAttemptResponse,
} from '@stayingupwind/host/cache';
import type { AttemptRequest } from '@stayingupwind/runtime/cache-host';

import { mayContain, readFilter } from '../entry-filter.ts';

// On a busy scope ask a little before the default five-second hold
// expires. Replacing a valid list with an unanswered request would put
// the next GET back on KV. Each list still expires from its own start.
const SURVEY_INTERVAL_MS = 4000;
// A cancelled waitUntil may never settle. Allow a replacement after its
// maximum lifetime, without retaining or waiting on another request's I/O.
const PENDING_LIMIT_MS = 30_000;

interface Survey {
  readonly observed: number;
  readonly known: Set<string>;
}

type Entries = Pick<ReadonlySet<string>, 'has'>;

function entriesOf(answer: Extract<StartAttemptResponse, { kind: 'leased' }>): Entries | undefined {
  const { packedEntrySuffixes: packed, entryFilter } = answer;
  if (entryFilter !== undefined) {
    if (packed !== undefined) return undefined;
    const filter = readFilter(entryFilter);
    return filter === undefined ? undefined : { has: (id: string) => mayContain(filter, id) };
  }
  if (
    packed === undefined ||
    packed.length % ENTRY_SUFFIX_LENGTH !== 0 ||
    packed.length >= MAX_ENTRY_SUFFIXES * ENTRY_SUFFIX_LENGTH
  )
    return undefined;
  const entries = new Set<string>();
  for (let offset = 0; offset < packed.length; offset += ENTRY_SUFFIX_LENGTH) {
    entries.add(packed.slice(offset, offset + ENTRY_SUFFIX_LENGTH));
  }
  return entries;
}

/**
 * A small scope can tell the Function about absent paths when it grants an
 * unrelated lease. Suffix collisions cost a lookup. No suffix can prove a hit.
 * The hold starts before the request, including time spent in transit. Consume
 * an absence once and include every local grant, even while the list is in flight.
 */
export class ScopePresence {
  #next = 0;
  #survey: (Survey & { readonly entries: Entries }) | undefined;
  #pending: Survey | undefined;

  // A grant or a consumed absence must be remembered by both lists
  // while one replaces the other. Neither can grow past the budget.
  #include(suffix: string): void {
    const held = this.#survey;
    const pending = this.#pending;
    if (held !== undefined && held.known.add(suffix).size >= MAX_ENTRY_SUFFIXES)
      this.#survey = undefined;
    if (pending !== undefined && pending.known.add(suffix).size >= MAX_ENTRY_SUFFIXES)
      this.#pending = undefined;
  }

  ask(request: AttemptRequest): Survey | undefined {
    if (
      request.entry.kind !== 'app-route' ||
      request.reason !== 'miss' ||
      request.replaces !== null
    )
      return undefined;
    const observed = performance.now();
    if (observed < this.#next) return undefined;
    if (this.#pending !== undefined && observed - this.#pending.observed < PENDING_LIMIT_MS)
      return undefined;
    this.#next = observed + SURVEY_INTERVAL_MS;
    this.#pending = { observed, known: new Set() };
    return this.#pending;
  }

  note(answer: StartAttemptResponse | undefined, requested: Survey | undefined): void {
    const suffix = answer?.entryId.slice(-ENTRY_SUFFIX_LENGTH);
    if (suffix !== undefined) this.#include(suffix);
    if (requested === undefined || requested !== this.#pending) return;
    this.#pending = undefined;
    if (suffix === undefined || answer?.kind !== 'leased') return;
    const entries = entriesOf(answer);
    // The set of local observations already contains this grant. The
    // authority's own index must independently account for it.
    if (entries?.has(suffix) === true) this.#survey = { ...requested, entries };
  }

  absent(entryId: string, holdMs: number): boolean {
    const current = this.#survey;
    if (current === undefined || performance.now() - current.observed >= holdMs) return false;
    const suffix = entryId.slice(-ENTRY_SUFFIX_LENGTH);
    // Remember a repeated lookup in the replacement list, too. A render
    // may have consumed this absence before the new survey started.
    const unseen = !current.known.has(suffix) && !current.entries.has(suffix);
    if (unseen || this.#pending !== undefined) this.#include(suffix);
    return unseen;
  }
}
