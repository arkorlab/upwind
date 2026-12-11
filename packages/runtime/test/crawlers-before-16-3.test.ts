import { packPrerenders, type Prerender } from '@stayingupwind/core/bundle';
import { shouldServeStreamingMetadata } from 'next-16-4-3/dist/server/lib/streaming-metadata.js';
import { isBot } from 'next-16-4-3/dist/shared/lib/router/utils/is-bot.js';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import type { AppModule, NodeHandler } from '../src/app-module.ts';
import type { InvokeInput } from '../src/node-bridge.ts';

/**
 * A partially prerendered page as a crawler is sent it by Next.js 16.2, whose handler renders one
 * whole for every crawler it knows, Googlebot included. Handed the state of the shell for one, it
 * finishes the page with no boundary where the shell was made with one for the metadata, and what
 * the shell was left without is never sent: no `<title>`, no description.
 *
 * The handler is stood in for with Next.js's own judges, and the bundle is read as it is in an
 * isolate, so that the version it was built with is what decides.
 */

const bundle = vi.hoisted(() => ({ files: new Map<string, Uint8Array>() }));

vi.mock(import('node:fs'), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    readFileSync: ((path: string) => {
      const bytes = bundle.files.get(path);
      if (bytes === undefined) {
        throw new Error(`no such file ${path}`);
      }
      return Buffer.from(bytes);
    }) as typeof original.readFileSync,
  };
});

const bridge = vi.hoisted((): { render: Mock<(asked: InvokeInput) => Promise<Response>> } => {
  return {
    render: vi.fn(),
  };
});

vi.mock(import('../src/node-bridge.ts'), (): { invokeNodeHandler: Mock } => {
  return {
    invokeNodeHandler: bridge.render,
  };
});

const HOST = 'https://app.test';
const SHELL = 'the shell, ';
const STATE = 'what the shell left out';
const FINISHED = 'a page the build finished';
const encoder = new TextEncoder();
const page: NodeHandler = () => Promise.resolve();

/** What a visitor is sent. */
const STREAMED = 'the shell, and the rest with its title';
const WHOLE = 'the page whole, its title first';

const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const BINGBOT = 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)';
const BROWSER =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

/** An application's own list, and an agent it names as Next.js reads it: in any case. */
const CUSTOM = 'MyBot';
const NAMED = 'mybot/1.0';

interface Built {
  readonly nextVersion: string;
  /** The application's own `htmlLimitedBots`; Next.js's where it names none. */
  readonly list?: string;
}

function blob(text: string, contentType: string) {
  const sha256 = text.length.toString(16).padStart(64, '0');
  bundle.files.set(`/bundle/blobs/${sha256}`, encoder.encode(text));
  return { sha256, byteLength: text.length, contentType };
}

function prerender(pathname: string, rest: Partial<Prerender>): Prerender {
  return {
    id: pathname,
    pathname,
    route: pathname,
    parentOutputId: pathname,
    groupId: 1,
    renderingMode: 'PARTIALLY_STATIC',
    ...rest,
  };
}

/** The bundle of a build: a page with a shell, one left to its first request, and a finished one. */
function deploy({ nextVersion, list }: Built): void {
  bundle.files.clear();
  const html = 'text/html; charset=utf-8';
  const initialHeaders = { 'content-type': html };
  const manifest = {
    buildId: 'build',
    nextVersion,
    config: {
      basePath: '',
      i18n: null,
      cacheComponents: true,
      ...(list !== undefined && { htmlLimitedBots: list }),
    },
    routing: {
      beforeMiddleware: [],
      middlewareMatchers: [],
      beforeFiles: [],
      afterFiles: [],
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: false,
      rsc: {
        header: 'rsc',
        varyHeader: 'rsc',
        prefetchHeader: 'next-router-prefetch',
        prefetchSegmentHeader: 'next-router-segment-prefetch',
        prefetchSegmentSuffix: '.segment.rsc',
        prefetchSegmentDirSuffix: '.segments',
      },
    },
    entrypoints: ['/post', '/first', '/finished'].map((pathname) => {
      return {
        id: pathname,
        kind: 'app-page',
        pathname,
      };
    }),
    prerenders: packPrerenders([
      prerender('/post', {
        body: blob(SHELL, html),
        postponed: blob(STATE, 'text/plain'),
        initialHeaders,
      }),
      prerender('/first', {}),
      prerender('/finished', { body: blob(FINISHED, html), initialHeaders }),
    ]),
    staticFiles: [],
  };
  bundle.files.set('/bundle/runtime.json', encoder.encode(JSON.stringify(manifest)));
}

