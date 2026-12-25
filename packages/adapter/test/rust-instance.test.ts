import { readFile } from 'node:fs/promises';

import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';

/** A section of a WebAssembly module: a list of items. */
function section(id: number, ...items: number[][]): number[] {
  const body = [items.length, ...items.flat()];
  return [id, body.length, ...body];
}

/** The code of a function with no variables of its own. */
function code(...instructions: number[]): number[] {
  return [instructions.length + 2, 0, ...instructions, 0x0b];
}

function exported(name: string, kind: number, index: number): number[] {
  return [name.length, ...Buffer.from(name), kind, index];
}

/** What a compiled route comes down to: `count` numbers the calls an instance has had, `panic` does
 * not return, and nothing may be destroyed in an instance after it. `unwind` throws as a build that
 * unwinds does. The memory is 8 MiB, so that two instances that have ended fill what they may hold. */
const WASM = Uint8Array.from(
  [
    [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0],
    section(1, [0x60, 0, 0], [0x60, 0, 1, 0x7f]),
    section(3, [1], [0], [0], [0]),
    section(5, [0, 0x80, 1]),
    section(13, [0, 0]),
    section(6, [0x7f, 1, 0x41, 0, 0x0b], [0x7f, 1, 0x41, 0, 0x0b]),
    section(
      7,
      exported('memory', 2, 0),
      exported('count', 0, 0),
      exported('panic', 0, 1),
      exported('__wbindgen_destroy_closure', 0, 2),
      exported('unwind', 0, 3),
    ),
    section(
      10,
      code(0x23, 0, 0x41, 1, 0x6a, 0x24, 0, 0x23, 0),
      code(0x41, 1, 0x24, 1, 0),
      code(0x23, 1, 0x04, 0x40, 0, 0x0b),
      code(0x08, 0),
    ),
  ].flat(),
);

/** Bindings in the form `repeatableBindings` gives them. `POST` runs as a Rust future does: every
 * future that is ready is polled from one microtask, first when it is made, then from a callback of
 * the promise it waits for. */
const BINDINGS = `import { env } from 'cloudflare:workers';
let forgotten = 0;
export default function (WebAssembly, queueMicrotask) {
  let wasm;
  let isScheduled = false;
  const ready = [];
  const fail = (url) => {
    if (url.endsWith('/panic')) wasm.panic();
    if (url.endsWith('/unwind')) wasm.unwind();
  };
  const poll = (future) => {
    ready.push(future);
    if (isScheduled) return;
    isScheduled = true;
    queueMicrotask(() => {
      isScheduled = false;
      for (let left = ready.length; left > 0; left -= 1) ready.shift()();
    });
  };
  return {
    forget() { forgotten += 1; },
    initSync({ module }) { wasm = new WebAssembly.Instance(module, {}).exports; },
    GET({ url }) {
      if (url.endsWith('/forgotten')) return new Response(String(forgotten));
      fail(url);
      return new Response(String(wasm.count()));
    },
    POST({ url }) {
      return new Promise((resolve) => poll(() => {
        wasm.count();
        env.gate.fetch(url).then(() => {
          if (url.endsWith('/callback')) wasm.panic();
          wasm.count();
          poll(() => {
            fail(url);
            const count = wasm.count();
            wasm.__wbindgen_destroy_closure();
            resolve(new Response(String(count)));
          });
        });
      }));
    },
  };
}`;

const WORKER = `import module from './route.wasm';
import bindings from './bindings.mjs';
import { handlers } from './instance.mjs';
const route = handlers(module, bindings);
const answer = async (call) => { try { return await (await call()).text(); } catch (error) { return String(error); } };
export default { async fetch(request) {
  const { origin, pathname } = new URL(request.url);
  if (!pathname.startsWith('/together/')) return new Response(await answer(() => route[request.method](request)));
  const names = pathname.slice('/together/'.length).split('-');
  return Response.json(await Promise.all(names.map((name) => answer(() => route.POST(new Request(origin + '/' + name))))));
}};`;
const PANIC = 'RuntimeError: unreachable';
const EXCEPTION = '[object WebAssembly.Exception]';

