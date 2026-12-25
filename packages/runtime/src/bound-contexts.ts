import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks';

/**
 * What a module binds to its asynchronous context as it is loaded, left callable by every request:
 * `AsyncResource.bind(run)`, `new AsyncResource()`, and `AsyncLocalStorage`'s `bind` and `snapshot`.
 *
 * A Function loads the application's modules while it serves the first request that needs them, and
 * workerd ties what is bound during a request to that request. Called from any other it throws "Cannot
 * call this AsyncLocalStorage bound function outside of the request in which it was created": `redis` 6
 * binds the function its timers start by as it is loaded, and every command of every later request
 * failed.
 *
 * Another request's call runs outside the context of any request instead, which is where a server that
 * loads its modules before it answers binds them — and never in that of the request it was bound in,
 * which may be another visitor's. A call from the request it was bound in is workerd's own.
 */

type Bound = (this: unknown, ...args: unknown[]) => unknown;
type Enter = (run: () => unknown) => unknown;

/** Taken as the Function starts, before there is a request. */
const outsideRequests: Enter = AsyncLocalStorage.snapshot();

/** `run`, in the context `enter` enters, or outside every request where workerd refuses to enter it. */
function runBound(enter: Enter, run: () => unknown): unknown {
  const context = { entered: false };
  try {
    return enter(() => {
      context.entered = true;
      return run();
    });
  } catch (error) {
    if (context.entered) throw error;
  }
  return outsideRequests(run);
}

function replaceMethod(
  owner: AsyncResource | typeof AsyncResource | typeof AsyncLocalStorage,
  name: string,
  value: (this: AsyncResource, run: Bound, ...args: unknown[]) => unknown,
): void {
  Reflect.defineProperty(owner, name, { configurable: true, writable: true, value });
}

/** `run`, called in the context `enter` enters: on `thisArg`, or on what the bound function is called on. */
function boundTo(enter: Enter, run: Bound, thisArg: unknown): Bound {
  return function bound(this: unknown, ...args: unknown[]) {
    return runBound(enter, () => Reflect.apply(run, thisArg ?? this, args));
  };
}

export function installBoundContexts(): void {
  // eslint-disable-next-line @typescript-eslint/unbound-method -- Called with the resource it is for.
  const { runInAsyncScope } = AsyncResource.prototype;

  function entering(resource: AsyncResource): Enter {
    return (entered) => Reflect.apply(runInAsyncScope, resource, [entered]);
  }

  /** Not by the `snapshot` there was: Node.js's calls the `bind` that is replaced below. */
  function snapshot(): Enter {
    return entering(new AsyncResource('snapshot'));
  }

  replaceMethod(AsyncLocalStorage, 'bind', (run) => boundTo(snapshot(), run, undefined));
  replaceMethod(AsyncLocalStorage, 'snapshot', () => {
    const enter = snapshot();
    return (run: Bound, ...args: unknown[]) => runBound(enter, () => run(...args));
  });
  replaceMethod(AsyncResource, 'bind', (run, _type, thisArg) => boundTo(snapshot(), run, thisArg));
  replaceMethod(
    AsyncResource.prototype,
    'bind',
    function bind(this: AsyncResource, run: Bound, thisArg?: unknown) {
      return boundTo(entering(this), run, thisArg);
    },
  );
  replaceMethod(
    AsyncResource.prototype,
    'runInAsyncScope',
    function runInScope(this: AsyncResource, run: Bound, thisArg?: unknown, ...args: unknown[]) {
      return runBound(entering(this), () => Reflect.apply(run, thisArg, args));
    },
  );
}
