import { longestAffordable, patternCost } from '@stayingupwind/core/request';
import { describe, expect, it } from 'vitest';

import { handed, routed, sentByNext, tablesOf, type Written } from './next-rules.ts';

/**
 * A parameter of a rule that a request may leave out, which takes the slash before it with it, held
 * to what Next.js's own server makes of the same rule and the same request (`prepareDestination`).
 */

const API = 'https://api.example';

function urlOf(sent: string | null | undefined): URL {
  return new URL(sent ?? '', API);
}

describe('a parameter a request may leave out', () => {
  it.each([
    ['/opt/:path*', '/v1/:path*', '/opt', '/v1'],
    ['/opt/:path*', '/v1/:path*', '/opt/a', '/v1/a'],
    ['/opt/:path*', '/v1/:path*', '/opt/a/b', '/v1/a/b'],
    ['/opt/:path*', '/v1/:path*/end', '/opt', '/v1/end'],
    ['/opt/:path*', '/v1/:path*.json', '/opt', '/v1.json'],
    ['/opt/:path*', '/v1/:path*.json', '/opt/a', '/v1/a.json'],
    ['/opt/:path*', '/:path*', '/opt', '/'],
    ['/opt/:path*', '/:path*', '/opt/a', '/a'],
    ['/opt/:path*', '/:path*/end', '/opt', '/end'],
    ['/opt/:path*', '/:path*/end', '/opt/a/b', '/a/b/end'],
    ['/opt/:path*', '/:path*/', '/opt', '/'],
    ['/any/:a*/then/:b*', '/:a*/:b*', '/any/then', '/'],
    ['/any/:a*/then/:b*', '/:a*/:b*', '/any/then/b', '/b'],
    ['/any/:a*/then/:b*', '/:a*/:b*', '/any/a/then', '/a'],
    ['/any/:a*/then/:b*', '/:a*/:b*', '/any/a/then/b/c', '/a/b/c'],
    ['/any/:a*/then/:b*', '/x/:b*/:a*', '/any/a/then/b/c', '/x/b/c/a'],
    ['/at/:id/:a*/then/:b*', '/:b*/:a*', '/at/7/then', '/'],
    ['/at/:id/:a*/then/:b*', '/:b*/:a*', '/at/7/a/then/b', '/b/a'],
    ['/opt/:id/:path*', '/v1/:path*/of/:id', '/opt/7', '/v1/of/7'],
    ['/opt/:id/:path*', '/v1/:path*/of/:id', '/opt/7/a', '/v1/a/of/7'],
    ['/opt/:path(\\d+)*', '/v1/:path*', '/opt/1/2', '/v1/1/2'],
    ['/opt/:path(\\d+)*', '/v1/:path*', '/opt', '/v1'],
    // One that is always there keeps the slash it is written after.
    ['/opt/:path+', '/v1/:path+', '/opt/a', '/v1/a'],
    ['/opt/:slug', '/v1/:slug', '/opt/a', '/v1/a'],
  ])('%s to %s takes %s to %s', async (source, destination, path, expected) => {
    const rule: Written = { source, destination: `${API}${destination}` };
    const asked = { path };
    const rewritten = await routed({ rewrites: [rule] }, asked);
    const redirected = await routed({ redirects: [{ ...rule, permanent: false }] }, asked);
    const location = urlOf(redirected.resolvedHeaders?.get('location'));

    expect(rewritten.externalRewrite?.origin).toBe(API);
    expect(rewritten.externalRewrite?.pathname).toBe(expected);
    expect(location.origin).toBe(API);
    expect(location.pathname).toBe(expected);
    // The root is said as an empty path there.
    expect(sentByNext(rule, asked, false).pathname || '/').toBe(expected);
  });

  it.each([
    { source: '/opt/:path*', destination: '/page/:path*', path: '/opt?x=1', page: '/page' },
    { source: '/opt/:path*', destination: '/:path*', path: '/opt', page: '/' },
    { source: '/any/:a*/then/:b*', destination: '/:a*/:b*', path: '/any/then', page: '/' },
    { source: '/any/:a*/then/:b*', destination: '/:a*/:b*', path: '/any/then/page', page: '/page' },
    { source: '/any/:a*/then/:b*', destination: '/:a*/:b*', path: '/any/page/then', page: '/page' },
    {
      source: '/any/:a*/then/:b*',
      destination: '/:a*/:b*',
      path: '/any/dyn/then/7',
      page: '/dyn/[id]',
    },
  ])('leads from $path to $page by $destination', async ({ source, destination, path, page }) => {
    const { resolvedPathname } = await routed({ rewrites: [{ source, destination }] }, { path });

    expect(resolvedPathname).toBe(page);
  });

  it.each([
    ['/shop/acme', 'https://acme.example/end'],
    ['/shop/acme/a/b', 'https://acme.example/a/b/end'],
  ])('leaves a host filled in as it is (%s)', async (path, expected) => {
    const rule: Written = {
      source: '/shop/:shop/:path*',
      destination: 'https://:shop.example/:path*/end',
    };
    const { externalRewrite } = await routed({ rewrites: [rule] }, { path });

    expect(externalRewrite?.href).toBe(expected);
  });

  /** A redirect that could hold of a path under `/_next` is held off it, in front of its pattern. */
  it.each([
    ['/:path*', '/to/:path*', '/', '/to'],
    ['/:path*', '/to/:path*', '/a/b', '/to/a/b'],
    ['/:lang(en|ja)/news/:path*', '/:lang/posts/:path*', '/ja/news', '/ja/posts'],
    ['/:lang(en|ja)/news/:path*', '/:lang/posts/:path*', '/ja/news/7', '/ja/posts/7'],
    ['/:lang(en|ja)/kept/:path*', '/:lang/:path*', '/en/kept', '/en'],
    ['/:any*/then/:path*', '/:any*/:path*', '/then', '/'],
  ])('%s to %s sends %s to %s', async (source, destination, path, expected) => {
    const rule: Written = { source, destination, permanent: false };
    const { resolvedHeaders } = await routed({ redirects: [rule] }, { path });
    const { resolvedHeaders: ofNext } = await routed(
      { redirects: [rule] },
      { path: `/_next/${path}` },
    );

    expect(resolvedHeaders?.get('location')).toBe(expected);
    expect(sentByNext(rule, { path }, true).pathname || '/').toBe(expected);
    expect(ofNext?.has('location')).toBe(false);
  });

  it('is counted as before anywhere but in the path', async () => {
    const rule: Written = {
      source: '/opt/:path*/:id(\\d+)',
      destination: '/page/:path*?id=:id&all=:path*',
      permanent: false,
    };
    const { resolvedHeaders } = await routed({ redirects: [rule] }, { path: '/opt/a/b/7' });

    expect(resolvedHeaders?.get('location')).toBe('/page/a/b?id=7&all=a/b');
  });

  /**
   * The edge tests a rule's pattern within a budget, and passes a request on where its path is too
   * long for one: a page it holds would then be answered by the application's Function.
   */
  it.each([
    ['/opt/:path*', '/v1/:path*'],
    ['/any/:a*/then/:b*', '/v1/:a*/:b*'],
    ['/any/:a*/then/:b*', '/:a*/:b*'],
    ['/at/:id/:a*/then/:b*', '/:b*/:a*'],
  ])('is tested at the edge up to the length it was (%s to %s)', async (source, destination) => {
    const rule: Written = { source, destination };
    const { beforeFiles } = await tablesOf({ rewrites: [rule] });
    const longest = [handed('rewrites', rule), ...beforeFiles].map(({ sourceRegex }) =>
      longestAffordable(patternCost(sourceRegex, 'i', true)),
    );

    expect(longest[0]).toBeGreaterThan(0);
    expect(longest[1]).toBe(longest[0]);
  });

  /** The lookahead that holds a redirect off `/_next` is one of a rule that takes no slash as well. */
  it('is tested so in a redirect held off the paths of the build', async () => {
    const sources = ['/:lang(en|ja)/news/:path*', '/:any*/then/:path*'];
    const longestOf = async (destination: string): Promise<number[]> => {
      const redirects = sources.map((source) => ({ source, destination, permanent: false }));
      const { beforeMiddleware } = await tablesOf({ redirects });
      return beforeMiddleware.map(({ sourceRegex }) =>
        longestAffordable(patternCost(sourceRegex, 'i', true)),
      );
    };

    await expect(longestOf('/posts/:path*')).resolves.toStrictEqual(await longestOf('/posts'));
  });

  it('leaves a rule with none as it came, and one its path does not take', async () => {
    const rewrites: Written[] = [
      { source: '/a/:slug', destination: '/page/:slug' },
      { source: '/b/:path+', destination: '/page/:path+' },
      { source: '/c/:path*', destination: '/page' },
      { source: '/d', destination: '/page' },
      { source: '/e/:path*', destination: '/page?from=/:path*' },
    ];
    const headers: Written[] = [
      { source: '/f/:path*', headers: [{ key: 'x-path', value: '/at/:path*' }] },
      { source: '/g/:path*', headers: [{ key: 'location', value: '/at/:path*' }] },
    ];
    const tables = await tablesOf({ rewrites, headers });

    // But for what is said of a parameter in the query (`added-parameters.ts`).
    expect(tables.beforeFiles.map((rule) => ({ ...rule, added: undefined }))).toStrictEqual(
      rewrites.map((rule) => ({ ...handed('rewrites', rule), added: undefined })),
    );
    expect(tables.beforeMiddleware).toStrictEqual(headers.map((rule) => handed('headers', rule)));
  });

  it('leaves the slash between a host and the text a path would begin with', async () => {
    const rule: Written = { source: '/opt/:path*', destination: `${API}/:path*.json` };
    const { externalRewrite } = await routed({ rewrites: [rule] }, { path: '/opt' });

    expect(externalRewrite?.href).toBe(`${API}/.json`);
  });
});
