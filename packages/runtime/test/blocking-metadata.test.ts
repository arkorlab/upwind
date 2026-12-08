import type { Prerender } from '@stayingupwind/core/bundle';
import { policyFromBuild, type RouteEntryDescriptor } from '@stayingupwind/core/cache';
import { NEXT_HTML_LIMITED_BOTS } from '@stayingupwind/core/request';
import { HTML_LIMITED_BOT_UA_RE_STRING as BEFORE_16_5 } from 'next-16-4-3/dist/shared/lib/router/utils/is-bot.js';
import { shouldServeStreamingMetadata } from 'next/dist/server/lib/streaming-metadata.js';
import { HTML_LIMITED_BOT_UA_RE_STRING } from 'next/dist/shared/lib/router/utils/is-bot.js';
import { afterEach, describe, expect, it, type Mock, vi } from 'vitest';

import { answerFromRender, withheldOf } from '../src/answers.ts';
import type { NodeHandler } from '../src/app-module.ts';
import type { CapturedRender } from '../src/cache/capture.ts';
import { nowMs, withClock } from '../src/cache/clock.ts';
import { regenerate } from '../src/cache/regenerate.ts';
import { type CacheRuntime, createCacheRuntime } from '../src/cache/runtime.ts';
import { blockingMetadataFirst } from '../src/documents.ts';
import { type GenerationSource, serveFromGeneration } from '../src/generations.ts';
import { namesHtmlLimitedBot, wantsBlockingMetadata, withheldFrom } from '../src/incoming.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import type { RoutedInput } from '../src/serve.ts';
import type { Store } from '../src/store.ts';
import { fakeAuthority } from './authority.ts';

/** Nothing here runs a handler: the bridge that would is replaced, and says what it answers. */
function nodeBridge(): { invokeNodeHandler: Mock } {
  return { invokeNodeHandler: vi.fn() };
}

vi.mock(import('../src/node-bridge.ts'), nodeBridge);

/**
 * Who Next.js sends blocking metadata to, and so renders a partially prerendered page whole for:
 * a user agent `htmlLimitedBots` names, tested case-insensitively anywhere in the value
 * (`shouldServeStreamingMetadata`), or one on Next.js's own list when the build recorded none.
 */

function asked(userAgent: string | undefined): Request {
  return new Request('https://app.test/', {
    headers: userAgent === undefined ? {} : { 'user-agent': userAgent },
  });
}

