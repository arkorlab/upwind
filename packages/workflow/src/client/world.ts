import { publishedFunctionEnv } from '@stayingupwind/core/paas';
import type {
  CreateEventParams,
  DeleteRunsDataRequest,
  GetChunksOptions,
  ListEventsByCorrelationIdParams,
  ListEventsParams,
  ListHooksParams,
  ListWorkflowRunsParams,
  ListWorkflowRunStepsParams,
  QueueBatchResult,
  QueueOptions,
  QueuePayload,
  ValidQueueName,
  WaitForTerminalRunStatusParams,
  World,
} from '@workflow/world';

import { bytesIn } from '../codec.ts';
import { eventTooLarge, hookNotFound, messageTooLarge, streamWriteTooLarge } from '../failures.ts';
import { MAX_MESSAGE_BYTES, MAX_PAYLOAD_BYTES, MAX_STREAM_WRITE_BYTES } from '../limits.ts';
import { routingRunId } from '../messages.ts';
import { holdableToken } from '../names.ts';
import {
  type CreateEventOptions,
  type QueueRequest,
  WORKFLOW_ENVIRONMENT,
  WORKFLOW_HOOK_TOKEN_BINDING,
  WORKFLOW_PROJECT_BINDING,
  WORKFLOW_RUN_BINDING,
  WORKFLOW_SPEC_VERSION,
  type WorkflowNamespaces,
  type WorldFailure,
} from '../protocol.ts';
import { runOfStartHook } from '../start-hook.ts';
import { inBatches } from './batches.ts';
import { Calls, refusalOf, refused } from './calls.ts';
import { deleteRunsData } from './delete-data.ts';
import { createQueueHandler, deliveryDeadline } from './deliveries.ts';
import { listRuns } from './run-list.ts';

/**
 * The World a deployment's Functions run the Workflow SDK against: every operation is a call of a
 * Durable Object of the project's World (`worker.ts`), over a binding of the Function's own.
 *
 * The adapter registers what `createWorld()` answers where the SDK looks for a World, before any
 * route runs, so an application configures nothing and imports nothing of this. Bundled into each of
 * a deployment's Functions, it imports nothing of the SDK's as it runs either: the SDK's own copy is
 * compiled into the application's chunks, out of reach.
 *
 * A run's object is named by the run's id, so whatever is about one run is a call straight to where
 * that run is kept. A hook is found by its token through the one object that token has, and a list of
 * runs through the one the project has.
 *
 * What is too large for the World is refused here, in the World's own words, before it is sent. Past
 * 32 MiB it would not reach the World to be refused (Workers RPC): that fails as a World that is not
 * there does, for which the SDK runs the step again, or the turn its run ends in, and what either
 * comes to is as large every time.
 */

/** The most of a stream that one call carries: half of what the run's object takes of one. */
const STREAM_CALL_BYTES = 8_000_000;

/** The first status that says the World failed, rather than refused. */
const SERVER_ERROR = 500;

const NOT_FOUND = 404;
const BAD_REQUEST = 400;

/**
 * The events that may be written twice, a call of which that broke off is made again: what the first
 * made is there for the second to be refused by, or answered with, and the SDK takes either for done.
 * A step that ran for minutes is not run again for the sake of its result then. A `step_started` is
 * not among them, which counts as a try of its step's every time.
 */
const REPEATABLE_EVENTS: ReadonlySet<string> = new Set([
  'hook_created',
  'run_cancelled',
  'run_completed',
  'run_created',
  'run_failed',
  'run_started',
  'step_completed',
  'step_created',
  'step_failed',
  'wait_completed',
  'wait_created',
]);

function mayWriteAgain(data: unknown, options: CreateEventOptions): boolean {
  const { eventType } = data as { readonly eventType?: unknown };
  return eventType === 'hook_received'
    ? options.resumeId !== undefined
    : REPEATABLE_EVENTS.has(String(eventType));
}

function boundTo(env: Readonly<Record<string, unknown>> | undefined, binding: string): unknown {
  const namespace = env?.[binding];
  if (typeof namespace !== 'object' || namespace === null) {
    throw new Error(
      `No workflow World is bound to this Function (${binding}). A deployment made by \`upwind deploy\` has one from its first request on: a workflow cannot be started as a module is loaded.`,
    );
  }
  return namespace;
}

/** The World's namespaces, as this Function is bound to them. */
function functionNamespaces(): WorkflowNamespaces {
  const env = publishedFunctionEnv();
  return {
    run: boundTo(env, WORKFLOW_RUN_BINDING) as WorkflowNamespaces['run'],
    hookToken: boundTo(env, WORKFLOW_HOOK_TOKEN_BINDING) as WorkflowNamespaces['hookToken'],
    project: boundTo(env, WORKFLOW_PROJECT_BINDING) as WorkflowNamespaces['project'],
  };
}

