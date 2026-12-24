import { AsyncLocalStorage } from 'node:async_hooks';

// What answers a Rust route's requests: one WebAssembly instance until a panic ends it, then another.
//
// Rust for `wasm32-unknown-unknown` aborts when it panics. The instance stops where it stands: every
// lock and `RefCell` it held stays taken, its stack is not unwound, and a future that panicked never
// settles its promise. Kept, it would fail the next request that takes the same lock, and some
// thousand panics later every request, out of stack.
//
// So it is given no further request. Those it was already answering go on, and so do the bodies it
// was already sending: each instance has glue, memory and callbacks of its own (`glue.ts`).
//
// A JavaScript exception that leaves through Rust, from `throw_str` or from an import without
// `catch`, runs no destructor either and ends the instance too. An `Err` does not: the glue throws
// it once Rust has returned.

// The request whose Rust code is running, in every callback and microtask it left as well.
const requests = new AsyncLocalStorage();

class Instance {
  // How many calls into Rust are on the stack.
  #depth = 0;
  // What JavaScript calls in place of an export, to the export: `promising` takes no other.
  #exports = new WeakMap();
  // The microtasks Rust asked for that have not run, and the request each is for.
  #microtasks = new Map();

  constructor(module, instantiate) {
    const watch = ([name, run]) => [name, typeof run === 'function' ? this.#watch(run) : run];
    // The glue calls Rust through the exports of the instance it makes, and in no other way.
    const watching = Object.create(WebAssembly, {
      Instance: {
        value: function Instance(...parameters) {
          const { exports } = new WebAssembly.Instance(...parameters);
          return {
            exports: Object.fromEntries(Object.entries(exports).map((entry) => watch(entry))),
          };
        },
      },
      promising: {
        value: (call) => {
          const run = WebAssembly.promising(this.#exports.get(call));
          return async (...parameters) => {
            try {
              return await run(...parameters);
            } catch (error) {
              return this.#end(error);
            }
          };
        },
      },
    });
    // What answers a request, until a panic leaves the instance unfit for another.
    this.handlers = instantiate(module, watching, (callback) => this.#queueMicrotask(callback));
  }

  #end(error) {
    this.handlers = undefined;
    // Deeper, Rust called JavaScript that called Rust: it may take the exception, and answer.
    if (this.#depth === 1) requests.getStore()?.fail?.(error);
    throw error;
  }

  #queueMicrotask(callback) {
    const microtask = () => {
      if (this.#microtasks.delete(microtask)) callback();
    };
    this.#microtasks.set(microtask, requests.getStore());
    queueMicrotask(microtask);
  }

  // wasm-bindgen's executor polls the futures of every request in one microtask, so a panic would
  // leave the others unpolled, and be taken for one of theirs. What another request is waiting for
  // runs before this one adds to it. Only Node.js has requests take turns between microtasks.
  #separate() {
    for (const [microtask, request] of this.#microtasks) {
      if (request === requests.getStore()) continue;
      try {
        requests.run(request, microtask);
      } catch (error) {
        queueMicrotask(() => {
          throw error;
        });
      }
    }
  }

  #watch(run) {
    const call = (...parameters) => {
      if (this.#depth === 0 && this.#microtasks.size > 0) this.#separate();
      this.#depth += 1;
      try {
        return run(...parameters);
      } catch (error) {
        return this.#end(error);
      } finally {
        this.#depth -= 1;
      }
    };
    this.#exports.set(call, run);
    return call;
  }
}

// The handler of each method, on the instances `instantiate` makes of the route's module.
export function handlers(module, instantiate) {
  let current = new Instance(module, instantiate);
  return (handlerOf) => {
    return (request, parameters) => {
      if (!current.handlers) current = new Instance(module, instantiate);
      const running = {};
      const answer = requests.run(running, handlerOf(current.handlers), request, parameters);
      if (!(answer instanceof Promise)) return answer;
      const failure = Promise.withResolvers();
      running.fail = failure.reject;
      // An answer Rust gave before it panicked is the first of the two.
      return Promise.race([answer, failure.promise]);
    };
  };
}
