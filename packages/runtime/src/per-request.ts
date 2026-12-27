import type { VercelRequestContext } from './request-context.ts';

/**
 * Which client a request is served by, where an application keeps one for the process: a request's
 * own, since workerd ties a connection to the request that opened it (`database-pools.ts`,
 * `redis-clients.ts`).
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
 * Which client a call is served by: `template` outside a request, otherwise the request's own, made
 * by `create` the first time the request asks.
 */
export function eachRequest<T>(template: T, create: () => T): () => T {
  const clients = new WeakMap<WeakKey, T>();
  return () => {
    const request = servedRequest();
    if (request === undefined) return template;
    let client = clients.get(request);
    if (client === undefined) {
      client = create();
      clients.set(request, client);
    }
    return client;
  };
}

/** The same, but that the request `template` was created in is served by it too. */
export function perRequest<T>(template: T, create: () => T): () => T {
  const createdIn = servedRequest();
  return eachRequest(template, () => (servedRequest() === createdIn ? template : create()));
}
