/**
 * The World a self-hosted project's deployments run the Workflow SDK on: one Worker for the project,
 * holding its runs in Durable Objects. Deployments reach the objects by their own bindings to them,
 * and nothing reaches the Worker itself: it has no route, and answers no request.
 */
export { WorkflowHookToken } from './hooks/token-object.ts';
export { WorkflowProject } from './project/project-object.ts';
export { WorkflowRun } from './run/run-object.ts';

const NOT_FOUND = 404;

const world = {
  fetch: (): Response => new Response(null, { status: NOT_FOUND }),
};

export default world;
