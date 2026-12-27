import type { AnyEventRequest, Event, Hook, Step, Wait, WorkflowRun } from '@workflow/world';

import {
  endsRun,
  type EventData,
  eventDataOf,
  eventIdOf,
  hasEnded,
  movesStep,
  setsAttributesOnce,
  shownEvent,
  slotOf,
  startHookOf,
  startsNewStep,
  withoutPayload,
} from '../events.ts';
import { entityConflict, runNotFound, startRejected, worldError } from '../failures.ts';
import { EVENTS_PAST_CEILING, MAX_EVENTS_PER_RUN } from '../limits.ts';
import { type CreateEventOptions, WORKFLOW_SPEC_VERSION } from '../protocol.ts';
import { dateOf } from '../time.ts';
import { applyEvent, Draft, type WriteContext } from './fold.ts';
import { refuseConflicts, refuseOnEndedRun, requireHook, requireStep } from './guards.ts';
import { cursorOf, MAX_LIMIT, slotOfCursor } from './pages.ts';
import { storageFull } from './room.ts';

/**
 * A run's event log as the Workflow SDK writes it: the order a write is looked at in, what it
 * appends, and what it answers with.
 *
 * The contract is the SDK's World contract (`Storage.events` of `@workflow/world`): what a write is
 * refused for first (`guards.ts`), then the event folded into the entities (`fold.ts`), then the
 * append. A Durable Object runs one request's code at a time and nothing here awaits, so the claims,
 * locks and sealed positions a store shared by processes needs have nothing to do.
 *
 * Places in the log are given out as an event is committed, with none left out, so what a reader has
 * is always the beginning of the log; a writer whose copy was behind still commits, and is told what
 * it had not seen.
 */

/** Events beside the one written, in log order, with the cursor a list of them would give. */
interface EventPage {
  readonly events: Event[];
  readonly cursor: string | null;
  readonly hasMore: boolean;
}

export interface WriteResult extends Partial<EventPage> {
  readonly event?: Event;
  readonly run?: WorkflowRun;
  readonly step?: Step;
  readonly hook?: Hook;
  readonly wait?: Wait;
  readonly stepCreated?: true;
  readonly maxEvents?: number;
}

export interface Written {
  readonly result: WriteResult;
  /** Whether the run ended with this write. */
  readonly ended: boolean;
}

/** One write in progress: what it was asked, and what it has changed so far. */
interface Write {
  readonly context: WriteContext;
  readonly draft: Draft;
  readonly data: AnyEventRequest;
  readonly options: CreateEventOptions;
  readonly specVersion: number;
  /** For a `hook_created` whose token another hook holds: the run of that hook. */
  readonly tokenHolder: string | undefined;
}

/** What of its payloads a write's own event is answered with; a page of others, as `events.list`. */
function resolveOwn({ options }: Write): string {
  return options.resolveData === 'none' ? 'none' : 'all';
}

/** The event a request becomes at the end of the log, as of the moment the write is made. */
function placed({ context, specVersion }: Write, data: AnyEventRequest, resumeId?: string): Event {
  return {
    ...data,
    // Kept on the event as well: the SDK looks a resume of its own up in the log by it.
    ...(resumeId !== undefined && { resumeId }),
    runId: context.runId,
    eventId: eventIdOf(context.tables.lastSlot() + 1),
    createdAt: dateOf(context.now),
    specVersion,
  };
}

/**
 * Put an event in the log, without what it carries where the run's data went as it ended, or goes
 * with this very event (`expiredAt`).
 */
function record({ context, draft }: Write, event: Event): Event {
  const erased = draft.run?.entity.expiredAt !== undefined;
  context.tables.appendEvent(erased ? withoutPayload(event) : event);
  return event;
}

/** Put an event in the log, and fold it into what the write changes. */
function append(write: Write, data: AnyEventRequest, resumeId?: string): Event {
  const event = placed(write, data, resumeId);
  applyEvent(write.draft, event);
  return record(write, event);
}

