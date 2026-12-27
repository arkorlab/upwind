import type { Prerender } from '@stayingupwind/core/bundle';
import { afterEach, describe, expect, it, type Mock, vi } from 'vitest';

import { renderForVisitor } from '../src/answers.ts';
import type { NodeHandler } from '../src/app-module.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { resolvedOf } from '../src/resolved.ts';
import { entryParameters, staticRenderParameters } from '../src/route-parameters.ts';
import type { RoutedInput } from '../src/serve.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * A page whose value is spelled as its own placeholder (`/shop/[id]`), rendered from its start.
 * Next.js reads the spelling as a parameter the platform left unresolved, which it is in a class's
 * own entry and nowhere else: the page of a class without a shell was answered 500, and a page
 * rendered whole for its visitor showed the stand-in of an unresolved parameter.
 */

vi.mock(import('../src/node-bridge.ts'), (): { invokeNodeHandler: Mock } => {
  return {
    invokeNodeHandler: vi.fn(),
  };
});
vi.mock(import('../src/store.ts'), async (original) => {
  return {
    ...(await original()),
    getStore: vi.fn<typeof getStore>(),
  };
});

const HOST = 'https://app.test';
const ROUTE = '/shop/[category]/[id]';
const CATCH_ALL = '/docs/[...slug]';
const SHELL = { sha256: 'a'.repeat(64), byteLength: 1, contentType: 'text/html' };
const handler: NodeHandler = () => Promise.reject(new Error('the bridge is replaced'));

function shellOf(route: string, over: Partial<Prerender> = {}): Prerender {
  return {
    id: route,
    pathname: route,
    route,
    parentOutputId: route,
    groupId: 1,
    routeType: 'page',
    renderingMode: 'PARTIALLY_STATIC',
    ...over,
  };
}