function deploymentId(): string {
  const id = process.env['NEXT_DEPLOYMENT_ID'];
  if (id === undefined || id === '') {
    throw new Error('This deployment names no deployment id (`NEXT_DEPLOYMENT_ID`)');
  }
  return id;
}

/** What of an event write's parameters the World reads. */
function optionsOf(params: CreateEventParams = {}): CreateEventOptions {
  const { eventCount, resolveData, resumeId, resumePayloadDigest, sinceCursor, skipPreload } =
    params;
  return { eventCount, resolveData, resumeId, resumePayloadDigest, sinceCursor, skipPreload };
}

function queueRequest(
  queueName: ValidQueueName,
  message: QueuePayload,
  { delaySeconds, deploymentId: target, idempotencyKey }: QueueOptions = {},
): QueueRequest {
  return {
    queueName,
    message,
    callerDeploymentId: deploymentId(),
    deploymentId: target,
    idempotencyKey,
    delaySeconds,
  };
}

async function queued(calls: Calls, request: QueueRequest): Promise<string> {
  const runId = routingRunId(request.message);
  if (runId === undefined) {
    throw refused('A queued message names the run it is for (`runId`)', BAD_REQUEST);
  }
  if (bytesIn(request.message) > MAX_MESSAGE_BYTES) {
    throw refusalOf(messageTooLarge());
  }
  const { messageId } = await calls.run(runId, (run) => run.enqueue(runId, request));
  return messageId;
}

/** A message of a batch, queued or not: one that was not is said so of, and fails none of the rest. */
async function queuedOrNot(calls: Calls, request: QueueRequest): Promise<QueueBatchResult> {
  try {
    return {
      messageId: (await queued(calls, request)) as NonNullable<QueueBatchResult['messageId']>,
    };
  } catch (error) {
    // A refusal says no status, or one of its caller's: only a World that failed says another.
    const { message, status = BAD_REQUEST } = error as WorldFailure;
    return { messageId: null, error: message, retryable: status >= SERVER_ERROR };
  }
}

/** `chunks` as calls of `STREAM_CALL_BYTES` at most, each of one chunk at least. */
function streamCalls(
  chunks: readonly (string | Uint8Array)[],
): (readonly (string | Uint8Array)[])[] {
  const calls: (string | Uint8Array)[][] = [];
  let bytes = 0;
  for (const chunk of chunks) {
    const size =
      typeof chunk === 'string' ? new TextEncoder().encode(chunk).byteLength : chunk.length;
    if (size > MAX_STREAM_WRITE_BYTES) {
      throw refusalOf(streamWriteTooLarge());
    }
    const last = calls.at(-1);
    if (last === undefined || bytes + size > STREAM_CALL_BYTES) {
      calls.push([chunk]);
      bytes = size;
    } else {
      last.push(chunk);
      bytes += size;
    }
  }
  return calls;
}

interface Resolving {
  readonly resolveData?: string;
}

/**
 * A World over the namespaces `connect` answers, asked for by every call.
 *
 * What the World answers is the SDK's own objects, made and typed as such where they are kept
 * (`run/`), and is `unknown` only on the way: the cast says that once, for all of them.
 */