function pageOf(
  { context, options }: Write,
  range: { readonly after: number; readonly limit: number },
): EventPage {
  const { rows, more } = context.tables.events({ order: 'asc', ...range });
  return {
    events: rows.map((event) => shownEvent(event, options.resolveData)),
    cursor: cursorOf(rows),
    hasMore: more,
  };
}

/**
 * The page a write answers with besides its own event: the run's log from the start for a
 * `run_started`, which spares the runtime its first read; what was written since the caller's cursor
 * where it named one, this write with it; or, where its copy of the log was behind, the events
 * between what it had seen and what it wrote. Nothing for the run's end, which nobody reads on from.
 */
function pageBeside(write: Write, committed: Event): Partial<EventPage> {
  const { data, options } = write;
  if (data.eventType === 'run_started') {
    return options.skipPreload === true ? {} : pageOf(write, { after: 0, limit: MAX_LIMIT });
  }
  if (endsRun(data.eventType)) {
    return {};
  }
  const since = slotOfCursor(options.sinceCursor);
  if (since !== undefined) {
    return pageOf(write, { after: since, limit: MAX_LIMIT });
  }
  const seen = options.eventCount;
  const unseen = seen === undefined ? 0 : (slotOf(committed.eventId) ?? 0) - seen - 1;
  if (seen === undefined || unseen <= 0) {
    return {};
  }
  const page = pageOf(write, { after: seen, limit: Math.min(unseen, MAX_LIMIT) });
  // Not the end of the log, whatever a cursor would say: the write itself is past these.
  return { ...page, cursor: null, hasMore: page.events.length < unseen };
}

/**
 * The writes whose answer the runtime takes a payload of an entity's from: the input a run is replayed
 * with, and the one a step is run with.
 */
const ANSWERED_WHOLE: ReadonlySet<string> = new Set(['run_started', 'step_started']);

/**
 * What the write changed, as the SDK reads each of them: without its payloads where nobody takes them
 * from the answer. The end of a step would otherwise bring back its input and its last error, and its
 * result three times over, read for nothing, and past what one RPC message carries for large ones.
 */
function changedBy(write: Write): Partial<WriteResult> {
  const { tables } = write.context;
  const { hook, run, step, wait } = write.draft.changed();
  const resolveData = ANSWERED_WHOLE.has(write.data.eventType) ? 'all' : 'none';
  return {
    ...(run !== undefined && {
      run: tables.whole(run, resolveData),
      maxEvents: MAX_EVENTS_PER_RUN,
    }),
    ...(step !== undefined && { step: tables.whole(step, resolveData) }),
    ...(hook !== undefined && { hook: tables.whole(hook, resolveData) }),
    ...(wait !== undefined && { wait }),
  };
}

/**
 * Make the run of a `run_started` that finds none, from the data its message carried: `start()`
 * writes a run's `run_created` and queues its first turn at once, and goes on where the first failed
 * and the second was taken. Behind a `run_created` of its own, so that a replay finds one.
 */
function makeMissingRun(write: Write): void {
  const start = eventDataOf(write.data);
  if (
    write.draft.run !== undefined ||
    write.data.eventType !== 'run_started' ||
    start?.['deploymentId'] === undefined ||
    start['workflowName'] === undefined ||
    start['input'] === undefined
  ) {
    return;
  }
  append(write, {
    eventType: 'run_created',
    eventData: {
      deploymentId: start['deploymentId'],
      workflowName: start['workflowName'],
      input: start['input'],
      executionContext: start['executionContext'],
      attributes: start['attributes'],
      allowReservedAttributes: start['allowReservedAttributes'],
      encryptionPublicKey: start['encryptionPublicKey'],
      startHook: start['startHook'],
    },
  } as unknown as AnyEventRequest);
}

/**
 * A start with a hook that made its run already is answered that run, where any other `run_created`
 * for one that is there is a conflict: `start()` sends it again until it is told whether it has it,
 * and the first turn it queued may have made the run before.
 */