describe('a visitor Next.js sends blocking metadata to', () => {
  it('is one the configured pattern names, anywhere in the value and in any case', () => {
    expect(wantsBlockingMetadata(asked('MyBot'), 'MyBot|Discordbot')).toBe(true);
    expect(wantsBlockingMetadata(asked('Mozilla/5.0 (compatible; mybot/2.1)'), 'MyBot')).toBe(true);
    expect(wantsBlockingMetadata(asked('Mozilla/5.0 Chrome/129'), 'MyBot')).toBe(false);
  });

  it('is anyone at all under a pattern that names every agent', () => {
    expect(wantsBlockingMetadata(asked('MyBrowser'), '.*')).toBe(true);
  });

  it('is one on Next.js’s own list when the build recorded no pattern', () => {
    expect(
      wantsBlockingMetadata(asked('Mozilla/5.0 (compatible; Twitterbot/1.0)'), undefined),
    ).toBe(true);
    expect(wantsBlockingMetadata(asked('Mozilla/5.0 Chrome/129'), undefined)).toBe(false);
  });

  /** Next.js reads an empty pattern as none, and tests its own list (`htmlLimitedBots || …`). */
  it('is one on Next.js’s own list under an empty pattern, not every agent', () => {
    expect(wantsBlockingMetadata(asked('Twitterbot/1.0'), '')).toBe(true);
    expect(wantsBlockingMetadata(asked('Mozilla/5.0 Chrome/129'), '')).toBe(false);
  });

  it('is never a request that names no agent, nor under a pattern that does not compile', () => {
    expect(wantsBlockingMetadata(asked(undefined), '.*')).toBe(false);
    expect(wantsBlockingMetadata(asked('MyBot'), '(')).toBe(false);
  });

  it('sends blocking metadata when a custom pattern sees a user-agent longer than 512 characters', () => {
    const within = asked(`${'x'.repeat(500)}MyBot`);
    const browserWithin = asked(`${'x'.repeat(490)}Chrome/129`);
    const botPast = asked(`${'x'.repeat(512)}MyBot`);
    const browserPast = asked(`${'x'.repeat(512)}Chrome/129`);
    const defaultBotPast = asked(`${'x'.repeat(600)}Twitterbot/1.0`);
    const defaultBrowserPast = asked(`${'x'.repeat(600)}Chrome/129`);

    expect(wantsBlockingMetadata(within, 'MyBot')).toBe(true);
    expect(wantsBlockingMetadata(browserWithin, 'MyBot')).toBe(false);
    expect(wantsBlockingMetadata(botPast, 'MyBot')).toBe(true);
    expect(wantsBlockingMetadata(browserPast, 'MyBot')).toBe(true);
    expect(wantsBlockingMetadata(defaultBotPast, undefined)).toBe(true);
    expect(wantsBlockingMetadata(defaultBrowserPast, NEXT_HTML_LIMITED_BOTS)).toBe(false);
  });

  /**
   * Next.js's own list, as the installed Next.js spells it and as 16.2 to 16.4 do, with a `+` after
   * each of its Google patterns: either is read as the list, uncompiled, and an agent of any length
   * is judged rather than passed on.
   */
  it.each([HTML_LIMITED_BOT_UA_RE_STRING, BEFORE_16_5])(
    'is one on Next.js’s own list as it is recorded, however long the agent (%s)',
    (pattern) => {
      const past = 'x'.repeat(600);

      expect(wantsBlockingMetadata(asked(`${past} Chrome/129`), pattern)).toBe(false);
      expect(wantsBlockingMetadata(asked(`${past} (compatible; Googlebot/2.1)`), pattern)).toBe(
        false,
      );
      expect(wantsBlockingMetadata(asked(`${past} AdsBot-Google`), pattern)).toBe(true);
      expect(wantsBlockingMetadata(asked(`${past} Google-InspectionTool/1.0`), pattern)).toBe(true);
      expect(wantsBlockingMetadata(asked(`${past} Twitterbot/1.0`), pattern)).toBe(true);
    },
  );

  it('bounds polynomial and catastrophic patterns passed directly to wantsBlockingMetadata', () => {
    const longRun = asked('a'.repeat(200));
    const shortMiss = asked('Browser');

    expect(wantsBlockingMetadata(longRun, '^a+a+a+a+a+b$')).toBe(true);
    expect(wantsBlockingMetadata(shortMiss, '^a+a+a+a+a+b$')).toBe(false);
    expect(wantsBlockingMetadata(longRun, '(a+)+')).toBe(true);
    expect(wantsBlockingMetadata(shortMiss, '(a+)+')).toBe(true);
  });
});

/**
 * Next.js 16.5's own judgement, as a deployment that serves the agents its list names the stored
 * document asks it (`namesHtmlLimitedBot`): no agent that is empty or longer than 1024 characters
 * is one, and every other is tested as `shouldServeStreamingMetadata` tests it.
 */
