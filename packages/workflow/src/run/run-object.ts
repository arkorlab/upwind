import type { AnyEventRequest } from '@workflow/world';
import { DurableObject } from 'cloudflare:workers';

import { encodedSize } from '../codec.ts';
import type { RunObject, RunStanding, WorkflowEnv } from '../env.ts';
import { eventRequestOf, requireDelay } from '../event-request.ts';
import { type EventData, eventDataOf, hasEnded } from '../events.ts';
import { outcomeOf, runNotFound } from '../failures.ts';
import { START_GRACE_MS, WITHOUT_RUN_RETENTION_MS } from '../limits.ts';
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
  WORKFLOW_DISPATCH_BINDING,
  WORKFLOW_PROJECT_NAME_BINDING,
  WORKFLOW_RUN_BINDING,
  type WorldOutcome,
} from '../protocol.ts';
import type { SchemaOnDemand } from '../schema-on-demand.ts';
import { projectStub, tokenStub } from '../stubs.ts';
import { msOf, SECOND_MS } from '../time.ts';
import { Admission, startOf } from './admission.ts';
import { ObjectAlarm, type Wake } from './alarm.ts';
import { Books } from './books.ts';
import {
  againAfterMs,
  type Answer,
  deliver,
  DELIVERY_FAILED,
  DEPLOYMENT_RETIRED,
  longMissing,
  runFailed,
  START_NOT_QUEUED,
} from './delivery.ts';
import { EndWaiters } from './end-waiters.ts';
import { createEvent, type Written } from './machine.ts';
import { type Delivery, RunQueue } from './queue.ts';
import {
  chunksPage,
  eventOf,
  eventsPage,
  hookByTokenOf,
  hooksPage,
  stepOf,
  stepsPage,
} from './reads.ts';
import { runDatabase, streamDatabase } from './schema.ts';
import { chunkBytes, liveStream, Streams, StreamWaiters } from './streams.ts';
import { type KeptRun, RunTables } from './tables.ts';
import { claimToken } from './tokens.ts';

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
    this.#alarm = new ObjectAlarm(ctx.storage);
  }

  /** Hold a call to the run this object is for: one that names another is a fault of its caller's. */
  #check(runId: string): void {
    requireRunId(runId);
    const id = this.env[WORKFLOW_RUN_BINDING].idFromName(runId) as DurableObjectId;
    if (!id.equals(this.ctx.id)) {
      throw new Error(`a run's object was asked for as ${runId}`);
    }
    this.#logger = createLogger({ runId });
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

  /** What a write that ends the run does besides, in the write itself. */
  #ending(now: number): void {
    // Whatever waits is moot: the SDK's handler does nothing for a run that has ended.
    this.#queue.dropWaiting(now);
    if (this.#tables.run()?.entity.expiredAt !== undefined) {
      this.#tables.erase();
      this.#streams.erase();
    }
  }

  #append(
    runId: string,
    write: {
      readonly data: AnyEventRequest;
      readonly options: CreateEventOptions;
      readonly tokenHolder?: string | undefined;
    },
  ): Written {
    const project = this.env[WORKFLOW_PROJECT_NAME_BINDING];
    const written = this.#write((now) => {
      const context = { tables: this.#tables, runId, project, now };
      const outcome = createEvent(context, write.data, write.options, write.tokenHolder);
      if (outcome.ended) {
        this.#ending(now);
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
    }
    return written;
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
  #keepWithoutRun(now: number, runId: string, startOn?: string): void {
    const unmade = this.#tables.unmade();
    if (
      this.#tables.run() === undefined &&
      (unmade === undefined || (startOn !== undefined && unmade.startOn !== startOn))
    ) {
      this.#tables.putUnmade({
        runId,
        purgeAt: unmade?.purgeAt ?? now + WITHOUT_RUN_RETENTION_MS,
        startOn: startOn ?? unmade?.startOn,
      });
    }
  }

  async #createHook(
    runId: string,
    data: AnyEventRequest & { readonly eventType: 'hook_created' },
    options: CreateEventOptions,
  ): Promise<Written> {
    const hookId = data.correlationId;
    const { token } = data.eventData;
    const claim = await claimToken(this.env, this.#tables, { runId, hookId, token });
    try {
      return this.#append(runId, { data, options, tokenHolder: claim.holder });
    } catch (error) {
      // Refused: the token taken for it goes back. Not one the hook has all the same, where this is
      // a write that went through before and whose answer was lost.
      if (claim.taken && this.#tables.hookState(hookId, token) !== 'held') {
        await tokenStub(this.env, token).release({ runId, hookId });
      }
      throw error;
    }
  }

  async #createEvent(
    runId: string,
    data: AnyEventRequest,
    options: CreateEventOptions,
  ): Promise<Written> {
    if (data.eventType === 'hook_created') {
      return this.#createHook(runId, data, options);
    }
    if (data.eventType === 'run_created') {
      await this.#admission.require(runId, startOf(eventDataOf(data)));
    }
    // A run made by its `run_started` is made only where that start's first turn was let in, and on
    // the deployment it was let in on.
    if (
      data.eventType === 'run_started' &&
      this.#tables.run() === undefined &&
      this.#tables.unmade()?.startOn !== eventDataOf(data)?.['deploymentId']
    ) {
      throw runNotFound(runId);
    }
    return this.#append(runId, { data, options });
  }

  #enqueue(runId: string, request: QueueRequest, start: EventData | undefined): string {
    if (this.#tables.over()) {
      // Taken, and moot: the SDK's handler does nothing for a run that has ended.
      return `msg_${crypto.randomUUID()}`;
    }
    const { callerDeploymentId, idempotencyKey, message, queueName } = request;
    const startOn = start === undefined ? undefined : startOf(start).deploymentId;
    const deploymentId =
      this.#tables.run()?.entity.deploymentId ??
      startOn ??
      request.deploymentId ??
      callerDeploymentId;
    const payload = queuedPayload({ queueName, message, deploymentId });
    return this.#write((now) => {
      const dueAt = now + requireDelay(request.delaySeconds, now);
      this.#keepWithoutRun(now, runId, startOn);
      return (
        this.#queue.existing(idempotencyKey, now) ??
        this.#queue.add({ payload, bytes: encodedSize(payload), dueAt, idempotencyKey, now })
      );
    });
  }

  /** What becomes of a message once its delivery came to something. */
  async #settleDelivery(delivery: Delivery, answer: Answer): Promise<void> {
    const { deploymentId, key } = delivery;
    if (answer.kind === 'taken' || this.#tables.over()) {
      this.#queue.taken(key, Date.now());
      return;
    }
    if (answer.kind === 'wanted') {
      const now = Date.now();
      this.#queue.wanted(key, now + answer.afterMs, now);
      return;
    }
    const missing = answer.kind === 'missing';
    const gone =
      missing && longMissing(delivery) && !(await projectStub(this.env).holds(deploymentId));
    const now = Date.now();
    const afterMs = gone ? undefined : againAfterMs(answer.kind, delivery);
    if (afterMs === undefined) {
      this.#logger.error('delivery given up', { deploymentId, attempt: delivery.attempt, missing });
      this.#failRun(missing ? DEPLOYMENT_RETIRED : DELIVERY_FAILED);
      this.#queue.taken(key, now);
    } else if (missing) {
      this.#queue.missed(key, now + afterMs, now);
    } else {
      this.#queue.again(key, now + afterMs, now);
    }
  }

  async #deliver(delivery: Delivery): Promise<void> {
    const answer = await deliver(this.env[WORKFLOW_DISPATCH_BINDING], delivery, this.#logger);
    try {
      await this.#settleDelivery(delivery, answer);
    } catch (error) {
      // The project could not be asked about a deployment, or the rows not be written: the message
      // goes again, as one whose delivery came to nothing.
      this.#logger.warn('delivery not settled', { detail: detailOf(error) });
      const now = Date.now();
      this.#queue.again(delivery.key, now + (againAfterMs('unanswered', delivery) ?? 0), now);
    }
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
      const written = await this.#createEvent(runId, request, options);
      // After every write, a repeat's as well: one whose alarm failed to be set after it was kept,
      // its caller told of a fault and trying again, has it set then.
      await this.#schedule();
      return written.result;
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

  listHooks(runId: string, query: EntityQuery): Promise<WorldOutcome<unknown>> {
    return this.#read(runId, () => hooksPage(this.#tables, query));
  }

  hookState(hookId: string, token: string): Promise<'held' | 'gone' | 'unknown'> {
    return Promise.resolve(this.#tables.hookState(hookId, token));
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
      if (repeated === undefined && start !== undefined) {
        await this.#admission.require(runId, startOf(start));
      }
      const messageId = repeated ?? this.#enqueue(runId, request, start);
      await this.#schedule();
      return { messageId };
    });
  }

  // ---- The alarm -----------------------------------------------------------------------------

  override async alarm(): Promise<void> {
    this.#alarm.wentOff();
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
