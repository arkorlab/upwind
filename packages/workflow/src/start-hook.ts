import type { AnyEventRequest, WorkflowRun } from '@workflow/world';

import { type EventData, eventDataOf, startHookOf } from './events.ts';
import { eventDate } from './time.ts';

/**
 * A run that starts with a hook (`start(workflow, args, { hook: { token } })`): the run and a hook that
 * holds the token are made in one write, or neither is where another run has the token. So however many
 * starts a caller sends for one thing it has to do, an order or a chat, one of them becomes a run, and
 * the rest are told which.
 *
 * What the hook is made of comes with the start (`eventData.startHook`), and no event of its own says
 * that it was made: the run's `run_created` stands for that.
 */

const RUN_PREFIX = 'wrun_';
const HOOK_PREFIX = 'hook_';

/** A start's event as its run's log keeps it: the SDK finds the hook there by the id it was given. */
export function withStartHookId(data: AnyEventRequest, hookId: string): AnyEventRequest {
  const startHook = { ...startHookOf(data), hookId };
  return {
    ...data,
    eventData: { ...eventDataOf(data), startHook },
  } as unknown as AnyEventRequest;
}

/** The hook as its run names it (`WorkflowRun.startHook`), by which the SDK tells that it was made. */
export function namedStartHook(startHook: EventData): NonNullable<WorkflowRun['startHook']> {
  const tokenRetentionUntil = eventDate(startHook['tokenRetentionUntil']);
  return {
    token: startHook['token'] as string,
    hookId: startHook['hookId'] as string,
    ...(tokenRetentionUntil !== undefined && { tokenRetentionUntil }),
  };
}

/** The id of the hook a run is started with, which is the run's own but for how it begins. */
export function startHookId(runId: string): string {
  return `${HOOK_PREFIX}${runId.slice(RUN_PREFIX.length)}`;
}

/** The run a hook of this id would have started with. */
export function runOfStartHook(hookId: string): string {
  return `${RUN_PREFIX}${hookId.slice(HOOK_PREFIX.length)}`;
}

/** A ULID's digits, Crockford's base 32: the first ten of one spell the moment it was made. */
const ULID_DIGITS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const TIME_DIGITS = 10;

/**
 * When a run's id was made, in milliseconds since the epoch, by the ULID in it. An id that holds none
 * reads as made long ago, or at no moment at all (`NaN`): too late to start with a hook, either way.
 */
export function idMadeAt(runId: string): number {
  const digits = runId.slice(RUN_PREFIX.length, RUN_PREFIX.length + TIME_DIGITS);
  let ms = 0;
  for (const digit of digits) {
    const value = ULID_DIGITS.indexOf(digit);
    ms = value === -1 ? NaN : ms * ULID_DIGITS.length + value;
  }
  return ms;
}
