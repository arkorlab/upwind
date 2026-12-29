import { describe, expect, it } from 'vitest';

import { routesAsWritten, rulesWithCase } from '../src/routing-rules.ts';
import {
  type Asked,
  type Condition,
  handed,
  queryOf,
  routed,
  sentByNext,
  tablesOf,
  type Written,
} from './next-rules.ts';

/**
 * The rules of `next.config`, as the conversion `next build` puts them through for an adapter leaves
 * them and as `next start` reads them. Each is compiled as `build-complete.ts` compiles it, routed
 * by the router the runtime is built on, and compared with what Next.js's own functions make of the
 * same rule and the same request (`next-rules.ts`).
 */

function locationOf(result: Awaited<ReturnType<typeof routed>>): string | undefined {
  return result.resolvedHeaders?.get('location') ?? undefined;
}

function cookie(key: string): Condition {
  return { type: 'cookie', key };
}

describe('a rewrite with a condition', () => {
  const session = { cookie: 'session-id=s1; plain=p1' };

  it.each<{ label: string; rule: Written; asked: Asked }>([
    {
      label: 'whose key holds a hyphen, passed on where the destination names nothing',
      rule: { source: '/a', destination: '/page', has: [cookie('session-id')] },
      asked: { path: '/a?y=2', headers: session },
    },
    {
      label: 'whose key holds a hyphen, named by the destination’s query',
      rule: { source: '/a/:id', destination: '/dyn/:id?s=:sessionid', has: [cookie('session-id')] },
      asked: { path: '/a/7', headers: session },
    },
    {
      label: 'on a header, whose key is read without regard to case',
      rule: { source: '/a', destination: '/page', has: [{ type: 'header', key: 'X-User' }] },
      asked: { path: '/a', headers: { 'x-user': 'ann b' } },
    },
    {
      label: 'on a header in capitals, named by the destination',
      rule: {
        source: '/a',
        destination: '/page?t=:Token',
        has: [{ type: 'header', key: 'Token' }],
      },
      asked: { path: '/a', headers: { token: 't1' } },
    },
    {
      label: 'on a query key that holds an underscore',
      rule: {
        source: '/a',
        destination: '/page?u=:userid',
        has: [{ type: 'query', key: 'user_id' }],
      },
      asked: { path: '/a?user_id=9' },
    },
    {
      label: 'whose key is letters alone',
      rule: { source: '/a', destination: '/page', has: [cookie('plain')] },
      asked: { path: '/a', headers: session },
    },
    {
      label: 'on a host, passed on where the destination names nothing',
      rule: {
        source: '/a',
        destination: '/page',
        has: [{ type: 'host', value: 'www.example.com' }],
      },
      asked: { path: '/a' },
    },
    {
      label: 'on a host, named by the destination',
      rule: {
        source: '/a',
        destination: '/dyn/:host',
        has: [{ type: 'host', value: 'www.example.com' }],
      },
      asked: { path: '/a' },
    },
    {
      label: 'on a host, whose group names part of it',
      rule: {
        source: '/a',
        destination: '/page',
        has: [{ type: 'host', value: String.raw`(?<sub>.*)\.example\.com` }],
      },
      asked: { path: '/a', host: 'shop.example.com' },
    },
  ])('$label, goes where next start sends it', async ({ rule, asked }) => {
    const result = await routed({ rewrites: [rule] }, asked);
    const expected = sentByNext(rule, asked, false);
    const target = result.invocationTarget;
    // The page's own parameter, which the router adds to the query of a dynamic route.
    delete target?.query['nxtPid'];

    expect(target?.pathname).toBe(expected.pathname);
    expect(queryOf(target?.query)).toStrictEqual(queryOf(expected.query));
  });
});

