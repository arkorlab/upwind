import {
  ENTRY_SUFFIX_LENGTH,
  MAX_ENTRY_SUFFIXES,
  type StartAttemptResponse,
} from '@stayingupwind/host/cache';
import type { AttemptRequest } from '@stayingupwind/runtime/cache-host';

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

/**
 * A small scope can tell the Function about absent paths when it grants an
 * unrelated lease. Suffix collisions cost a lookup. No suffix can prove a hit.
 * The hold starts before the request, including time spent in transit. Consume
 * an absence once and include every local grant, even while the list is in flight.
 */
export class ScopePresence {
  #next = 0;
  #survey: Survey | undefined;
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
    const packed = answer.packedEntrySuffixes;
    if (packed === undefined || packed.length % ENTRY_SUFFIX_LENGTH !== 0) return;
    // Only an aligned suffix can vouch for this list. The local set
    // already includes the grant, even if the server omitted it.
    let granted = false;
    for (let offset = 0; offset < packed.length; offset += ENTRY_SUFFIX_LENGTH) {
      const id = packed.slice(offset, offset + ENTRY_SUFFIX_LENGTH);
      if (id === suffix) granted = true;
      if (requested.known.add(id).size >= MAX_ENTRY_SUFFIXES) return;
    }
    if (granted) this.#survey = requested;
  }

  absent(entryId: string, holdMs: number): boolean {
    const current = this.#survey;
    if (current === undefined || performance.now() - current.observed >= holdMs) return false;
    const suffix = entryId.slice(-ENTRY_SUFFIX_LENGTH);
    // Remember a repeated lookup in the replacement list, too. A render
    // may have consumed this absence before the new survey started.
    const unseen = !current.known.has(suffix);
    this.#include(suffix);
    return unseen;
  }
}
