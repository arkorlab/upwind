import type { Prerender } from '@stayingupwind/core/bundle';
import {
  DOCUMENT_ASKED_HEADER,
  DOCUMENT_ASKED_VALUE,
  DOCUMENT_MADE_HEADER,
} from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModule, NodeHandler, WebHandler } from '../src/app-module.ts';
import { InvalidatedTags, RequestWrites, withRequestContext } from '../src/cache/context.ts';
import { madeForTheEdge, markPage, markRendered, markStored } from '../src/document-mark.ts';
import { handleRequest } from '../src/handle.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * What a Function tells an edge that has a nonce for a document of how it was made. The edge names
 * every script of what is said to be stored, so each answer is told apart here: one this deployment
 * kept before the request came, one Next.js rendered for it, and one the application wrote itself.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn(), hasBundleBlob: () => true };
});

// What a handler answers with is the test's to choose.
vi.mock(import('../src/node-bridge.ts'), () => ({ invokeNodeHandler: vi.fn() }));

const HTML = 'text/html; charset=utf-8';
const CSP = 'content-security-policy';
/** The policy the edge puts on the request, which Next.js names its scripts with. */
const NONCED = "script-src 'nonce-bWludGVkIGZvciB0aGlzIQ=='";
const ASKED = { [DOCUMENT_ASKED_HEADER]: DOCUMENT_ASKED_VALUE, [CSP]: NONCED };
const RENDERED = 'rendered';
const STORED = 'stored';
const encoder = new TextEncoder();

function bytesOf(sha256: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(`<p>${sha256}</p>`);
}

function blob(sha256: string, contentType = HTML) {
  return { sha256, byteLength: bytesOf(sha256).byteLength, contentType };
}

/** The pages the build rendered: one whole, one to be finished for each request, and the 404. */
function prerendered(route: string, fields: Partial<Prerender> = {}): Prerender {
  return {
    id: route,
    pathname: route,
    route,
    parentOutputId: route,
    groupId: 1,
    routeType: 'page',
    response: 'complete',
    compute: 'static',
    body: blob(`built${route}`),
    ...fields,
  };
}

const WHOLE = prerendered('/whole');
const PARTIAL = prerendered('/partial', {
  response: 'initial',
  postponed: blob('state', 'text/plain'),
});
const PRERENDERS = [WHOLE, PARTIAL];
const FILES = ['/about', '/docs/v1.0', '/embed.html', '/notes.txt'];

/** An entrypoint of the build, as the bundle names it. */
function entrypoint(pathname: string, kind: string) {
  return { id: pathname, kind, pathname };
}

const ENTRYPOINTS = [
  entrypoint('/whole', 'app-page'),
  entrypoint('/partial', 'app-page'),
  entrypoint('/page', 'app-page'),
  entrypoint('/pages', 'pages'),
  entrypoint('/handler', 'app-route'),
  entrypoint('/api/html', 'pages-api'),
];

/** What the build rendered of a route, by the page each is. */
function shellsOf(page: Prerender) {
  return { pages: new Map([[page.pathname, page]]), patterns: [] };
}

/** The router runs for real; only the immutable deployment is supplied by this test. */
function deployment(notFoundFile: boolean): Store {
  const names = [...FILES, ...(notFoundFile ? ['/404'] : [])];
  return {
    manifest: {
      buildId: 'build',
      config: { basePath: '', cacheComponents: true },
      routing: {
        beforeMiddleware: [],
        middlewareMatchers: [{ sourceRegex: '^/pages$' }],
        beforeFiles: [],
        afterFiles: [],
        dynamicRoutes: [],
        onMatch: [{ sourceRegex: '^/notes.txt$', headers: { [DOCUMENT_MADE_HEADER]: STORED } }],
        fallback: [],
        shouldNormalizeNextData: false,
        rsc: { header: 'rsc', suffix: '.rsc', varyHeader: 'rsc' },
      },
      entrypoints: ENTRYPOINTS,
    },
    pathnames: [...ENTRYPOINTS.map(({ pathname }) => pathname), ...names],
    slashSpellings: new Map(),
    dynamicRoutes: [],
    staticFiles: new Map(
      names.map((pathname) => {
        const type = pathname.endsWith('.txt') ? 'text/plain; charset=utf-8' : HTML;
        return [pathname, { pathname, blob: blob(pathname, type), immutable: false }];
      }),
    ),
    shellsByRoute: new Map(PRERENDERS.map((page) => [page.route, shellsOf(page)])),
    prerendersById: new Map(PRERENDERS.map((page) => [page.id, page])),
    prerendersByPathname: new Map(PRERENDERS.map((page) => [page.pathname, page])),
    renderedPages: new Set(),
    readBlob: bytesOf,
    tryReadBlob: bytesOf,
  } as unknown as Store;
}