describe('the instances a Rust route runs in', () => {
  let runtime: Miniflare;
  let arrived: () => void;
  let open: PromiseWithResolvers<undefined>;

  async function ask(method: string, path: string): Promise<string> {
    const response = await runtime.dispatchFetch(`https://rust.test/${path}`, {
      method,
      signal: AbortSignal.timeout(5000),
    });
    return await response.text();
  }

  /** A request that has reached the point where it waits, and its answer once `open` resolves. */
  async function waiting(): Promise<{ answer: Promise<string> }> {
    const arrival = Promise.withResolvers<undefined>();
    arrived = () => {
      arrival.resolve(undefined);
    };
    const answer = ask('POST', 'wait');
    await arrival.promise;
    return { answer };
  }

  beforeEach(async () => {
    open = Promise.withResolvers();
    const instance = await readFile(
      new URL('../src/rust-routes/instance.mjs', import.meta.url),
      'utf8',
    );
    runtime = new Miniflare(
      convertV4MiniflareOptions({
        name: 'rust-instance',
        compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
        compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
        modulesRoot: '/bundle',
        modules: [
          { type: 'ESModule', path: '/bundle/worker.mjs', contents: WORKER },
          { type: 'ESModule', path: '/bundle/bindings.mjs', contents: BINDINGS },
          { type: 'ESModule', path: '/bundle/instance.mjs', contents: instance },
          { type: 'CompiledWasm', path: '/bundle/route.wasm', contents: WASM },
        ],
        cf: false,
        telemetry: { enabled: false },
        serviceBindings: {
          async gate({ url }) {
            if (url.endsWith('/wait')) {
              arrived();
              await open.promise;
            }
            return new Response(null);
          },
        },
      }),
    );
  });

  afterEach(async () => {
    open.resolve(undefined);
    await runtime.dispose();
  });

  it('keeps an instance from one request to the next, until Rust panics in it', async () => {
    await expect(ask('GET', 'count')).resolves.toBe('1');
    await expect(ask('GET', 'count')).resolves.toBe('2');
    await expect(ask('GET', 'panic')).resolves.toBe(PANIC);
    await expect(ask('GET', 'count')).resolves.toBe('1');
    await expect(ask('GET', 'count')).resolves.toBe('2');
  });

  it('fails the request whose future or callback panics, and no other that waits', async () => {
    const { answer } = await waiting();

    await expect(ask('POST', 'panic')).resolves.toBe(PANIC);
    await expect(ask('POST', 'callback')).resolves.toBe(PANIC);
    await expect(ask('GET', 'count')).resolves.toBe('1');

    open.resolve(undefined);

    await expect(answer).resolves.toBe('5');
    await expect(ask('GET', 'count')).resolves.toBe('2');
  });

  it('keeps an instance that a build which unwinds throws from', async () => {
    await expect(ask('GET', 'unwind')).resolves.toBe(EXCEPTION);
    await expect(ask('GET', 'count')).resolves.toBe('1');
    await expect(ask('POST', 'unwind')).resolves.toBe(EXCEPTION);
    await expect(ask('GET', 'count')).resolves.toBe('4');
  });

  it('tells the calls of one tick apart', async () => {
    const answers = JSON.parse(await ask('POST', 'together/ok-panic-ok')) as string[];

    expect(answers.map((answer) => answer === PANIC)).toStrictEqual([false, true, false]);
  });

  it('takes the memory of the oldest instances that have ended, and tells who waits there', async () => {
    const answers = [];
    for (let count = 0; count < 3; count += 1) {
      const { answer } = await waiting();
      answers.push(answer);
      await ask('GET', 'panic');
    }

    await expect(ask('GET', 'count')).resolves.toBe('1');
    await expect(ask('GET', 'forgotten')).resolves.toBe('1');

    open.resolve(undefined);

    await expect(Promise.all(answers)).resolves.toStrictEqual([
      expect.stringContaining('its memory was needed'),
      '3',
      '3',
    ]);
  });
});
