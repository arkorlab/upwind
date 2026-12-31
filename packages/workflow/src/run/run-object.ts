import type { DeleteRunDataResult } from '@workflow/world';
import { DurableObject } from 'cloudflare:workers';

import { encodedSize } from '../codec.ts';
import type { RunObject, RunStanding, WorkflowEnv } from '../env.ts';
import { eventRequestOf, requireDelay } from '../event-request.ts';
import { type EventData, hasEnded, startHookOf } from '../events.ts';
import { outcomeOf, runNotFound } from '../failures.ts';
import { START_GRACE_MS } from '../limits.ts';
import { createLogger, detailOf, type Logger } from '../logger.ts';
import { isHealthCheck, queuedPayload, runInputOf } from '../messages.ts';
import {
  requireIdempotencyKey,
  requireNameIfGiven,
  requireQueueName,
  requireRunId,
  requireStreamName,
} from '../names.ts';
import {
  type ChunkQuery,
  type CreateEventOptions,
  type EntityQuery,
  type EventQuery,
  type QueueRequest,
  type StreamWrite,
  WORKFLOW_PROJECT_NAME_BINDING,
  WORKFLOW_RUN_BINDING,
  type WorldOutcome,
} from '../protocol.ts';
import type { SchemaOnDemand } from '../schema-on-demand.ts';
import { projectStub } from '../stubs.ts';
import { msOf, SECOND_MS } from '../time.ts';
import { Admission, startOf } from './admission.ts';
import { ObjectAlarm, type Wake } from './alarm.ts';
import { Books } from './books.ts';
import { Deliveries } from './deliveries.ts';
import { runFailed, START_NOT_QUEUED } from './delivery.ts';
import { EndWaiters } from './end-waiters.ts';
import { deletionOf } from './guards.ts';
import { createEvent, type Written } from './machine.ts';
import { type Delivery, RunQueue } from './queue.ts';
import {
  chunksPage,
  eventOf,
  eventsPage,
  hookByTokenOf,
  hooksPage,
  startHookOfRun,
  stepOf,
  stepsPage,
} from './reads.ts';
import { runDatabase, streamDatabase } from './schema.ts';
import { chunkBytes, liveStream, Streams, StreamWaiters } from './streams.ts';
import { type KeptRun, RunTables, type TurnedDown, type UnmadeStart } from './tables.ts';
import { type Append, EventWriter } from './writer.ts';

/** How long a run is left running before the project is told: most that end soon, end first. */
const RUNNING_FOR_SECONDS = 2;
const RUNNING_FOR_MS = RUNNING_FOR_SECONDS * SECOND_MS;

/**
 * One run of the Workflow SDK's: its event log and what that folds to (`machine.ts`), its streams
 * (`streams.ts`), its queue (`queue.ts`), and what it owes elsewhere (`books.ts`). Named by the run's
 * id, and placed near whoever started the run, where its deliveries are made from as well.
 *
 * Every method a deployment calls answers an outcome (`WorldOutcome`), so that a refusal crosses the
 * binding as the SDK's own named error rather than as what a thrown one keeps of itself over RPC.
 */
export class WorkflowRun extends DurableObject<WorkflowEnv> implements RunObject {
  readonly #database: SchemaOnDemand;
  readonly #streamDatabase: SchemaOnDemand;
  readonly #tables: RunTables;
  readonly #queue: RunQueue;
  readonly #streams: Streams;
  readonly #books: Books;
  readonly #admission: Admission;
  readonly #writer: EventWriter;
  readonly #deliveries: Deliveries;
  readonly #alarm: ObjectAlarm;
  readonly #endWaiters = new EndWaiters();
  #streamWaiters = new StreamWaiters();
  #logger: Logger = createLogger();
  #reporting: ReturnType<typeof setTimeout> | undefined;