interface Asked {
  readonly headers?: Readonly<Record<string, string>>;
  readonly method?: string;
  /** What the handler answers with, over an HTML page. */
  readonly answers?: Readonly<Record<string, string>>;
  /** What the application's middleware, which runs for `/pages`, sets on the request. */
  readonly middleware?: Readonly<Record<string, string>>;
  /** What that answers with, for the page to go out with: Next.js puts it on the request too. */
  readonly middlewareAnswers?: Readonly<Record<string, string>>;
  readonly notFoundFile?: boolean;
}

const MIDDLEWARE = '/_middleware';
const page: NodeHandler = () => Promise.resolve();
const loadPage = () => ({ handler: page });

/** What the answer to a request for `path` says of how it was made. */
async function said(path: string, asked: Asked = {}): Promise<string | null> {
  vi.mocked(getStore).mockReturnValue(deployment(asked.notFoundFile ?? true));
  vi.mocked(invokeNodeHandler).mockResolvedValue(
    new Response('<p>rendered</p>', { headers: { 'content-type': HTML, ...asked.answers } }),
  );
  const { middleware = {}, middlewareAnswers = {} } = asked;
  const decision = new Headers({
    ...middlewareAnswers,
    'x-middleware-next': '1',
    'x-middleware-override-headers': Object.keys(middleware).join(','),
  });
  for (const [name, value] of Object.entries(middleware)) {
    decision.set(`x-middleware-request-${name}`, value);
  }
  const decide: WebHandler = () => Promise.resolve(new Response(null, { headers: decision }));
  const entries: AppModule['entries'] = {
    ...Object.fromEntries(ENTRYPOINTS.map(({ pathname }) => [pathname, loadPage])),
    ...((asked.middleware ?? asked.middlewareAnswers) !== undefined && {
      [MIDDLEWARE]: () => ({ handler: decide }),
    }),
  };
  const response = await handleRequest({
    app: { entries },
    edge: { entries: {} },
    request: new Request(`https://app.test${path}`, {
      method: asked.method ?? 'GET',
      headers: { ...ASKED, ...asked.headers },
      ...(asked.method === 'POST' && { body: 'a=1' }),
    }),
    waitUntil: () => {
      // Nothing is scheduled for these answers.
    },
  });
  await response.body?.cancel();
  return response.headers.get(DOCUMENT_MADE_HEADER);
}

