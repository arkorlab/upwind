import { AsyncLocalStorage } from 'node:async_hooks';

// What gives memory back, which the collector calls too. An instance that has ended goes whole.
const freeing = /^(?:__wbindgen_destroy_closure|__wbg_.+_free)$/u;
// What the bindings call for each string and object that crosses, too often to watch. Where one of
// these fails, so does the call into Rust around it.
const plumbing = new Set([
  '__externref_drop_slice',
  '__externref_table_alloc',
  '__externref_table_dealloc',
  '__wbindgen_exn_store',
  '__wbindgen_free',
  '__wbindgen_malloc',
  '__wbindgen_realloc',
]);
// What instances that have ended may hold between them, out of the 128 MB an isolate has.
const maxEndedBytes = 16 * 1024 * 1024;
const releasedMessage =
  'The WebAssembly instance this request was waiting in ended when another request panicked in it, and its memory was needed';

// The request a callback belongs to. A panic in one has no caller to reach, and the request would
// wait for an answer that never comes.
const calls = new AsyncLocalStorage();

// The methods of a Rust route. Rust aborts where it panics on this target: the call into it ends
// there, nothing is dropped, and what the code had borrowed stays borrowed. So an instance takes no
// request after a panic, and the next one starts another. The requests that were already waiting in
// it finish there, each with state of its own. `bindings` makes what `wasm-bindgen` wrote anew, for
// each instance of `module`.
export function handlers(module, bindings) {
  let ended = [];
  let current = start(module, bindings);
  function handler(method) {
    return (request, parameters) => {
      if (current.hasEnded) {
        const next = start(module, bindings);
        ended = withinLimit([new WeakRef(current), ...ended]);
        current = next;
      }
      return answer(current, method, request, parameters);
    };
  }
  return Object.fromEntries(current.methods.keys().map((method) => [method, handler(method)]));
}

function answer(instance, method, request, parameters) {
  const call = { fail: undefined, told: undefined };
  return calls.run(call, () => {
    const response = instance.methods.get(method)(request, parameters);
    if (!(response instanceof Promise)) return response;
    const failure = Promise.withResolvers();
    call.fail = failure.reject;
    // Rust polls every future that is ready from one microtask, in the context of the request that
    // asked for it. Run this one's now, before another request comes in and shares it.
    instance.scheduled?.();
    return settled(call, Promise.race([response, failure.promise]));
  });
}

function end(instance) {
  if (instance.hasEnded) return;
  instance.hasEnded = true;
  const names = Object.keys(instance.exports).filter((name) => freeing.test(name));
  Object.assign(instance.exports, Object.fromEntries(names.map((name) => [name, nothing])));
}

// `WebAssembly`, as the bindings use it to make the route's instance.
function engine(instance) {
  const Instance = new Proxy(WebAssembly.Instance, {
    construct(target, inputs) {
      const made = Reflect.construct(target, inputs);
      // The bindings make the first one. A route may use the API for modules of its own.
      if (instance.exports !== undefined) return made;
      instance.exports = Object.fromEntries(
        Object.entries(made.exports).map(([name, value]) => {
          const isWatched = typeof value === 'function' && !plumbing.has(name);
          return [name, isWatched ? watchedCall(instance, value) : value];
        }),
      );
      return { exports: instance.exports };
    },
  });
  return Object.create(WebAssembly, { Instance: { value: Instance } });
}

function nothing() {
  // The memory goes with the instance.
}

function refuse() {
  const error = new Error(releasedMessage);
  tell(error);
  throw error;
}

// Takes the memory of an instance that has ended. A request still waiting there is told where it
// would go on. The bindings keep views of the memory, which hold on to it: `forget` drops them.
function release({ exports, forget }) {
  const names = Object.keys(exports);
  Object.assign(
    exports,
    Object.fromEntries(names.map((name) => [name, freeing.test(name) ? nothing : refuse])),
  );
  forget();
}

// `queueMicrotask`, as the bindings use it to run Rust's futures.
function scheduler(instance) {
  return (callback) => {
    let hasRun = false;
    const run = () => {
      if (hasRun) return;
      hasRun = true;
      try {
        callback();
      } catch (error) {
        if (!tell(error)) throw error;
      }
    };
    instance.scheduled = run;
    queueMicrotask(run);
  };
}

async function settled(call, response) {
  try {
    return await response;
  } finally {
    call.fail = undefined;
  }
}

function start(module, bindings) {
  const instance = { exports: undefined, hasEnded: false, scheduled: undefined };
  const { forget, initSync, ...methods } = bindings(engine(instance), scheduler(instance));
  initSync({ module });
  return Object.assign(instance, { forget, methods: new Map(Object.entries(methods)) });
}

// Fails the request that the running callback belongs to, and says whether `error` has reached it.
function tell(error) {
  const call = calls.getStore();
  if (call?.fail !== undefined) {
    call.fail(error);
    call.fail = undefined;
    call.told = error;
  }
  return call?.told === error;
}

function watchedCall(instance, call) {
  return (...inputs) => {
    try {
      return call(...inputs);
    } catch (error) {
      // Only a build that unwinds throws a WebAssembly.Exception, with its memory in order.
      if (!(error instanceof WebAssembly.Exception)) {
        end(instance);
        tell(error);
      }
      throw error;
    }
  };
}

// The instances that have ended and may keep their memory, newest first. They are held weakly: the
// callbacks that still wait in one are what keeps it.
function withinLimit(ended) {
  let bytes = 0;
  return ended.filter((entry) => {
    const instance = entry.deref();
    if (instance === undefined) return false;
    bytes += instance.exports.memory.buffer.byteLength;
    if (bytes <= maxEndedBytes) return true;
    release(instance);
    return false;
  });
}
