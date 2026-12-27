import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `src/rust-routes/instances.mjs`, which answers for every Rust route, held to what it does with a
 * panic. The Rust here is JavaScript that a WebAssembly module calls, so that an exception leaves it
 * where a panic leaves Rust: through a call to an export. Around it are the glue of wasm-bindgen
 * 0.2.130 and the queue its futures are polled from, as far as a panic meets them.
 * `rust-compiler-panics.test.ts` holds compiled Rust to the same.
 */

type Answer = string | Promise<string>;
type Handler = (request: string) => Answer;
type Enter = <T>(work: () => T) => T;
type Later = (callback: () => void) => void;
interface Route {
  get: Handler;
}
type Glue = (module: WebAssembly.Module, wasm: typeof WebAssembly, queueMicrotask: Later) => Route;

const { handlers } = (await import(
  new URL('../src/rust-routes/instances.mjs', import.meta.url).href
)) as {
  handlers: (
    module: WebAssembly.Module,
    instantiate: Glue,
  ) => (handlerOf: (route: Route) => Handler) => Handler;
};

/**
 *     (module
 *       (import "js" "run" (func $run (param externref) (result externref)))
 *       (func (export "enter") (param externref) (result externref)
 *         (call $run (local.get 0))))
 */
const MODULE = new WebAssembly.Module(
  Uint8Array.from(
    [
      [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
      [0x01, 0x06, 0x01, 0x60, 0x01, 0x6f, 0x01, 0x6f],
      [0x02, 0x0a, 0x01, 0x02, 0x6a, 0x73, 0x03, 0x72, 0x75, 0x6e, 0x00, 0x00],
      [0x03, 0x02, 0x01, 0x00],
      [0x07, 0x09, 0x01, 0x05, 0x65, 0x6e, 0x74, 0x65, 0x72, 0x00, 0x01],
      [0x0a, 0x08, 0x01, 0x06, 0x00, 0x20, 0x00, 0x10, 0x00, 0x0b],
    ].flat(),
  ),
);

/** One instance: what is in its memory, and what it is entered by. */
class Rust {
  readonly #later: Later;
  readonly #tasks: (() => void)[] = [];
  readonly #wakes: Promise<void>[] = [];
  #scheduled = false;
  /** A `static`. */
  calls = 0;
  readonly enter: Enter;

  constructor(enter: Enter, later: Later) {
    this.enter = enter;
    this.#later = later;
  }

  async #wake(awaited: Promise<unknown>, poll: () => void): Promise<void> {
    await awaited;
    this.enter(() => {
      this.spawn(poll);
    });
  }

  /** `spawn_local`: every task waiting is polled in one microtask (`js-sys/src/futures/queue.rs`). */
  spawn(poll: () => void): void {
    this.#tasks.push(poll);
    if (this.#scheduled) return;
    this.#scheduled = true;
    this.#later(() => {
      this.enter(() => {
        this.#scheduled = false;
        for (let left = this.#tasks.length; left > 0; left -= 1) this.#tasks.shift()?.();
      });
    });
  }

  /** An `async fn`, written as a generator of what it awaits. */
  future(body: () => Generator<Promise<unknown>, string, undefined>): Promise<string> {
    const steps = body();
    const { promise, resolve } = Promise.withResolvers<string>();
    const poll = (): void => {
      const step = steps.next();
      if (step.done === true) {
        resolve(step.value);
        return;
      }
      this.#wakes.push(this.#wake(step.value, poll));
    };
    this.spawn(poll);
    return promise;
  }
}

/** A route whose one handler is `body`; an `Error` it returns is Rust's `Err`. */
function route(body: (rust: Rust, request: string) => Answer | Error): Handler {
  return handlers(MODULE, (module, wasm, later) => {
    const imports = { js: { run: (work: () => unknown) => work() } };
    const { enter } = new wasm.Instance(module, imports).exports as unknown as { enter: Enter };
    const rust = new Rust(enter, later);
    return {
      get: (request) => {
        const answer = enter(() => body(rust, request));
        // The glue throws it, once Rust has returned.
        if (answer instanceof Error) throw answer;
        return answer;
      },
    };
  })(({ get }) => get);
}

function panic(): never {
  throw new WebAssembly.RuntimeError('unreachable');
}

function tick(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 1);
  });
}

/** What each request is answered with, all of them made in one turn of the event loop. */
function together(get: Handler, ...requests: string[]): Promise<string[]> {
  return Promise.all(
    requests.map(async (request) => {
      try {
        return await get(request);
      } catch (error) {
        return String(error);
      }
    }),
  );
}

const PANIC = 'RuntimeError: unreachable';