/**
 * 16.2's handler in minimal mode (`build/templates/app-page.ts`): the metadata blocks for a crawler
 * and for an agent the list names, and the page is rendered whole for a crawler, or for anyone by
 * an empty state.
 */
function handlerOf(list: string | undefined) {
  return ({ request, requestMeta }: InvokeInput): Promise<Response> => {
    const agent = request.headers.get('user-agent') ?? '';
    const streams = !isBot(agent) && shouldServeStreamingMetadata(agent, list);
    const { postponed } = requestMeta;
    if (postponed === STATE) {
      return Promise.resolve(
        new Response(streams ? 'and the rest with its title' : 'and the rest without a title'),
      );
    }
    if (postponed === '' || isBot(agent)) {
      return Promise.resolve(new Response(streams ? 'the page whole' : WHOLE));
    }
    return Promise.resolve(new Response('the shell alone'));
  };
}

async function answered(
  built: Built,
  pathname: string,
  headers: Record<string, string>,
): Promise<string> {
  deploy(built);
  bridge.render.mockImplementation(handlerOf(built.list));
  // Read afresh: the store is one for the life of an isolate.
  vi.resetModules();
  const { handleRequest } = await import('../src/handle.ts');
  const app: AppModule = {
    entries: Object.fromEntries(
      ['/post', '/first', '/finished'].map((route) => [route, () => ({ handler: page })]),
    ),
  };
  const response = await handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(`${HOST}${pathname}`, { headers }),
    waitUntil: vi.fn(),
  });
  return response.text();
}

describe('a crawler on a partially prerendered page', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    bridge.render.mockReset();
  });

  describe.each(['16.2.0', '16.2.12'])('built with Next.js %s', (nextVersion) => {
    it.each([
      { name: 'Googlebot', agent: GOOGLEBOT },
      { name: "an agent of Next.js's own list", agent: BINGBOT },
    ])('is rendered the page whole, as $name', async ({ agent }) => {
      const headers = { 'user-agent': agent };

      await expect(answered({ nextVersion }, '/post', headers)).resolves.toBe(WHOLE);
      await expect(answered({ nextVersion }, '/first', headers)).resolves.toBe(WHOLE);
      // Next.js knows the agent for a crawler whatever the application's list says.
      await expect(answered({ nextVersion, list: CUSTOM }, '/post', headers)).resolves.toBe(WHOLE);
      await expect(answered({ nextVersion, list: CUSTOM }, '/first', headers)).resolves.toBe(WHOLE);
    });

    it("is rendered the page whole, as a bot of the application's list", async () => {
      const headers = { 'user-agent': NAMED };

      await expect(answered({ nextVersion, list: CUSTOM }, '/post', headers)).resolves.toBe(WHOLE);
      await expect(answered({ nextVersion, list: CUSTOM }, '/first', headers)).resolves.toBe(WHOLE);
    });

    it('leaves a browser the stored shell and the rest', async () => {
      const headers = { 'user-agent': BROWSER };

      await expect(answered({ nextVersion }, '/post', headers)).resolves.toBe(STREAMED);
      await expect(answered({ nextVersion, list: CUSTOM }, '/post', headers)).resolves.toBe(
        STREAMED,
      );
    });

    it('is sent the stored document of a page the build finished', async () => {
      await expect(
        answered({ nextVersion }, '/finished', { 'user-agent': GOOGLEBOT }),
      ).resolves.toBe(FINISHED);
      expect(bridge.render).not.toHaveBeenCalled();
    });

    it("is resumed a navigation's payload as anyone is", async () => {
      await answered({ nextVersion }, '/post', { 'user-agent': GOOGLEBOT, rsc: '1' });

      expect(bridge.render.mock.calls.at(-1)?.[0].requestMeta['postponed']).toBe(STATE);
    });
  });

  /** From 16.3 Next.js streams to a crawler its list does not name, and nothing changes here. */
  it.each(['16.3.0', '16.4.6', '16.5.0'])(
    'is resumed the stored shell by Next.js %s, as Googlebot',
    async (nextVersion) => {
      await answered({ nextVersion }, '/post', { 'user-agent': GOOGLEBOT });

      expect(bridge.render.mock.calls.at(-1)?.[0].requestMeta['postponed']).toBe(STATE);
    },
  );
});
