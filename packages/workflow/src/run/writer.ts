import type { AnyEventRequest } from '@workflow/world';

import type { WorkflowEnv } from '../env.ts';
import { eventDataOf, hasEnded, startHookOf } from '../events.ts';
import {
  hookConflict,
  runNotFound,
  startCancelled,
  startRejected,
  worldError,
} from '../failures.ts';
import { requireFreshLeave } from '../grants.ts';
import { START_MAX_AGE_MS } from '../limits.ts';
import type { CreateEventOptions } from '../protocol.ts';
import { idMadeAt, startHookId, withStartHookId } from '../start-hook.ts';
import { type Admission, startOf } from './admission.ts';
import type { Written } from './machine.ts';
import type { RunTables, TurnedDown } from './tables.ts';
import { withToken } from './tokens.ts';

/** An event to put in the run's log. */
export interface Append {
  readonly data: AnyEventRequest;
  readonly options: CreateEventOptions;
  /** For a `hook_created` whose token another hook holds: the run of that hook. */
  readonly tokenHolder?: string | undefined;
}

/** What is left to the run's object once an event may be written, each done in one write. */
interface RunWrites {
  readonly append: (runId: string, write: Append) => Written;
  /** Note that no run is ever made of the start that asked for a hook with this token. */
  readonly turnDown: (runId: string, token: string, why: TurnedDown) => void;
}

/** A start that asks for a hook with its run, as one of its two copies brings it. */
interface HookedStart extends Append {
  readonly runId: string;
  readonly token: string;
}

/** Whether a start may still be decided on: the SDK makes a run's id as it starts the run. */
function comesInTime(runId: string): boolean {
  return Date.now() - idMadeAt(runId) <= START_MAX_AGE_MS;
}

/**
 * The writing of a run's events, once whoever has a say in one was asked: the project for a start
 * (`admission.ts`), the token's object for a hook (`tokens.ts`), and both of them for a start that
 * asks for a hook with its run (`start-hook.ts`).
 *
 * A start of that kind comes twice: as the `run_created` of `start()` itself, and as the `run_started`
 * of the first turn, which `start()` queued before and which makes the run where nothing has yet.
 * Whichever comes first decides for good whether there is a run, and the other is answered the same,
 * whatever became of the token since. So the two are written one after the other, as is a cancellation
 * that finds no run, and what a start was turned down for is kept for as long as it may come again.
 */
export class EventWriter {
  readonly #env: WorkflowEnv;
  readonly #tables: RunTables;
  readonly #admission: Admission;
  readonly #writes: RunWrites;
  /** Settled once the last write that is to decide on a start has. */
  #decided: Promise<undefined> = Promise.resolve(undefined);

  constructor(env: WorkflowEnv, tables: RunTables, admission: Admission, writes: RunWrites) {
    this.#env = env;
    this.#tables = tables;
    this.#admission = admission;
    this.#writes = writes;
  }

