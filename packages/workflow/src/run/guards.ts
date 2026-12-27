import type { AnyEventRequest, DeleteRunDataResult, Step, WorkflowRun } from '@workflow/world';

import {
  endsRun,
  hasEnded,
  makesEntity,
  needsHook,
  setsAttributesOnce,
  stepHasEnded,
} from '../events.ts';
import {
  entityConflict,
  hookNotFound,
  runExpired,
  runNotFound,
  tooEarly,
  worldError,
} from '../failures.ts';
import { msOf, SECOND_MS } from '../time.ts';
import type { WriteContext } from './fold.ts';
import type { Kept, RunTables } from './tables.ts';

/**
 * What a write of the SDK's is refused for, as the SDK's World contract says (`machine.ts` for the
 * order they are asked in): a run that has ended takes no new entity, a step moves forward only, a
 * hook that is gone takes nothing, and nothing is made twice.
 */

/** The id a write is about, for the types of event that always carry one. */
function subjectOf(data: AnyEventRequest): string {
  return data.correlationId ?? '';
}

function endedAlready({ runId, status }: WorkflowRun): Error {
  return runExpired(`Workflow run "${runId}" is already in terminal state "${status}"`, runId);
}

/** The refusals a run that has ended answers, before anything else is looked at. */
export function refuseOnEndedRun(run: WorkflowRun, data: AnyEventRequest): void {
  if (data.eventType === 'run_started') {
    throw endedAlready(run);
  }
  if (endsRun(data.eventType)) {
    throw entityConflict(`Cannot transition run from terminal state "${run.status}"`);
  }
  if (makesEntity(data)) {
    throw entityConflict(`Cannot create new entities on run in terminal state "${run.status}"`);
  }
  if (data.eventType === 'attr_set') {
    throw entityConflict(`Cannot set attributes on run in terminal state "${run.status}"`);
  }
}

/** A step that may not start yet: one waiting out the delay its last failure asked for. */
function refuseEarlyStart(context: WriteContext, data: AnyEventRequest, step: Step): void {
  if (data.eventType !== 'step_started' || step.retryAfter === undefined) {
    return;
  }
  const due = msOf(step.retryAfter);
  if (due > context.now) {
    throw tooEarly(
      `Cannot start step "${subjectOf(data)}": retryAfter timestamp has not been reached yet`,
      Math.ceil((due - context.now) / SECOND_MS),
    );
  }
}

/**
 * What a run that has ended still takes of a step: the end of one that was running when the run
 * ended — that is how a step run in line reports back — and nothing else. Not a start: a redelivered
 * one would run a body whose outcome nothing will ever read. Nor a retry, which is a step going on
 * rather than ending, and would queue a delivery that only finds the run over: refused as a conflict,
 * which the SDK's executor takes for a step that has finished and acknowledges, where
 * `RunExpiredError` there would fail the delivery once more.
 */
function refuseStepOfEndedRun(run: WorkflowRun, step: Step, data: AnyEventRequest): void {
  if (data.eventType === 'step_retrying') {
    throw entityConflict(`Cannot retry step on run in terminal state "${run.status}"`);
  }
  if (step.status !== 'running' || data.eventType === 'step_started') {
    const what = data.eventType === 'step_started' ? 'start' : 'modify non-running';
    throw runExpired(`Cannot ${what} step on run in terminal state "${run.status}"`, run.runId);
  }
}

/**
 * The step a step's event moves, held to the order a step moves in. A `step_started` that makes its
 * step as well (`makesStep`) has none to move: it is the one claim to that step, and where one finds
 * the step already there, it has lost, and its caller must not run the body.
 */