/** A deployment whose only route is `prerender`'s App Router page, as much of it as is read here. */
function storeOf(prerender: Prerender): Store {
  const { route } = prerender;
  return {
    manifest: {
      buildId: 'build',
      entrypoints: [{ pathname: route, kind: 'app-page' }],
      config: { basePath: '', i18n: null },
      routing: { beforeMiddleware: [], beforeFiles: [], afterFiles: [], fallback: [] },
    },
    prerendersByPathname: new Map([[prerender.pathname, prerender]]),
    shellsByRoute: new Map([
      [route, { pages: new Map(), patterns: [{ pattern: /^\/(?:shop|docs)\//u, prerender }] }],
    ]),
    slashSpellings: new Map(),
    staticFiles: new Map(),
    pathnames: [],
  } as unknown as Store;
}

/** A class the build left no shell of, whose entries are keyed on `category` alone. */
const KEYED = shellOf(ROUTE, { allowQuery: ['nxtPcategory'] });

/** The parameters Next.js is handed for the entry at `entry`, asked for with `asked`'s. */
async function handed(entry: string, asked: Record<string, string>): Promise<unknown> {
  vi.mocked(getStore).mockReturnValue(storeOf(KEYED));
  vi.mocked(invokeNodeHandler).mockRejectedValue(new Error('seen'));
  const input = {
    request: new Request(HOST),
    initURL: HOST,
    run: (work: () => unknown) => work(),
    parameters: { params: asked, query: {} },
  } as unknown as RoutedInput;
  const descriptor = { kind: 'app-page' as const, route: ROUTE, pathname: entry };

  await expect(
    renderForVisitor(input, { descriptor, handler }, { representation: 'html', url: '/' }),
  ).rejects.toThrow('seen');

  return vi.mocked(invokeNodeHandler).mock.calls[0]?.[0].requestMeta['params'];
}

describe('entryParameters', () => {
  it.each([
    ['a parameter', shellOf(ROUTE), '/shop/tea/[id]', { category: 'tea', id: '%5Bid%5D' }],
    ['every parameter', shellOf(ROUTE), ROUTE, { category: '%5Bcategory%5D', id: '%5Bid%5D' }],
    ['a catch-all', shellOf(CATCH_ALL), CATCH_ALL, { slug: ['%5B...slug%5D'] }],
  ])('escapes %s of a class without a shell, whose entries are one member’s', (...args) => {
    const [, prerender, pathname, expected] = args;

    expect(entryParameters(storeOf(prerender), prerender.route, pathname)).toStrictEqual(expected);
  });

  it('leaves the placeholder of a parameter the class’s entries are not keyed on', () => {
    expect(entryParameters(storeOf(KEYED), ROUTE, ROUTE)).toStrictEqual({
      category: '%5Bcategory%5D',
      id: '[id]',
    });
    expect(entryParameters(storeOf(KEYED), ROUTE, '/shop/tea/[id]')).toBeUndefined();
  });

  it('leaves the entry of a class with a shell as it is', () => {
    const store = storeOf(shellOf(ROUTE, { body: SHELL }));

    expect(entryParameters(store, ROUTE, ROUTE)).toBeUndefined();
  });

  it('reads a placeholder spelled escaped as a value, which names no class', () => {
    const store = storeOf(shellOf(ROUTE, { body: SHELL }));

    expect(entryParameters(store, ROUTE, '/shop/tea/%5Bid%5D')).toStrictEqual({
      category: 'tea',
      id: '%5Bid%5D',
    });
  });

  it('escapes the value of a page the build prerendered under its placeholder', () => {
    const store = storeOf(shellOf(ROUTE, { body: SHELL, parentFallbackMode: null }));

    expect(entryParameters(store, ROUTE, ROUTE)).toStrictEqual({
      category: '%5Bcategory%5D',
      id: '%5Bid%5D',
    });
  });

  it('reads the escapes of a name the build gave as the build wrote them', () => {
    const pathname = '/shop/[category]/100%20';
    const store = storeOf(shellOf(ROUTE, { pathname, body: SHELL, parentFallbackMode: null }));

    expect(staticRenderParameters(store, ROUTE, pathname)).toMatchObject({
      routeParams: { category: '%5Bcategory%5D', id: '100%20' },
      renderPathname: '/shop/[category]/100%2520',
    });
  });

  it('takes a placeholder’s escaped text in a name the build gave for a value of its own', () => {
    const pathname = '/shop/%5Bcategory%5D/100%20';
    const store = storeOf(shellOf(ROUTE, { pathname, body: SHELL, parentFallbackMode: null }));

    expect(entryParameters(store, ROUTE, pathname)).toBeUndefined();
    expect(staticRenderParameters(store, ROUTE, pathname).routeParams).toStrictEqual({
      category: '%5Bcategory%5D',
      id: '100%20',
    });
  });

  it('leaves a page Next.js does not prerender in part to its path', () => {
    const store = storeOf(shellOf(ROUTE, { renderingMode: 'STATIC' }));

    expect(entryParameters(store, ROUTE, ROUTE)).toBeUndefined();
  });

  it('is what a static render of the entry is handed', () => {
    const store = storeOf(shellOf(CATCH_ALL));

    expect(staticRenderParameters(store, CATCH_ALL, CATCH_ALL)).toStrictEqual({
      routeParams: { slug: ['%5B...slug%5D'] },
    });
  });
});

describe('a render of the visitor’s own request', () => {
  const pathname = '/shop/tea/%5Bid%5D';
  const url = new URL(pathname, HOST);

  it.each([
    ['without a shell', shellOf(ROUTE)],
    ['with one', shellOf(ROUTE, { body: SHELL })],
  ])('takes the value escaped, of a class %s', (_, prerender) => {
    const target = { pathname, query: { nxtPcategory: 'tea', nxtPid: '[id]', q: '1' } };
    const asked = { url: new URL('?q=1', url), rewrite: undefined };
    const resolved = resolvedOf(storeOf(prerender), ROUTE, target, asked);

    expect(resolved.parameters).toStrictEqual({
      params: { category: 'tea', id: '%5Bid%5D' },
      query: { q: '1' },
    });
  });

  it('takes it so of a page a rewrite led to', () => {
    const target = { pathname, query: { nxtPcategory: 'tea', nxtPid: '[id]', from: 'rule' } };
    const asked = { url: new URL('/alias', HOST), rewrite: undefined };
    const resolved = resolvedOf(storeOf(shellOf(ROUTE)), ROUTE, target, asked);

    expect(resolved.parameters).toStrictEqual({
      params: { category: 'tea', id: '%5Bid%5D' },
      query: { from: 'rule' },
      rewritten: true,
    });
  });

  it('takes it so where routing landed on a class narrower than the route', () => {
    const narrower = '/shop/tea/[id]';
    const store = storeOf(shellOf(ROUTE, { pathname: narrower, routeType: 'shell', body: SHELL }));
    const target = { pathname, query: {} };

    expect(
      resolvedOf(store, narrower, target, { url, rewrite: undefined }).parameters,
    ).toStrictEqual({ params: { category: 'tea', id: '%5Bid%5D' }, query: {} });
  });

  it('reads the path of a page not prerendered in part, but for a resume', () => {
    const store = storeOf(shellOf(ROUTE, { renderingMode: 'STATIC' }));
    const target = { pathname, query: {} };

    expect(resolvedOf(store, ROUTE, target, { url, rewrite: undefined }).parameters).toStrictEqual({
      params: { category: 'tea', id: '[id]' },
      query: {},
      resumeOnly: true,
    });
  });

  // Next.js puts the query's values over the ones it read off the path where a value of either is
  // the placeholder: a catch-all's string over its array.
  it.each([
    [CATCH_ALL, '/docs/%5B...slug%5D', { nxtPslug: '[...slug]' }, { slug: ['[...slug]'] }],
    [CATCH_ALL, '/docs/[...slug]', { nxtPslug: '[...slug]' }, { slug: ['[...slug]'] }],
    [
      '/shop/[id]/[...rest]',
      '/shop/[id]/more',
      { nxtPid: '[id]', nxtPrest: 'more' },
      { id: '[id]', rest: ['more'] },
    ],
  ])(
    'leaves the parameters of %s out of the url it reads them off: %s',
    (route, asked, query, params) => {
      const store = storeOf(shellOf(route, { renderingMode: 'STATIC' }));
      const target = { pathname: asked, query: { ...query, q: '1' } };

      const client = { url: new URL(`${asked}?q=1`, HOST), rewrite: undefined };

      expect(resolvedOf(store, route, target, client)).toMatchObject({
        url: `${asked}?q=1`,
        parameters: { params, query: { q: '1' }, resumeOnly: true },
      });
    },
  );

  it('hands an optional catch-all over, which the path would be taken to leave out', () => {
    const route = '/docs/[[...slug]]';
    const store = storeOf(shellOf(route, { renderingMode: 'STATIC' }));
    const target = { pathname: route, query: { nxtPslug: '[[...slug]]' } };
    const asked = { url: new URL(route, HOST), rewrite: undefined };

    expect(resolvedOf(store, route, target, asked)).toMatchObject({ url: route });
    expect(resolvedOf(store, route, target, asked).parameters).toStrictEqual({
      params: { slug: ['[[...slug]]'] },
      query: {},
    });
  });
});

describe('an entry rendered for one visitor', () => {
  afterEach(() => {
    vi.mocked(invokeNodeHandler).mockReset();
  });

  it('keeps the visitor’s value out of a parameter the entry leaves unresolved', async () => {
    const asked = { category: '%5Bcategory%5D', id: 'mine' };

    await expect(handed(ROUTE, asked)).resolves.toStrictEqual({
      category: '%5Bcategory%5D',
      id: '[id]',
    });
  });

  it('leaves an entry with no such value to its path', async () => {
    const asked = { category: 'tea', id: '%5Bid%5D' };

    await expect(handed('/shop/tea/[id]', asked)).resolves.toBeUndefined();
  });
});