describe('the instances that answer for a Rust route', () => {
  /** What a panic in a future ends as beside the failed request: nothing in Rust can catch it. */
  let uncaught: unknown[];

  beforeEach(() => {
    uncaught = [];
    const { queueMicrotask: later } = globalThis;
    vi.stubGlobal('queueMicrotask', (callback: () => void) => {
      later(() => {
        try {
          callback();
        } catch (error) {
          uncaught.push(error);
        }
      });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('gives the request after a panic an instance of its own', () => {
    const get = route((rust, request) => {
      rust.calls += 1;
      return request === 'bad' ? panic() : `${request} ${rust.calls}`;
    });

    expect([get('a'), get('b')]).toStrictEqual(['a 1', 'b 2']);
    expect(() => get('bad')).toThrow('unreachable');
    expect([get('c'), get('d')]).toStrictEqual(['c 1', 'd 2']);
  });

  it('keeps the instance of a handler that returned an error', () => {
    const get = route((rust, request) => {
      rust.calls += 1;
      return request === 'bad' ? new Error('an Err') : `${request} ${rust.calls}`;
    });

    expect(() => get('bad')).toThrow('an Err');
    expect(get('a')).toBe('a 2');
  });

  it('fails the request whose future panicked, and finishes the others where they began', async () => {
    const held = Promise.withResolvers<undefined>();
    const get = route((rust, request) => {
      rust.calls += 1;
      const { calls } = rust;
      return rust.future(function* handler() {
        yield request === 'slow' ? held.promise : tick();
        return request === 'bad' ? panic() : `${request} ${calls} of ${rust.calls}`;
      });
    });
    const slow = get('slow');

    await expect(get('bad')).rejects.toThrow('unreachable');
    await expect(get('next')).resolves.toBe('next 1 of 1');

    held.resolve(undefined);

    await expect(slow).resolves.toBe('slow 1 of 2');
    expect(uncaught.map(String)).toStrictEqual([PANIC]);
  });

  it.each([
    { order: ['a', 'bad', 'b'], answers: ['a', PANIC, 'b'] },
    { order: ['bad', 'a', 'b'], answers: [PANIC, 'a', 'b'] },
    { order: ['a', 'bad', 'bad', 'b'], answers: ['a', PANIC, PANIC, 'b'] },
  ])('tells requests apart that arrive at once: $order', async ({ order, answers }) => {
    // The executor would poll them all in the microtask the first of them asked for.
    const early = route((rust, request) => {
      return rust.future(function* handler() {
        if (request === 'bad') panic();
        yield tick();
        return request;
      });
    });
    const both = tick();
    const late = route((rust, request) => {
      return rust.future(function* handler() {
        yield both;
        return request === 'bad' ? panic() : request;
      });
    });

    await expect(together(early, ...order)).resolves.toStrictEqual(answers);
    await expect(together(late, ...order)).resolves.toStrictEqual(answers);

    const panics = answers.filter((answer) => answer === PANIC);

    expect(uncaught.map(String)).toStrictEqual([...panics, ...panics]);
  });

  it('fails a request that waits for a callback which panicked', async () => {
    const get = route((rust) => {
      return rust.future(function* handler() {
        queueMicrotask(() => {
          rust.enter(panic);
        });
        yield Promise.withResolvers().promise;
        return 'never';
      });
    });

    await expect(get('a')).rejects.toThrow('unreachable');
  });

  it('gives the answer of a handler that took the exception of its callback', async () => {
    const get = route((rust, request) => {
      return rust.future(function* handler() {
        rust.calls += 1;
        let took = '';
        try {
          // An import with `catch` called JavaScript, which called Rust.
          if (request === 'bad') rust.enter(panic);
        } catch (error) {
          took = ` took ${String(error)}`;
        }
        yield tick();
        return `${request} ${rust.calls}${took}`;
      });
    });

    await expect(get('bad')).resolves.toBe(`bad 1 took ${PANIC}`);
    await expect(get('a')).resolves.toBe('a 1');
    expect(uncaught).toStrictEqual([]);
  });

  it('lets an answer stand that was given before the panic', async () => {
    const get = route((rust, request) => {
      rust.calls += 1;
      const { calls } = rust;
      // One poll that settles the promise and then panics, in what it drops.
      const { promise, resolve } = Promise.withResolvers<string>();
      rust.spawn(() => {
        resolve(`${request} ${calls}`);
        if (request === 'bad') panic();
      });
      return promise;
    });

    await expect(get('bad')).resolves.toBe('bad 1');
    await expect(get('a')).resolves.toBe('a 1');
    expect(uncaught.map(String)).toStrictEqual([PANIC]);
  });

  it('replaces the instance of a handler that suspends its own stack', async () => {
    const get = handlers(MODULE, (module, wasm) => {
      const { promising, Suspending } = wasm as unknown as {
        promising: (enter: Enter) => (work: () => Promise<string>) => Promise<string>;
        Suspending: new (work: (work: () => unknown) => unknown) => WebAssembly.ImportValue;
      };
      const imports = { js: { run: new Suspending((work) => work()) } };
      const { enter } = new wasm.Instance(module, imports).exports as unknown as { enter: Enter };
      const run = promising(enter);
      let calls = 0;
      return {
        get: (request) => {
          return run(async () => {
            calls += 1;
            const call = calls;
            await tick();
            return request === 'bad' ? panic() : `${request} ${call}`;
          });
        },
      };
    })(({ get: handler }) => handler);

    await expect(together(get, 'a', 'bad', 'b')).resolves.toStrictEqual(['a 1', PANIC, 'b 3']);
    await expect(get('c')).resolves.toBe('c 1');
  });

  it('begins again after an instance that could not start', () => {
    let starts = 0;
    const get = handlers(MODULE, (module, wasm) => {
      starts += 1;
      const { enter } = new wasm.Instance(module, { js: { run: (work: () => unknown) => work() } })
        .exports as unknown as { enter: Enter };
      if (starts === 2) enter(panic);
      return { get: (request) => enter(() => (request === 'bad' ? panic() : request)) };
    })(({ get: handler }) => handler);

    expect(() => get('bad')).toThrow('unreachable');
    expect(() => get('a')).toThrow('unreachable');
    expect([get('a'), starts]).toStrictEqual(['a', 3]);
  });
});
