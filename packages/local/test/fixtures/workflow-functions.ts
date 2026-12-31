import { publishFunctionEnv } from '@stayingupwind/core/paas';
import { createWorld } from '@stayingupwind/workflow/client';

/**
 * What a build that uses the Workflow SDK has of it, in two Functions and without the SDK: the app's
 * starts a run as `start()` does, and the workflow Function runs it as the SDK's flow route does — here
 * by ending it, with what the delivery reached it as.
 */

const QUEUE_PREFIX = '__wkf_workflow_';
const SPEC_VERSION = 8;
const NOT_FOUND = 404;

const world = createWorld();

async function write(runId: string, event: Readonly<Record<string, unknown>>): Promise<void> {
  // The SDK types every event by what it writes in one, down to brands of its own on its strings.
  await world.events.create(runId, { specVersion: SPEC_VERSION, ...event } as never);
}

async function start(): Promise<string> {
  const runId = `wrun_${crypto.randomUUID().replaceAll('-', '')}`;
  const deploymentId = await world.getDeploymentId();
  const input = new Uint8Array();
  await write(runId, {
    eventType: 'run_created',
    eventData: { deploymentId, workflowName: 'workflow//./workflows/greet//greet', input },
  });
  await world.queue(`${QUEUE_PREFIX}greet`, { runId });
  return runId;
}

/** The app's Function: `/start`, and `/runs/<id>` with where the run has come to. */
export const app = {
  async fetch(request: Request, env: unknown): Promise<Response> {
    publishFunctionEnv(env);
    const { pathname } = new URL(request.url);
    if (pathname === '/start') {
      return Response.json({ runId: await start() });
    }
    if (pathname === '/live') {
      return Response.json({ live: await world.resolveLatestDeploymentId?.() });
    }
    const runId = /^\/runs\/(?<id>[\w-]+)$/u.exec(pathname)?.groups?.['id'];
    if (runId === undefined) {
      return new Response('no such page', { status: NOT_FOUND });
    }
    const { output, status } = await world.runs.get(runId);
    return Response.json({
      status,
      output: output === undefined ? null : new TextDecoder().decode(output as Uint8Array),
    });
  },
};

/** The workflow Function, whose one route is where a run's messages are delivered. */
export const workflow = {
  async fetch(request: Request, env: unknown): Promise<Response> {
    publishFunctionEnv(env);
    const deliver = world.createQueueHandler(QUEUE_PREFIX, async (message) => {
      const { runId } = message as { readonly runId: string };
      const output = new TextEncoder().encode(`delivered to ${request.url}`);
      await write(runId, { eventType: 'run_started' });
      await write(runId, { eventType: 'run_completed', eventData: { output } });
    });
    return deliver(request);
  },
};
