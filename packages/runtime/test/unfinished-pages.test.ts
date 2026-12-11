import type { Prerender } from '@stayingupwind/core/bundle';
import { shouldServeStreamingMetadata as before165 } from 'next-16-4-3/dist/server/lib/streaming-metadata.js';
import { shouldServeStreamingMetadata as from165 } from 'next/dist/server/lib/streaming-metadata.js';
import { HTML_LIMITED_BOT_UA_RE_STRING } from 'next/dist/shared/lib/router/utils/is-bot.js';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import type { AppModule, NodeHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { type InvokeInput, invokeNodeHandler } from '../src/node-bridge.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * A partially prerendered page on a build that kept the condition `next build` writes from
 * `htmlLimitedBots`: Next.js before 16.5, or 16.5 under a list its adapter did not declare the
 * capability for. Who is rendered the page whole is judged here and again by Next.js's handler,
 * which is stood in for with its own judge, of either release line: handed the shell's state, it
 * renders what the shell left out; handed an empty one, or asked by a bot, the page whole; and
 * otherwise the shell alone. No visitor may be left with that.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

function nodeBridge(): { invokeNodeHandler: Mock } {
  return { invokeNodeHandler: vi.fn() };
}

vi.mock(import('../src/node-bridge.ts'), nodeBridge);

type Judge = typeof from165;

const HOST = 'https://app.test';
const ROUTE = '/post';
const SHELL = 'the shell, ';
const STATE = 'what the shell left out';
const RSC = {
  header: 'rsc',
  varyHeader: 'rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch',
  prefetchHeader: 'next-router-prefetch',
  prefetchSegmentHeader: 'next-router-segment-prefetch',
  prefetchSegmentSuffix: '.segment.rsc',
  prefetchSegmentDirSuffix: '.segments',
};
const encoder = new TextEncoder();
const blobs = new Map([
  ['shell', encoder.encode(SHELL)],
  ['state', encoder.encode(STATE)],
]);
const page: NodeHandler = () => Promise.resolve();
const app: AppModule = { entries: { [ROUTE]: () => ({ handler: page }) } };

/** What a visitor is sent: all of the page, its metadata streamed or blocking, or its static part. */
const STREAMED = 'the shell, and the rest';
const WHOLE = 'the page whole';
const BLOCKING = 'the page whole, its metadata first';
const UNFINISHED = 'the shell alone';

/** A list whose cost no agent of a browser's length is affordable under, so it is run on none. */
const COSTLY = 'facebook.*external.*hit.*v';
/** One that backtracks without bound: it is run on no agent at all. */
const UNBOUNDED = '(a+)+bot';

interface Deployment {
  readonly list: string;
  /** Whether the build made a shell of the page, or left all of it to the first request. */
  readonly shell?: false;
  readonly draft?: string;
}

function deployment({ list, shell, draft }: Deployment): Store {
  const prerender: Prerender = {
    id: ROUTE,
    pathname: ROUTE,
    route: ROUTE,
    parentOutputId: ROUTE,
    groupId: 1,
    renderingMode: 'PARTIALLY_STATIC',
    bypassFor: [
      { type: 'header', key: 'next-action' },
      { type: 'header', key: 'user-agent', value: `.*(?:${list}).*` },
    ],
    ...(shell !== false && {
      body: { sha256: 'shell', byteLength: SHELL.length, contentType: 'text/html' },
      postponed: { sha256: 'state', byteLength: STATE.length, contentType: 'text/plain' },
      initialHeaders: { 'content-type': 'text/html; charset=utf-8' },
    }),
  };
  return {
    manifest: {
      buildId: 'build',
      ...(draft !== undefined && { bypassToken: draft }),
      config: { basePath: '', i18n: null, cacheComponents: true, htmlLimitedBots: list },
      routing: {
        beforeMiddleware: [],
        middlewareMatchers: [],
        beforeFiles: [],
        afterFiles: [],
        dynamicRoutes: [],
        onMatch: [],
        fallback: [],
        shouldNormalizeNextData: false,
        rsc: RSC,
      },
      entrypoints: [{ id: ROUTE, kind: 'app-page', pathname: ROUTE }],
    },
    pathnames: [ROUTE],
    slashSpellings: new Map(),
    dynamicRoutes: [],
    staticFiles: new Map(),
    shellsByRoute: new Map([[ROUTE, { pages: new Map([[ROUTE, prerender]]), patterns: [] }]]),
    prerendersById: new Map([[ROUTE, prerender]]),
    prerendersByPathname: new Map([[ROUTE, prerender]]),
    renderedPages: new Set(),
    readBlob: (sha256: string) => blobs.get(sha256),
    tryReadBlob: (sha256: string) => blobs.get(sha256),
  } as unknown as Store;
}

/** Next.js's handler in minimal mode, judging agents as `judge` does (`app-page-runtime.ts`). */
function handlerOf(judge: Judge, list: string) {
  return ({ request, requestMeta }: InvokeInput): Promise<Response> => {
    const { postponed } = requestMeta;
    const streams = judge(request.headers.get('user-agent') ?? '', list);
    if (postponed === STATE) {
      // Resumed for a bot, the tree is not the one the state was made for.
      return Promise.resolve(new Response(streams ? 'and the rest' : 'a tree of another shape'));
    }
    if (!streams) {
      return Promise.resolve(new Response(BLOCKING));
    }
    return Promise.resolve(new Response(postponed === '' ? WHOLE : UNFINISHED));
  };
}

/** What a request for the page with `headers` is answered with. */
async function answered(
  judge: Judge,
  deployed: Deployment,
  headers: Record<string, string>,
): Promise<string> {
  vi.mocked(getStore).mockReturnValue(deployment(deployed));
  vi.mocked(invokeNodeHandler).mockImplementation(handlerOf(judge, deployed.list));
  const response = await handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(`${HOST}${ROUTE}`, { headers }),
    waitUntil: vi.fn(),
  });
  return response.text();
}

