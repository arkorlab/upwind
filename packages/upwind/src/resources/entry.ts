import { once } from 'node:events';
import { isMainThread, type MessagePort, workerData } from 'node:worker_threads';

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
  const storagePort =
    isMainThread || process.versions['bun'] === undefined
      ? undefined
      : (workerData as { upwindStorage: MessagePort }).upwindStorage;
  if (storagePort !== undefined) {
    // A queued worker can be shut down before it ever takes storage.
    const command: unknown = (await once(storagePort, 'message'))[0];
    if (command === 'failed') {
      const { STORAGE_HANDOFF_ERROR } = await import('./bun-workers.ts');
      throw new Error(STORAGE_HANDOFF_ERROR);
    }
    if (command !== 'start') process.exit(0);
  }
  const { getOrStartLocalResources } = await import('./shared.ts');
  const { installNextResourceCacheLoader } = await import('./next-cache-loader.ts');
  installNextResourceCacheLoader();
  const projectDir = process.env[PROJECT_DIR_ENV] ?? process.cwd();
  // workerd can already own the store while its first binding is still pending.
  // Cancel that probe on END so the thread can dispose before forced termination.
  const startup = storagePort === undefined ? undefined : new AbortController();
  const cancel = (): void => startup?.abort();
  storagePort?.once('message', cancel);
  const resources = await getOrStartLocalResources(projectDir, {
    // Next's pool owns the lifetime of this worker.
    answersSignals: false,
    mode: 'production',
    ...(startup !== undefined && { signal: startup.signal }),
  });
  if (storagePort !== undefined) {
    const { disposeOnWorkerEnd } = await import('./bun-workers.ts');
    const { holdsLocalStorageClaim } = await import('./local.ts');
    storagePort.off('message', cancel);
    const dispose = async (): Promise<void> => {
      try {
        await resources.dispose();
      } finally {
        // If the runtime exceeded its own stop deadline, exit from the thread
        // so Miniflare's exit hook kills workerd. Bun skips it on terminate().
        if (holdsLocalStorageClaim(projectDir)) process.exit(0);
      }
    };
    if (startup?.signal.aborted === true) {
      // Never evaluate application code or authorize a handoff after interrupted startup.
      await dispose();
      process.exit(0);
    }
    disposeOnWorkerEnd(storagePort, dispose);
  }
}