describe('a rewrite of an application with i18n', () => {
  const locale = '/:nextInternalLocale(en|ja)';

  it.each([
    [`${locale}/x`, 'https://api.example/v1', 'https://api.example/v1'],
    [`${locale}/x`, 'https://api.example/v1?key=1', 'https://api.example/v1?key=1'],
    [`${locale}/x/:slug`, 'https://api.example/v1', 'https://api.example/v1?slug=$2'],
    [
      `${locale}/x/:slug`,
      'https://api.example/v1?key=1#part',
      'https://api.example/v1?key=1&slug=$2#part',
    ],
    [`${locale}/x`, `/:nextInternalLocale/page?x=1`, '/$1/page?x=1'],
    [`${locale}/x`, `/:nextInternalLocale/page`, '/$1/page'],
  ])('%s to %s does not add the locale to the query', async (source, destination, expected) => {
    const { beforeFiles } = await tablesOf({ rewrites: [{ source, destination }] });

    expect(beforeFiles.map((route) => route.destination)).toStrictEqual([expected]);
  });

  it('keeps a query of the application’s own by that name', async () => {
    const { beforeFiles } = await tablesOf({
      rewrites: [{ source: '/x', destination: '/page?nextInternalLocale=fr' }],
    });

    expect(beforeFiles.map((route) => route.destination)).toStrictEqual([
      '/page?nextInternalLocale=fr',
    ]);
  });
});

describe('a redirect', () => {
  const closed: Written = {
    source: '/((?!maintenance).*)',
    destination: '/maintenance',
    permanent: false,
  };

  it.each([
    ['', '/_next/static/chunks/app.css'],
    ['', '/_next/image?url=%2Fa.png&w=64&q=75'],
    ['/docs', '/docs/_next/static/chunks/app.js'],
  ])('leaves what is under /_next alone (base path %j, %s)', async (basePath, asked) => {
    const rule = { ...closed, source: `${basePath}${closed.source}` };
    const location = locationOf(await routed({ redirects: [rule] }, { path: asked }, { basePath }));

    expect(location).toBeUndefined();
  });

  it.each([
    ['', '/'],
    ['', '/about'],
    ['/docs', '/docs/about'],
    // Another application's files, under no base path of this one.
    ['/docs', '/docs/a/_next/x'],
  ])('still takes every other path (base path %j, %s)', async (basePath, asked) => {
    const rule = { ...closed, source: `${basePath}${closed.source}` };
    const location = locationOf(await routed({ redirects: [rule] }, { path: asked }, { basePath }));

    expect(location).toBe('/maintenance');
  });

  it.each([
    ['', '/old'],
    ['', '/old/:path*'],
    ['', '/_nex'],
    ['/docs', '/docs/old/:path*'],
    ['/docs', '/:path'],
  ])(
    'of a source that cannot reach /_next is left as it came (%j, %s)',
    async (basePath, source) => {
      const rule: Written = { source, destination: '/page', permanent: false };
      const { beforeMiddleware } = await tablesOf({ redirects: [rule] }, { basePath });
      // eslint-disable-next-line security/detect-non-literal-regexp -- the rule's own pattern
      const holds = new RegExp(beforeMiddleware[0]?.sourceRegex ?? '', 'iu').test(
        `${basePath}/_next/static/a.js`,
      );

      expect(holds).toBe(false);
      expect(beforeMiddleware[0]?.sourceRegex.includes('_next')).toBe(source === '/:path');
    },
  );

  it.each(['/:path*', '/{docs/}?(.*)', String.raw`/\_next/:path*`, '/_NEXT/:path*', '/(.*)'])(
    'of %s is held off /_next',
    async (source) => {
      const rule: Written = { source, destination: '/page', permanent: false };
      const { beforeMiddleware } = await tablesOf({ redirects: [rule] });

      expect(beforeMiddleware[0]?.sourceRegex).toMatch(/^\^\(\?!\/_next\)/u);
    },
  );

  it('that next build writes itself is left as it came', async () => {
    const slash: Written = {
      source: '/:path+/',
      destination: '/:path+',
      internal: true,
      statusCode: 308,
    };
    const { beforeMiddleware } = await tablesOf({ redirects: [slash] });

    expect(beforeMiddleware).toStrictEqual([handed('redirects', slash)]);
  });

  it.each([
    ['/blog/日本', '/blog/%E6%97%A5%E6%9C%AC'],
    [
      '/blog/日本?q=日本 1#日本',
      '/blog/%E6%97%A5%E6%9C%AC?q=%E6%97%A5%E6%9C%AC%201#%E6%97%A5%E6%9C%AC',
    ],
    ['/caf%C3%A9/é', '/caf%C3%A9/%C3%A9'],
    ['https://example.com/日本', 'https://example.com/%E6%97%A5%E6%9C%AC'],
  ])('to %s is sent as a header can carry it', async (destination, expected) => {
    const rule: Written = { source: '/a', destination, permanent: false };
    const location = locationOf(await routed({ redirects: [rule] }, { path: '/a' }));

    expect(location).toBe(expected);
  });

  it('names what a condition on a hyphenated key matched as next start does', async () => {
    const rule: Written = {
      source: '/a',
      destination: '/page?u=:userid',
      has: [{ type: 'cookie', key: 'user-id' }],
      permanent: false,
    };
    const asked = { path: '/a', headers: { cookie: 'user-id=u7' } };
    const location = locationOf(await routed({ redirects: [rule] }, asked));

    expect(location).toBe('/page?u=u7');
    expect(sentByNext(rule, asked, true).query).toStrictEqual({ u: 'u7' });
  });
});

