import { fileURLToPath } from 'node:url';
import threads, { type MessagePort, type WorkerOptions } from 'node:worker_threads';

import { localResourcesEntry, PRERENDER_WORKER_ENV } from './entry-path.ts';

interface BunWorkerOptions extends WorkerOptions {
  readonly preload?: string | string[];
}

/** A Bun thread needs its own preload list. NODE_OPTIONS and the parent's --preload don't reach it. */
export function withResourcePreload(options?: BunWorkerOptions): BunWorkerOptions | undefined {
  const env = options?.env;
  if (
    typeof env !== 'object' ||
    env[PRERENDER_WORKER_ENV] === undefined ||
    env['UPWIND_BUILD_TARGET'] === 'node'
  )
    return options;
  const previous = options?.preload ?? [];
  const preload = typeof previous === 'string' ? [previous] : previous;
  return { ...options, preload: [...preload, fileURLToPath(localResourcesEntry())] };
}

/** Runs only in the short-lived Bun next build process for a project with local storage. */
export function installBunResourcePreload(): void {
  threads.Worker = class extends threads.Worker {
    constructor(file: string | URL, options?: BunWorkerOptions) {
      super(file, withResourcePreload(options));
    }
  };
}

// Both Next worker pools use CHILD_MESSAGE_END. The Jest pool (Next 16.4)
// removes its listener and waits for handles to close, then forcibly terminates
// the thread. Bun does not run process exit hooks on forced termination.
const CHILD_MESSAGE_END = 2;

export function disposeOnWorkerEnd(port: MessagePort, dispose: () => Promise<void>): void {
  function onMessage(message: unknown): void {
    if (!Array.isArray(message) || message[0] !== CHILD_MESSAGE_END) return;
    port.off('message', onMessage);
    // eslint-disable-next-line unicorn/prefer-await -- MessagePort callbacks are synchronous and cannot await cleanup.
    dispose().catch((error: unknown) => {
      console.warn('upwind: failed to close prerender resources', error);
    });
  }
  port.on('message', onMessage);
}