export function requireStep(
  context: WriteContext,
  data: AnyEventRequest,
  run: WorkflowRun,
  makesStep: boolean,
): void {
  const step: Kept<Step> | undefined = context.tables.step(subjectOf(data));
  if (step === undefined) {
    if (!makesStep) {
      throw worldError(`Step "${subjectOf(data)}" not found`, { status: 404 });
    }
    return;
  }
  if (makesStep) {
    throw entityConflict(`Step "${subjectOf(data)}" already created`);
  }
  if (stepHasEnded(step.entity)) {
    throw entityConflict(`Cannot modify step in terminal state "${step.entity.status}"`);
  }
  refuseEarlyStart(context, data, step.entity);
  if (hasEnded(run)) {
    refuseStepOfEndedRun(run, step.entity, data);
  }
}

/**
 * The hook of an event that needs one, refused where it is gone or never was. One kept past its
 * run's end is there to say whose its token is, and takes nothing: nobody is left to be given it.
 */
export function requireHook(
  { now, tables }: WriteContext,
  data: AnyEventRequest,
  run: WorkflowRun | undefined,
): void {
  if (!needsHook(data.eventType)) {
    return;
  }
  if (tables.hook(subjectOf(data), now) === undefined) {
    throw hookNotFound(subjectOf(data));
  }
  if (run !== undefined && data.eventType === 'hook_received' && hasEnded(run)) {
    throw endedAlready(run);
  }
}

type Conflict = (context: WriteContext, id: string, run: WorkflowRun | undefined) => void;

const CONFLICTS: ReadonlyMap<string, Conflict> = new Map<string, Conflict>([
  [
    'hook_created',
    ({ runId, tables }, id, run) => {
      // The id of one that is gone too: a hook made again under it could be neither resumed nor
      // disposed of, and would hold its token until the run ended.
      if (tables.hadHook(id)) {
        throw entityConflict(`Hook "${id}" already created`);
      }
      // The hook copies what a resume reads off its run, so that resuming it needs no run read.
      if (run === undefined) {
        throw runNotFound(runId);
      }
    },
  ],
  [
    'run_created',
    ({ runId }, _id, run) => {
      if (run !== undefined) {
        throw entityConflict(`Workflow run "${runId}" already exists`);
      }
    },
  ],
  [
    'step_created',
    ({ tables }, id) => {
      if (tables.step(id) !== undefined) {
        throw entityConflict(`Step "${id}" already created`);
      }
    },
  ],
  [
    'wait_completed',
    ({ tables }, id) => {
      const existing = tables.wait(id);
      if (existing === undefined) {
        throw worldError(`Wait "${id}" not found`, { status: 404 });
      }
      if (existing.status === 'completed') {
        throw entityConflict(`Wait "${id}" already completed`);
      }
    },
  ],
  [
    'wait_created',
    ({ tables }, id) => {
      if (tables.wait(id) !== undefined) {
        throw entityConflict(`Wait "${id}" already exists`);
      }
    },
  ],
]);

/** What a write would make, or bring to an end, a second time. */
export function refuseConflicts(
  context: WriteContext,
  data: AnyEventRequest,
  run: WorkflowRun | undefined,
): void {
  const subject = subjectOf(data);
  if (setsAttributesOnce(data) && context.tables.attributesWritten(subject)) {
    throw entityConflict(`Attributes "${subject}" already set`);
  }
  CONFLICTS.get(data.eventType)?.(context, subject, run);
}

/**
 * What a deletion of the run's data comes to (`runs.deleteDataMany`): that of a run which has ended
 * goes, and that of one cancelled before it was made has gone already, as it was.
 */
export function deletionOf(tables: RunTables, runId: string): DeleteRunDataResult {
  const run = tables.run()?.entity;
  if (run === undefined) {
    return { runId, outcome: tables.turnedDown() === 'cancelled' ? 'not_created' : 'not_found' };
  }
  if (!hasEnded(run)) {
    return { runId, outcome: 'skipped', reason: 'run_not_terminal', status: run.status };
  }
  return { runId, outcome: tables.erased() ? 'already_deleted' : 'deleted' };
}
