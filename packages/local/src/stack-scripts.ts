import { fileURLToPath } from 'node:url';

import { assertHostOnly, bundleWorker, type BundleWorkerOptions } from './bundle.ts';

function local(file: string): string {
  return fileURLToPath(new URL(file, import.meta.url));
}

function resolved(specifier: string): string {
  return fileURLToPath(import.meta.resolve(specifier));
}

/** A Worker's script, refused if it bundles anything but upwind's own and its dependencies. */
async function scriptOf(entry: string, options?: BundleWorkerOptions): Promise<string> {
  const worker = await bundleWorker(entry, options);
  assertHostOnly(worker);
  return worker.script;
}

/**
 * How the cache's three Workers and the World's two are bundled: as whatever deploys uploads them,
 * minified with their names kept (`bundleWorker`), so that a stack runs the bytes a deployment runs
 * rather than the same sources bundled another way.
 */
const AS_DEPLOYED: BundleWorkerOptions = { minify: true };

/**
 * The stack's own Workers, each one ES module: what runs beside the build's Functions. All eight or
 * none, since each is found where upwind's sources are, and a command run from anywhere else has
 * none of them to bundle.
 */
export interface StackScripts {
  readonly edge: string;
  readonly cache: string;
  readonly cacheRead: string;
  readonly prefetch: string;
  /** The Workflow SDK's World and its dispatcher, which run for a build that uses the SDK alone. */
  readonly workflow: string;
  readonly workflowDispatch: string;
  readonly agent: string;
  readonly outbound: string;
}

/**
 * The stack's own Workers, bundled from upwind's sources as `startStack` bundles them when it is
 * given none — for a command that ships them bundled, to run once where it is built.
 *
 * The cache's three and the World's two are the ones a deployment runs, and are bundled as it runs
 * them (`AS_DEPLOYED`). The edge, the agent and the router are a stack's alone: uploaded nowhere, so
 * nothing is gained by their being smaller, and left as they were written for whoever reads a
 * failure of one on the machine it ran on.
 */
export async function bundleStackScripts(): Promise<StackScripts> {
  const [edge, cache, cacheRead, prefetch, workflow, workflowDispatch, agent, outbound] =
    await Promise.all([
      scriptOf(local('workers/edge.ts')),
      scriptOf(resolved('@stayingupwind/cache/standalone/worker'), AS_DEPLOYED),
      scriptOf(resolved('@stayingupwind/cache/standalone/read-worker'), AS_DEPLOYED),
      scriptOf(resolved('@stayingupwind/cache/prefetch-worker'), AS_DEPLOYED),
      scriptOf(resolved('@stayingupwind/workflow/worker'), AS_DEPLOYED),
      scriptOf(resolved('@stayingupwind/workflow/dispatcher'), AS_DEPLOYED),
      scriptOf(local('workers/agent.ts')),
      scriptOf(local('workers/outbound.ts')),
    ]);
  return { edge, cache, cacheRead, prefetch, workflow, workflowDispatch, agent, outbound };
}