describe('a visitor Next.js 16.5 renders whole, where its stored document is withheld', () => {
  const agents = [
    'Twitterbot/1.0',
    'Mozilla/5.0 (compatible; mybot/2.1)',
    'Mozilla/5.0 Chrome/129',
    'AdsBot-Google (+http://www.google.com/adsbot.html)',
    `${'x'.repeat(600)} Twitterbot/1.0`,
    `${'x'.repeat(600)} MyBot`,
    `${'x'.repeat(600)} Chrome/129`,
    `${'x'.repeat(1000)} MyBot`,
    `${'x'.repeat(1024)} MyBot`,
    `${'x'.repeat(1024)} Twitterbot/1.0`,
    '',
  ];

  it.each([undefined, HTML_LIMITED_BOT_UA_RE_STRING, 'MyBot|Discordbot', '.*'])(
    'is the one Next.js renders whole (%s)',
    (pattern) => {
      for (const agent of agents) {
        const nextRendersWhole = !shouldServeStreamingMetadata(agent, pattern ?? '');

        expect([agent.length, namesHtmlLimitedBot(asked(agent), pattern)]).toStrictEqual([
          agent.length,
          nextRendersWhole,
        ]);
      }
    },
  );

  /** Past the edge's own bound, Next.js tests the agent; past 1024 characters, it tests none. */
  it('is judged past 512 characters and never past 1024', () => {
    const past512 = asked(`${'x'.repeat(600)} Chrome/129`);
    const bot512 = asked(`${'x'.repeat(600)} MyBot`);
    const past1024 = asked(`${'x'.repeat(1030)} MyBot`);

    expect(wantsBlockingMetadata(past512, 'MyBot')).toBe(true);
    expect(namesHtmlLimitedBot(past512, 'MyBot')).toBe(false);
    expect(namesHtmlLimitedBot(bot512, 'MyBot')).toBe(true);
    expect(wantsBlockingMetadata(past1024, 'MyBot')).toBe(true);
    expect(namesHtmlLimitedBot(past1024, 'MyBot')).toBe(false);
    expect(namesHtmlLimitedBot(asked(undefined), '.*')).toBe(false);
  });

  it('withholds only a document that went out without its metadata', () => {
    const withheld = withheldFrom(asked('Twitterbot/1.0'), undefined);
    const fromBrowser = withheldFrom(asked('Mozilla/5.0 Chrome/129'), undefined);

    expect(withheld({ 'x-next-prelude-metadata': '0' })).toBe(true);
    expect(withheld({ 'content-type': 'text/html' })).toBe(false);
    expect(withheld(undefined)).toBe(false);
    expect(fromBrowser({ 'x-next-prelude-metadata': '0' })).toBe(false);
  });
});

const SCOPE = 'dpl_botPrerendersUnderTest';
const HOST = 'https://app.test';
const SECOND = 1000;
const T0 = 1_800_000_000_000;
const ENV = {
  ARKOR_CACHE_GATEWAY_URL: 'https://regional.test',
  ARKOR_CACHE_READ_GATEWAY_URL: 'https://local.test',
  ARKOR_CACHE_TOKEN: 'test-scope-token',
  NEXT_DEPLOYMENT_ID: SCOPE,
};
const BOT = 'Mozilla/5.0 (compatible; Twitterbot/1.0)';
const BROWSER = 'Mozilla/5.0 Chrome/129';
const MARK = { 'x-next-prelude-metadata': '0' };
const POST: RouteEntryDescriptor = { kind: 'app-page', route: '/post', pathname: '/post' };
const handler: NodeHandler = () => Promise.reject(new Error('the bridge is replaced'));

/** A deployment with one page, `/post`, whose build prerendered it with `initialHeaders`. */
function storeOf(initialHeaders: Record<string, string>, flagged = true): Store {
  const prerender: Prerender = {
    id: POST.pathname,
    pathname: POST.pathname,
    route: POST.route,
    parentOutputId: POST.route,
    groupId: 1,
    initialHeaders,
  };
  const pages = new Map([[POST.pathname, prerender]]);
  return {
    manifest: {
      buildId: 'build',
      entrypoints: [{ id: 'app/post/page', kind: 'app-page', pathname: POST.route }],
      config: {
        basePath: '',
        i18n: null,
        cacheComponents: true,
        ...(flagged && { htmlLimitedBotPrerenders: true }),
      },
    },
    prerendersByPathname: new Map([[POST.pathname, prerender]]),
    shellsByRoute: new Map([[POST.route, { pages, patterns: [] }]]),
  } as unknown as Store;
}

/** What the bridge answers, made afresh for every call: a body is read once. */
function answering(body: string): () => Promise<Response> {
  return () => Promise.resolve(new Response(body));
}

function runtimeFor(authority: ReturnType<typeof fakeAuthority>): CacheRuntime {
  const runtime = createCacheRuntime({ env: ENV, now: nowMs, fetchImpl: authority.fetchImpl });
  if (runtime === undefined) {
    throw new Error('the runtime was not configured');
  }
  return runtime;
}

function routedAs(
  runtime: CacheRuntime,
  userAgent: string,
  pending: Promise<unknown>[],
): RoutedInput {
  const request = new Request(`${HOST}${POST.pathname}`, { headers: { 'user-agent': userAgent } });
  return {
    app: { entries: {} },
    edge: { entries: {} },
    request,
    waitUntil: (promise) => {
      pending.push(promise);
    },
    cache: runtime,
    initURL: request.url,
    run: (work) => work(),
  };
}

