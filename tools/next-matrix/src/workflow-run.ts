import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import type { Miniflare, MiniflareWorkerConfig, Request as WorldRequest } from 'miniflare';

import { functionWorker } from './function-worker.ts';
import { workerApp, workerSpec } from './worker-function.ts';

/**
 * A workflow run from its start to its end in workerd: started by a route of the app Function,
 * delivered to the workflow Function, put to sleep, resumed through its hook by another route, and
 * completed.
 *
 * What only this shows is the engine. The SDK's is WebAssembly, and a build whose Function cannot
 * load it looks like any other: the bundle is whole, the flow route is in it, and every run fails
 * where its workflow would first be replayed. So the Functions are run, against the store and the
 * queue of `@workflow/world-local`, the World the SDK gives a project to develop with, taken from
 * the application's own copy of the SDK. It keeps its runs in files, so it stays on this side, and
 * the fixture's World is one that asks it (`fixtures/next-workflow-run/world.mjs`).
 */

const HOST = 'workflow-run.test';
const ORIGIN = `https://${HOST}`;
/** The binding the fixture's World asks through (`WORLD` there). */
const WORLD_BINDING = 'UPWIND_MATRIX_WORLD';
/** The hook the fixture's workflow waits on (`APPROVAL` in its `workflows/greet.js`). */
const APPROVAL = 'greet-approval';
const APPROVED_BY = 'the matrix';
const GREETING = `HELLO UPWIND, ${APPROVED_BY}`;
/** What a run is once nothing more will happen to it. */
const ENDED: ReadonlySet<string> = new Set(['cancelled', 'completed', 'failed']);
/** The SDK's engine: its interpreter, and the four extensions it loads into it. */
const ENGINE_MODULES = 5;
/** What the SDK queues every message of a run under. */
const QUEUE_PREFIX = '__wkf_workflow_';
/** What a Function asks of the World. The rest is this side's: its queue's handlers, its end. */
const WORLD_METHODS = ['queue', 'getDeploymentId'] as const;
const WORLD_PARTS = ['runs', 'steps', 'events', 'hooks', 'streams'] as const;
const STREAM = 'application/octet-stream';
/** One second of it is the workflow's sleep. */
const RUN_TIMEOUT_MS = 60_000;
const POLL_MS = 100;
const HTTP_OK = 200;
const HTTP_FAILED = 500;
/** How much of a failed answer a problem quotes: enough for the reason a runtime gives. */
const EXCERPT = 400;

type Bindings = NonNullable<MiniflareWorkerConfig['env']>;
type Method = (...args: readonly unknown[]) => unknown;
type Part = Readonly<Record<string, Method>>;

/** `@workflow/world-local`, as much of it as is used here. */
interface LocalWorld
  extends
    Readonly<Record<(typeof WORLD_METHODS)[number], Method>>,
    Readonly<Record<(typeof WORLD_PARTS)[number], Part>> {
  readonly specVersion: number;
  readonly capabilities: unknown;
  readonly registerHandler: (
    prefix: string,
    handler: (request: Request) => Promise<unknown>,
  ) => void;
  readonly close: () => Promise<void>;
}

/** The fixture's `wire.mjs`: how a call of the World is written, and its answer. */
interface Wire {
  readonly encode: (value: unknown) => string;
  readonly decode: (text: string) => unknown;
}

interface Hook {
  readonly token: string;
}

interface Run {
  readonly status: string;
  readonly returnValue?: unknown;
}

/** The World of the application's own SDK, which keeps its runs beside the build. */
async function localWorldOf(app: string): Promise<LocalWorld> {
  let sdk = createRequire(path.join(app, 'package.json'));
  for (const name of ['workflow', '@workflow/core']) {
    sdk = createRequire(sdk.resolve(name));
  }
  const { createWorld } = (await import(
    pathToFileURL(sdk.resolve('@workflow/world-local')).href
  )) as { createWorld: (options: { dataDir: string }) => LocalWorld | Promise<LocalWorld> };
  return createWorld({ dataDir: path.join(app, '.workflow-data') });
}

/** Every method a Function may ask for, by the name the fixture's World asks for it under. */
function methodsOf(world: LocalWorld): ReadonlyMap<string, Method> {
  const methods = new Map<string, Method>(WORLD_METHODS.map((name) => [name, world[name]]));
  for (const part of WORLD_PARTS) {
    const own = Object.entries(world[part]);
    for (const [name, method] of own) methods.set(`${part}.${name}`, method);
  }
  return methods;
}

/** One call of the fixture's World, asked of the real one. */
async function answerOf(world: LocalWorld, wire: Wire, request: WorldRequest): Promise<unknown> {
  const methods = methodsOf(world);
  const name = new URL(request.url).pathname.slice(1);
  if (name === 'describe') {
    const { specVersion, capabilities } = world;
    return { specVersion, capabilities, methods: [...methods.keys()] };
  }
  const args = wire.decode(await request.text()) as readonly unknown[];
  return methods.get(name)?.(...args);
}

