/* eslint-disable unicorn/no-keyword-prefix -- Miniflare's own `className`. */
import { createWorldOver } from '@stayingupwind/workflow/client';
import {
  projectObjectOf,
  WORKFLOW_COMPATIBILITY_FLAGS,
  WORKFLOW_DISPATCH_BINDING,
  WORKFLOW_HOOK_TOKEN_BINDING,
  WORKFLOW_NAMESPACE_CLASSES,
  WORKFLOW_PROJECT_BINDING,
  WORKFLOW_PROJECT_NAME_BINDING,
  WORKFLOW_RUN_BINDING,
  type WorkflowNamespaces,
} from '@stayingupwind/workflow/protocol';
import { convertV4MiniflareOptions, Miniflare, Response as WorkerdResponse } from 'miniflare';

import { shippedWorkers } from '../src/deploy/shipped.ts';

/**
 * The World a deploy puts on an account, as the Workflow SDK's suite loads one to hold it to
 * (`check-workflow-world.ts`): the module its server is told to take its World from. The Worker that
 * keeps the runs is the one a deploy ships, in workerd, and what it has delivered is posted to the
 * server's own flow route, where a deployment has its dispatcher and its workflow Function.
 */

const WORLD_WORKER = 'workflow';

/** The World's objects, as Miniflare declares them: each class by the binding that reaches it. */
const OBJECTS = Object.fromEntries(
  Object.entries(WORKFLOW_NAMESPACE_CLASSES).map(([binding, exported]) => {
    const object = { className: exported, useSQLite: true };
    return [binding, object];
  }),
);

async function deliver(request: Request): Promise<WorkerdResponse> {
  const headers = new Headers(request.headers);
  headers.delete('content-length');
  headers.delete('host');
  // The suite's server says where it listens before it takes a request.
  const flow = `http://localhost:${process.env['PORT'] ?? ''}/.well-known/workflow/v1/flow`;
  const body = await request.arrayBuffer();
  const answer = await fetch(flow, { method: 'POST', headers, body });
  return new WorkerdResponse(await answer.arrayBuffer(), { status: answer.status });
}

const { workflow } = await shippedWorkers();
const stack = new Miniflare(
  convertV4MiniflareOptions({
    workers: [
      {
        name: WORLD_WORKER,
        modules: [{ type: 'ESModule', path: 'index.mjs', contents: workflow.script }],
        compatibilityDate: '2026-09-15',
        compatibilityFlags: [...WORKFLOW_COMPATIBILITY_FLAGS],
        bindings: { [WORKFLOW_PROJECT_NAME_BINDING]: 'suite' },
        durableObjects: OBJECTS,
        serviceBindings: { [WORKFLOW_DISPATCH_BINDING]: deliver },
      },
    ],
  }),
);

const [run, hookToken, project] = (await Promise.all(
  [WORKFLOW_RUN_BINDING, WORKFLOW_HOOK_TOKEN_BINDING, WORKFLOW_PROJECT_BINDING].map((binding) =>
    stack.getDurableObjectNamespace(binding, WORLD_WORKER),
  ),
)) as unknown as [
  WorkflowNamespaces['run'],
  WorkflowNamespaces['hookToken'],
  WorkflowNamespaces['project'],
];
// The deployment the suite's server stands for, which `check-workflow-world.ts` names.
await projectObjectOf(project).register(process.env['NEXT_DEPLOYMENT_ID'] ?? '');

export function createWorld(): ReturnType<typeof createWorldOver> {
  return createWorldOver(() => ({ run, hookToken, project }));
}
