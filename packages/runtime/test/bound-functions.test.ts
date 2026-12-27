import { fileURLToPath } from 'node:url';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  FUNCTION_COMPATIBILITY_DATE,
  FUNCTION_COMPATIBILITY_FLAGS,
} from '../../adapter/src/function.ts';
import { bundleInlineWorker } from './inline-worker.ts';

// It starts workerd and Miniflare, which a loaded machine can take longer than the default to have
// ready.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const RUNTIME_SOURCES = fileURLToPath(new URL('../src/', import.meta.url));
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * A Worker that binds its functions as a library does while it loads: once, within the first
 * request, each way Node.js has to bind one. Every request after it calls what the first one bound,
 * inside a store of its own. Each is answered with the application's store, and the request the
 * runtime says is being served. `/shape` asks what a bound function is, apart from where it runs.
 */
const WORKER = `
import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks';
import { EventEmitterAsyncResource } from 'node:events';
import { installBoundFunctions } from ${JSON.stringify(`${RUNTIME_SOURCES}bound-functions.ts`)};
import { installRequestContext, requestEntry, withRequestContext } from ${JSON.stringify(`${RUNTIME_SOURCES}request-context.ts`)};

installRequestContext();
if (INSTALL) installBoundFunctions(requestEntry);

const store = new AsyncLocalStorage();
const served = () => globalThis[Symbol.for('@vercel/request-context')].get()?.url ?? null;
const read = () => [store.getStore() ?? null, served()];
let bound;

function bindAll() {
  const resource = new AsyncResource('library');
  const emitter = new EventEmitterAsyncResource({ name: 'library' });
  let heard;
  emitter.on('ask', () => { heard = read(); });
  const snapshot = AsyncLocalStorage.snapshot();
  return {
    'AsyncLocalStorage.bind': AsyncLocalStorage.bind(read),
    'AsyncLocalStorage.snapshot': () => snapshot(read),
    'AsyncResource.bind': AsyncResource.bind(read),
    'AsyncResource#bind': resource.bind(read),
    'AsyncResource#runInAsyncScope': () => resource.runInAsyncScope(read),
    'EventEmitterAsyncResource#emit': () => { emitter.emit('ask'); return heard; },
  };
}

function attempt(call) {
  try {
    return call();
  } catch (error) {
    return String(error);
  }
}

function shape() {
  const resource = new AsyncResource('library');
  function add(first, second) { return [this === undefined ? null : this.name, first, second]; }
  const target = { name: 'target', add: AsyncResource.bind(add) };
  let runs = 0;
  const failing = AsyncResource.bind(() => { runs += 1; throw new RangeError('the function failed'); });
  return {
    called: target.add(1, 2),
    given: AsyncResource.bind(add, 'library', { name: 'given' })(1, 2),
    onInstance: resource.bind(add, { name: 'given' }).call(target, 1, 2),
    inScope: resource.runInAsyncScope(add, { name: 'scope' }, 1, 2),
    length: [target.add.length, resource.bind(add).length, AsyncLocalStorage.bind(add).length],
    resource: [resource.bind(add).asyncResource === resource, target.add.asyncResource instanceof AsyncResource],
    failed: attempt(failing),
    runs,
    notFunction: attempt(() => AsyncResource.bind('a string')),
  };
}

export default {
  fetch(request) {
    const { pathname } = new URL(request.url);
    const answer = () => {
      if (pathname === '/shape') return Response.json(shape());
      bound ??= bindAll();
      return Response.json(
        Object.fromEntries(Object.entries(bound).map(([name, call]) => [name, attempt(call)])),
      );
    };
    if (pathname === '/unserved') return store.run(pathname, answer);
    return withRequestContext({ url: pathname }, async () => store.run(pathname, answer));
  },
};
`;

async function bundled(install: boolean): Promise<string> {
  const output = await bundleInlineWorker({
    stdin: {
      contents: WORKER,
      sourcefile: 'bound-functions.mjs',
      resolveDir: import.meta.dirname,
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2024',
    external: ['node:*'],
    define: { INSTALL: JSON.stringify(install) },
  });
  return output.outputFiles[0]!.text;
}

const WAYS = [
  'AsyncLocalStorage.bind',
  'AsyncLocalStorage.snapshot',
  'AsyncResource.bind',
  'AsyncResource#bind',
  'AsyncResource#runInAsyncScope',
  'EventEmitterAsyncResource#emit',
];

/** Every way to bind a function, with what each is expected to have answered. */
function each(answer: unknown): Record<string, unknown> {
  return Object.fromEntries(WAYS.map((way) => [way, answer]));
}

describe('functions bound to an async context, under workerd', () => {
  let runtime: Miniflare | undefined;
  const origins = new Map<string, URL>();

  beforeAll(async () => {
    const workers = await Promise.all(
      [
        { name: 'installed', install: true },
        { name: 'native', install: false },
      ].map(async ({ name, install }) => {
        return {
          name,
          modulesRoot: `/${name}`,
          modules: [
            {
              type: 'ESModule' as const,
              path: `/${name}/index.mjs`,
              contents: await bundled(install),
            },
          ],
          compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
          compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
          unsafeDirectSockets: [{ proxy: false }],
        };
      }),
    );
    runtime = new Miniflare({
      ...convertV4MiniflareOptions({ workers }),
      log: new Log(LogLevel.NONE),
    });
    await runtime.ready;
    for (const { name } of workers) origins.set(name, await runtime.unsafeGetDirectURL(name));
  });

  afterAll(async () => {
    await runtime?.dispose();
  });

  async function ask(worker: string, pathname: string): Promise<Record<string, unknown>> {
    const response = await fetch(new URL(pathname, origins.get(worker)), {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    expect(response.status).toBe(200);

    return (await response.json()) as Record<string, unknown>;
  }

  it('run where they were bound in the request that bound them, and in no store in any other', async () => {
    await expect(ask('installed', '/one')).resolves.toStrictEqual(each(['/one', '/one']));
    // In neither the first request's store nor the caller's own, and for the caller's request.
    await expect(ask('installed', '/two')).resolves.toStrictEqual(each([null, '/two']));
    await expect(ask('installed', '/three')).resolves.toStrictEqual(each([null, '/three']));
    // Called where the runtime serves no request, as in a Durable Object.
    await expect(ask('installed', '/unserved')).resolves.toStrictEqual(each([null, null]));
  });

  it('are refused by workerd itself in any other request, which is what this is for', async () => {
    await expect(ask('native', '/one')).resolves.toStrictEqual(each(['/one', '/one']));
    await expect(ask('native', '/two')).resolves.toStrictEqual(
      each(expect.stringContaining('outside of the request in which it was created')),
    );
  });

  it('are called as Node.js calls them, once', async () => {
    await expect(ask('installed', '/shape')).resolves.toStrictEqual({
      called: ['target', 1, 2],
      given: ['given', 1, 2],
      onInstance: ['given', 1, 2],
      inScope: ['scope', 1, 2],
      length: [2, 2, 2],
      resource: [true, true],
      failed: 'RangeError: the function failed',
      runs: 1,
      notFunction: 'TypeError: The "fn" argument must be of type function',
    });
  });
});
