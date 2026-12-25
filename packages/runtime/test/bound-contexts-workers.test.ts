import { fileURLToPath } from 'node:url';

import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bundleInlineWorker } from './inline-worker.ts';

const SOURCE = fileURLToPath(new URL('../src/bound-contexts.ts', import.meta.url));

/**
 * What the first request binds, as a module loaded for it does, called by it and by the next one. A
 * Worker of its own, since what workerd ties to a request is known by the request alone: a test file
 * run inside workerd is one.
 */
const WORKER = `
import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks';
import { installBoundContexts } from ${JSON.stringify(SOURCE)};

installBoundContexts();
const visitor = new AsyncLocalStorage();
const read = () => visitor.getStore() ?? 'nobody';
let kept;

export default {
  fetch: (request) => visitor.run(new URL(request.url).pathname, () => {
    kept ??= {
      bound: AsyncResource.bind(read),
      stored: AsyncLocalStorage.bind(read),
      snapshot: AsyncLocalStorage.snapshot(),
      resource: new AsyncResource('test'),
      ofResource: new AsyncResource('test').bind(read),
      timer: AsyncResource.bind((run) => setTimeout(run, 1)),
    };
    const failure = () => { throw new Error('its own'); };
    let thrown;
    try { kept.snapshot(failure); } catch (error) { thrown = error.message; }
    return new Promise((resolve) => {
      kept.timer(() => resolve(Response.json({
        bound: kept.bound(), stored: kept.stored(), snapshot: kept.snapshot(read),
        scope: kept.resource.runInAsyncScope(read), ofResource: kept.ofResource(),
        after: read(), thrown,
      })));
    });
  }),
};
`;

/** What the Worker answers when all it bound is called in the context of `visitor`. */
function inContextOf(visitor: string): Record<string, string> {
  return {
    bound: visitor,
    stored: visitor,
    snapshot: visitor,
    scope: visitor,
    ofResource: visitor,
    after: visitor,
    thrown: 'its own',
  };
}

describe('what a module binds as it is loaded', { timeout: 60_000 }, () => {
  let worker: Miniflare | undefined;

  beforeAll(async () => {
    const { outputFiles } = await bundleInlineWorker({
      stdin: {
        contents: WORKER,
        sourcefile: 'bound-contexts-worker.mjs',
        resolveDir: import.meta.dirname,
      },
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2024',
      external: ['node:*'],
    });
    worker = new Miniflare(
      convertV4MiniflareOptions({
        workers: [
          {
            name: 'bound-contexts',
            modules: true,
            script: outputFiles[0]?.text ?? '',
            compatibilityDate: '2026-09-15',
            compatibilityFlags: ['nodejs_compat'],
          },
        ],
      }),
    );
  });

  afterAll(async () => {
    await worker?.dispose();
  });

  async function visit(pathname: string): Promise<unknown> {
    const response = await worker?.dispatchFetch(`https://app.test${pathname}`);
    return response?.json();
  }

  it('is run in its context by the request that loaded it, and in nobody’s by the next', async () => {
    await expect(visit('/first')).resolves.toStrictEqual(inContextOf('/first'));
    await expect(visit('/second')).resolves.toStrictEqual(inContextOf('nobody'));
  });
});
