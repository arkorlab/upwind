import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';

import { afterAll, describe, expect, it, vi } from 'vitest';

import type { NodeHandler } from '../src/app-module.ts';
import { type EntryTables, nodeHandlerOf } from '../src/entries.ts';
import { releasingHeadBodies } from '../src/head-bodies.ts';
import { closeNodeHttpBridge, invokeNodeHandler } from '../src/node-http-bridge.ts';

/**
 * A `HEAD` of a route handler that exports only `GET`, through Next.js's own route module and its own
 * `sendResponse`, of releases that end such a response and leave its body as it was
 * (GHSA-88fg-wmqf-r2vf): the body is the runtime's to let go of.
 */

const ROUTE = '/stream';
const CHUNK = new Uint8Array(1024);
/** The producers here give up by themselves at this many chunks, so nothing is held past a test. */
const MOST_CHUNKS = 200;
const TICK_MS = 1;
/** Long enough for a producer left running to be seen to have gone on. */
const WATCH_MS = 60;

/** What a streaming `GET` did, as far as a test can see it from outside. */
interface Produced {
  chunks: number;
  cancelled: number;
}

type Exported = (request: Request) => Response;

/** What the route's module exports, by method in lower case. */
interface Userland {
  readonly get?: Exported;
  readonly head?: Exported;
}

const page: NodeHandler = () => Promise.resolve();

interface RouteModule {
  handle(request: unknown, context: unknown): Promise<Response>;
}

/** The modules of an installed Next.js a route handler's entrypoint is made of (`app-route.js`). */
function nextOf(name: string) {
  // Next.js reads it off the global, which its own server sets before it loads anything.
  Reflect.set(globalThis, 'AsyncLocalStorage', AsyncLocalStorage);
  const load = createRequire(import.meta.url);
  const server = (file: string): unknown => load(`${name}/dist/server/${file}`);
  return {
    ...(server('route-modules/app-route/module.js') as {
      AppRouteRouteModule: new (options: unknown) => RouteModule;
    }),
    ...(server('base-http/node.js') as {
      NodeNextRequest: new (request: unknown) => unknown;
      NodeNextResponse: new (response: unknown) => unknown;
    }),
    ...(server('web/spec-extension/adapters/next-request.js') as {
      NextRequestAdapter: { fromNodeNextRequest(request: unknown, signal: AbortSignal): unknown };
      signalFromNodeResponse(response: unknown): AbortSignal;
    }),
    ...(server('send-response.js') as {
      sendResponse(request: unknown, response: unknown, answer: Response): Promise<void>;
    }),
  };
}

/**
 * An entrypoint as Next.js's template makes one: its route module runs the handler, and what that
 * answers is sent — or, where the route's answers are kept, read whole to be kept first.
 */
function entrypoint(name: string, userland: Userland, kept = false) {
  const next = nextOf(name);
  const exported: Record<string, unknown> = { dynamic: 'force-dynamic' };
  for (const [method, run] of Object.entries(userland)) exported[method.toUpperCase()] = run;
  const routeModule = new next.AppRouteRouteModule({
    definition: {
      kind: 'APP_ROUTE',
      page: ROUTE,
      pathname: ROUTE,
      filename: 'route',
      bundlePath: 'app/stream/route',
    },
    distDir: '',
    relativeProjectDir: '',
    resolvedPagePath: 'app/stream/route.ts',
    nextConfigOutput: undefined,
    userland: () => exported,
  });
  const read: string[] = [];
  const handler: NodeHandler = async (req, res, ctx) => {
    const request = new next.NodeNextRequest(req);
    const asked = next.NextRequestAdapter.fromNodeNextRequest(
      request,
      next.signalFromNodeResponse(res),
    );
    const answer = await routeModule.handle(asked, {
      params: {},
      previewProps: {},
      renderOpts: { experimental: {}, waitUntil: ctx.waitUntil },
      sharedContext: { buildId: 'build' },
    });
    if (kept) read.push(await (await answer.blob()).text());
    await next.sendResponse(
      request,
      new next.NodeNextResponse(res),
      kept ? new Response(read.at(-1), answer) : answer,
    );
  };
  const tables = {
    app: { entries: { [ROUTE]: () => ({ handler, routeModule }) } },
    edge: { entries: {} },
  };
  return { tables: tables as unknown as EntryTables, read };
}