describe('a header rule', () => {
  it('names what its conditions matched as next start does', async () => {
    const rule: Written = {
      source: '/a/:id',
      has: [
        { type: 'header', key: 'x-user' },
        { type: 'host', value: 'www.example.com' },
      ],
      headers: [{ key: 'x-seen', value: ':id for :xuser on :host' }],
    };
    const result = await routed(
      { headers: [rule] },
      { path: '/a/7', headers: { 'x-user': 'ann' } },
    );

    expect(result.resolvedHeaders?.get('x-seen')).toBe('7 for ann on www.example.com');
  });
});

describe('a build whose rules say all there is to say', () => {
  it('has them as the build handed them', async () => {
    const rewrite: Written = { source: '/a/:id', destination: '/dyn/:id' };
    const header: Written = { source: '/a', headers: [{ key: 'x-a', value: '1' }] };
    const tables = await tablesOf({ headers: [header], rewrites: [rewrite] });

    expect(tables.beforeMiddleware).toStrictEqual([handed('headers', header)]);
    expect(tables.beforeFiles).toStrictEqual([handed('rewrites', rewrite)]);
  });
});

/**
 * Next.js looks for a page without the slash a path ends in, so a rewrite may be written with one, and
 * the page is served at the path asked for. Looked for as it is written, it named no page.
 */
describe('a rewrite to a path written with a slash after it', () => {
  it.each([
    { source: '/a', destination: '/page/', path: '/a', page: '/page', query: {} },
    {
      source: '/a',
      destination: '/page/?from=a',
      path: '/a?x=1',
      page: '/page',
      query: { from: 'a', x: '1' },
    },
    { source: '/opt/:path*', destination: '/page/:path*/', path: '/opt', page: '/page', query: {} },
    { source: '/opt/:path*', destination: '/:path*/', path: '/opt/page', page: '/page', query: {} },
    {
      source: '/a/:id',
      destination: '/dyn/:id/',
      path: '/a/7',
      page: '/dyn/[id]',
      query: { nxtPid: '7' },
    },
    { source: '/a', destination: '/', path: '/a', page: '/', query: {} },
  ])('$source to $destination takes $path to $page', async (example) => {
    const { source, destination, path, page, query } = example;
    const rule: Written = { source, destination };
    const result = await routed({ rewrites: [rule] }, { path });

    expect(result.resolvedPathname).toBe(page);
    expect(queryOf(result.resolvedQuery)).toStrictEqual(query);
  });

  it('finds the root of a base path, which the build writes with one', async () => {
    const rule: Written = { source: '/docs/a', destination: '/docs/' };
    const { beforeFiles } = await tablesOf({ rewrites: [rule] }, { basePath: '/docs' });

    expect(beforeFiles[0]?.destination).toBe('/docs');
  });

  /** Such an application has its pages' names with a slash after them as well, or alone. */
  it.each([{ trailingSlash: true } as const, { skipTrailingSlashRedirect: true } as const])(
    'keeps it where the pages are found behind one: %j',
    async (settings) => {
      const rule: Written = { source: '/a', destination: '/page/' };
      const { beforeFiles } = await tablesOf({ rewrites: [rule] }, settings);

      expect(beforeFiles).toStrictEqual([handed('rewrites', rule)]);
    },
  );

  it('keeps it for another origin, and for the client a redirect sends there', async () => {
    const away: Written = { source: '/a', destination: 'https://api.example.com/v1/' };
    const redirect: Written = { source: '/a', destination: '/page/', permanent: false };
    const sent = await routed({ redirects: [redirect] }, { path: '/a' });

    expect((await routed({ rewrites: [away] }, { path: '/a' })).externalRewrite?.href).toBe(
      'https://api.example.com/v1/',
    );
    expect(locationOf(sent)).toBe('/page/');
  });
});

