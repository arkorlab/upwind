import type { AnyEventRequest, Event, Step, WorkflowRun } from '@workflow/world';

/**
 * What the Workflow SDK's World contract says of an event: which end a run or a step, which make
 * something, which field of one is its payload, and what its id spells.
 *
 * The SDK's own package says all of it too (`@workflow/world`), and is not imported: it is half a
 * megabyte of schemas, built as its module is evaluated, which every start of the World would pay
 * for. `test/events.test.ts` holds each of these to that package's answers instead, for every type
 * of event it knows.
 */

export type RunStatus = WorkflowRun['status'];

const ENDED_RUN: ReadonlySet<string> = new Set(['cancelled', 'completed', 'failed']);
const ENDED_STEP: ReadonlySet<string> = new Set(['cancelled', 'completed', 'failed']);

/** Whether a run of this status has ended, for good. */
export function hasEnded(run: { readonly status: RunStatus }): boolean {
  return ENDED_RUN.has(run.status);
}

/** Whether a step of this status has ended: it takes no event after. */
export function stepHasEnded(step: { readonly status: Step['status'] }): boolean {
  return ENDED_STEP.has(step.status);
}

const ENDS_RUN: ReadonlySet<string> = new Set(['run_cancelled', 'run_completed', 'run_failed']);
const ENDS_STEP: ReadonlySet<string> = new Set(['step_completed', 'step_failed']);
const MOVES_STEP: ReadonlySet<string> = new Set([
  'step_completed',
  'step_failed',
  'step_retrying',
  'step_started',
]);
const NEEDS_HOOK: ReadonlySet<string> = new Set(['hook_disposed', 'hook_received']);
const MAKES_ENTITY: ReadonlySet<string> = new Set(['hook_created', 'step_created', 'wait_created']);

export function endsRun(eventType: string): boolean {
  return ENDS_RUN.has(eventType);
}

export function endsStep(eventType: string): boolean {
  return ENDS_STEP.has(eventType);
}

/** Whether an event is about a step made before it: every step event but the one that makes it. */
export function movesStep(eventType: string): boolean {
  return MOVES_STEP.has(eventType);
}

/** Whether an event is about a hook that has to be there for it. */
export function needsHook(eventType: string): boolean {
  return NEEDS_HOOK.has(eventType);
}

export type EventData = Readonly<Record<string, unknown>>;

/** What an event carries beside its type and the id of what it is about. */
export function eventDataOf(event: { readonly eventData?: unknown }): EventData | undefined {
  return event.eventData as EventData | undefined;
}

/**
 * A `step_started` that makes its step as well: the runtime sends one, with the step's name and
 * input, for a step it is about to run itself, rather than a `step_created` first.
 */
export function startsNewStep(data: AnyEventRequest): boolean {
  const eventData = eventDataOf(data);
  return (
    data.eventType === 'step_started' &&
    typeof eventData?.['stepName'] === 'string' &&
    eventData['input'] !== undefined
  );
}

/**
 * Whether an event is a workflow's own setting of its run's attributes, as it comes to them in its
 * code. Every replay comes to the same place, and one that did so before the first was written sends
 * it again: a repeat would put back what the run was set to since. A step sets them as it runs, and
 * each time is another.
 */
export function setsAttributesOnce(data: AnyEventRequest): boolean {
  const writer = eventDataOf(data)?.['writer'] as { readonly type?: unknown } | undefined;
  return (
    data.eventType === 'attr_set' && data.correlationId !== undefined && writer?.type === 'workflow'
  );
}

/** Whether an event makes a step, a hook or a wait of the run's. */
export function makesEntity(data: AnyEventRequest): boolean {
  return MAKES_ENTITY.has(data.eventType) || startsNewStep(data);
}

/** The one field of an event that holds what an application passed, returned or threw. */
const PAYLOAD_FIELDS: ReadonlyMap<string, string> = new Map([
  ['hook_created', 'metadata'],
  ['hook_received', 'payload'],
  ['run_completed', 'output'],
  ['run_created', 'input'],
  ['run_failed', 'error'],
  ['run_started', 'input'],
  ['step_completed', 'result'],
  ['step_created', 'input'],
  ['step_failed', 'error'],
  ['step_retrying', 'error'],
  ['step_started', 'input'],
]);

export function payloadFieldOf(eventType: string): string | undefined {
  return PAYLOAD_FIELDS.get(eventType);
}

/** The hook a run's start asks to have made with the run (`start-hook.ts`). */
export function startHookOf(event: { readonly eventData?: unknown }): EventData | undefined {
  return eventDataOf(event)?.['startHook'] as EventData | undefined;
}

/**
 * What an event carried that is an entity's `field`: its payload, or the metadata of the hook that a
 * `run_created` makes beside its run. Nothing where it carried none, or its run's data was deleted.
 */
export function payloadOf(event: Event, field: string): unknown {
  return field === 'metadata' && event.eventType === 'run_created'
    ? startHookOf(event)?.[field]
    : eventDataOf(event)?.[payloadFieldOf(event.eventType) ?? ''];
}

/** The event without its payload, and without `eventData` at all where that was all it held. */
export function withoutPayload(event: Event): Event {
  const field = payloadFieldOf(event.eventType);
  if (field === undefined || !('eventData' in event)) {
    return event;
  }
  const { eventData, ...rest } = event as Event & { readonly eventData?: EventData };
  const kept = Object.entries(eventData ?? {}).filter(([key]) => key !== field);
  return (kept.length === 0
    ? rest
    : { ...rest, eventData: Object.fromEntries(kept) }) as unknown as Event;
}

/** The events a replay reads the log for all but the payload of: it works a step's input out anew. */
const MAKES_STEP: ReadonlySet<string> = new Set(['step_created', 'step_started']);

/**
 * The event as a read asked for it (`EventsResolveData`): without its payload for `'none'`, and a
 * step's input left out for `'skip-step-inputs'`, which is how the runtime reads the log to replay
 * it — for a workflow that hands a growing state from step to step, those are most of what the log
 * holds. Whole for anything else, as the contract has it for a value a World does not know.
 */
export function shownEvent(event: Event, resolveData: string | undefined): Event {
  return resolveData === 'none' ||
    (resolveData === 'skip-step-inputs' && MAKES_STEP.has(event.eventType))
    ? withoutPayload(event)
    : event;
}

/**
 * An event's id is its place in its run's log, from 1 on with none left out: `evnt_` and 26 digits,
 * which sort as text the way the log is written.
 */
const EVENT_ID = /^evnt_(?<slot>\d{26})$/u;
const EVENT_ID_DIGITS = 26;

export function eventIdOf(slot: number): string {
  return `evnt_${String(slot).padStart(EVENT_ID_DIGITS, '0')}`;
}

/** The place an event's id spells, or nothing for an id this World did not give. */
export function slotOf(eventId: string): number | undefined {
  const slot = Number(EVENT_ID.exec(eventId)?.groups?.['slot'] ?? NaN);
  return Number.isSafeInteger(slot) && slot > 0 ? slot : undefined;
}

/**
 * The attribute a run carries where `start()` asked for its data to go as it ends
 * (`experimental_retention: 0`). Any other value is one no World knows yet, and keeps the data.
 */
const RETENTION_ATTRIBUTE = '$retention';
const RETENTION_ZERO = '0';

export function keepsNothingOnceEnded(attributes: Readonly<Record<string, string>>): boolean {
  return attributes[RETENTION_ATTRIBUTE] === RETENTION_ZERO;
}
