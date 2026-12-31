/**
 * What a deployment's World client (`client/world.ts`) and the project's World (`worker.ts`) say to
 * each other, and what the World says to the workflow Function it delivers a run's messages to.
 *
 * The objects that cross are the Workflow SDK's own — events, runs, steps, hooks — typed here as
 * `unknown`: the client hands them to the SDK as they came, and the World reads only the fields it
 * keeps.
 *
 * More than one release of this is always in use at once. The client is built into each deployment
 * and stays the one it was built with for as long as that deployment has a Function up, which for a
 * workflow Function is until its last run ends; the World is the project's, and is replaced by the
 * deploy that ships a newer one. So the World goes on taking what every client still out there
 * sends: a call changes by a new one being added beside it, and the old one goes only once no
 * deployment can still make it.
 */

/** The namespaces of the World's objects, as a deployment's Functions are bound to them. */
export const WORKFLOW_RUN_BINDING = 'UPWIND_WORKFLOW_RUN';
export const WORKFLOW_HOOK_TOKEN_BINDING = 'UPWIND_WORKFLOW_HOOK_TOKEN';
export const WORKFLOW_PROJECT_BINDING = 'UPWIND_WORKFLOW_PROJECT';

/** The classes behind them, as `worker.ts` exports them and an upload's migration names them. */
export const WORKFLOW_RUN_CLASS = 'WorkflowRun';
export const WORKFLOW_HOOK_TOKEN_CLASS = 'WorkflowHookToken';
export const WORKFLOW_PROJECT_CLASS = 'WorkflowProject';

/** The class behind each namespace, which every Function of a build that uses the SDK is bound to. */
export const WORKFLOW_NAMESPACE_CLASSES: Readonly<Record<string, string>> = {
  [WORKFLOW_RUN_BINDING]: WORKFLOW_RUN_CLASS,
  [WORKFLOW_HOOK_TOKEN_BINDING]: WORKFLOW_HOOK_TOKEN_CLASS,
  [WORKFLOW_PROJECT_BINDING]: WORKFLOW_PROJECT_CLASS,
};

/**
 * What the World's Worker is uploaded with: its objects then stay up while a delivery they made is
 * under way, which is minutes for a step that runs as long, where they would otherwise be let go of
 * after a couple of them with nothing else to do.
 */
export const WORKFLOW_COMPATIBILITY_FLAGS: readonly string[] = [
  'durable_object_io_tasks_prevent_eviction',
];

/** What the World itself is bound to: the project's name, and the Worker that dispatches. */
export const WORKFLOW_PROJECT_NAME_BINDING = 'UPWIND_PROJECT';
export const WORKFLOW_DISPATCH_BINDING = 'UPWIND_WORKFLOW_DISPATCH';

/** The one object of `WorkflowProject` a project has: each project's World is a Worker of its own. */
export const WORKFLOW_PROJECT_OBJECT = 'project';

/**
 * The protocol of the Workflow SDK the World speaks, which its `World.specVersion` declares and the
 * runs it makes are stamped with. Version 8 is what every release from 5.0.0 on can run against: a
 * later one asks for more than this World keeps — an in-band writer fence, rate limits, locks — and
 * the SDK refuses those by name where a World does not offer them, before it writes anything.
 */
export const WORKFLOW_SPEC_VERSION = 8;

/** The environment every run of a self-hosted project is in: it has the one. */
export const WORKFLOW_ENVIRONMENT = 'production';

/**
 * What a run's id may be: the SDK's own — `wrun_` and a ULID, or `wrun_hc_` and one for a health
 * check's — and nothing longer or stranger.
 */
export const WORKFLOW_RUN_ID = /^[\w-]{1,128}$/u;

// The headers a delivery carries to the workflow Function. Not `x-arkor-*`: a delivery never passes
// the edge, but the runtime takes that prefix for the edge's own (`@stayingupwind/core`).

/** The queue's name, URI-encoded: it names the workflow's file, in whatever script that is written. */
export const DELIVERY_QUEUE_HEADER = 'x-workflow-queue-name';
export const DELIVERY_MESSAGE_HEADER = 'x-workflow-message-id';
/** Which delivery of its message this is, as the SDK counts them (`run/queue.ts`). */
export const DELIVERY_ATTEMPT_HEADER = 'x-workflow-message-attempt';
/** When the World stops waiting for this delivery, as milliseconds since the epoch. */
export const DELIVERY_DEADLINE_HEADER = 'x-workflow-deadline';

