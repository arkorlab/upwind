import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks';

/**
 * Functions bound to an async context — with `AsyncResource`, or with `bind` and `snapshot` of
 * `AsyncLocalStorage` — which a request may call whichever request bound them.
 *
 * workerd ties what is bound within a request to that request, and throws "Cannot call this
 * AsyncLocalStorage bound function outside of the request in which it was created" in any other.
 * On a server a library may bind a function once, as it loads, to run it outside whatever its
 * callers have entered: `redis` 6.4 makes the timers of its command timeouts so, for none of them to
 * keep a caller's stores alive. A Function evaluates an application's modules within the first
 * request that needs them, so what a module binds as it loads belonged to that request: it was
 * answered, and every one after it failed for as long as the isolate lived.
 *
 * A call workerd refuses runs where the request it is made in entered the Function instead: outside
 * the stores the application has entered since, and still within that request, whose connections
 * are the ones it may use (`per-request.ts`). Made in no request, it runs where the isolate started.
 * Not where the function was bound: what is stored there is another request's, its cookies and its
 * session, which is what a deployment would hand over with the refusal turned off (the compatibility
 * flag `bind_asynclocalstorage_snapshot_to_request`). Nor where it is called from, which is what a
 * library binds a function to be out of. A call workerd takes runs where the function was bound, as
 * it did.
 *
 * Only the stores are decided here. An I/O object another request made is still refused to the
 * function that reaches for it.
 */

type Callable = (this: unknown, ...args: unknown[]) => unknown;
type Snapshot = ReturnType<typeof AsyncLocalStorage.snapshot>;

/** The platform's own, read as this module is evaluated: before anything takes their place. */
const native = {
  runInAsyncScope: Reflect.get(AsyncResource.prototype, 'runInAsyncScope') as Callable,
  snapshot: Reflect.get(AsyncLocalStorage, 'snapshot'),
};

/** Where a call workerd refuses runs. */
const shared: { entry?: () => Snapshot | undefined; outside: Snapshot } = {
  outside: (fn, ...args) => fn(...args),
};

/**
 * The context `resource` was made in, for the runtime to run what is a request's own within that
 * request: refused in any other, as workerd has it, and entered at a third of the cost.
 */
export function nativeSnapshotOf(resource: AsyncResource): Snapshot {
  return Reflect.apply(native.runInAsyncScope, resource, [native.snapshot]) as Snapshot;
}

function runInAsyncScope<This, Result>(
  this: AsyncResource,
  fn: (this: This, ...args: unknown[]) => Result,
  thisArg?: This,
  ...args: unknown[]
): Result {
  const attempt = { began: false };
  const call = (): Result => {
    attempt.began = true;
    return Reflect.apply(fn, thisArg as This, args);
  };
  try {
    return Reflect.apply(native.runInAsyncScope, this, [call]) as Result;
  } catch (error) {
    // What the function threw is its caller's to see. A refusal comes before it has begun.
    if (attempt.began) {
      throw error;
    }
  }
  return (shared.entry?.() ?? shared.outside)(call);
}

function bind<Bound extends Callable>(this: AsyncResource, fn: Bound, thisArg?: unknown): Bound {
  if (typeof fn !== 'function') {
    throw new TypeError('The "fn" argument must be of type function');
  }
  const run = (self: unknown, args: unknown[]): unknown =>
    this.runInAsyncScope(fn, thisArg === undefined ? self : thisArg, ...args);
  function bound(this: unknown, ...args: unknown[]): unknown {
    return run(this, args);
  }
  return Object.defineProperties(bound, {
    length: { value: fn.length },
    // Node.js no longer has it. workerd does, and an application on it may read it.
    asyncResource: { value: this, writable: true, enumerable: true, configurable: true },
  }) as Bound;
}

/**
 * Installed once per isolate, as it starts and before any of the application is evaluated. `entry`
 * is the context the request being served entered the Function in.
 */
export function installBoundFunctions(entry: () => Snapshot | undefined): void {
  shared.entry = entry;
  // Taken in no request, so workerd lets every one of them enter it.
  shared.outside = native.snapshot();
  AsyncResource.prototype.runInAsyncScope = runInAsyncScope;
  // The rest is made of the one above, as Node.js makes it.
  AsyncResource.prototype.bind = bind;
  AsyncResource.bind = (fn, type, thisArg) =>
    Reflect.apply(bind, new AsyncResource(type ?? 'bound'), [fn, thisArg]) as typeof fn;
  AsyncLocalStorage.bind = (fn) => AsyncResource.bind(fn);
  AsyncLocalStorage.snapshot = () => AsyncResource.bind((fn, ...args) => fn(...args));
}
