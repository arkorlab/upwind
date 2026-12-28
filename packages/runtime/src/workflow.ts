/**
 * What a Function needs from the runtime when its deployment carries the Workflow SDK (`workflow`,
 * Vercel's `"use workflow"`): which engine a workflow is replayed on.
 *
 * The SDK replays a workflow on `node:vm` unless `WORKFLOW_VM` says otherwise, and workerd's `node:vm`
 * refuses every call: evaluating code at run time is what workerd does not do. The SDK's QuickJS
 * engine — a JavaScript interpreter compiled to WebAssembly, which the workflow Function carries
 * compiled (`workflow.ts` in the adapter) — is what runs there, so it is the default in every
 * Function of such a deployment. Every one, and not only the workflow Function: `start()` stamps the
 * run with the engine of the Function that started it, and that stamp decides how the run is replayed
 * for good. A value the host set is left as it is.
 */

const DEFAULT_ENGINE = 'quickjs';

export function installWorkflowSdk(): void {
  process.env['WORKFLOW_VM'] ??= DEFAULT_ENGINE;
}

/**
 * A delivery, as the workflow Function takes it: at the one route the Function has, whatever path it
 * was posted at.
 *
 * Where that route is depends on the build: under the project's `basePath`, and under the prefix
 * `withWorkflow` may be told to keep its routes below. A host has more than one build to deliver to at
 * once, since a run goes on in the one it was started in. It would have to keep that path for each of
 * them, where a request to this Function can be for nothing else.
 */
export function atFlowRoute(request: Request, route: string): Request {
  const url = new URL(request.url);
  if (url.pathname === route) {
    return request;
  }
  url.pathname = route;
  return new Request(url, request);
}
