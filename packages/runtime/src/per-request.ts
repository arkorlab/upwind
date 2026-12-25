import type { VercelRequestContext } from './request-context.ts';

/**
 * Which client a request is served by, where an application keeps one for the process: a request's
 * own, since workerd ties a connection to the request that opened it (`database-pools.ts`,
 * `redis-clients.ts`, `connection-clients.ts`).
 *
 * The request is the context object the runtime publishes under
 * `globalThis[Symbol.for('@vercel/request-context')]` (`request-context.ts`), read through that
 * global rather than imported: a driver can be bundled into a module of its own, apart from the
 * runtime, and the global is the one thing both see.
 */

const REQUEST_CONTEXT = Symbol.for('@vercel/request-context');

interface RequestContextHolder {
  readonly get: () => unknown;
}

/** The request being served, as the object its context is; `undefined` outside one. */
function servedRequest(): WeakKey | undefined {
  const holder: unknown = Reflect.get(globalThis, REQUEST_CONTEXT);
  if (typeof holder !== 'object' || holder === null) return undefined;
  const { get } = holder as Partial<RequestContextHolder>;
  if (typeof get !== 'function') return undefined;
  const context = get();
  return typeof context === 'object' && context !== null ? context : undefined;
}

/** Keeps the request being served going until `work` has settled, where it is answered before. */
export function holdRequest(work: Promise<unknown>): void {
  const request = servedRequest() as Partial<VercelRequestContext> | undefined;
  try {
    request?.waitUntil?.(work);
  } catch {
    // The request has ended already, and what it left undone with it.
  }
}

/**
 * Which client a call is served by: `template` outside a request and in the request it was created
 * in, otherwise the request's own, made by `create` the first time the request asks.
 */
export function perRequest<T>(template: T, create: () => T): () => T {
  const createdIn = servedRequest();
  const clients = new WeakMap<WeakKey, T>();
  return () => {
    const request = servedRequest();
    if (request === undefined || request === createdIn) return template;
    let client = clients.get(request);
    if (client === undefined) {
      client = create();
      clients.set(request, client);
    }
    return client;
  };
}

/** `work`, and the turn of the event loop after it, for what its caller does next to be done as well. */
async function settled(work: Promise<unknown>): Promise<void> {
  try {
    await work;
  } catch {
    // For whoever awaits it to hear of.
  }
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * `work`, which one request begins and every other may wait for, kept going when that request ends first.
 *
 * On Workers what a request has begun ends with it, and a promise it left unsettled never settles: a
 * request that waits for one is refused, and so is each after it. An application that connects at
 * module scope (`export default client.connect()`, as MongoDB's own examples do) hands out such a promise,
 * and any request may be the one that loads the module: one that turns out to need no database, or
 * whose visitor leaves.
 */
export function heldForOthers<T>(work: Promise<T>): Promise<T> {
  holdRequest(settled(work));
  return work;
}
