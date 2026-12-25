import { AsyncLocalStorage } from 'node:async_hooks';

const REQUEST_CONTEXT = Symbol.for('@vercel/request-context');

/** What a request can be asked for by the code it runs, as far as the clients' code asks. */
export interface ServedContext {
  readonly waitUntil?: (work: Promise<unknown>) => void;
}

const requests = new AsyncLocalStorage<ServedContext>();

/** Publish the request being served where the runtime does, for code bundled apart from it. */
export function publishRequests(): void {
  Reflect.set(globalThis, REQUEST_CONTEXT, { get: () => requests.getStore() });
}

export function hideRequests(): void {
  Reflect.deleteProperty(globalThis, REQUEST_CONTEXT);
}

/** One request, known by the object its context is: whatever is run by what this answers is in it. */
export function servedRequest(context: ServedContext = {}): <T>(run: () => T) => T {
  return (run) => requests.run(context, run);
}
