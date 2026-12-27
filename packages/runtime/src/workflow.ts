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
