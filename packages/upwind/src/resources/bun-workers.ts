import { fileURLToPath } from 'node:url';
import threads, {
  type MessagePort,
  type Transferable,
  type WorkerOptions,
} from 'node:worker_threads';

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

// Both Next pools send CHILD_MESSAGE_END. Jest (Next 16.4) calls terminate()
// after 500ms and Next 16.5 calls process.exit() in the thread on END. Neither
// waits for an async parentPort listener. Dispose first on a separate port.
const CHILD_MESSAGE_END = 2;
const CLOSE_TIMEOUT_MS = 3000;
export const STORAGE_HANDOFF_ERROR =
  'upwind: could not confirm release of local storage by the previous Bun prerender worker.';

function closeStorage(port: MessagePort): Promise<void> {
  return new Promise((resolve) => {
    // A worker that never finished startup may not be able to answer.
    const timer = setTimeout(() => {
      port.close();
      resolve();
    }, CLOSE_TIMEOUT_MS);
    const finish = (): void => {
      clearTimeout(timer);
      port.close();
      resolve();
    };
    port.once('message', finish);
    port.once('close', finish);
    port.postMessage('close');
  });
}

/** Runs only in the short-lived Bun next build process for a project with local storage. */
export function installBunResourcePreload(): void {
  // Next 16.4 can start a final export pool before the previous one exits.
  // A single worker per pool still shares the build PID across those pools.
  // Only one thread can still accept jobs. It may have to wait for the
  // previous pool's owner, even though that owner no longer accepts jobs.
  let owner: MessagePort | undefined;
  let active: MessagePort | undefined;
  let handoffFailed = false;
  threads.Worker = class extends threads.Worker {
    readonly #storage?: MessagePort;
    #closing?: Promise<void>;

    constructor(file: string | URL, options?: BunWorkerOptions) {
      const prepared = withResourcePreload(options);
      if (prepared === options) {
        super(file, options);
        return;
      }
      if (handoffFailed) throw new Error(STORAGE_HANDOFF_ERROR);
      // A custom adapter can bypass the single-worker setting. If the first
      // worker still accepts jobs, Next needs both results before sending END.
      // Only queue behind a worker that has already started shutting down.
      if (active !== undefined) {
        throw new Error(
          'upwind: local storage on Bun requires a single prerender worker. Set experimental.cpus to 1 and experimental.memoryBasedWorkersCount to false in your Next.js adapter.',
        );
      }
      // Neither Next pool uses workerData for prerender threads.
      const { port1, port2 } = new threads.MessageChannel();
      super(file, {
        ...prepared,
        workerData: {
          ...(prepared?.workerData as Record<string, unknown> | undefined),
          upwindStorage: port2,
        },
        transferList: [...(prepared?.transferList ?? []), port2],
      });
      this.#storage = port1;
      active = port1;
      // Only this thread's explicit acknowledgement proves it stopped storage.
      // A timeout, a closed port or thread exit can all precede workerd shutdown.
      let released = false;
      port1.once('message', (reply: unknown) => {
        released = reply === 'closed';
      });
      this.once('exit', () => {
        if (active === port1) active = undefined;
        port1.close();
        if (owner !== port1) return;
        handoffFailed = !released;
        owner = released ? active : undefined;
        active?.postMessage(released ? 'start' : 'failed');
      });
      if (owner === undefined) {
        owner = port1;
        port1.postMessage('start');
      }
    }

    async #end(
      port: MessagePort,
      value: unknown,
      transfer?: readonly Transferable[],
    ): Promise<void> {
      await closeStorage(port);
      super.postMessage(value, transfer);
    }

    override postMessage(value: unknown, transfer?: readonly Transferable[]): void {
      if (this.#storage === undefined || !Array.isArray(value) || value[0] !== CHILD_MESSAGE_END) {
        super.postMessage(value, transfer);
        return;
      }
      if (this.#closing !== undefined) return;
      if (active === this.#storage) active = undefined;
      this.#closing = this.#end(this.#storage, value, transfer);
    }

    override async terminate(): Promise<number> {
      if (this.#storage !== undefined) {
        if (active === this.#storage) active = undefined;
        this.#closing ??= closeStorage(this.#storage);
        await this.#closing;
      }
      return super.terminate();
    }
  };
}

export function disposeOnWorkerEnd(port: MessagePort, dispose: () => Promise<void>): void {
  async function close(): Promise<void> {
    try {
      await dispose();
      port.postMessage('closed');
    } catch (error) {
      console.warn('upwind: failed to close prerender resources', error);
      port.postMessage('failed');
    } finally {
      port.close();
    }
  }
  port.once('message', () => {
    // eslint-disable-next-line unicorn/prefer-await -- MessagePort listeners cannot await a reply.
    close().catch((error: unknown) => {
      console.warn('upwind: failed to acknowledge prerender shutdown', error);
    });
  });
}