/** A body that produces on its own, whatever is read of it: no backpressure reaches a timer. */
function producing(produced: Produced, cancel?: () => Promise<undefined>): ReadableStream {
  let timer: ReturnType<typeof setInterval> | undefined;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      timer = setInterval(() => {
        if (produced.chunks >= MOST_CHUNKS) {
          clearInterval(timer);
          controller.close();
          return;
        }
        produced.chunks += 1;
        controller.enqueue(CHUNK);
      }, TICK_MS);
    },
    cancel() {
      produced.cancelled += 1;
      clearInterval(timer);
      return cancel?.();
    },
  });
}

async function ask(tables: EntryTables, method: string): Promise<Response> {
  const handler = await nodeHandlerOf(tables, ROUTE);
  return invokeNodeHandler({
    handler: handler!,
    request: new Request(`https://app.test${ROUTE}`, { method }),
    requestMeta: {},
    waitUntil: () => {
      // Nothing of these requests is waited on past what each test waits on itself.
    },
  });
}

describe.each(['next', 'next-16-4-3'])('a HEAD of a route handler that streams (%s)', (name) => {
  afterAll(closeNodeHttpBridge);

  it('cancels the body GET made for it, and nothing more is produced', async () => {
    const produced: Produced = { chunks: 0, cancelled: 0 };
    const { tables } = entrypoint(name, {
      get: (request) =>
        new Response(producing(produced), { headers: { 'x-method': request.method } }),
    });

    const response = await ask(tables, 'HEAD');

    expect(response.status).toBe(200);
    expect(response.headers.get('x-method')).toBe('HEAD');
    await expect(response.text()).resolves.toBe('');

    await vi.waitFor(() => {
      expect(produced.cancelled).toBe(1);
    });
    const { chunks } = produced;
    await sleep(WATCH_MS);

    expect(produced).toStrictEqual({ chunks, cancelled: 1 });
  });

  it.each([
    ['rejects', () => Promise.reject(new Error('cannot be cancelled'))],
    [
      'throws',
      () => {
        throw new Error('cannot be cancelled');
      },
    ],
    ['never settles', () => Promise.withResolvers<undefined>().promise],
  ])('answers where cancelling it %s', async (_how, cancel) => {
    const produced: Produced = { chunks: 0, cancelled: 0 };
    const { tables } = entrypoint(name, {
      get: () => new Response(producing(produced, cancel), { status: 203 }),
    });

    const response = await ask(tables, 'HEAD');

    expect(response.status).toBe(203);

    await vi.waitFor(() => {
      expect(produced.cancelled).toBe(1);
    });
  });

  it('cancels one of several at once, each for its own request', async () => {
    const all: Produced[] = [];
    const { tables } = entrypoint(name, {
      get: () => {
        const produced: Produced = { chunks: 0, cancelled: 0 };
        all.push(produced);
        return new Response(producing(produced));
      },
    });

    const [read, ...heads] = await Promise.all([
      ask(tables, 'GET'),
      ask(tables, 'HEAD'),
      ask(tables, 'HEAD'),
    ]);

    expect(heads.map(({ status }) => status)).toStrictEqual([200, 200]);
    await expect(read.arrayBuffer()).resolves.toHaveProperty(
      'byteLength',
      MOST_CHUNKS * CHUNK.byteLength,
    );

    // The one read to its end was the GET's.
    const whole = all.filter(({ chunks }) => chunks === MOST_CHUNKS);

    expect(whole).toStrictEqual([{ chunks: MOST_CHUNKS, cancelled: 0 }]);
    expect(all.filter(({ cancelled }) => cancelled === 1)).toHaveLength(2);
  });

  it('leaves the body of a route whose answers are kept to be read whole', async () => {
    const { tables, read } = entrypoint(name, { get: () => new Response('kept') }, true);

    const response = await ask(tables, 'HEAD');

    expect(response.status).toBe(200);
    expect(read).toStrictEqual(['kept']);
  });

  it('answers a HEAD the route exports itself, with a body or with none', async () => {
    const produced: Produced = { chunks: 0, cancelled: 0 };
    const { tables } = entrypoint(name, {
      get: () => new Response('GET'),
      head: () => new Response(producing(produced)),
    });

    const response = await ask(tables, 'HEAD');

    expect(response.status).toBe(200);

    await vi.waitFor(() => {
      expect(produced.cancelled).toBe(1);
    });

    const bodiless = entrypoint(name, { head: () => new Response(null, { status: 204 }) });

    await expect(ask(bodiless.tables, 'HEAD')).resolves.toHaveProperty('status', 204);
  });
});

describe('an entrypoint that is no route handler', () => {
  it('keeps its own handler, with nothing of this on its path', () => {
    expect(releasingHeadBodies({ handler: page, routeModule: { render: page } })).toBe(page);
    expect(releasingHeadBodies({ handler: page })).toBe(page);
  });
});