  /** Do `work` once all that was to decide before it did, however that ended. */
  async #inTurn<T>(work: () => Promise<T> | T): Promise<T> {
    const before = this.#decided;
    const { promise, resolve } = Promise.withResolvers<undefined>();
    this.#decided = promise;
    await before;
    try {
      return await work();
    } finally {
      resolve(undefined);
    }
  }

  async #createHook(
    runId: string,
    data: AnyEventRequest & { readonly eventType: 'hook_created' },
    options: CreateEventOptions,
  ): Promise<Written> {
    const hookId = data.correlationId;
    if (hookId === startHookId(runId)) {
      throw worldError(`"${hookId}" is the id of the hook the run is started with`, {
        status: 400,
      });
    }
    const run = this.#tables.run();
    if (run === undefined || hasEnded(run.entity) || this.#tables.hadHook(hookId)) {
      // Refused, whoever holds the token: it is not asked for.
      return this.#writes.append(runId, { data, options });
    }
    const { token } = data.eventData;
    return withToken(this.#env, this.#tables, { runId, hookId, token }, (tokenHolder) =>
      this.#writes.append(runId, { data, options, tokenHolder }),
    );
  }

  /** Refuse a start that was turned down before, or that comes when what became of it is forgotten. */
  #refuseStart(runId: string, token: string): void {
    if (!comesInTime(runId)) {
      throw startRejected(`Workflow run "${runId}" was to start more than a day ago`, 'expired');
    }
    const why = this.#tables.turnedDown();
    if (why === 'cancelled') {
      throw startRejected(`Workflow run "${runId}" was cancelled before it was made`);
    }
    if (why !== undefined) {
      throw this.#tables.unmade()?.token === token
        ? hookConflict(token, why.heldBy)
        : startRejected(`Workflow run "${runId}" was refused another token`, 'token_mismatch');
    }
  }

  /** Make a start's run and the hook it asks for, or turn the start down. */
  async #startWithHook(start: HookedStart): Promise<Written> {
    const { data, options, runId, token } = start;
    this.#refuseStart(runId, token);
    if (this.#tables.run() !== undefined) {
      return this.#writes.append(runId, { data, options });
    }
    const askedAt = Date.now();
    await this.#admission.require(runId, startOf(eventDataOf(data)));
    const hookId = startHookId(runId);
    return withToken(this.#env, this.#tables, { runId, hookId, token }, (heldBy) => {
      if (heldBy !== undefined) {
        this.#writes.turnDown(runId, token, { heldBy });
        throw hookConflict(token, heldBy);
      }
      // The project's leave, which the token's was asked for after.
      requireFreshLeave(askedAt);
      return this.#writes.append(runId, { data: withStartHookId(data, hookId), options });
    });
  }

  /** A run's start, by either of the events that may make one. */
  async #start(
    runId: string,
    data: AnyEventRequest & { readonly eventType: 'run_created' | 'run_started' },
    options: CreateEventOptions,
  ): Promise<Written> {
    const starts = data.eventType === 'run_started';
    const token = startHookOf(data)?.['token'];
    if (starts && this.#tables.run() !== undefined) {
      return this.#writes.append(runId, { data, options });
    }
    if (typeof token === 'string') {
      return this.#inTurn(() => this.#startWithHook({ runId, token, data, options }));
    }
    const start = startOf(eventDataOf(data));
    if (!starts) {
      await this.#admission.require(runId, start);
    } else if (this.#tables.unmade()?.startOn !== start.deploymentId) {
      // A run is made by its first turn only where that turn was let in, and on the deployment it
      // was let in on.
      throw runNotFound(runId);
    }
    return this.#writes.append(runId, { data, options });
  }

  /**
   * Cancel a run, or a start that asked for a hook and has made none yet: from then on it never does.
   * There is nothing to cancel of any other start whose run is not there.
   */
  #cancel(runId: string, write: Append): Written {
    if (this.#tables.run() !== undefined) {
      return this.#writes.append(runId, write);
    }
    const why = this.#tables.turnedDown();
    const token = this.#tables.unmade()?.token;
    if (token === undefined || (why !== undefined && why !== 'cancelled')) {
      throw runNotFound(runId);
    }
    if (why === undefined) {
      this.#writes.turnDown(runId, token, 'cancelled');
    }
    throw startCancelled(runId);
  }

  /** Write an event of the run's, or refuse it. */
  async write(runId: string, data: AnyEventRequest, options: CreateEventOptions): Promise<Written> {
    if (data.eventType === 'hook_created') {
      return this.#createHook(runId, data, options);
    }
    if (data.eventType === 'run_created' || data.eventType === 'run_started') {
      return this.#start(runId, data, options);
    }
    if (data.eventType === 'run_cancelled') {
      return this.#inTurn(() => this.#cancel(runId, { data, options }));
    }
    return this.#writes.append(runId, { data, options });
  }
}