/**
 * What a visitor by `userAgent` is answered with from `/post`'s generation, kept with `headers` as
 * the `source` that made it: the stored document, or what the bridge answers, a render of the page
 * whole — and the meta of each render asked for.
 */
async function answered(
  userAgent: string,
  record: { readonly headers: Record<string, string>; readonly source: 'build' | 'runtime' },
  store: Store,
): Promise<{ readonly body: string | undefined; readonly renders: unknown[] }> {
  const authority = fakeAuthority(SCOPE);
  const runtime = runtimeFor(authority);
  await authority.record(
    POST,
    {
      cacheTimestamp: T0,
      policy: policyFromBuild({ initialRevalidate: 60, initialExpiration: 3600 }),
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8', ...record.headers },
      tags: [],
    },
    new TextEncoder().encode('the stored document'),
    record.source,
  );
  vi.mocked(invokeNodeHandler).mockImplementation(answering('the page rendered whole'));
  const pending: Promise<unknown>[] = [];
  const input = routedAs(runtime, userAgent, pending);
  const source: GenerationSource = {
    route: POST.route,
    pathname: POST.pathname,
    url: POST.pathname,
    representation: 'html',
    onMiss: 'build',
    withheld: withheldOf(input, store),
  };
  const body = await withClock(T0 + SECOND, async () => {
    const response = await serveFromGeneration(input, store, source, handler);
    return response?.text();
  });
  await Promise.all(pending);
  const renders = vi.mocked(invokeNodeHandler).mock.calls.map(([call]) => call.requestMeta);
  return { body, renders };
}

/**
 * A deployment whose build serves the agents its list names the stored document
 * (`htmlLimitedBotPrerenders`): such a visitor is answered from a generation like anyone, unless
 * the document went out without its metadata, and then with the page rendered whole, as the request
 * came — with no state to resume and nothing kept of it.
 */
describe('a generation’s document and the visitors its list names', () => {
  afterEach(() => {
    vi.mocked(invokeNodeHandler).mockReset();
  });

  it('is served to them where it went out with its metadata', async () => {
    const served = await answered(BOT, { headers: {}, source: 'runtime' }, storeOf({}));

    expect(served).toStrictEqual({ body: 'the stored document', renders: [] });
  });

  it('is withheld from them where it went out without, and the page rendered whole', async () => {
    const withheld = await answered(BOT, { headers: MARK, source: 'runtime' }, storeOf({}));

    expect(withheld.body).toBe('the page rendered whole');
    expect(withheld.renders).toHaveLength(1);
    expect(withheld.renders[0]).not.toHaveProperty('postponed');
  });

  it('is served to anyone else all the same', async () => {
    const served = await answered(BROWSER, { headers: MARK, source: 'runtime' }, storeOf({}));

    expect(served).toStrictEqual({ body: 'the stored document', renders: [] });
  });

  /**
   * A host seeds the build's generation through a filter that one from before the mark did not let
   * it through: the build's own prerender says what the document is.
   */
  it('is judged of the build’s prerender where the build made it', async () => {
    const unmarkedSeed = { headers: {}, source: 'build' as const };

    const withheld = await answered(BOT, unmarkedSeed, storeOf(MARK));
    const served = await answered(BOT, { headers: MARK, source: 'build' }, storeOf({}));

    expect(withheld.body).toBe('the page rendered whole');
    expect(served.body).toBe('the stored document');
  });

  /** A build that kept the list's condition renders the page whole before it looks at any. */
  it('is withheld from no one on a build that kept the list’s condition', async () => {
    const store = storeOf({}, false);
    const served = await answered(BOT, { headers: MARK, source: 'runtime' }, store);

    expect(served.body).toBe('the stored document');
  });
});

/** A render of `/post` made with `headers`: its shell, and the state the rest resumes from. */
function rendered(headers: Record<string, string>): CapturedRender {
  return {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
    html: new TextEncoder().encode('<html>the shell'),
    postponed: 'the state',
    segments: new Map(),
  } as unknown as CapturedRender;
}

/**
 * What a visitor its list names is answered with from a render of `/post` made with `headers`, and
 * the meta of each render asked for.
 */