  constructor(ctx: DurableObjectState, env: WorkflowEnv) {
    super(ctx, env);
    this.#database = runDatabase(ctx.storage);
    this.#streamDatabase = streamDatabase(ctx.storage);
    this.#tables = new RunTables(this.#database);
    this.#queue = new RunQueue(this.#database);
    this.#streams = new Streams(this.#streamDatabase, this.#tables);
    this.#books = new Books(env, this.#tables);
    this.#admission = new Admission(env, this.#tables);
    this.#writer = new EventWriter(env, this.#tables, this.#admission, {
      append: (runId, write) => this.#append(runId, write),
      turnDown: (runId, token, why) => {
        this.#turnDown(runId, token, why);
      },
    });
    this.#deliveries = new Deliveries(env, this.#tables, this.#queue, (errorCode) => {
      this.#failRun(errorCode);
    });
    this.#alarm = new ObjectAlarm(ctx.storage, (lateMs) => {
      this.#logger.warn('an alarm has not come, and is set again', { lateMs });
    });
  }

  /**
   * Hold a call to the run this object is for: one that names another is a fault of its caller's. And
   * see to the alarm where it may be lost: a run that stands still is called by nobody but those who
   * ask after it.
   */
  #check(runId: string): void {
    requireRunId(runId);
    const id = this.env[WORKFLOW_RUN_BINDING].idFromName(runId) as DurableObjectId;
    if (!id.equals(this.ctx.id)) {
      throw new Error(`a run's object was asked for as ${runId}`);
    }
    this.#logger = createLogger({ runId });
    if (this.#alarm.isInDoubt(Date.now())) {
      this.ctx.waitUntil(this.#schedule());
    }
  }

  #read<T>(runId: string, read: () => T): Promise<WorldOutcome<T>> {
    return outcomeOf(() => {
      this.#check(runId);
      return read();
    });
  }

  #run(runId: string): KeptRun {
    const run = this.#tables.run();
    if (run === undefined) {
      throw runNotFound(runId);
    }
    return run;
  }

  /** What is held in memory of the rows, read again: they were taken back, or are gone. */
  #forget(): void {
    this.#database.forget();
    this.#streamDatabase.forget();
    this.#tables.forget();
    this.#queue.forget();
    this.#streams.forget();
    this.#books.tokensChanged();
  }

  /** Write in one transaction, as of one moment. */
  #write<T>(work: (now: number) => T): T {
    const now = Date.now();
    try {
      return this.#database.transaction(() => work(now));
    } catch (error) {
      this.#forget();
      throw error;
    }
  }

  /** Delete what the run carried, in the write that ends it or in one after. */
  #erase(now: number): void {
    this.#tables.erase(now);
    this.#streams.erase();
  }

  #append(runId: string, write: Append): Written {
    const project = this.env[WORKFLOW_PROJECT_NAME_BINDING];
    const written = this.#write((now) => {
      const context = { tables: this.#tables, runId, project, now };
      const outcome = createEvent(context, write.data, write.options, write.tokenHolder);
      if (outcome.ended) {
        this.#queue.drop(now);
        if (this.#tables.erased()) {
          this.#erase(now);
        }
      }
      return outcome;
    });
    if (written.ended || write.data.eventType === 'hook_disposed') {
      this.#books.tokensChanged();
      this.#settleBooks();
    } else {
      this.#settleBooksSoon();
    }
    if (written.ended) {
      this.#endWaiters.wake();
      if (this.#tables.erased()) {
        this.#streamWaiters.wakeAll();
      }
    }
    return written;
  }

  /** Note why no run is ever made of a start, and keep nothing else of it. */
  #turnDown(runId: string, token: string, turnedDown: TurnedDown): void {
    this.#write((now) => {
      this.#tables.keepUnmade(runId, now, { token, turnedDown });
      this.#queue.drop(now);
      this.#streams.erase();
    });
    this.#streamWaiters.wakeAll();
    this.ctx.waitUntil(this.#unlist(runId));
  }

  /** Take a run that is never made off the project's list, where its start was let in. */
  async #unlist(runId: string): Promise<void> {
    try {
      await projectStub(this.env).forget(runId);
    } catch (error) {
      // Seen to again as this object is deleted, in a day.
      this.#logger.warn('a run that is never made stays listed', { detail: detailOf(error) });
    }
  }

  async #seeToBooks(): Promise<void> {
    await this.#books.settle(this.#logger);
    await this.#schedule();
  }

  /** See to what the run owes elsewhere now, beside whatever the object is doing. */
  #settleBooks(): void {
    if (this.#reporting !== undefined) {
      clearTimeout(this.#reporting);
      this.#reporting = undefined;
    }
    this.ctx.waitUntil(this.#seeToBooks());
  }

  /** The same in a moment, for a run that has only begun. */
  #settleBooksSoon(): void {
    if (this.#reporting === undefined && this.#books.owes()) {
      this.#reporting = setTimeout(() => {
        this.#settleBooks();
      }, RUNNING_FOR_MS);
    }
  }

  /** When the object deletes itself, or gives up on a run nothing was queued to start. */
  #deadline(now: number): number | undefined {
    const run = this.#tables.run();
    if (run === undefined) {
      return this.#tables.unmade()?.purgeAt;
    }
    if (run.entity.status === 'pending' && !this.#queue.hasOpen(now)) {
      return msOf(run.entity.createdAt) + START_GRACE_MS;
    }
    return run.purgeAt;
  }

  /** When the object is to be woken for what is due next. */
  #nextWake(now: number): Wake | undefined {
    const out = this.#queue.hasOut();
    const wakes = [
      this.#queue.wakeAt(now),
      this.#books.wakeAt(now),
      // Not while a message is out: the end of it comes back here.
      out ? undefined : this.#deadline(now),
    ].filter((at) => at !== undefined);
    return wakes.length === 0
      ? undefined
      : { at: Math.min(...wakes), moves: out || this.#books.owes() };
  }

  async #schedule(): Promise<void> {
    if (this.#database.exists()) {
      await this.#alarm.set((now) => this.#nextWake(now));
    }
  }

  /** Keep an object that holds no run, for as long as one may still come, or its stream be read. */
  #keepWithoutRun(now: number, runId: string, start: UnmadeStart = {}): void {
    const unmade = this.#tables.unmade();
    if (
      this.#tables.run() === undefined &&
      (unmade === undefined || (start.startOn !== undefined && unmade.startOn !== start.startOn))
    ) {
      this.#tables.keepUnmade(runId, now, start);
    }
  }

  #enqueue(runId: string, request: QueueRequest, start: EventData | undefined): string {
    if (this.#tables.over() || this.#tables.turnedDown() !== undefined) {
      // Taken, and moot: the SDK's handler does nothing for a run that has ended, or is never made.
      return `msg_${crypto.randomUUID()}`;
    }
    const { callerDeploymentId, idempotencyKey, message, queueName } = request;
    const startOn = start === undefined ? undefined : startOf(start).deploymentId;
    const token = startHookOf({ eventData: start })?.['token'] as string | undefined;
    const deploymentId =
      this.#tables.run()?.entity.deploymentId ??
      startOn ??
      request.deploymentId ??
      callerDeploymentId;
    const payload = queuedPayload({ queueName, message, deploymentId });
    return this.#write((now) => {
      const dueAt = now + requireDelay(request.delaySeconds, now);
      this.#keepWithoutRun(now, runId, { startOn, token });
      return (
        this.#queue.existing(idempotencyKey, now) ??
        this.#queue.add({ payload, bytes: encodedSize(payload), dueAt, idempotencyKey, now })
      );
    });
  }

  async #deliver(delivery: Delivery): Promise<void> {
    await this.#deliveries.make(delivery, this.#logger);
    await this.#schedule();
  }

  /** End the run for a reason of the World's own, where it has not ended. */
  #failRun(errorCode: string): void {
    const run = this.#tables.run();
    if (run !== undefined && !hasEnded(run.entity)) {
      this.#append(run.entity.runId, { data: runFailed(errorCode), options: {} });
    }
  }

  /**
   * Delete the run, thirty days after it ended, or an object that never came to hold one: what it
   * holds elsewhere first, so that nothing is left behind that only its own rows would tell of.
   */
  async #purge(): Promise<void> {
    const runId = this.#tables.run()?.entity.runId ?? this.#tables.unmade()?.runId;
    this.#books.tokensChanged();
    await this.#books.settle(this.#logger);
    if (this.#books.owes()) {
      throw new Error('what the run holds elsewhere is not given back yet');
    }
    if (runId !== undefined) {
      await projectStub(this.env).forget(runId);
    }
    await this.#alarm.clear();
    await this.ctx.storage.deleteAll();
    this.#forget();
    this.#streamWaiters.close();
    this.#streamWaiters = new StreamWaiters();
    this.#endWaiters.wake();
  }

  /**
   * One thing that is due. One delivery to an alarm, since a request may lead to no more than 32
   * calls of other Workers (Service bindings), the ones a step makes among them: a delivery shares
   * them with no other.
   */
  async #work(now: number): Promise<void> {
    const delivery = this.#queue.begin(now);
    if (delivery !== undefined) {
      // Not waited for: the messages that fall due behind it are not held up by it.
      this.ctx.waitUntil(this.#deliver(delivery));
      return;
    }
    const deadline = this.#queue.hasOut() ? undefined : this.#deadline(now);
    if (deadline === undefined || deadline > now) {
      if (this.#books.due(now)) {
        await this.#books.settle(this.#logger);
      }
      return;
    }
    if (this.#tables.run()?.entity.status === 'pending') {
      this.#failRun(START_NOT_QUEUED);
      return;
    }
    await this.#purge();
  }

  // ---- Events --------------------------------------------------------------------------------

  createEvent(
    runId: string,
    data: unknown,
    options: CreateEventOptions,
  ): Promise<WorldOutcome<unknown>> {
    return outcomeOf(async () => {
      this.#check(runId);
      const request = eventRequestOf(data);
      requireNameIfGiven('A resume’s id', options.resumeId);
      requireNameIfGiven('A resume’s digest', options.resumePayloadDigest);
      try {
        const written = await this.#writer.write(runId, request, options);
        return written.result;
      } finally {
        // After every write, a repeat's as well: one whose alarm failed to be set after it was kept,
        // its caller told of a fault and trying again, has it set then. And after one refused, which
        // may be kept too (`#turnDown`).
        await this.#schedule();
      }
    });
  }

  getEvent(runId: string, eventId: string, resolveData?: string): Promise<WorldOutcome<unknown>> {
    return this.#read(runId, () => eventOf(this.#tables, eventId, resolveData));
  }

  listEvents(runId: string, query: EventQuery): Promise<WorldOutcome<unknown>> {
    return this.#read(runId, () => eventsPage(this.#tables, query));
  }

  // ---- The run, its steps and its hooks ------------------------------------------------------

  getRun(runId: string, resolveData?: string): Promise<WorldOutcome<unknown>> {
    return this.#read(runId, () => this.#tables.whole(this.#run(runId), resolveData));
  }

  /** The run once it has ended, or as it stands when `timeoutMs` runs out. */
  waitForRun(
    runId: string,
    resolveData: string | undefined,
    timeoutMs: number | undefined,
  ): Promise<WorldOutcome<unknown>> {
    return outcomeOf(async () => {
      this.#check(runId);
      if (!hasEnded(this.#run(runId).entity)) {
        await this.#endWaiters.wait(timeoutMs);
      }
      return this.#tables.whole(this.#run(runId), resolveData);
    });
  }

  getStep(runId: string, stepId: string, resolveData?: string): Promise<WorldOutcome<unknown>> {
    return this.#read(runId, () => stepOf(this.#tables, stepId, resolveData));
  }

  listSteps(runId: string, query: EntityQuery): Promise<WorldOutcome<unknown>> {
    return this.#read(runId, () => stepsPage(this.#tables, query));
  }

  hookByToken(runId: string, hookId: string, token: string): Promise<WorldOutcome<unknown>> {
    return this.#read(runId, () => hookByTokenOf(this.#tables, hookId, token));
  }

  startHook(runId: string, resolveData?: string): Promise<WorldOutcome<unknown>> {
    return this.#read(runId, () => startHookOfRun(this.#tables, runId, resolveData));
  }

  listHooks(runId: string, query: EntityQuery): Promise<WorldOutcome<unknown>> {
    return this.#read(runId, () => hooksPage(this.#tables, query));
  }

  hookState(hookId: string, token: string): Promise<'held' | 'gone' | 'unknown'> {
    return Promise.resolve(this.#tables.hookState(hookId, token, Date.now()));
  }

  /**
   * Delete what the run carried, where it has ended, and leave what there was of it: its log, its
   * steps and its hooks, and its streams by their names, as the SDK has it of a run whose data
   * expired. In one write, so that none of it is ever left behind for a second.
   */
  deleteData(runId: string): Promise<WorldOutcome<DeleteRunDataResult>> {
    return outcomeOf(() => {
      this.#check(runId);
      const result = deletionOf(this.#tables, runId);
      if (result.outcome === 'deleted') {
        this.#write((now) => {
          this.#erase(now);
        });
        this.#streamWaiters.wakeAll();
      }
      return result;
    });
  }

  standing(): Promise<RunStanding> {
    if (this.#tables.over()) {
      return Promise.resolve('ended');
    }
    const starts = this.#tables.unmade()?.startOn !== undefined;
    return Promise.resolve(starts || this.#tables.run() !== undefined ? 'unfinished' : 'absent');
  }

  // ---- Streams -------------------------------------------------------------------------------

  writeStream(runId: string, name: string, write: StreamWrite): Promise<WorldOutcome<null>> {
    return outcomeOf(async () => {
      this.#check(runId);
      requireStreamName(name);
      const chunks = chunkBytes(write.chunks);
      this.#write((now) => {
        // Taken for a run that is not there, too: what `start()` was given to stream may come before
        // the run it was given to, and a health check answers on a stream that has none.
        this.#keepWithoutRun(now, runId);
        this.#streams.write(name, chunks, write.close);
      });
      this.#streamWaiters.wake(name);
      await this.#schedule();
      return null;
    });
  }

  readStream(
    runId: string,
    name: string,
    startIndex = 0,
  ): Promise<WorldOutcome<ReadableStream<Uint8Array>>> {
    return this.#read(runId, () => {
      requireStreamName(name);
      // A run that is not there, or no longer is: a reader would wait for a write that never comes.
      if (this.#tables.unmade() === undefined) {
        this.#run(runId);
      }
      return liveStream(this.#streams, this.#streamWaiters, name, startIndex);
    });
  }

  listStreams(runId: string): Promise<WorldOutcome<readonly string[]>> {
    return this.#read(runId, () => this.#streams.names());
  }

  streamChunks(runId: string, name: string, query: ChunkQuery): Promise<WorldOutcome<unknown>> {
    return this.#read(runId, () => {
      requireStreamName(name);
      return chunksPage(this.#streams, name, query);
    });
  }

  streamInfo(runId: string, name: string): Promise<WorldOutcome<unknown>> {
    return this.#read(runId, () => {
      requireStreamName(name);
      return this.#streams.info(name);
    });
  }

  // ---- The queue -----------------------------------------------------------------------------

  /**
   * Queue a message of the SDK's for the deployment the run is on, or, where there is no run, for the
   * one it names. One sent again under its key is the message it repeats, before anything a new one
   * is held to: a start whose answer was lost is not refused for what changed since.
   */
  enqueue(
    runId: string,
    request: QueueRequest,
  ): Promise<WorldOutcome<{ readonly messageId: string }>> {
    return outcomeOf(async () => {
      this.#check(runId);
      requireQueueName(request.queueName);
      requireIdempotencyKey(request.idempotencyKey);
      const start = runInputOf(request.message);
      // An object that holds no run takes a message that may make one, or one that needs none: any
      // other is for a run nobody made.
      if (start === undefined && !isHealthCheck(request.message)) {
        this.#run(runId);
      }
      const repeated = this.#queue.existing(request.idempotencyKey, Date.now());
      if (
        repeated === undefined &&
        start !== undefined &&
        this.#tables.turnedDown() === undefined
      ) {
        // Held to what the start's own event is: a turn of it that was taken where that is refused
        // would be delivered again and again, and never make the run.
        eventRequestOf({ eventType: 'run_created', eventData: start });
        await this.#admission.require(runId, startOf(start));
      }
      const messageId = repeated ?? this.#enqueue(runId, request, start);
      await this.#schedule();
      return { messageId };
    });
  }

  // ---- The alarm -----------------------------------------------------------------------------

  override async alarm(info?: AlarmInvocationInfo): Promise<void> {
    this.#alarm.wentOff(info?.scheduledTime ?? Date.now());
    const runId = this.#tables.run()?.entity.runId ?? this.#tables.unmade()?.runId;
    this.#logger = createLogger({ runId });
    try {
      await this.#work(Date.now());
    } catch (error) {
      this.#logger.error('alarm failed', { detail: detailOf(error) });
      this.#alarm.failed();
    }
    await this.#schedule();
  }
}
