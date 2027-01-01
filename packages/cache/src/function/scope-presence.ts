import {
  ENTRY_SUFFIX_LENGTH,
  MAX_ENTRY_SUFFIXES,
  type StartAttemptResponse,
} from '@stayingupwind/host/cache';
import type { AttemptRequest } from '@stayingupwind/runtime/cache-host';

const SURVEY_INTERVAL_MS = 5000;

interface Survey {
  readonly observed: number;
  readonly known: Set<string>;
  complete: boolean;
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

  ask(request: AttemptRequest): Survey | undefined {
    if (
      request.entry.kind !== 'app-route' ||
      request.reason !== 'miss' ||
      request.replaces !== null
    )
      return undefined;
    const observed = performance.now();
    if (observed < this.#next) return undefined;
    this.#next = observed + SURVEY_INTERVAL_MS;
    this.#survey = { observed, known: new Set(), complete: false };
    return this.#survey;
  }

  note(answer: StartAttemptResponse, requested: Survey | undefined): void {
    const current = this.#survey;
    if (current === undefined) return;
    const suffix = answer.entryId.slice(-ENTRY_SUFFIX_LENGTH);
    current.known.add(suffix);
    if (
      current === requested &&
      answer.kind === 'leased' &&
      answer.entrySuffixes?.includes(suffix) === true
    ) {
      for (const id of answer.entrySuffixes) current.known.add(id);
      current.complete = true;
    }
    if (current.known.size >= MAX_ENTRY_SUFFIXES) this.#survey = undefined;
  }

  absent(entryId: string, holdMs: number): boolean {
    const current = this.#survey;
    if (current?.complete !== true || performance.now() - current.observed >= holdMs) return false;
    const suffix = entryId.slice(-ENTRY_SUFFIX_LENGTH);
    if (current.known.has(suffix)) return false;
    current.known.add(suffix);
    if (current.known.size >= MAX_ENTRY_SUFFIXES) this.#survey = undefined;
    return true;
  }
}