async function answeredBy(headers: Record<string, string>) {
  vi.mocked(invokeNodeHandler).mockImplementation(answering('the rest'));
  const input = routedAs(runtimeFor(fakeAuthority(SCOPE)), BOT, []);
  const want = { representation: 'html' as const, url: POST.pathname };
  const response = await answerFromRender(input, handler, rendered(headers), {
    ...want,
    withheld: withheldOf(input, storeOf({})),
  });
  const renders = vi.mocked(invokeNodeHandler).mock.calls.map(([call]) => call.requestMeta);
  return { body: await response?.text(), renders };
}

/** A request by `userAgent`, as routing hands it on, the edge's word on it noted or not. */
function by(userAgent: string, metadataWithheld?: true): RoutedInput {
  const input = routedAs(runtimeFor(fakeAuthority(SCOPE)), userAgent, []);
  return { ...input, metadataWithheld };
}

/**
 * Before any document is looked at, the page is rendered whole for a visitor its list names on a
 * build that kept the list's condition — and on no other.
 */
describe('a partially prerendered page rendered whole up front', () => {
  const postponed = { sha256: 'a'.repeat(64), byteLength: 1, contentType: 'text/plain' };
  const shell: Prerender = {
    id: POST.pathname,
    pathname: POST.pathname,
    route: POST.route,
    parentOutputId: POST.route,
    groupId: 1,
    postponed,
  };

  it('is one a build that kept the list’s condition renders whole for a bot', () => {
    const store = storeOf({}, false);
    const unfinished = { ...shell, postponed: undefined };

    expect(blockingMetadataFirst(by(BOT), store, shell)).toBe(true);
    expect(blockingMetadataFirst(by(BROWSER), store, shell)).toBe(false);
    expect(blockingMetadataFirst(by(BOT), store, unfinished)).toBe(false);
  });

  /** Where the edge withheld a document it had in hand, which the Function may not select. */
  it('is one a build that left the condition out renders whole only as the edge says', () => {
    const store = storeOf({});

    expect(blockingMetadataFirst(by(BOT), store, shell)).toBe(false);
    expect(blockingMetadataFirst(by(BOT, true), store, shell)).toBe(true);
    expect(blockingMetadataFirst(by(BOT, true), store, undefined)).toBe(true);
    expect(blockingMetadataFirst(by(BROWSER, true), store, shell)).toBe(false);
  });
});

describe('a render’s document and the visitors its list names', () => {
  afterEach(() => {
    vi.mocked(invokeNodeHandler).mockReset();
  });

  it('is the shell resumed for them where it went out with its metadata', async () => {
    const served = await answeredBy({});

    expect(served.body).toBe('<html>the shellthe rest');
    expect(served.renders[0]).toHaveProperty('postponed', 'the state');
  });

  it('is the page rendered whole for them where it went out without', async () => {
    const withheld = await answeredBy(MARK);

    expect(withheld.body).toBe('the rest');
    expect(withheld.renders[0]).not.toHaveProperty('postponed');
  });
});

/**
 * A regeneration renders the page as nobody in particular: the agent of the request that asked for
 * it is not passed on (`staticRequest`), so what it publishes is the document every visitor is
 * served, never one rendered whole for a visitor Next.js sends blocking metadata to.
 */
describe('a regeneration asked for by a visitor its list names', () => {
  afterEach(() => {
    vi.mocked(invokeNodeHandler).mockReset();
  });

  it('renders with no user agent', async () => {
    const authority = fakeAuthority(SCOPE);
    const runtime = runtimeFor(authority);
    const pending: Promise<unknown>[] = [];
    const input = routedAs(runtime, BOT, pending);
    const answer = new Response('rendered', { headers: { 'cache-control': 's-maxage=60' } });
    vi.mocked(invokeNodeHandler).mockResolvedValue(answer);

    await withClock(T0, () => {
      return regenerate({
        runtime,
        request: input.request,
        handler,
        target: { descriptor: POST, reason: 'expired' },
        previewToken: undefined,
        waitUntil: input.waitUntil,
        run: input.run,
      });
    });
    await Promise.all(pending);

    const [call] = vi.mocked(invokeNodeHandler).mock.calls;

    expect(call?.[0].request.headers.has('user-agent')).toBe(false);
    expect(input.request.headers.get('user-agent')).toBe(BOT);
  });
});
