import type { Event } from '@workflow/world';

import { slotOf } from '../events.ts';
import { worldError } from '../failures.ts';
import type { Pagination } from '../protocol.ts';

/**
 * How much one page reads and answers, and how a caller's page is bounded.
 */

/**
 * The most a page carries. It is read into the object's memory and crosses an RPC to its caller, a
 * message of which holds at most 32 MiB (Workers RPC), so it is held to a quarter of that whatever
 * its count: an application's payloads can each be as large as an event may be, and a run's log
 * holds thousands. A page always holds one row, which nothing kept is past.
 */
export const PAGE_BYTES = 8_388_608;

/** A page unless the caller asks for another size, and the most it may ask for. */
const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 1000;

/**
 * An event's size as SQLite measures it without reading it: its text as the UTF-8 it is — `length`
 * would count its characters, a third or a quarter of that for a text that is not ASCII — and its
 * bytes.
 */
export const EVENT_SIZE = 'octet_length(json) + ifnull(length(blob), 0)';

export interface Page<T> {
  readonly data: T[];
  readonly cursor: string | null;
  readonly hasMore: boolean;
}

export function limitOf(pagination: Pagination | undefined, usual = DEFAULT_LIMIT): number {
  const limit = pagination?.limit ?? usual;
  return Math.max(1, Math.min(Math.trunc(limit), MAX_LIMIT));
}

/**
 * How many of the rows a page takes, read by their sizes first: at most `limit` of them, no more
 * than `budget` together, and always the first.
 */
export function pageLength(
  sized: readonly { readonly size: number }[],
  limit: number,
  budget: number = PAGE_BYTES,
): number {
  let taken = 0;
  let bytes = 0;
  for (const { size } of sized.slice(0, limit)) {
    if (taken > 0 && bytes + size > budget) {
      break;
    }
    bytes += size;
    taken += 1;
  }
  return taken;
}

/** The id of the last event a page holds, which the next goes on from. */
export function cursorOf(events: readonly Event[]): string | null {
  return events.at(-1)?.eventId ?? null;
}

/** The place in the log a cursor stands at; one this World did not give is refused. */
export function slotOfCursor(cursor: string | undefined): number | undefined {
  if (cursor === undefined) {
    return undefined;
  }
  const slot = slotOf(cursor);
  if (slot === undefined) {
    throw worldError(`"${cursor}" is not a cursor this World gave`, { status: 400 });
  }
  return slot;
}
