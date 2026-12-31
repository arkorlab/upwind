import {
  type AnyEventRequest,
  type Event,
  eventIdToSlot,
  EventTypeSchema,
  getEventDataPayloadField,
  isChildEntityCreationEvent,
  isHookEventRequiringExistence,
  isStepEventType,
  isTerminalRunEventType,
  isTerminalStepEventType,
  isTerminalStepStatus,
  isTerminalWorkflowRunStatus,
  purgesUserDataOnFinish,
  slotToEventId,
  StepStatusSchema,
  stripEventDataRefs,
  WorkflowRunStatusSchema,
} from '@workflow/world';
import { describe, expect, it } from 'vitest';

import { eventRequestOf } from '../src/event-request.ts';
import {
  endsRun,
  endsStep,
  eventIdOf,
  hasEnded,
  keepsNothingOnceEnded,
  makesEntity,
  movesStep,
  needsHook,
  payloadFieldOf,
  shownEvent,
  slotOf,
  stepHasEnded,
} from '../src/events.ts';

/**
 * What the World takes for granted of the SDK's events (`src/events.ts`), held to what the SDK's own
 * package says of every one it knows: a release that adds an event, or changes one, shows here.
 */

const EVENT_TYPES = EventTypeSchema.options;

/** Everything any event asks for, so that what a refusal is for is the type. */
const EVENT_DATA = {
  changes: [],
  deploymentId: 'dpl_1',
  resumeAt: 0,
  stepName: 'add',
  token: 'order',
  workflowName: 'greet',
};

/** An event as the log has it, with a payload where its type has one. */
function eventOf(eventType: string, eventData: Readonly<Record<string, unknown>>): Event {
  const field = getEventDataPayloadField(eventType) ?? 'other';
  return {
    eventType,
    runId: 'wrun_1',
    eventId: slotToEventId(1),
    eventData: { ...eventData, [field]: new Uint8Array([1]) },
  } as unknown as Event;
}

function isTaken(eventType: string): boolean {
  try {
    eventRequestOf({ eventType, correlationId: 'id_1', eventData: EVENT_DATA });
    return true;
  } catch {
    return false;
  }
}

describe('the events of the SDK', () => {
  it('are all taken, but for what a World writes itself and what only a later one keeps', () => {
    const left = new Set([
      'hook_conflict',
      'lock_acquired',
      'lock_created',
      'lock_failed',
      'lock_released',
      'noop',
      'rate_acquired',
      'rate_created',
      'rate_failed',
    ]);

    expect(new Set(EVENT_TYPES.filter((eventType) => !isTaken(eventType)))).toStrictEqual(left);
  });

  it.each(EVENT_TYPES.filter((eventType) => isTaken(eventType)))(
    'know %s for what it is',
    (eventType) => {
      const request = {
        eventType,
        correlationId: 'id_1',
        eventData: EVENT_DATA,
      } as AnyEventRequest;

      expect({
        endsRun: endsRun(eventType),
        endsStep: endsStep(eventType),
        makesEntity: makesEntity(request),
        movesStep: movesStep(eventType),
        needsHook: needsHook(eventType),
        payloadField: payloadFieldOf(eventType),
      }).toStrictEqual({
        endsRun: isTerminalRunEventType(eventType),
        endsStep: isTerminalStepEventType(eventType),
        makesEntity: isChildEntityCreationEvent(request),
        movesStep: isStepEventType(eventType) && eventType !== 'step_created',
        needsHook: isHookEventRequiringExistence(eventType),
        payloadField: getEventDataPayloadField(eventType),
      });
    },
  );

  it('make a step as they start it where they carry its input', () => {
    const request = {
      eventType: 'step_started',
      correlationId: 'step_1',
      eventData: { stepName: 'add', input: new Uint8Array(1) },
    } as unknown as AnyEventRequest;

    expect(makesEntity(request)).toBe(true);
    expect(isChildEntityCreationEvent(request)).toBe(true);
  });

  it.each(EVENT_TYPES)(
    'are shown whole or without what %s carries, as a read asks',
    (eventType) => {
      const event = eventOf(eventType, { stepName: 'add' });
      const bare = eventOf(eventType, {});

      expect(shownEvent(event, 'none')).toStrictEqual(stripEventDataRefs(event, 'none'));
      expect(shownEvent(bare, 'none')).toStrictEqual(stripEventDataRefs(bare, 'none'));
      expect(shownEvent(event, 'all')).toStrictEqual(stripEventDataRefs(event, 'all'));
      expect(shownEvent(event, undefined)).toBe(event);
    },
  );

  it('are shown to a replay without the inputs of steps, which it works out anew', () => {
    const seen = EVENT_TYPES.filter((eventType) => {
      const event = eventOf(eventType, { stepName: 'add' });
      return shownEvent(event, 'skip-step-inputs') !== event;
    });

    expect(new Set(seen)).toStrictEqual(new Set(['step_created', 'step_started']));
  });
});

describe('an event’s id', () => {
  it.each([1, 42, 25_100])('spells its place in the log, as %i', (slot) => {
    expect(eventIdOf(slot)).toBe(slotToEventId(slot));
    expect(slotOf(eventIdOf(slot))).toBe(slot);
  });

  it.each([
    '',
    'evnt_',
    'evnt_1',
    'evnt_01KDFY2TRSTG8GW2ZGG7ZB2MZ1',
    slotToEventId(1).slice(0, -1),
  ])('is one of this World’s or no place at all: %s', (eventId) => {
    expect(slotOf(eventId)).toBeUndefined();
    expect(eventIdToSlot(eventId)).toBeNull();
  });
});

describe('what has ended', () => {
  it.each(WorkflowRunStatusSchema.options)('is said of a run that is %s', (status) => {
    expect(hasEnded({ status })).toBe(isTerminalWorkflowRunStatus(status));
  });

  it.each(StepStatusSchema.options)('is said of a step that is %s', (status) => {
    expect(stepHasEnded({ status })).toBe(isTerminalStepStatus(status));
  });

  it.each([{}, { $retention: '0' }, { $retention: 'default' }, { $retention: '30' }])(
    'keeps its data or not, by its attributes: %o',
    (attributes) => {
      expect(keepsNothingOnceEnded(attributes)).toBe(
        purgesUserDataOnFinish(attributes as Record<string, string>),
      );
    },
  );
});