function madeAlready(write: Write): WriteResult | undefined {
  const { context, data } = write;
  const { run } = write.draft;
  const startHook = startHookOf(data);
  if (startHook === undefined || run === undefined || data.eventType !== 'run_created') {
    return undefined;
  }
  if (run.entity.startHook?.token !== startHook['token']) {
    throw startRejected(
      `Workflow run "${context.runId}" is there, and was not started with this hook`,
      'ordinary_run',
    );
  }
  const event = context.tables.event(1);
  return {
    ...(event !== undefined && { event: shownEvent(event, resolveOwn(write)) }),
    run: context.tables.whole(run, 'none'),
    maxEvents: MAX_EVENTS_PER_RUN,
  };
}

/** A cancelled run cancelled again: answered as the first time, and put in the log again. */
function cancelledAgain(write: Write, run: WorkflowRun): WriteResult | undefined {
  if (write.data.eventType !== 'run_cancelled' || run.status !== 'cancelled') {
    return undefined;
  }
  const event = record(write, placed(write, write.data));
  return { event: shownEvent(event, resolveOwn(write)), run, maxEvents: MAX_EVENTS_PER_RUN };
}

/**
 * A resume written twice under one id — `resumeHook()`'s own retry, or the message it queued writing
 * it again in case the first write failed — is answered the event the first one made. Asked before
 * the hook is, which may have been disposed of since: a repeat must not learn that it is gone.
 */
function resumedAlready(write: Write): WriteResult | undefined {
  const { context, data, options } = write;
  if (data.eventType !== 'hook_received' || options.resumeId === undefined) {
    return undefined;
  }
  const resume = context.tables.resume(options.resumeId);
  if (resume === undefined) {
    return undefined;
  }
  if (resume.hookId !== data.correlationId) {
    throw entityConflict(`Resume "${options.resumeId}" was written for another hook`);
  }
  if (
    resume.digest !== undefined &&
    options.resumePayloadDigest !== undefined &&
    resume.digest !== options.resumePayloadDigest
  ) {
    throw entityConflict(`Resume "${options.resumeId}" was written with another payload`);
  }
  const event = context.tables.event(resume.slot);
  return event === undefined
    ? {}
    : { event: shownEvent(event, resolveOwn(write)), ...pageBeside(write, event) };
}

/**
 * A run another delivery started already. Nothing is written, since a replay must not find two
 * `run_started`; the log is answered all the same, which the runtime would otherwise read itself.
 */
function startedAlready(write: Write): WriteResult | undefined {
  const { context, data, draft, options } = write;
  if (data.eventType !== 'run_started' || draft.run?.entity.status !== 'running') {
    return undefined;
  }
  return {
    run: context.tables.whole(draft.run),
    maxEvents: MAX_EVENTS_PER_RUN,
    ...(options.skipPreload !== true && pageOf(write, { after: 0, limit: MAX_LIMIT })),
  };
}

/**
 * A hook whose token another holds. Not an error of the caller's: the workflow has to see it, and
 * fail the hook it awaits, so it goes in the log as the event the SDK has for it.
 */
function tokenTaken(write: Write): WriteResult | undefined {
  const { data, tokenHolder } = write;
  if (tokenHolder === undefined || data.eventType !== 'hook_created') {
    return undefined;
  }
  const conflict = {
    eventType: 'hook_conflict',
    correlationId: data.correlationId,
    eventData: { token: data.eventData.token, conflictingRunId: tokenHolder },
  } as unknown as AnyEventRequest;
  const event = record(write, placed(write, conflict));
  return { event: shownEvent(event, resolveOwn(write)), ...pageBeside(write, event) };
}

/**
 * Make the step of a `step_started` that brings what one is made of, by an event of its own that
 * holds the input: a replay takes a step for made on a `step_created` alone.
 */
function makeStep(write: Write): void {
  const start = eventDataOf(write.data);
  append(write, {
    eventType: 'step_created',
    correlationId: write.data.correlationId,
    eventData: { stepName: start?.['stepName'], input: start?.['input'] },
  } as unknown as AnyEventRequest);
}

/**
 * What of a write goes in the log. Not the data of a `run_started`, which is there for a run that is
 * missing (`makeMissingRun`), nor the input of a step this same write made (`makeStep`).
 */
