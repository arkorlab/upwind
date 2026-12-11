import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FUNCTION_COMPATIBILITY_DATE,
  FUNCTION_COMPATIBILITY_FLAGS,
} from '../../adapter/src/function.ts';
import { bundleInlineWorker } from './inline-worker.ts';

vi.setConfig({ testTimeout: 60_000 });

/**
 * How long the request after a cancelled one is given to be answered. It renders on its own in
 * milliseconds; one that joined the cancelled request's render waits for as long as it is let.
 */
const ANSWER_WITHIN_MS = 10_000;
/** When the caller of the first request gives up on it: well inside the render it waits on. */
const GONE_MS = 300;
/** How long the first request's render takes: past anything this suite waits for. */
const STALL_MS = 60_000;
const SOURCE = fileURLToPath(new URL('../src/', import.meta.url));
const RESPONSE_CACHE = createRequire(import.meta.url).resolve(
  'next/dist/server/response-cache/index.js',
);

/**
 * A Function with one page, looked up as the runtime looks up every Node.js entrypoint
 * (`nodeHandlerOf`), and rendered through Next.js's own response cache, made by its route module on
 * first use as Next.js makes it (`RouteModule.getResponseCache`). The render of a request with
 * `stall` takes `STALL_MS`; each answers with the request its render was made for.
 */
const WORKER = `
import responseCache from ${JSON.stringify(RESPONSE_CACHE)};
import { withRequestContext } from ${JSON.stringify(path.join(SOURCE, 'cache/context.ts'))};
import { nodeHandlerOf } from ${JSON.stringify(path.join(SOURCE, 'entries.ts'))};

const ResponseCache = responseCache.default ?? responseCache;

function pause(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class PageRouteModule {
  getResponseCache() {
    this.responseCache ??= new ResponseCache({ minimalMode: true, route: '/page' });
    return this.responseCache;
  }
}

const page = {
  routeModule: new PageRouteModule(),
  async handler(request) {
    const entry = await page.routeModule.getResponseCache(request).get(
      '/page',
      async () => {
        if (request.stall) await pause(${String(STALL_MS)});
        return { value: { kind: 'REDIRECT', props: { renderedFor: request.who } } };
      },
      { isOnDemandRevalidate: false, isFallback: false, isRoutePPREnabled: true, isPrefetch: false },
    );
    return entry.value.props.renderedFor;
  },
};

const tables = { app: { entries: { '/page': () => page } }, edge: { entries: {} } };

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const asked = { who: url.searchParams.get('who'), stall: url.searchParams.has('stall') };
    return withRequestContext({}, async () => {
      const handler = await nodeHandlerOf(tables, '/page');
      return new Response('rendered for ' + (await handler(asked)));
    });
  },
};
`;

/**
 * Whoever sends the Function its requests, an edge for one: it asks over a binding, and gives up on
 * the request after `GONE_MS` — its own client gone, say — which cancels the request's work at the
 * next thing it waits on.
 */
const CALLER = `
export default {
  async fetch(request, env) {
    const gone = new AbortController();
    setTimeout(() => gone.abort(), ${String(GONE_MS)});
    try {
      await env.PAGE.fetch(request, { signal: gone.signal });
      return new Response('answered');
    } catch {
      return new Response('gave up');
    }
  },
};
`;

/**
 * Next.js shares a render in flight among every caller that asks its response cache for the same
 * key (`Batcher`), and the map that does it is the route module's, one for the isolate. A request
 * that joins a render another request began waits on a promise of that request — and a request
 * that is cancelled stops at its next `await`, so the render's promise never settles and never
 * leaves the map: every later request for the key joins it. In production workerd fails such an
 * `await` at once ("This promise was created by a request that has since ended, so it can never
 * settle"), and the Function answers 500; the workerd here leaves it waiting.
 *
 * Run under Miniflare from Node, with the Function's compatibility date and flags: the Workers pool
 * that runs the other suites serves every request through the Worker it runs them in, without the
 * cross-request promise handling the Function has.
 */
describe("the response cache of Next.js, across a Function's requests", () => {
  let runtime: Miniflare | undefined;
  let origin: URL;
  let callerOrigin: URL;

  beforeEach(async () => {
    const bundled = await bundleInlineWorker({
      stdin: { contents: WORKER, sourcefile: 'response-cache-requests.mjs', resolveDir: SOURCE },
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2024',
      external: ['node:*', '@opentelemetry/api'],
      define: { __dirname: '"/"' },
    });
    runtime = new Miniflare({
      ...convertV4MiniflareOptions({
        workers: [
          {
            name: 'response-cache-requests',
            modulesRoot: '/response-cache-requests',
            modules: [
              {
                type: 'ESModule',
                path: '/response-cache-requests/index.mjs',
                contents: bundled.outputFiles[0]!.text,
              },
            ],
            compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
            compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
            unsafeDirectSockets: [{ proxy: false }],
          },
          {
            name: 'response-cache-caller',
            modulesRoot: '/response-cache-caller',
            modules: [
              { type: 'ESModule', path: '/response-cache-caller/index.mjs', contents: CALLER },
            ],
            compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
            serviceBindings: { PAGE: 'response-cache-requests' },
            unsafeDirectSockets: [{ proxy: false }],
          },
        ],
      }),
      log: new Log(LogLevel.NONE),
    });
    await runtime.ready;
    origin = await runtime.unsafeGetDirectURL('response-cache-requests');
    callerOrigin = await runtime.unsafeGetDirectURL('response-cache-caller');
  });

  afterEach(async () => {
    await runtime?.dispose();
    runtime = undefined;
  });

  /** The page for `who`, answered as status and body, or how long it went unanswered. */
  async function page(who: string): Promise<string> {
    try {
      const response = await fetch(new URL(`/?who=${who}`, origin), {
        signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
      });
      return `${String(response.status)} ${await response.text()}`;
    } catch {
      return `unanswered after ${String(ANSWER_WITHIN_MS)} ms`;
    }
  }

  it('renders for a request whose page another request, cancelled, was rendering', async () => {
    // Each request's own render answers it, with nothing kept of it for the next.
    await expect(page('before')).resolves.toBe('200 rendered for before');

    const first = await (
      await fetch(new URL('/?who=first&stall', callerOrigin), {
        signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
      })
    ).text();

    expect(first).toBe('gave up');
    await expect(page('second')).resolves.toBe('200 rendered for second');
    await expect(page('third')).resolves.toBe('200 rendered for third');
  });
});
