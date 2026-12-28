import type { Event, Hook, HookResumeContext, Step, Wait, WorkflowRun } from '@workflow/world';

import { type AttributeChange, requireAttributeChanges } from '../attributes.ts';
import {
  type EventData,
  eventDataOf,
  keepsNothingOnceEnded,
  payloadOf,
  slotOf,
  startHookOf,
} from '../events.ts';
import { RUN_RETENTION_MS } from '../limits.ts';
import { WORKFLOW_ENVIRONMENT } from '../protocol.ts';
import { namedStartHook, startHookId } from '../start-hook.ts';
import { dateOf, eventDate } from '../time.ts';
import type { Kept, KeptRun, RunTables } from './tables.ts';

/**
 * What one event of a run's log does to the run, its steps, hooks and waits (`machine.ts` for what
 * a write is refused for). Total: an event whose subject is missing changes nothing, since refusing
 * is the validation's job, done before this runs.
 */

/** Where a write is made: the run's rows, whose it is, and the instant it is committed at. */
export interface WriteContext {
  readonly tables: RunTables;
  readonly runId: string;
  /** The project's name, which a hook of the SDK's names its owner by. */
  readonly project: string;
  readonly now: number;
}

/**
 * What a write has changed so far, read back by the events it appends after: a step made and started
 * by one write is put in its row once, at the end (`keep`), rather than once for each.
 */
export class Draft {
  #run: KeptRun | undefined;
  #step: Kept<Step> | undefined;
  #hook: Kept<Hook> | undefined;
  #wait: { readonly id: string; readonly entity: Wait } | undefined;
  #disposed: string | undefined;
  readonly context: WriteContext;

  constructor(context: WriteContext) {
    this.context = context;
  }

  get run(): KeptRun | undefined {
    return this.#run ?? this.context.tables.run();
  }

  set run(run: KeptRun | undefined) {
    this.#run = run;
  }

  step(stepId: string): Kept<Step> | undefined {
    return this.#step?.entity.stepId === stepId ? this.#step : this.context.tables.step(stepId);
  }

  putStep(step: Kept<Step>): void {
    this.#step = step;
  }

  putHook(hook: Kept<Hook>): void {
    this.#hook = hook;
  }

  disposeHook(hookId: string): void {
    this.#disposed = hookId;
  }

  putWait(id: string, entity: Wait): void {
    this.#wait = { id, entity };
  }

