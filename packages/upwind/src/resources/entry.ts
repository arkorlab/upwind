import { isMainThread, parentPort } from 'node:worker_threads';

import { PRERENDER_WORKER_ENV, PROJECT_DIR_ENV } from './entry-path.ts';

/**
 * Node runs this module through NODE_OPTIONS on every build process. Bun runs it
 * through --preload on the main thread and through WorkerOptions.preload in the
 * renderer. Storage must be ready before Next evaluates any application module.
 */
if (isMainThread && process.versions['bun'] !== undefined) {
  const { installBunResourcePreload } = await import('./bun-workers.ts');
  installBunResourcePreload();
} else if (
  process.env[PRERENDER_WORKER_ENV] !== undefined &&
  process.env['UPWIND_BUILD_TARGET'] !== 'node'
) {
  const { getOrStartLocalResources } = await import('./shared.ts');
  const { installNextResourceCacheLoader } = await import('./next-cache-loader.ts');
  installNextResourceCacheLoader();
  const resources = await getOrStartLocalResources(process.env[PROJECT_DIR_ENV] ?? process.cwd(), {
    // Next's pool owns the lifetime of this worker.
    answersSignals: false,
    mode: 'production',
  });
  if (parentPort !== null && process.versions['bun'] !== undefined) {
    const { disposeOnWorkerEnd } = await import('./bun-workers.ts');
    disposeOnWorkerEnd(parentPort, resources.dispose);
  }
}
