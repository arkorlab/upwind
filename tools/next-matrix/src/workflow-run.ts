import type { WorkerFunctionSpec as FunctionSpec } from '@stayingupwind/core/bundle';

import { functionWorker } from './function-worker.ts';

/**
 * A workflow run by the workflow Function in workerd, from its first message to its result.
 *
 * No bundle shows that the SDK found its engine: where it looks for one has changed between releases
 * of 5.x, and a Function without one builds, starts and answers, and fails every run delivered to
 * it. So the fixture's `greet` is delivered once, to the Function as it was built, with a World that
 * holds this one run in memory. Its steps run in the delivery and its sleep is over before it
 * begins, since the World's clock is long past, so the one delivery finishes it.
 */

const HOST = 'workflow.test';
const FLOW_URL = `http://${HOST}/.well-known/workflow/v1/flow`;
const REQUEST_TIMEOUT_MS = 30_000;
/** How much of what a delivery said a problem quotes: enough for the reason a runtime gives. */
const EXCERPT = 400;
/** What `greet('upwind')` returns: a step's answer put through the same step again. */
const RESULT = 'HELLO HELLO UPWIND';
const MAIN_MODULE = 'matrix-world.mjs';

/**
 * The World, registered where the SDK looks for one (`writeWorldRegistration` in the adapter). It
 * answers a delivery with the events the run left.
 */
const WORLD = `
const runId = 'wrun_01KD0000000000000000000000';
const workflowName = 'workflow//./workflows/greet//greet';
const specVersion = 8;
const at = new Date('2026-01-01T00:00:00Z');
const deploymentId = 'matrix';
const input = new TextEncoder().encode('devl[[1],"upwind"]');
const nothing = async () => ({ data: [], cursor: null, hasMore: false });
const run = {
  runId, workflowName, specVersion, deploymentId, input, status: 'running', attributes: {},
  executionContext: { workflowVm: 'quickjs' }, createdAt: at, updatedAt: at, startedAt: at,
};
const events = [];
function add(data) {
  const eventId = 'evnt_' + String(events.length).padStart(26, '0');
  const event = { runId, specVersion, eventId, createdAt: new Date(at.getTime() + events.length), ...data };
  events.push(event);
  return event;
}
add({ eventType: 'run_created', eventData: { deploymentId, workflowName, input } });
add({ eventType: 'run_started' });

function step(data) {
  return {
    runId, stepId: data.correlationId, stepName: data.eventData?.stepName, status: 'running',
    input: data.eventData?.input, attempt: 1, createdAt: at, updatedAt: at, startedAt: at,
  };
}

const world = {
  specVersion,
  // As a host's World says it: nothing but its queue reaches this Function.
  queueAuthMode: 'skip',
  getDeploymentId: async () => deploymentId,
  getEncryptionKeyForRun: async () => undefined,
  queue: async () => ({ messageId: 'msg_next' }),
  createQueueHandler: (prefix, handler) => async () => {
    const meta = { attempt: 1, deliveryCount: 1, queueName: prefix + workflowName, messageId: 'msg' };
    let threw;
    try {
      await handler({ runId, runSpecVersion: specVersion }, meta);
    } catch (error) {
      threw = String(error);
    }
    const said = ({ eventType, eventData }) => {
      const value = eventData?.output ?? eventData?.error;
      return value instanceof Uint8Array ? eventType + ' ' + new TextDecoder().decode(value) : eventType;
    };
    return Response.json({ threw, events: events.map((event) => said(event)) });
  },
  runs: { get: async () => run, list: async () => ({ data: [run], cursor: null, hasMore: false }) },
  steps: { get: async () => undefined, list: nothing },
  hooks: { get: async () => undefined, list: nothing },
  events: {
    create: async (_run, data) => {
      const event = add(data);
      return { event, run, events: [...events], ...(data.eventType.startsWith('step_') && { step: step(data) }) };
    },
    list: async () => ({ data: [...events], cursor: null, hasMore: false }),
    listByCorrelationId: nothing,
  },
  streams: {},
};
globalThis[Symbol.for('@workflow/world//cache')] = world;
globalThis[Symbol.for('@workflow/world//stubbedCache')] = world;
`;

/** What kept a run of the fixture's workflow from finishing; nothing when it finished. */
export async function workflowRuns(spec: FunctionSpec, out: string): Promise<string[]> {
  const { Miniflare } = await import('miniflare');
  // The SDK builds a webhook's URL from this name, which a host gives this Function.
  const { config } = await functionWorker('workflow', spec, out, {
    VERCEL_URL: { type: 'text', value: HOST },
  });
  const main = `export { default } from './${spec.mainModule}';\n${WORLD}`;
  const modules = {
    ...config.manifest?.modules,
    [MAIN_MODULE]: { type: 'esm' as const, contents: main },
  };
  const runtime = new Miniflare({
    workers: [
      {
        config: {
          ...config,
          manifest: { mainModule: MAIN_MODULE, modulesRoot: '/bundle', modules },
        },
      },
    ],
  });
  try {
    const response = await runtime.dispatchFetch(FLOW_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const said = await response.text();
    return said.includes('run_completed') && said.includes(RESULT)
      ? []
      : [`a run delivered to the workflow Function did not finish: ${said.slice(0, EXCERPT)}`];
  } catch (error) {
    return [`a run delivered to the workflow Function was not answered: ${String(error)}`];
  } finally {
    await runtime.dispose();
  }
}