/** What the handler was last asked for the page with. */
function lastAskedWith(): Record<string, unknown> | undefined {
  return vi.mocked(invokeNodeHandler).mock.calls.at(-1)?.[0].requestMeta;
}

/** An agent of `length` characters that says `name`. */
function agent(name: string, length: number): Record<string, string> {
  return { 'user-agent': `Mozilla/5.0 ${name} `.padEnd(length, 'x') };
}

/** 16.2 renders a page whole for an agent its own lists name, and for none an application's does. */
const ownList: Judge = (userAgent) => before165(userAgent, undefined);

const RELEASES = [
  { release: 'before 16.5', judge: before165 },
  { release: 'from 16.5', judge: from165 },
];

describe('a partially prerendered page', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  describe.each(RELEASES)('as Next.js $release judges', ({ judge }) => {
    it.each([120, 512, 513, 600, 1024])(
      'is the shell and the rest for a browser of %d characters',
      async (length) => {
        const browser = agent('Instagram', length);

        await expect(answered(judge, { list: 'MyBot' }, browser)).resolves.toBe(STREAMED);
        await expect(
          answered(judge, { list: HTML_LIMITED_BOT_UA_RE_STRING }, browser),
        ).resolves.toBe(STREAMED);
      },
    );

    it.each([
      { name: 'an agent longer than the list is run on', list: 'MyBot', length: 1025 },
      { name: 'an agent of any length under a costly list', list: COSTLY, length: 120 },
      { name: 'a long one under a costly list', list: COSTLY, length: 5000 },
    ])('is whole for $name', async ({ list, length }) => {
      await expect(answered(judge, { list }, agent('Instagram', length))).resolves.toBe(WHOLE);
    });

    it.each([120, 513, 600, 1024])(
      'is whole with its metadata first for a bot the list names, of %d characters',
      async (length) => {
        await expect(answered(judge, { list: 'MyBot' }, agent('mybot/2.1', length))).resolves.toBe(
          BLOCKING,
        );
        await expect(
          answered(judge, { list: COSTLY }, agent('facebookexternalhit/v1', length)),
        ).resolves.toBe(BLOCKING);
      },
    );

    it('is whole under a list that is run on no agent', async () => {
      await expect(answered(judge, { list: UNBOUNDED }, agent('Safari', 60))).resolves.toBe(WHOLE);
    });

    it('is whole for a bot of more than 1024 characters, its metadata as Next.js has it', async () => {
      const whole = judge === from165 ? WHOLE : BLOCKING;
      const named = agent('MyBot', 1100);

      await expect(answered(judge, { list: 'MyBot' }, named)).resolves.toBe(whole);
      await expect(answered(judge, { list: 'MyBot', shell: false }, named)).resolves.toBe(whole);
      await expect(answered(judge, { list: 'MyBot' }, { ...named, rsc: '1' })).resolves.toBe(whole);
    });

    /** The condition on a Server Action's header, which the handler reads of a `POST` alone. */
    it('is whole for a read that names a Server Action', async () => {
      const read = { ...agent('Safari', 120), 'next-action': 'abc' };

      await expect(answered(judge, { list: 'MyBot' }, read)).resolves.toBe(WHOLE);
      await expect(answered(judge, { list: 'MyBot' }, { ...read, rsc: '1' })).resolves.toBe(WHOLE);
      // An empty segment header names no segment: the request is for the payload whole.
      await expect(
        answered(judge, { list: 'MyBot' }, { ...read, rsc: '1', [RSC.prefetchSegmentHeader]: '' }),
      ).resolves.toBe(WHOLE);
    });

    it('is asked for as it was for a prefetch and for a draft', async () => {
      const prefetch = { ...agent('MyBot', 120), rsc: '1', 'next-router-prefetch': '1' };

      await answered(judge, { list: 'MyBot' }, prefetch);

      expect(lastAskedWith()).not.toHaveProperty('postponed');

      const draft = { ...agent('Safari', 120), cookie: '__prerender_bypass=token' };
      await answered(judge, { list: 'MyBot', draft: 'token' }, draft);

      expect(lastAskedWith()).not.toHaveProperty('postponed');
    });
  });

  describe('as Next.js 16.2 takes an agent for a bot', () => {
    it.each([120, 600, 1100])(
      "is whole for a bot the application's list names, of %d characters",
      async (length) => {
        const named = agent('MyBot', length);

        await expect(answered(ownList, { list: 'MyBot' }, named)).resolves.toBe(WHOLE);
        await expect(answered(ownList, { list: 'MyBot', shell: false }, named)).resolves.toBe(
          WHOLE,
        );
      },
    );
  });
});