/** The binding that asks `world`: its answer, or what the call failed with. */
async function worldBinding(world: LocalWorld, wire: Wire): Promise<Bindings> {
  const { Response } = await import('miniflare');
  const handler = async (request: WorldRequest): Promise<InstanceType<typeof Response>> => {
    try {
      const value = await answerOf(world, wire, request);
      return value instanceof ReadableStream
        ? new Response(value, { headers: { 'content-type': STREAM } })
        : new Response(wire.encode({ value }));
    } catch (error) {
      const { name, message } = error as Error;
      // The rest of an error of the SDK's is its own properties, which its caller reads.
      const more = Object.fromEntries(Object.entries(error as Error));
      return new Response(wire.encode({ ...more, name, message }), { status: HTTP_FAILED });
    }
  };
  return { [WORLD_BINDING]: { type: 'fetcher', handler } };
}

/**
 * Hand what the World's queue delivers to the workflow Function, and note a delivery it does not
 * take: the queue tries one again for longer than a check waits.
 */
function deliver(runtime: Miniflare, world: LocalWorld, route: string, failures: string[]): void {
  world.registerHandler(QUEUE_PREFIX, async (request) => {
    const worker = await runtime.getWorker('workflow');
    const response = await worker.fetch(`${ORIGIN}${route}`, {
      method: 'POST',
      headers: [...request.headers],
      body: await request.text(),
    });
    if (!response.ok) {
      const said = await response.clone().text();
      failures.push(
        `a delivery was answered ${String(response.status)}: ${said.slice(0, EXCERPT)}`,
      );
    }
    return response;
  });
}

/** One request to a route of the application, whose answer is JSON. */
async function ask(runtime: Miniflare, pathname: string, body?: unknown): Promise<unknown> {
  const response = await runtime.dispatchFetch(`${ORIGIN}${pathname}`, {
    ...(body !== undefined && { method: 'POST', body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(RUN_TIMEOUT_MS),
  });
  const text = await response.text();
  if (response.status !== HTTP_OK) {
    throw new Error(
      `${pathname} was answered ${String(response.status)}: ${text.slice(0, EXCERPT)}`,
    );
  }
  return JSON.parse(text) as unknown;
}

/** What `look` finds once it finds something: looked for until then, or a delivery has failed. */
async function found<T>(
  what: string,
  failures: readonly string[],
  look: () => Promise<T | undefined>,
): Promise<T> {
  const deadline = Date.now() + RUN_TIMEOUT_MS;
  while (failures.length === 0 && Date.now() < deadline) {
    const value = await look();
    if (value !== undefined) return value;
    await pause(POLL_MS);
  }
  throw new Error(failures[0] ?? `no ${what} in ${String(RUN_TIMEOUT_MS)} ms`);
}

/** Start a run, resume it where it waits, and answer what it came to. */
async function drive(
  runtime: Miniflare,
  world: LocalWorld,
  failures: readonly string[],
): Promise<Run> {
  const { runId } = (await ask(runtime, '/api/start', {})) as { runId: string };
  await found('hook of the run', failures, async () => {
    const { data } = (await world.hooks['list']?.({ runId })) as { data: readonly Hook[] };
    return data.find((hook) => hook.token === APPROVAL);
  });
  await ask(runtime, '/api/approve', { by: APPROVED_BY });
  return found('end of the run', failures, async () => {
    const run = (await ask(runtime, `/api/runs/${runId}`)) as Run;
    return ENDED.has(run.status) ? run : undefined;
  });
}

/** What the workflow Function carries of the engine: each module of it compiled, and once. */
function engineProblems(spec: Parameters<typeof workerSpec>[0]): string[] {
  const { modules } = workerSpec(spec);
  const compiled = modules.filter((module) => module.type === 'wasm');
  const files = modules.filter((module) => module.name.endsWith('.so'));
  return [
    ...(compiled.length === ENGINE_MODULES
      ? []
      : [
          `the workflow Function carries ${String(compiled.length)} compiled modules, not the ${String(ENGINE_MODULES)} of the SDK's engine`,
        ]),
    ...files.map((module) => `the workflow Function carries ${module.name}, which nothing reads`),
  ];
}

export async function workflowRunHolds(bundle: DeploymentBundle, out: string): Promise<string[]> {
  const { workflow } = bundle;
  const flow = bundle.functions.workflow;
  if (workflow === undefined || flow === undefined) return ['no workflow Function'];
  const app = path.dirname(out);
  const world = await localWorldOf(app);
  const wire = (await import(pathToFileURL(path.join(app, 'wire.mjs')).href)) as Wire;
  const env = await worldBinding(world, wire);
  const { Miniflare } = await import('miniflare');
  const runtime = new Miniflare({
    workers: [
      await functionWorker('app', workerApp(bundle), out, env),
      // Where the SDK is told the address its webhooks are called at, which a host tells it.
      await functionWorker('workflow', flow, out, {
        ...env,
        VERCEL_URL: { type: 'text', value: HOST },
      }),
    ],
  });
  const failures: string[] = [];
  deliver(runtime, world, workflow.route, failures);
  try {
    const run = await drive(runtime, world, failures);
    return [
      ...engineProblems(flow),
      ...(run.status === 'completed' && run.returnValue === GREETING
        ? []
        : [`the run came to ${JSON.stringify(run)}, not to "${GREETING}"`]),
    ];
  } catch (error) {
    return [...engineProblems(flow), error instanceof Error ? error.message : String(error)];
  } finally {
    await world.close();
    await runtime.dispose();
  }
}
