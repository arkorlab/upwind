import type { Prerender } from '@stayingupwind/core/bundle';
import { METADATA_WITHHELD_HEADER } from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import type { AppModule, NodeHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { type InvokeInput, invokeNodeHandler } from '../src/node-bridge.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * A member of a route whose class the build made a shell of, handed to the Function by an edge that
 * withheld the document it would have served (`METADATA_WITHHELD_HEADER`): the member's own record,
 * which went out without its metadata, where this Function answers the member from the class's
 * shell, which went out with it. Judging the shell it selects, the Function would serve a visitor
 * Next.js sends blocking metadata to the class's metadata; told, it renders the page whole for one,
 * and only for one.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

function nodeBridge(): { invokeNodeHandler: Mock } {
  return { invokeNodeHandler: vi.fn() };
}

vi.mock(import('../src/node-bridge.ts'), nodeBridge);

const HOST = 'https://app.test';
const ROUTE = '/[slug]';
const SHELL = '<html><body>the class';
const STATE = 'the class, held up';
const BOT = 'Mozilla/5.0 (compatible; Twitterbot/1.0)';
const BROWSER = 'Mozilla/5.0 Chrome/140';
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

/** The route, and the shell the build made of its class: it went out with its metadata. */
function deployment(flagged: boolean): Store {
  const shell: Prerender = {
    id: ROUTE,
    pathname: ROUTE,
    route: ROUTE,
    parentOutputId: ROUTE,
    groupId: 1,
    routeType: 'shell',
    renderingMode: 'PARTIALLY_STATIC',
    body: { sha256: 'shell', byteLength: SHELL.length, contentType: 'text/html' },
    postponed: { sha256: 'state', byteLength: STATE.length, contentType: 'text/plain' },
    initialHeaders: { 'content-type': 'text/html; charset=utf-8' },
  };
  const route = {
    sourceRegex: '^/(?<nxtPslug>[^/]+?)(?:/)?$',
    destination: `${ROUTE}?nxtPslug=$nxtPslug`,
  };
  return {
    manifest: {
      buildId: 'build',
      config: {
        basePath: '',
        i18n: null,
        cacheComponents: true,
        ...(flagged && { htmlLimitedBotPrerenders: true }),
      },
      routing: {
        beforeMiddleware: [],
        middlewareMatchers: [],
        beforeFiles: [],
        afterFiles: [],
        dynamicRoutes: [route],
        onMatch: [],
        fallback: [],
        shouldNormalizeNextData: false,
        rsc: RSC,
      },
      entrypoints: [{ id: ROUTE, kind: 'app-page', pathname: ROUTE }],
    },
    pathnames: [ROUTE],
    slashSpellings: new Map(),
    dynamicRoutes: [route],
    staticFiles: new Map(),
    shellsByRoute: new Map([
      [ROUTE, { pages: new Map(), patterns: [{ pattern: /^\/[^/]+$/u, prerender: shell }] }],
    ]),
    prerendersById: new Map([[ROUTE, shell]]),
    prerendersByPathname: new Map([[ROUTE, shell]]),
    renderedPages: new Set(),
    readBlob: (sha256: string) => blobs.get(sha256),
    tryReadBlob: (sha256: string) => blobs.get(sha256),
  } as unknown as Store;
}

/** Next.js: the rest of the class's shell where it is handed its state, the page whole otherwise. */
function rendering(call: InvokeInput): Promise<Response> {
  return Promise.resolve(
    new Response(call.requestMeta['postponed'] === STATE ? '</body></html>' : 'the page whole'),
  );
}

/** The answer to a request for the member `/post` with `headers`, on a flagged deployment. */
function answered(headers: Record<string, string>, method = 'GET'): Promise<Response> {
  return handleRequest({
    app,
    edge: { entries: {} },
    request: new Request(`${HOST}/post`, { method, headers }),
    waitUntil: vi.fn(),
  });
}

/** What a request for the member `/post` with `headers` is answered with, on a deployment. */
async function asked(flagged: boolean, headers: Record<string, string>): Promise<string> {
  vi.mocked(getStore).mockReturnValue(deployment(flagged));
  vi.mocked(invokeNodeHandler).mockImplementation(rendering);
  const response = await answered(headers);
  return response.text();
}

const WITHHELD = { [METADATA_WITHHELD_HEADER]: '1' };

describe('a member the edge withheld its own record from', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
  });

  afterEach(() => {
    vi.mocked(invokeNodeHandler).mockReset();
    vi.unstubAllGlobals();
  });

  it('is rendered whole for a visitor Next.js sends blocking metadata to', async () => {
    const answer = await asked(true, { ...WITHHELD, 'user-agent': BOT });
    // Never handed on to Next.js: the header is the edge's.
    const [call] = vi.mocked(invokeNodeHandler).mock.calls;

    expect(answer).toBe('the page whole');
    expect(call?.[0].request.headers.has(METADATA_WITHHELD_HEADER)).toBe(false);
  });

  /** One the edge took for a bot past its own bound, and Next.js does not take for one at all. */
  it('is answered as anyone is for a visitor Next.js takes for no bot', async () => {
    const past = `${'x'.repeat(1030)} Twitterbot/1.0`;
    const expected = `${SHELL}</body></html>`;

    await expect(asked(true, { ...WITHHELD, 'user-agent': BROWSER })).resolves.toBe(expected);
    await expect(asked(true, { ...WITHHELD, 'user-agent': past })).resolves.toBe(expected);
  });

  it('is answered from the class’s shell for a bot the edge said nothing of', async () => {
    await expect(asked(true, { 'user-agent': BOT })).resolves.toBe(`${SHELL}</body></html>`);
  });

  /**
   * Asked for its headers alone, as the edge hands on a `HEAD` of a document a resume completes
   * (`head-resumed`): told, it is answered with what the `GET` is — the page whole, here a page the
   * render found gone — and no body; untold, from the class's shell, as before.
   */
  it('is answered for a HEAD as for the GET, with no body', async () => {
    vi.mocked(getStore).mockReturnValue(deployment(true));
    // The rest of the class's shell where it is handed its state; the page whole, found gone.
    vi.mocked(invokeNodeHandler).mockImplementation((call) => {
      return Promise.resolve(
        call.requestMeta['postponed'] === STATE
          ? new Response('</body></html>')
          : new Response('gone', { status: 404, headers: { 'x-rendered': 'whole' } }),
      );
    });
    const bot = { ...WITHHELD, 'user-agent': BOT };

    const get = await answered(bot);
    const head = await answered(bot, 'HEAD');
    const untold = await answered({ 'user-agent': BOT }, 'HEAD');

    expect([get.status, get.headers.get('x-rendered')]).toStrictEqual([404, 'whole']);
    expect([head.status, head.headers.get('x-rendered')]).toStrictEqual([404, 'whole']);
    expect(head.body).toBeNull();
    expect([untold.status, untold.headers.get('x-rendered')]).toStrictEqual([200, null]);
  });

  /** A build that kept the list's condition renders the page whole for a bot, told or not. */
  it('is rendered whole for a bot on a build that kept the condition, as before', async () => {
    await expect(asked(false, { 'user-agent': BOT })).resolves.toBe('the page whole');
    await expect(asked(false, { ...WITHHELD, 'user-agent': BROWSER })).resolves.toBe(
      `${SHELL}</body></html>`,
    );
  });
});
