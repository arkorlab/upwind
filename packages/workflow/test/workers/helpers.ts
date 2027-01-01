import type { World } from '@workflow/world';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { vi } from 'vitest';

import { createWorldOver } from '../../src/client/world.ts';
import type { WorkflowHookToken } from '../../src/hooks/token-object.ts';
import type { WorkflowProject } from '../../src/project/project-object.ts';
import {
  WORKFLOW_HOOK_TOKEN_BINDING,
  WORKFLOW_PROJECT_BINDING,
  WORKFLOW_PROJECT_OBJECT,
  WORKFLOW_RUN_BINDING,
  type WorkflowNamespaces,
} from '../../src/protocol.ts';
import type { WorkflowRun } from '../../src/run/run-object.ts';
import { HOUR_MS } from '../../src/time.ts';
import { bindFunction } from './main.ts';

/** The namespaces of the project's World, as a deployment's Functions are bound to them. */
export function connect(): WorkflowNamespaces {
  return {
    run: env[WORKFLOW_RUN_BINDING],
    hookToken: env[WORKFLOW_HOOK_TOKEN_BINDING],
    project: env[WORKFLOW_PROJECT_BINDING],
  };
}

/** What a deployment's Functions run the SDK against. */
export const world: World = createWorldOver(connect);

export const QUEUE_PREFIX = '__wkf_workflow_';
export const QUEUE_NAME = `${QUEUE_PREFIX}greet`;
export const WORKFLOW_NAME = 'workflow//./workflows/greet//greet';