  /** What the write changed, for its answer: nothing for what it left as it was. */
  changed(): {
    readonly run: KeptRun | undefined;
    readonly step: Kept<Step> | undefined;
    readonly hook: Kept<Hook> | undefined;
    readonly wait: Wait | undefined;
  } {
    return { run: this.#run, step: this.#step, hook: this.#hook, wait: this.#wait?.entity };
  }

  /** Write each thing the write changed, once. */
  keep(): void {
    const { tables } = this.context;
    if (this.#run !== undefined) {
      tables.putRun(this.#run);
    }
    if (this.#step !== undefined) {
      tables.putStep(this.#step);
    }
    if (this.#hook !== undefined) {
      tables.putHook(this.#hook);
    }
    if (this.#wait !== undefined) {
      tables.putWait(this.#wait.id, this.#wait.entity);
    }
    if (this.#disposed !== undefined) {
      tables.disposeHook(this.#disposed);
    }
  }
}

interface Folding {
  readonly draft: Draft;
  readonly event: Event;
  /** The id of the step, hook or wait the event is about; empty for the run's own. */
  readonly id: string;
  readonly data: EventData;
  readonly at: Date;
}

type Fold = (folding: Folding) => void;

/** `payloads` with the event's own under `field`, where it carries one. */
function carried(
  { event }: Folding,
  field: string,
  payloads: Readonly<Record<string, number>> = {},
): Readonly<Record<string, number>> {
  const slot = slotOf(event.eventId);
  return slot === undefined || payloadOf(event, field) === undefined
    ? payloads
    : { ...payloads, [field]: slot };
}

/** What a resume of a hook reads of its run, copied onto the hook so that it needs no other read. */
function resumeContextOf(run: WorkflowRun): HookResumeContext {
  const context = run.executionContext ?? {};
  const { hookResumeInputVersion, nodeVersion, traceCarrier, workflowCoreVersion } = context;
  return {
    deploymentId: run.deploymentId,
    workflowName: run.workflowName,
    ...(run.specVersion !== undefined && { runSpecVersion: run.specVersion }),
    ...(typeof workflowCoreVersion === 'string' && { workflowCoreVersion }),
    ...(typeof nodeVersion === 'string' && { nodeVersion }),
    ...(typeof hookResumeInputVersion === 'number' && { hookResumeInputVersion }),
    ...(typeof traceCarrier === 'object' &&
      traceCarrier !== null && { traceCarrier: traceCarrier as Record<string, string> }),
    ...(run.encryptionPublicKey !== undefined && { encryptionPublicKey: run.encryptionPublicKey }),
  };
}

function hookCreated(folding: Folding): void {
  const { draft, event, id, data, at } = folding;
  const { project, runId } = draft.context;
  const { run } = draft;
  draft.putHook({
    entity: {
      runId,
      hookId: id,
      token: data['token'] as string,
      ownerId: project,
      projectId: project,
      environment: WORKFLOW_ENVIRONMENT,
      createdAt: at,
      specVersion: event.specVersion,
      isWebhook: data['isWebhook'] === true,
      isSystem: data['isSystem'] === true,
      tokenRetentionUntil: eventDate(data['tokenRetentionUntil']),
      ...(run !== undefined && { resumeContext: resumeContextOf(run.entity) }),
    },
    payloads: carried(folding, 'metadata'),
  });
}

/** Make the run, and the hook it starts with, where its start asks for one. */
function runCreated(folding: Folding): void {
  const { draft, event, data, at } = folding;
  const { runId } = draft.context;
  const startHook = startHookOf(event);
  draft.run = {
    entity: {
      runId,
      deploymentId: data['deploymentId'] as string,
      workflowName: data['workflowName'] as string,
      status: 'pending',
      specVersion: event.specVersion,
      executionContext: data['executionContext'] as Record<string, unknown> | undefined,
      attributes: (data['attributes'] as Record<string, string> | undefined) ?? {},
      encryptionPublicKey: data['encryptionPublicKey'] as string | undefined,
      ...(startHook !== undefined && { startHook: namedStartHook(startHook) }),
      createdAt: at,
      updatedAt: at,
    },
    payloads: carried(folding, 'input'),
    changes: 0,
    told: 0,
  };
  if (startHook !== undefined) {
    hookCreated({ ...folding, id: startHookId(runId), data: startHook });
  }
}

/** An event's change to the run, which it is read for and put back after. */
function runMoved(change: (run: KeptRun, folding: Folding) => KeptRun): Fold {
  return (folding) => {
    const { run } = folding.draft;
    if (run !== undefined) {
      folding.draft.run = change(run, folding);
    }
  };
}

const runStarted = runMoved((run, { at }) => {
  return {
    ...run,
    entity: {
      ...run.entity,
      status: 'running',
      startedAt: run.entity.startedAt ?? at,
      updatedAt: at,
    } as WorkflowRun,
    changes: run.changes + 1,
  };
});

/**
 * A run's end. Its hooks and waits are gone with it, which is read off its status rather than written
 * to each of them (`RunTables.hook`, `RunTables.wait`): a run can end with thousands.
 */
function runEnded(status: 'completed' | 'failed' | 'cancelled', field?: 'output' | 'error'): Fold {
  return runMoved((run, folding) => {
    const { data, at } = folding;
    return {
      entity: {
        ...run.entity,
        status,
        errorCode: data['errorCode'],
        completedAt: at,
        updatedAt: at,
        ...(keepsNothingOnceEnded(run.entity.attributes) && { expiredAt: at }),
      } as WorkflowRun,
      payloads: field === undefined ? run.payloads : carried(folding, field, run.payloads),
      changes: run.changes + 1,
      told: run.told,
      purgeAt: at.getTime() + RUN_RETENTION_MS,
    };
  });
}

const attributesSet = runMoved((run, { data, at }) => {
  const existing = run.entity.attributes;
  const changes = data['changes'] as readonly AttributeChange[];
  requireAttributeChanges(changes, {
    existing,
    allowReserved: data['allowReservedAttributes'] === true,
  });
  const attributes = new Map(Object.entries(existing));
  for (const { key, value } of changes) {
    if (value === null) {
      attributes.delete(key);
    } else {
      attributes.set(key, value);
    }
  }
  return {
    ...run,
    entity: { ...run.entity, attributes: Object.fromEntries(attributes), updatedAt: at },
  };
});

function stepCreated(folding: Folding): void {
  const { draft, event, id, data, at } = folding;
  draft.putStep({
    entity: {
      runId: draft.context.runId,
      stepId: id,
      stepName: data['stepName'] as string,
      status: 'pending',
      attempt: 0,
      createdAt: at,
      updatedAt: at,
      specVersion: event.specVersion,
    },
    payloads: carried(folding, 'input'),
  });
}

/** An event's change to its step; the payload it carried is the step's `field`. */
function stepMoved(
  change: (step: Step, folding: Folding) => Partial<Step>,
  field?: 'output' | 'error',
): Fold {
  return (folding) => {
    const { draft, id, at } = folding;
    const step = draft.step(id);
    if (step !== undefined) {
      draft.putStep({
        entity: { ...step.entity, ...change(step.entity, folding), updatedAt: at },
        payloads: field === undefined ? step.payloads : carried(folding, field, step.payloads),
      });
    }
  };
}

function waitCreated({ draft, event, id, data, at }: Folding): void {
  const { runId } = draft.context;
  draft.putWait(id, {
    waitId: `${runId}:${id}`,
    runId,
    status: 'waiting',
    resumeAt: eventDate(data['resumeAt']),
    createdAt: at,
    updatedAt: at,
    specVersion: event.specVersion,
  });
}

function waitCompleted({ draft, id, at }: Folding): void {
  const wait = draft.context.tables.wait(id);
  if (wait !== undefined) {
    draft.putWait(id, { ...wait, status: 'completed', completedAt: at, updatedAt: at });
  }
}

/** Every event but `hook_received` and `hook_conflict`, which change nothing but the log. */
const FOLDS: ReadonlyMap<string, Fold> = new Map<string, Fold>([
  ['attr_set', attributesSet],
  ['hook_created', hookCreated],
  [
    'hook_disposed',
    ({ draft, id }) => {
      draft.disposeHook(id);
    },
  ],
  ['run_cancelled', runEnded('cancelled')],
  ['run_completed', runEnded('completed', 'output')],
  ['run_created', runCreated],
  ['run_failed', runEnded('failed', 'error')],
  ['run_started', runStarted],
  [
    'step_completed',
    stepMoved((_step, { at }) => ({ status: 'completed', completedAt: at }), 'output'),
  ],
  ['step_created', stepCreated],
  ['step_failed', stepMoved((_step, { at }) => ({ status: 'failed', completedAt: at }), 'error')],
  [
    'step_retrying',
    stepMoved(
      (_step, { data }) => ({ status: 'pending', retryAfter: eventDate(data['retryAfter']) }),
      'error',
    ),
  ],
  [
    'step_started',
    stepMoved((step, { at }) => {
      return {
        status: 'running',
        startedAt: step.startedAt ?? at,
        attempt: step.attempt + 1,
        retryAfter: undefined,
      };
    }),
  ],
  ['wait_completed', waitCompleted],
  ['wait_created', waitCreated],
]);

/** Fold one event into what the write has changed. */
export function applyEvent(draft: Draft, event: Event): void {
  FOLDS.get(event.eventType)?.({
    draft,
    event,
    id: event.correlationId ?? '',
    data: eventDataOf(event) ?? {},
    at: dateOf(draft.context.now),
  });
}