function kept(data: AnyEventRequest): AnyEventRequest {
  const { eventData, ...rest } = data as AnyEventRequest & { readonly eventData?: EventData };
  if (data.eventType === 'run_started') {
    return rest as AnyEventRequest;
  }
  if (!startsNewStep(data)) {
    return data;
  }
  const start = Object.entries(eventData ?? {}).filter(([key]) => key !== 'input');
  return { ...rest, eventData: Object.fromEntries(start) } as unknown as AnyEventRequest;
}

/** Append what the write was asked for, and answer with it. */
function commit(write: Write): WriteResult {
  const { context, data, options } = write;
  const makesStep = startsNewStep(data);
  if (makesStep) {
    makeStep(write);
  }
  const resumeId = data.eventType === 'hook_received' ? options.resumeId : undefined;
  const event = append(write, kept(data), resumeId);
  if (resumeId !== undefined) {
    context.tables.putResume(resumeId, {
      slot: slotOf(event.eventId) ?? 0,
      hookId: data.correlationId ?? '',
      digest: options.resumePayloadDigest,
    });
  }
  if (setsAttributesOnce(data)) {
    context.tables.putAttributesWritten(data.correlationId ?? '');
  }
  return {
    event: shownEvent(event, resolveOwn(write)),
    ...changedBy(write),
    ...(makesStep && { stepCreated: true }),
    ...pageBeside(write, event),
  };
}

/**
 * A write to a log past its ceiling, or to an object past what it may hold, is refused, but for the
 * one that ends a run still under way: writes on their way as the run came to the ceiling can use up
 * what is left past it before the runtime's own failure of the run is written, and a run that could
 * not be ended would hold its messages, its data and its deployment's workflow Function for good.
 */
function refuseFull(write: Write): void {
  const { context, data, draft } = write;
  const logFull = context.tables.lastSlot() >= MAX_EVENTS_PER_RUN + EVENTS_PAST_CEILING;
  if (!logFull && !context.tables.full()) {
    return;
  }
  if (draft.run !== undefined && !hasEnded(draft.run.entity) && endsRun(data.eventType)) {
    return;
  }
  throw logFull
    ? worldError(`Workflow run "${context.runId}" holds more events than a run may`, {
        status: 409,
        code: 'MAX_EVENTS_EXCEEDED',
      })
    : storageFull();
}

function resultOf(write: Write): WriteResult {
  const { context, data, draft } = write;
  const run = draft.run?.entity;
  // Nothing but its creation is written for a run that is not there: anything else would make an
  // object, and keep it, for a run nobody started.
  if (run === undefined && data.eventType !== 'run_created') {
    throw runNotFound(context.runId);
  }
  if (run !== undefined && hasEnded(run)) {
    const cancelled = cancelledAgain(write, run);
    if (cancelled !== undefined) {
      return cancelled;
    }
    refuseOnEndedRun(run, data);
  }
  if (run !== undefined && movesStep(data.eventType)) {
    requireStep(context, data, run, startsNewStep(data));
  }
  const again = madeAlready(write) ?? resumedAlready(write);
  if (again !== undefined) {
    return again;
  }
  requireHook(context, data, run);
  const settled = startedAlready(write) ?? tokenTaken(write);
  if (settled !== undefined) {
    return settled;
  }
  refuseConflicts(context, data, run);
  return commit(write);
}

/** Write one event of the SDK's, or refuse it as the SDK's World contract says to. */
export function createEvent(
  context: WriteContext,
  data: AnyEventRequest,
  options: CreateEventOptions,
  tokenHolder?: string,
): Written {
  const draft = new Draft(context);
  const specVersion = data.specVersion ?? WORKFLOW_SPEC_VERSION;
  const write: Write = { context, draft, data, options, specVersion, tokenHolder };
  refuseFull(write);
  makeMissingRun(write);
  const over = draft.run !== undefined && hasEnded(draft.run.entity);
  const result = resultOf(write);
  draft.keep();
  return { result, ended: !over && draft.run !== undefined && hasEnded(draft.run.entity) };
}