/** The deployment a delivery is for, as the World names it to the dispatcher. */
export const DISPATCH_DEPLOYMENT_HEADER = 'x-workflow-deployment';
/** What the dispatcher answers with where it holds no Function of that deployment. */
export const DISPATCH_MISSING_HEADER = 'x-workflow-dispatch-missing';

const SECOND_MS = 1000;
/**
 * How long one delivery may run: thirteen and a half minutes. Vercel's own ceiling for a function is
 * 800 seconds, so a step written for it fits. A Durable Object is kept up by an outstanding request
 * for fifteen minutes at most, which leaves the answer room to come back. The SDK sizes the steps it
 * runs inside one delivery by the deadline it is told (`getRuntimeDeadline`).
 */
const DELIVERY_BUDGET_SECONDS = 810;
export const DELIVERY_BUDGET_MS = DELIVERY_BUDGET_SECONDS * SECOND_MS;

/**
 * An error as it crosses the binding. The SDK knows its errors by name
 * (`EntityConflictError.is(error)` reads `error.name`), so the name and the fields its handlers read
 * are what is carried, and the client builds an error of that name back.
 */
export interface WorldFailure {
  readonly name: string;
  readonly message: string;
  readonly status?: number | undefined;
  readonly code?: string | undefined;
  readonly retryAfter?: number | undefined;
  readonly runId?: string | undefined;
  readonly token?: string | undefined;
  /** For a hook's token held by another run: that run. */
  readonly conflictingRunId?: string | undefined;
  /** Why a refusal has its `code`, where that alone does not say. */
  readonly reason?: string | undefined;
}

/**
 * What every call of the World answers: a value, or a refusal. A refusal is never thrown: it is an
 * answer the SDK acts on, and what a thrown error keeps of itself over RPC is not something to rest
 * that on. What is thrown is a fault, and says nothing of whether the call took effect.
 */
export type WorldOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: WorldFailure };

/** The parameters of an event write that cross the binding; a function among them does not. */
export interface CreateEventOptions {
  readonly resolveData?: string | undefined;
  readonly eventCount?: number | undefined;
  readonly sinceCursor?: string | undefined;
  readonly skipPreload?: boolean | undefined;
  readonly resumeId?: string | undefined;
  readonly resumePayloadDigest?: string | undefined;
}

/** A message for the queue, as `Queue.queue` takes it, and the deployment it was queued from. */
export interface QueueRequest {
  readonly queueName: string;
  readonly message: unknown;
  readonly callerDeploymentId: string;
  readonly deploymentId?: string | undefined;
  readonly idempotencyKey?: string | undefined;
  readonly delaySeconds?: number | undefined;
}

/** A write to one of a run's streams: chunks appended in order, and whether it ends there. */
export interface StreamWrite {
  readonly chunks: readonly (string | Uint8Array)[];
  readonly close: boolean;
}

export interface Pagination {
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
  readonly sortOrder?: 'asc' | 'desc' | undefined;
}

export interface EventQuery {
  readonly pagination?: Pagination | undefined;
  readonly resolveData?: string | undefined;
  /** Only the events about this step, hook or wait. */
  readonly correlationId?: string | undefined;
}

export interface EntityQuery {
  readonly pagination?: Pagination | undefined;
  readonly resolveData?: string | undefined;
}

export interface ChunkQuery {
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
}