export function unique(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`;
}

export function nextRunId(): string {
  return unique('wrun');
}

/** A ULID's digits, and how many of them are its time and how many are chance. */
const ULID_DIGITS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const TIME_DIGITS = 10;
const CHANCE_DIGITS = 16;

/** A run's id with a moment in it, as `start()` makes one: what a start with a hook is held to. */
export function datedRunId(madeAt: number = Date.now()): string {
  let left = madeAt;
  let time = '';
  while (time.length < TIME_DIGITS) {
    time = `${ULID_DIGITS.charAt(left % ULID_DIGITS.length)}${time}`;
    left = Math.floor(left / ULID_DIGITS.length);
  }
  const chance = Array.from(crypto.getRandomValues(new Uint8Array(CHANCE_DIGITS)), (value) =>
    ULID_DIGITS.charAt(value % ULID_DIGITS.length),
  );
  return `wrun_${time}${chance.join('')}`;
}

export function runObject(runId: string): DurableObjectStub<WorkflowRun> {
  const namespace = env[WORKFLOW_RUN_BINDING];
  return namespace.get(namespace.idFromName(runId));
}

export function projectObject(): DurableObjectStub<WorkflowProject> {
  const namespace = env[WORKFLOW_PROJECT_BINDING];
  return namespace.get(namespace.idFromName(WORKFLOW_PROJECT_OBJECT));
}

export function tokenObject(token: string): DurableObjectStub<WorkflowHookToken> {
  const namespace = env[WORKFLOW_HOOK_TOKEN_BINDING];
  return namespace.get(namespace.idFromName(token));
}

/** What a workflow Function was handed, and what it is to answer. */
export interface Delivered {
  readonly message: unknown;
  readonly queueName: string;
  readonly messageId: string;
  readonly attempt: number;
}

export type Handler = (delivered: Delivered) => Promise<undefined | { timeoutSeconds: number }>;

const taken: Handler = () => Promise.resolve(undefined);

/** Make this the deployment the calls after it come from, as its Functions' `getDeploymentId`. */
export function callFrom(deploymentId: string): void {
  vi.stubEnv('NEXT_DEPLOYMENT_ID', deploymentId);
}

export interface Deployment {
  readonly id: string;
  /** What its workflow Function was handed so far, in order. */
  readonly deliveries: Delivered[];
}

/**
 * A deployment of the project as a deploy leaves it: registered, and its workflow Function bound to
 * the dispatcher, which hands what it is sent to `handler` through the client's own queue handler.
 */
export async function deployed(
  handler: Handler = taken,
  id: string = unique('dpl'),
): Promise<Deployment> {
  const deliveries: Delivered[] = [];
  bindFunction(
    id,
    world.createQueueHandler(QUEUE_PREFIX, async (message, meta) => {
      const delivered: Delivered = {
        message,
        queueName: meta.queueName,
        messageId: meta.messageId,
        attempt: meta.attempt,
      };
      deliveries.push(delivered);
      return handler(delivered);
    }),
  );
  await projectObject().register(id);
  callFrom(id);
  return { id, deliveries };
}

export function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

type Written = Awaited<ReturnType<World['events']['create']>>;

/** Write an event as the SDK's runtime does. */
export async function write(
  runId: string,
  event: Readonly<Record<string, unknown>>,
  params?: Readonly<Record<string, unknown>>,
): Promise<Written> {
  return world.events.create(runId, { specVersion: 8, ...event } as never, params);
}

/** What a run is made of, as `start()` writes it in the run's first event and its first message. */
export function startOf(
  deploymentId: string,
  input: Uint8Array = bytes('[]'),
): { deploymentId: string; workflowName: string; input: Uint8Array } {
  return { deploymentId, workflowName: WORKFLOW_NAME, input };
}

/** A run of `deployment`'s, made by its `run_created` alone: nothing is queued for it. */
export async function createRun(
  deployment: Deployment,
  runId: string = nextRunId(),
): Promise<string> {
  await write(runId, { eventType: 'run_created', eventData: startOf(deployment.id) });
  return runId;
}

/** A run under way, its log at `run_started`, on a deployment that takes every delivery. */
export async function startedRun(): Promise<string> {
  const runId = await createRun(await deployed());
  await write(runId, { eventType: 'run_started' });
  return runId;
}

/** The event that makes a hook, as `createHook({ token })` writes it. */
export function hookCreated(
  hookId: string,
  token: string,
  fields: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return { eventType: 'hook_created', correlationId: hookId, eventData: { token, ...fields } };
}

/** The event that hands a hook `payload`, as `resumeHook()` writes it. */
export function hookReceived(hookId: string, payload: string): Readonly<Record<string, unknown>> {
  return {
    eventType: 'hook_received',
    correlationId: hookId,
    eventData: { payload: bytes(payload) },
  };
}

/** Queue the run's next turn, as `start()` and a step's end do. */
export async function queueTurn(
  runId: string,
  options: Readonly<Record<string, unknown>> = {},
  message: Readonly<Record<string, unknown>> = {},
): Promise<string> {
  const { messageId } = await world.queue(QUEUE_NAME, { runId, ...message }, options);
  return String(messageId);
}

/** Run the alarm the run's object has set, as workerd does once it is due. */
export async function runAlarm(runId: string): Promise<boolean> {
  return runDurableObjectAlarm(runObject(runId));
}

/** When the run's object is woken next. */
export async function wokenAt(runId: string): Promise<number | null> {
  return runInDurableObject(runObject(runId), (_instance, state) => state.storage.getAlarm());
}

/**
 * Stop the clock, for the World as for the suite, at a moment workerd's own comes to an hour
 * from now: no alarm set by it goes off by itself, so a suite runs each one (`runAlarm`).
 * `vi.useRealTimers()` has it go on.
 */
export function stopClock(): void {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + HOUR_MS });
}

/** Have the clock that was stopped stand `ms` later. */
export function passTime(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

const CHECKED_EVERY_MS = 10;
const CHECKED_FOR_MS = 10_000;

/** What `check` answers once it no longer throws. Unlike `vi.waitFor`, it moves no stopped clock. */
export async function eventually<T>(check: () => T | Promise<T>): Promise<T> {
  const signal = AbortSignal.timeout(CHECKED_FOR_MS);
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
    }
    await new Promise((resolve) => {
      setTimeout(resolve, CHECKED_EVERY_MS);
    });
  }
}

/** What the project's list has of one run, read past what its page leaves out. */
export async function listed(runId: string): Promise<Record<string, SqlStorageValue> | undefined> {
  return runInDurableObject(projectObject(), (_instance, state) => {
    return state.storage.sql
      .exec('SELECT status, deployment_id, active FROM runs WHERE run_id = ?', runId)
      .toArray()[0];
  });
}

/** The tables the run's object holds, workerd's own (`_cf_`) aside. */
export async function tablesOf(runId: string): Promise<string[]> {
  return runInDurableObject(runObject(runId), (_instance, state) => {
    const tables = state.storage.sql.exec<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND substr(name, 1, 4) != '_cf_' ORDER BY name",
    );
    return Array.from(tables, ({ name }) => name);
  });
}

/** Every value the run's object holds in a row, as text: for one that has been streamed to. */
export async function rowsOf(runId: string): Promise<string> {
  return runInDurableObject(runObject(runId), (_instance, state) => {
    const { sql } = state.storage;
    const tables = ['events', 'entities', 'messages', 'stream_chunks'];
    return tables
      .flatMap((table) => sql.exec(`SELECT * FROM ${table}`).toArray())
      .flatMap((row) => Object.values(row))
      .map((value) => (value instanceof ArrayBuffer ? new TextDecoder().decode(value) : value))
      .join('\n');
  });
}

/**
 * Run the run's alarm until the run is deleted. An alarm that comes while the run's last report to the
 * project is still under way fails, and is tried again, as workerd would try it: with the clock moved
 * on by hand, thirty days are over sooner than that report is.
 */
export async function untilDeleted(runId: string): Promise<void> {
  await eventually(async () => {
    await runAlarm(runId);
    const tables = await tablesOf(runId);
    if (tables.length > 0) {
      throw new Error(`the run still holds ${tables.join(', ')}`);
    }
  });
}
