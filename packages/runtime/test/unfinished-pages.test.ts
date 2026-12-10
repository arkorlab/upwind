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
 * otherwise the shell alone. No visitor may be left with that, nor a bot the list names with a page
 * whose metadata is not in its head.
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
const FINISHED = 'a page the build finished';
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
  ['finished', encoder.encode(FINISHED)],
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
const PAYLOAD = 'the payload';

/** A list whose cost no agent of a browser's length is affordable under, so it is run on none. */
const COSTLY = 'facebook.*external.*hit.*v';
/** One that backtracks without bound: it is run on no agent at all. */
const UNBOUNDED = '(a+)+bot';

/** The list's condition as `next build` writes it: wrapped, or verbatim before Next.js 16.4. */
const wrapped = (list: string): string => `.*(?:${list}).*`;
const SPELLINGS = [
  { spelling: 'as 16.3 writes it', spelled: (list: string) => list },
  { spelling: 'as 16.4 writes it', spelled: wrapped },
];

interface Deployment {
  readonly list: string;
  /** What the build made of the page: a shell, all of it, or nothing before its first request. */
  readonly built?: 'finished' | 'nothing' | 'shell';
  readonly draft?: string;
  readonly spelled?: (list: string) => string;
}

const initialHeaders = { 'content-type': 'text/html; charset=utf-8' };

/** What the build stored of the page, by what it made of it. */
const STORED: Readonly<Record<NonNullable<Deployment['built']>, Partial<Prerender>>> = {
  finished: {
    body: { sha256: 'finished', byteLength: FINISHED.length, contentType: 'text/html' },
    initialHeaders,
  },
  nothing: {},
  shell: {
    body: { sha256: 'shell', byteLength: SHELL.length, contentType: 'text/html' },
    postponed: { sha256: 'state', byteLength: STATE.length, contentType: 'text/plain' },
    initialHeaders,
  },
};

function deployment({ list, built = 'shell', draft, spelled = wrapped }: Deployment): Store {
  const prerender: Prerender = {
    id: ROUTE,
    pathname: ROUTE,
    route: ROUTE,
    parentOutputId: ROUTE,
    groupId: 1,
    renderingMode: 'PARTIALLY_STATIC',
    bypassFor: [
      { type: 'header', key: 'next-action' },
      { type: 'header', key: 'user-agent', value: spelled(list) },
    ],
    ...STORED[built],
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
    const keep = requestMeta['onCacheEntryV2'] as
      | ((entry: Readonly<Record<string, unknown>>) => unknown)
      | undefined;
    if (keep !== undefined) {
      // A page the build made nothing of: the shell is rendered first, whoever asks.
      keep({
        value: { kind: 'APP_PAGE', html: { toUnchunkedString: () => SHELL }, postponed: STATE },
        cacheControl: { revalidate: false },
      });
      return Promise.resolve(new Response(null));
    }
    if (postponed === STATE && request.headers.get('rsc') === '1') {
      return Promise.resolve(new Response(PAYLOAD));
    }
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

/** An agent for each alternative of Next.js's own list: the name it is, or one its pattern finds. */
const LISTED = HTML_LIMITED_BOT_UA_RE_STRING.split('|').map((name) =>
  name.replace(/\[\\w-\]\+?/u, 'Adsbot'),
);

const LISTS = [
  { list: HTML_LIMITED_BOT_UA_RE_STRING, agents: LISTED },
  { list: 'My(Fancy|Plain)Bot', agents: ['MyFancyBot', 'MyPlainBot'] },
];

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
      await expect(answered(judge, { list: 'MyBot', built: 'nothing' }, named)).resolves.toBe(
        whole,
      );
    });

    it.each(SPELLINGS)(
      'is whole with its metadata first for every agent of the list in any case, $spelling',
      async ({ spelled }) => {
        for (const { list, agents } of LISTS) {
          const named = agents.flatMap((name) => [name, name.toLowerCase(), name.toUpperCase()]);
          for (const name of named) {
            const headers = { 'user-agent': `Mozilla/5.0 (compatible; ${name}/2.0)` };
            const ofPage = await answered(judge, { list, spelled }, headers);
            const ofMember = await answered(judge, { list, spelled, built: 'nothing' }, headers);

            expect({ name, ofPage, ofMember }).toStrictEqual({
              name,
              ofPage: BLOCKING,
              ofMember: BLOCKING,
            });
          }
        }
      },
    );

    it.each(SPELLINGS)(
      'is the shell and the rest for a browser where the build made nothing of it, $spelling',
      async ({ spelled }) => {
        for (const { list } of LISTS) {
          const first = { list, spelled, built: 'nothing' } as const;

          await expect(answered(judge, first, agent('Safari', 120))).resolves.toBe(STREAMED);
          await expect(answered(judge, first, {})).resolves.toBe(STREAMED);
        }
      },
    );

    /**
     * An agent the list is not run on is taken as the condition is written, where the build made
     * nothing of the page: a browser is not rendered the page whole for the length of its name.
     */
    it('is the shell and the rest for an agent that cannot be judged, at its first request', async () => {
      const first = { built: 'nothing' } as const;

      await expect(
        answered(judge, { ...first, list: 'MyBot' }, agent('Instagram', 1100)),
      ).resolves.toBe(STREAMED);
      await expect(answered(judge, { ...first, list: COSTLY }, agent('Safari', 120))).resolves.toBe(
        STREAMED,
      );
    });

    /** Its metadata is in the document, whoever asks: the condition is read there as written. */
    it('is the stored document where the build finished it, but for a bot named in its case', async () => {
      const finished = { list: 'MyBot', built: 'finished' } as const;

      for (const name of ['mybot', 'Safari']) {
        await expect(answered(judge, finished, agent(name, 120))).resolves.toBe(FINISHED);
        await expect(answered(judge, finished, agent(name, 1100))).resolves.toBe(FINISHED);
      }

      expect(invokeNodeHandler).not.toHaveBeenCalled();
      await expect(answered(judge, finished, agent('MyBot', 120))).resolves.toBe(BLOCKING);
    });

    /** It has no head to find the metadata in, and the router that asked reads all of it. */
    it('is resumed as a payload for every agent', async () => {
      for (const name of ['MyBot', 'mybot', 'Safari']) {
        for (const length of [120, 1100]) {
          const navigation = { ...agent(name, length), rsc: '1' };

          await expect(answered(judge, { list: 'MyBot' }, navigation)).resolves.toBe(PAYLOAD);
        }
      }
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
      const prefetch = {
        ...agent('Safari', 120),
        rsc: '1',
        'next-router-prefetch': '1',
        'next-action': 'abc',
      };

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
        await expect(answered(ownList, { list: 'MyBot', built: 'nothing' }, named)).resolves.toBe(
          WHOLE,
        );
      },
    );
  });
});