/** One run's object (`run/run-object.ts`), named by the run's id. */
export interface RunCalls {
  createEvent(
    runId: string,
    data: unknown,
    options: CreateEventOptions,
  ): Promise<WorldOutcome<unknown>>;
  getEvent(runId: string, eventId: string, resolveData?: string): Promise<WorldOutcome<unknown>>;
  listEvents(runId: string, query: EventQuery): Promise<WorldOutcome<unknown>>;
  getRun(runId: string, resolveData?: string): Promise<WorldOutcome<unknown>>;
  waitForRun(
    runId: string,
    resolveData: string | undefined,
    timeoutMs: number | undefined,
  ): Promise<WorldOutcome<unknown>>;
  getStep(runId: string, stepId: string, resolveData?: string): Promise<WorldOutcome<unknown>>;
  listSteps(runId: string, query: EntityQuery): Promise<WorldOutcome<unknown>>;
  /** Delete what the run carried, once it has ended: answers the SDK's `DeleteRunDataResult`. */
  deleteData(runId: string): Promise<WorldOutcome<unknown>>;
  /** The hook its token's object says holds the token (`HookTokenCalls.owner`). */
  hookByToken(runId: string, hookId: string, token: string): Promise<WorldOutcome<unknown>>;
  /** The hook the run was started with, whose id is made of the run's (`start-hook.ts`). */
  startHook(runId: string, resolveData?: string): Promise<WorldOutcome<unknown>>;
  listHooks(runId: string, query: EntityQuery): Promise<WorldOutcome<unknown>>;
  enqueue(
    runId: string,
    request: QueueRequest,
  ): Promise<WorldOutcome<{ readonly messageId: string }>>;
  writeStream(runId: string, name: string, write: StreamWrite): Promise<WorldOutcome<null>>;
  readStream(
    runId: string,
    name: string,
    startIndex?: number,
  ): Promise<WorldOutcome<ReadableStream<Uint8Array>>>;
  listStreams(runId: string): Promise<WorldOutcome<readonly string[]>>;
  streamChunks(runId: string, name: string, query: ChunkQuery): Promise<WorldOutcome<unknown>>;
  streamInfo(runId: string, name: string): Promise<WorldOutcome<unknown>>;
}

/** The run and the hook a token is held for. */
export interface TokenOwner {
  readonly runId: string;
  readonly hookId: string;
}

/** One hook token's object (`hooks/token-object.ts`), named by the token. */
export interface HookTokenCalls {
  owner(): Promise<TokenOwner | undefined>;
}

export interface RunListQuery {
  readonly workflowName?: string | undefined;
  /** All of them, for none given; none of them, for an empty list. */
  readonly statuses?: readonly string[] | undefined;
  readonly pagination?: Pagination | undefined;
}

/** A page of the project's runs, by their ids: each is then read from its own object. */
export interface RunListPage {
  readonly runIds: readonly string[];
  readonly cursor: string | null;
  readonly hasMore: boolean;
}

/** What is left of a deployment's runs, and whether its workflow Function may go. */
export interface DeploymentStanding {
  readonly unfinishedRuns: number;
  /** The deployment takes no run any more, and has none left. */
  readonly retired: boolean;
}

/** The project's object (`project/project-object.ts`): its deployments, and the list of its runs. */
export interface ProjectCalls {
  listRuns(query: RunListQuery): Promise<WorldOutcome<RunListPage>>;
  /** The live deployment. Before the first, a registered caller can check only its own code. */
  liveDeployment(callerDeploymentId?: string): Promise<string | undefined>;
  /** Let runs start on a deployment, once its workflow Function is there to take them. */
  register(deploymentId: string): Promise<void>;
  makeLive(deploymentId: string): Promise<void>;
  /** Let no more runs start on a deployment, and say what it still has to finish. */
  retire(deploymentId: string): Promise<DeploymentStanding>;
}

/**
 * Where the project's site is served, as the dispatcher is bound to it: what a delivery is addressed
 * to. The rest of the dispatcher's bindings are the workflow Functions, each under the id of its
 * deployment.
 */
export const DISPATCH_ORIGIN_BINDING = 'UPWIND_WORKFLOW_ORIGIN';

/** A Durable Object namespace, as far as a call needs one. */
export interface ObjectNamespace<Calls> {
  idFromName(name: string): unknown;
  get(id: never): Calls;
}

/** What a client reaches the World through. */
export interface WorkflowNamespaces {
  readonly run: ObjectNamespace<RunCalls>;
  readonly hookToken: ObjectNamespace<HookTokenCalls>;
  readonly project: ObjectNamespace<ProjectCalls>;
}

/** The object of this name, to be asked for anew by every call: a stub that failed goes on failing. */
export function objectOf<Calls>(namespace: ObjectNamespace<Calls>, name: string): Calls {
  return namespace.get(namespace.idFromName(name) as never);
}

/** The project's object, which whatever deploys the project tells of its deployments. */
export function projectObjectOf<Calls>(namespace: ObjectNamespace<Calls>): Calls {
  return objectOf(namespace, WORKFLOW_PROJECT_OBJECT);
}
