import type { Event, Hook, Step } from '@workflow/world';

import { shownEvent, slotOf } from '../events.ts';
import { hookNotFound, worldError } from '../failures.ts';
import type { ChunkQuery, EntityQuery, EventQuery, Pagination } from '../protocol.ts';
import { startHookId } from '../start-hook.ts';
import type { StreamChunk } from './chunk-rows.ts';
import { cursorOf, limitOf, MAX_LIMIT, type Page, slotOfCursor } from './pages.ts';
import type { Streams } from './streams.ts';
import type { PageQuery, RunTables } from './tables.ts';

/**
 * What a run's object answers reads with: its log, its steps, hooks and streams, a page at a time,
 * each as the SDK's World contract has `events.list`, `steps.list` and the rest answer.
 */

/** A page of a stream's chunks, unless the caller asks for another size. */
const CHUNK_PAGE = 100;

const NOT_FOUND = 404;
const BAD_REQUEST = 400;

export function eventOf(tables: RunTables, eventId: string, resolveData?: string): Event {
  const slot = slotOf(eventId);
  const event = slot === undefined ? undefined : tables.event(slot);
  if (event === undefined) {
    throw worldError(`Event "${eventId}" not found`, { status: NOT_FOUND });
  }
  return shownEvent(event, resolveData);
}

/**
 * A page of the log. One asked for without a size is as long as a page may be: a replay asks for
 * everything there is, and goes on from the cursor for the rest.
 */
export function eventsPage(tables: RunTables, query: EventQuery): Page<Event> {
  const { rows, more } = tables.events({
    order: query.pagination?.sortOrder ?? 'asc',
    limit: limitOf(query.pagination, MAX_LIMIT),
    after: slotOfCursor(query.pagination?.cursor),
    correlationId: query.correlationId,
  });
  return {
    data: rows.map((event) => shownEvent(event, query.resolveData)),
    cursor: cursorOf(rows),
    hasMore: more,
  };
}

export function stepOf(tables: RunTables, stepId: string, resolveData?: string): Step {
  const step = tables.step(stepId);
  if (step === undefined) {
    throw worldError(`Step "${stepId}" not found`, { status: NOT_FOUND });
  }
  return tables.whole(step, resolveData);
}

/** Steps and hooks go newest first unless asked the other way, and on from the last one's id. */
function pageQueryOf(pagination: Pagination | undefined): PageQuery {
  return {
    order: pagination?.sortOrder ?? 'desc',
    limit: limitOf(pagination),
    after: pagination?.cursor === '' ? undefined : pagination?.cursor,
  };
}

export function stepsPage(tables: RunTables, query: EntityQuery): Page<Step> {
  return tables.steps(pageQueryOf(query.pagination), query.resolveData);
}

export function hooksPage(tables: RunTables, query: EntityQuery): Page<Hook> {
  return tables.hooks(pageQueryOf(query.pagination), Date.now(), query.resolveData);
}

/** The hook a token is held for, as the token's object names it. */
export function hookByTokenOf(tables: RunTables, hookId: string, token: string): Hook {
  const now = Date.now();
  const held = tables.hookState(hookId, token, now) === 'held';
  const hook = held ? tables.hook(hookId, now) : undefined;
  if (hook === undefined) {
    throw hookNotFound(token);
  }
  return tables.whole(hook);
}

/** The hook the run was started with: the one that is found by its id alone, which is its run's. */
export function startHookOfRun(tables: RunTables, runId: string, resolveData?: string): Hook {
  const hookId = startHookId(runId);
  if (!tables.hadHook(hookId)) {
    throw worldError(
      'A hook is found by its token here, or among its run’s, and not by its id alone',
      { status: BAD_REQUEST },
    );
  }
  const hook = tables.hook(hookId, Date.now());
  if (hook === undefined) {
    throw hookNotFound(hookId);
  }
  return tables.whole(hook, resolveData);
}

export interface ChunkPage extends Page<StreamChunk> {
  readonly done: boolean;
}

/** The chunk a page of a stream goes on from: its index, as the cursor of the page before gives it. */
function indexOfCursor(cursor: string | undefined): number {
  if (cursor === undefined || cursor === '') {
    return 0;
  }
  const index = Number(cursor);
  if (!Number.isSafeInteger(index) || index < 0 || String(index) !== cursor) {
    throw worldError(`"${cursor}" is not a cursor this World gave`, { status: BAD_REQUEST });
  }
  return index;
}

export function chunksPage(streams: Streams, name: string, query: ChunkQuery): ChunkPage {
  const from = indexOfCursor(query.cursor);
  const { chunks, more } = streams.chunks(name, from, limitOf(query, CHUNK_PAGE));
  return {
    data: chunks,
    cursor: more ? String((chunks.at(-1)?.index ?? 0) + 1) : null,
    hasMore: more,
    done: streams.info(name).done,
  };
}
