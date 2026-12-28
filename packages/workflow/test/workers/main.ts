import dispatcher from '../../src/dispatcher.ts';
import { DISPATCH_ORIGIN_BINDING } from '../../src/protocol.ts';

/**
 * The World's Worker as these suites run it, and at its default export, which nothing asks for on a
 * deployed one, the project's dispatcher: bound to a stand-in for each deployment's workflow
 * Function, which a suite gives an answer of its own.
 */
export { WorkflowHookToken, WorkflowProject, WorkflowRun } from '../../src/worker.ts';

export type WorkflowFunction = (request: Request) => Response | Promise<Response>;

/** The workflow Functions there are, by their deployment. */
const workflowFunctions = new Map<string, WorkflowFunction>();

/** Bind a workflow Function to the dispatcher under `deploymentId`, answering as `fetch` does. */
export function bindFunction(deploymentId: string, fetch: WorkflowFunction): void {
  workflowFunctions.set(deploymentId, fetch);
}

/** Where the project's site is served. */
export const SITE = 'https://site.example/';

function bindings(): Record<string, unknown> {
  const bound = [...workflowFunctions].map(
    ([deploymentId, fetch]) => [deploymentId, { fetch }] as const,
  );
  return { ...Object.fromEntries(bound), [DISPATCH_ORIGIN_BINDING]: SITE };
}

const main = {
  fetch: (request: Request): Promise<Response> => dispatcher.fetch(request, bindings()),
};

// eslint-disable-next-line import-x/no-default-export -- a Worker's entrypoint is its default export.
export default main;
