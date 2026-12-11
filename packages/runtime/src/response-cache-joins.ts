import { type RequestContext, requestContext } from './cache/context.ts';

/**
 * A render Next.js's response cache has in flight, joined only by the request that began it.
 *
 * Next.js shares a render in flight among every caller that asks its response cache for the same
 * key (`Batcher`, `server/response-cache`): the first caller's render is the one the others wait
 * on, and it leaves the batcher's map only in that caller's own continuation, once it settles. The
 * cache, and with it the map, is the route module's (`RouteModule.getResponseCache`), one for every
 * request an isolate serves. On a server, requests share a process, and a render one of them began
 * is anyone's to wait on. In a Function a promise belongs to the request that made it, and a
 * request that is cancelled — its client gone — stops at its next `await`: its render never settles
 * and never leaves the map, and every later request for the key in the isolate joins it. With the
 * cross-request promise handling the Function's compatibility date turns on, such an `await` cannot
 * settle once the request that made the promise has ended: the request that joined it waits for
 * nothing, or is failed at once ("This promise was created by a request that has since ended"),
 * and its handler fails with it, answered 500 for as long as the isolate lives.
 *
 * So each request has the batcher's map to itself: a render is joined by the renders of the request
 * that began it and by no other's, and a request that finds another's render in flight renders on
 * its own instead — as two isolates do, each with a map of its own. What a request shares with
 * itself is unchanged. The runtime keeps the `"use cache"` invocations of requests apart the same
 * way (the adapter's `use-cache-cross-request` patch), and its own reads of the host
 * (`cache/data.ts`).
 */

/**
 * A batcher's map of renders in flight, by key, kept per request: the request asking is whichever
 * the runtime is answering (`requestContext`). Outside every request a render is kept for no one.
 * `Batcher` reads and writes it through `get`, `set` and `delete` alone.
 */
class RequestRenders extends Map<unknown, unknown> {
  readonly #byRequest = new WeakMap<RequestContext, Map<unknown, unknown>>();

  #own(create: boolean): Map<unknown, unknown> | undefined {
    const context = requestContext();
    if (context === undefined) {
      return undefined;
    }
    let own = this.#byRequest.get(context);
    if (own === undefined && create) {
      own = new Map();
      this.#byRequest.set(context, own);
    }
    return own;
  }

  override get(key: unknown): unknown {
    return this.#own(false)?.get(key);
  }

  override has(key: unknown): boolean {
    return this.#own(false)?.has(key) ?? false;
  }

  override set(key: unknown, value: unknown): this {
    const own = this.#own(true);
    own?.set(key, value);
    if (own !== undefined && value instanceof Promise) {
      // Gone once it settles, should the batcher's own `delete` be made where this request is not
      // the one asking: a render settled is not one the request's next render of the key joins.
      const settled = (): void => {
        if (own.get(key) === value) {
          own.delete(key);
        }
      };
      void value.then(settled).catch(settled);
    }
    return this;
  }

  override delete(key: unknown): boolean {
    return this.#own(false)?.delete(key) ?? false;
  }
}

/** What Next.js's `Batcher` is to this: a map of renders in flight, and the `batch` that joins them. */
interface Batcher {
  pending: Map<unknown, unknown>;
  readonly batch: unknown;
}

function isBatcher(value: unknown): value is Batcher {
  return (
    typeof value === 'object' &&
    value !== null &&
    Reflect.get(value, 'pending') instanceof Map &&
    typeof Reflect.get(value, 'batch') === 'function'
  );
}

/** The response caches whose batchers keep their renders per request. */
const keptApart = new WeakSet();

/** Every batcher of a response cache, its renders kept per request from now on. */
function keepApart(cache: unknown): void {
  if (typeof cache !== 'object' || cache === null || keptApart.has(cache)) {
    return;
  }
  keptApart.add(cache);
  for (const value of Object.values(cache)) {
    if (isBatcher(value) && !(value.pending instanceof RequestRenders)) {
      value.pending = new RequestRenders();
    }
  }
}

/** The route modules whose response caches keep their renders per request. */
const routeModules = new WeakSet();

/**
 * Have the response cache of an entrypoint's route module (`routeModule`, which every Next.js
 * entrypoint exports) keep the renders in flight per request: the one it has made already, and the
 * one it makes on its first render, which it makes once and keeps (`getResponseCache`). A module
 * with no route module, or one whose route module makes no response cache, is left as it is.
 */
export function joinedWithinRequests(module: unknown): void {
  const routeModule: unknown =
    typeof module === 'object' && module !== null ? Reflect.get(module, 'routeModule') : undefined;
  if (typeof routeModule !== 'object' || routeModule === null || routeModules.has(routeModule)) {
    return;
  }
  routeModules.add(routeModule);
  keepApart(Reflect.get(routeModule, 'responseCache'));
  const made: unknown = Reflect.get(routeModule, 'getResponseCache');
  if (typeof made !== 'function') {
    return;
  }
  Reflect.set(
    routeModule,
    'getResponseCache',
    function getResponseCache(this: unknown, ...args: unknown[]) {
      const cache: unknown = Reflect.apply(made, this, args);
      keepApart(cache);
      return cache;
    },
  );
}