describe('how a document is said to be made', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    { what: 'a page the build rendered whole', path: '/whole', made: STORED },
    {
      what: 'the shell of one a request finishes',
      path: '/partial',
      made: `stored=${bytesOf('built/partial').byteLength}`,
    },
    { what: 'a page rendered for the request', path: '/page', made: RENDERED },
    { what: 'one of the Pages Router', path: '/pages', made: RENDERED },
    { what: 'a page Next.js wrote as a file', path: '/about', made: STORED },
    { what: 'one whose name holds a dot', path: '/docs/v1.0', made: STORED },
    { what: 'the not-found page the build wrote', path: '/nowhere', made: STORED },
  ])('is $made for $what', async ({ path, made }) => {
    await expect(said(path)).resolves.toBe(made);
  });

  it.each([
    { what: 'HTML a route handler writes', path: '/handler' },
    { what: 'HTML an API route writes', path: '/api/html' },
    { what: 'HTML of public/', path: '/embed.html' },
    { what: 'any other file', path: '/notes.txt' },
  ])('is not said of $what, whatever it says of itself', async ({ path }) => {
    const answers = { [DOCUMENT_MADE_HEADER]: STORED };

    await expect(said(path, { answers })).resolves.toBeNull();
  });

  it('is said of a page whatever the page says of itself', async () => {
    const answers = { [DOCUMENT_MADE_HEADER]: STORED };

    await expect(said('/page', { answers })).resolves.toBe(RENDERED);
  });

  it('is said of a page a form was sent to, and of a HEAD', async () => {
    await expect(said('/page', { method: 'POST' })).resolves.toBe(RENDERED);
    await expect(said('/whole', { method: 'HEAD' })).resolves.toBe(STORED);
  });

  it('is said to an edge that asked, and to no other client', async () => {
    const headers = { [DOCUMENT_ASKED_HEADER]: '0' };

    for (const path of ['/whole', '/partial', '/page', '/about', '/nowhere']) {
      await expect(said(path, { headers })).resolves.toBeNull();
    }
  });

  /** The render names its scripts with the nonce that is on the request, which is not the edge's. */
  it('is not said of a render a middleware gave a nonce of its own', async () => {
    const own = { [CSP]: "script-src 'nonce-b3duIG5vbmNlIG9mIHRoZQ=='" };
    // What a middleware sends on are the headers it names, those it was handed among them.
    const others = { [CSP]: NONCED, 'x-own': '1' };

    await expect(said('/pages', { middleware: own })).resolves.toBeNull();
    await expect(said('/pages', { middlewareAnswers: own })).resolves.toBeNull();
    await expect(said('/pages', { middleware: others })).resolves.toBe(RENDERED);
  });

  it.each([
    { what: 'answers with', asked: { middlewareAnswers: { [CSP]: "script-src 'self'" } } },
    { what: 'puts on the request', asked: { middleware: { [CSP]: "script-src 'self'" } } },
    { what: 'leaves out of the headers it sends on', asked: { middleware: { 'x-own': '1' } } },
  ])('is said of a render under a policy without a nonce a middleware $what', async ({ asked }) => {
    await expect(said('/pages', asked)).resolves.toBe(RENDERED);

    const [{ request }] = vi.mocked(invokeNodeHandler).mock.lastCall!;

    expect(request.headers.get(CSP)).toBe(NONCED);
  });
});

/** What `work` gives as the answer to `request`, as a Function runs it. */
async function answering<T>(request: Request, work: () => T): Promise<T> {
  return await withRequestContext(
    {
      request,
      tables: { app: { entries: {} }, edge: { entries: {} } },
      runtime: undefined,
      startedAt: 0,
      fetchStarts: new Map(),
      waitUntil: () => {
        // Nothing is left behind these answers.
      },
      run: (inner) => inner(),
      invalidated: new InvalidatedTags(),
      writes: new RequestWrites(),
    },
    () => Promise.resolve(work()),
  );
}

describe('the mark of it', () => {
  const asked = new Request('https://app.test/page', { headers: ASKED });

  it('is one the isolate alone can write, until the answer is delivered', async () => {
    const headers = new Headers();
    await answering(asked, () => {
      markStored(headers, 12);
    });
    const mark = headers.get(DOCUMENT_MADE_HEADER);
    const delivered = madeForTheEdge(new Response(null, { headers }));

    expect(mark).toMatch(/^[\da-f-]{36};stored=12$/u);
    expect(delivered.headers.get(DOCUMENT_MADE_HEADER)).toBe('stored=12');
  });

  it('is taken off where anybody else wrote it', () => {
    const answer = new Response('<p>page</p>', {
      headers: { [DOCUMENT_MADE_HEADER]: STORED, 'x-own': '1' },
    });
    const delivered = madeForTheEdge(answer);

    expect(delivered.headers.has(DOCUMENT_MADE_HEADER)).toBe(false);
    expect(delivered.headers.get('x-own')).toBe('1');
  });

  it('leaves an answer without one as it is', async () => {
    const answer = new Response('<p>page</p>');
    const unasked = new Request('https://app.test/page');

    expect(madeForTheEdge(answer)).toBe(answer);
    await expect(answering(unasked, () => markRendered(answer, asked))).resolves.toBe(answer);
  });

  it('says a stored page is stored, though the answer passed for a render', async () => {
    const answer = await answering(asked, () => {
      const headers = new Headers();
      markStored(headers);
      return markRendered(new Response(null, { headers }), asked);
    });

    expect(madeForTheEdge(answer).headers.get(DOCUMENT_MADE_HEADER)).toBe(STORED);
  });

  it('is put on no answer of a route that is no page', async () => {
    const store = deployment(true);
    const answer = new Response('<p>page</p>');
    const handled = await answering(asked, () => markPage(store, '/handler', answer, asked));
    const rendered = await answering(asked, () => markPage(store, '/page', answer, asked));

    expect(handled).toBe(answer);
    expect(madeForTheEdge(rendered).headers.get(DOCUMENT_MADE_HEADER)).toBe(RENDERED);
  });
});