export function createWorldOver(connect: () => WorkflowNamespaces): World {
  const calls = new Calls(connect);
  const writeStream = async (
    runId: string,
    name: string,
    chunks: readonly (string | Uint8Array)[],
  ): Promise<void> => {
    for (const each of streamCalls(chunks)) {
      // Made once: chunks written again would be there twice.
      await calls.run(
        runId,
        (run) => run.writeStream(runId, name, { chunks: each, close: false }),
        false,
      );
    }
  };
  const world = {
    specVersion: WORKFLOW_SPEC_VERSION,
    // Nothing but the World reaches the route a delivery is made to (`deliveries.ts`).
    queueAuthMode: 'skip',
    capabilities: {
      // A run's messages go to the deployment it was started on, which is kept until it has ended.
      deploymentAffinity: true,
      // A resume is written once under its id, however often it is sent.
      hookResumeDedup: true,
      // A hook that asks to be kept past its run (`minRetention`) keeps its token until then.
      hookRetention: { active: true },
      // A run is made with the hook its start asks for, or not at all (`start-hook.ts`).
      atomicStartHook: { active: true },
    },
    getEnvironment: () => WORKFLOW_ENVIRONMENT,
    getRuntimeDeadline: () => Promise.resolve(deliveryDeadline()),
    getDeploymentId: () => Promise.resolve(deploymentId()),
    resolveLatestDeploymentId: async () => {
      const caller = process.env['NEXT_DEPLOYMENT_ID'];
      const live = await calls.project((project) => project.liveDeployment(caller));
      if (live === undefined) {
        throw refused('No deployment of this project is live yet', NOT_FOUND);
      }
      return live;
    },

    queue: async (queueName: ValidQueueName, message: QueuePayload, opts?: QueueOptions) => {
      return {
        messageId: await queued(calls, queueRequest(queueName, message, opts)),
      };
    },
    queueBatch: async (
      queueName: ValidQueueName,
      messages: readonly { message: QueuePayload; opts?: QueueOptions }[],
    ) => {
      return inBatches(messages, ({ message, opts }) =>
        queuedOrNot(calls, queueRequest(queueName, message, opts)),
      );
    },
    isDeploymentUnavailableError: (error: unknown) =>
      (error as { readonly code?: unknown } | null)?.code === 'DEPLOYMENT_UNAVAILABLE',
    createQueueHandler,

    runs: {
      get: (runId: string, params?: Resolving) =>
        calls.run(runId, (run) => run.getRun(runId, params?.resolveData)),
      waitForTerminalStatus: (runId: string, params?: WaitForTerminalRunStatusParams) =>
        calls.run(runId, (run) => run.waitForRun(runId, params?.resolveData, params?.timeoutMs)),
      list: (params?: ListWorkflowRunsParams) => listRuns(calls, params),
      deleteDataMany: (request: DeleteRunsDataRequest) => deleteRunsData(calls, request),
    },
    steps: {
      get: (runId: string, stepId: string, params?: Resolving) =>
        calls.run(runId, (run) => run.getStep(runId, stepId, params?.resolveData)),
      list: ({ pagination, resolveData, runId }: ListWorkflowRunStepsParams) =>
        calls.run(runId, (run) => run.listSteps(runId, { pagination, resolveData })),
    },
    events: {
      create: async (runId: string | null, data: unknown, params?: CreateEventParams) => {
        if (runId === null) {
          throw refused('A run is made under an id of its caller’s here', BAD_REQUEST);
        }
        const bytes = bytesIn(data);
        if (bytes > MAX_PAYLOAD_BYTES) {
          throw refusalOf(eventTooLarge(bytes));
        }
        const options = optionsOf(params);
        return calls.run(
          runId,
          (run) => run.createEvent(runId, data, options),
          mayWriteAgain(data, options),
        );
      },
      get: (runId: string, eventId: string, params?: Resolving) =>
        calls.run(runId, (run) => run.getEvent(runId, eventId, params?.resolveData)),
      list: ({ pagination, resolveData, runId }: ListEventsParams) =>
        calls.run(runId, (run) => run.listEvents(runId, { pagination, resolveData })),
      listByCorrelationId: ({
        correlationId,
        pagination,
        resolveData,
        runId,
      }: ListEventsByCorrelationIdParams) => {
        return calls.run(runId, (run) =>
          run.listEvents(runId, { correlationId, pagination, resolveData }),
        );
      },
    },
    hooks: {
      get: async (hookId: string, params?: Resolving) => {
        // A run is asked for the hook it was started with; no other's id says whose it is.
        const runId = runOfStartHook(hookId);
        return calls.run(runId, (run) => run.startHook(runId, params?.resolveData));
      },
      getByToken: async (token: string) => {
        const owner = holdableToken(token)
          ? await calls.token(token, (hookToken) => hookToken.owner())
          : undefined;
        if (owner === undefined) {
          throw refusalOf(hookNotFound(token));
        }
        return calls.run(owner.runId, (run) => run.hookByToken(owner.runId, owner.hookId, token));
      },
      list: async ({ pagination, resolveData, runId }: ListHooksParams) => {
        if (runId === undefined) {
          throw refused('Hooks are listed for a run here (`runId`)', BAD_REQUEST);
        }
        return calls.run(runId, (run) => run.listHooks(runId, { pagination, resolveData }));
      },
    },
    streams: {
      write: (runId: string, name: string, chunk: string | Uint8Array) =>
        writeStream(runId, name, [chunk]),
      writeMulti: writeStream,
      close: async (runId: string, name: string) => {
        await calls.run(runId, (run) => run.writeStream(runId, name, { chunks: [], close: true }));
      },
      get: (runId: string, name: string, startIndex?: number) =>
        calls.run(runId, (run) => run.readStream(runId, name, startIndex)),
      list: async (runId: string) => [...(await calls.run(runId, (run) => run.listStreams(runId)))],
      getChunks: (runId: string, name: string, options?: GetChunksOptions) => {
        return calls.run(runId, (run) =>
          run.streamChunks(runId, name, { limit: options?.limit, cursor: options?.cursor }),
        );
      },
      getInfo: (runId: string, name: string) =>
        calls.run(runId, (run) => run.streamInfo(runId, name)),
    },
  };
  return world as unknown as World;
}

/** The World of the deployment this is built into, which the adapter registers with the SDK. */
export function createWorld(): World {
  return createWorldOver(functionNamespaces);
}