/**
 * An application may have its rules matched with case (`experimental.caseSensitiveRoutes`). The
 * adapter is handed the same patterns either way, and the router runs them without regard to case:
 * Next.js answers `/Docs/a` with the page there, where the deployment redirected it.
 */
describe('the rules of an application that has them matched with case', () => {
  const settings = { caseSensitiveRoutes: true } as const;
  const redirect: Written = { source: '/docs/:slug', destination: '/page', permanent: false };
  const header: Written = { source: '/docs/:slug*', headers: [{ key: 'x-docs', value: ':slug*' }] };
  const rewrite: Written = { source: '/docs/:slug', destination: '/dyn/:slug' };

  it('hold for a path in the case they are written in alone', async () => {
    const written = await routed({ redirects: [redirect] }, { path: '/docs/a' }, settings);
    const otherwise = await routed({ redirects: [redirect] }, { path: '/Docs/a' }, settings);
    const without = await routed({ redirects: [redirect] }, { path: '/Docs/a' });

    expect(locationOf(written)).toBe('/page');
    expect(locationOf(otherwise)).toBeUndefined();
    expect(locationOf(without)).toBe('/page');
  });

  it('name what they match still', async () => {
    const written = await routed({ headers: [header] }, { path: '/docs/a/B' }, settings);
    const otherwise = await routed({ headers: [header] }, { path: '/DOCS/a/B' }, settings);

    expect(written.resolvedHeaders?.get('x-docs')).toBe('a/B');
    expect(otherwise.resolvedHeaders?.has('x-docs')).toBe(false);
  });

  /** Next.js compiles the rewrites ahead of the filesystem without the setting. */
  it('are all but the rewrites ahead of the filesystem', async () => {
    const result = await routed({ rewrites: [rewrite] }, { path: '/Docs/7' }, settings);

    expect(result.resolvedPathname).toBe('/dyn/[id]');

    const tables = {
      beforeMiddleware: [handed('redirects', redirect)],
      beforeFiles: [handed('rewrites', rewrite)],
      afterFiles: [handed('rewrites', rewrite)],
      fallback: [handed('rewrites', rewrite)],
      onMatch: [handed('headers', header)],
    } as unknown as Parameters<typeof rulesWithCase>[0];
    const cased = rulesWithCase(tables, { experimental: settings });
    const matches = (table: keyof typeof tables, path: string): boolean =>
      // The rules written in this test, as a reader compiles them.
      // eslint-disable-next-line security/detect-non-literal-regexp
      cased[table].some(({ sourceRegex }) => new RegExp(sourceRegex, 'iu').test(path));

    expect(cased.beforeFiles).toStrictEqual(tables.beforeFiles);

    for (const table of ['beforeMiddleware', 'afterFiles', 'fallback', 'onMatch'] as const) {
      expect(matches(table, '/docs/7')).toBe(true);
      expect(matches(table, '/Docs/7')).toBe(false);
    }

    expect(rulesWithCase(tables, {})).toBe(tables);
  });
});

describe('how the Functions of a build read a path', () => {
  it('is said of a build that has some, and never of an export', () => {
    expect(routesAsWritten(false)).toStrictEqual({ routesAsWritten: 1 });
    expect(routesAsWritten(true)).toStrictEqual({});
  });
});
