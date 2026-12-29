import { describe, expect, it } from 'vitest';

import { queryOf, routed, sentByNext, tablesOf, type Written } from './next-rules.ts';

/**
 * What a build says of the parameters `next build` adds to the query of a rewrite: which of them a
 * request may repeat or leave out. Next.js's own server hands a page the values of the one as a list,
 * and says nothing of the other (`prepareDestination`), where the text of the build is `path=$1`.
 */

/** What the build says of the one rewrite of an application. */
async function addedBy(rule: Written) {
  const { beforeFiles } = await tablesOf({ rewrites: [rule] });
  return { destination: beforeFiles[0]?.destination, added: beforeFiles[0]?.added };
}

describe('a parameter a rewrite adds to its query', () => {
  it.each<{ source: string; destination: string; to: string; added: Record<string, string> }>([
    { source: '/a/:path*', destination: '/page', to: '/page?path=$1', added: { path: '/' } },
    { source: '/a/:path+', destination: '/page', to: '/page?path=$1', added: { path: '/' } },
    { source: '/a/:path?', destination: '/page', to: '/page?path=$1', added: { path: '' } },
    {
      source: '/a/:id/:path*',
      destination: '/page?by=rule',
      to: '/page?by=rule&id=$1&path=$2',
      added: { path: '/' },
    },
    {
      source: '/a{-:part([a-z])}*',
      destination: '/page',
      to: '/page?part=$1',
      added: { part: '-' },
    },
    {
      source: '/a/(.*)/:path*',
      destination: '/page',
      to: '/page?path=$2',
      added: { path: '/' },
    },
    // Read under another name as well, it is added by its own.
    {
      source: '/a/:path*',
      destination: '/page?from=:path*',
      to: '/page?from=$1&path=$1',
      added: { path: '/' },
    },
    {
      source: '/a/:path*',
      destination: '/page?by=rule#part',
      to: '/page?by=rule&path=$1#part',
      added: { path: '/' },
    },
    // Counted behind the locale Next.js puts in front of a rule of an application with `i18n`.
    {
      source: '/:nextInternalLocale(en|ja)/a/:path*',
      destination: '/:nextInternalLocale/page',
      to: '/$1/page?path=$2',
      added: { path: '/' },
    },
    {
      source: '/a/:path*',
      destination: 'https://api.example/page',
      to: 'https://api.example/page?path=$1',
      added: { path: '/' },
    },
  ])(
    'is named with what stands between two of its values: $source to $destination',
    async (row) => {
      const { source, destination, to, added } = row;

      await expect(addedBy({ source, destination })).resolves.toStrictEqual({
        destination: to,
        added,
      });
    },
  );

  it.each<{ why: string; source: string; destination: string }>([
    { why: 'is always there, and once', source: '/a/:id', destination: '/page' },
    { why: 'the rule itself gives a value', source: '/a/:path*', destination: '/page?path=:path*' },
    { why: 'the rule gives another value', source: '/a/:path*', destination: '/page?path=own' },
    { why: 'the path takes', source: '/a/:path*', destination: '/page/:path*' },
    { why: 'goes with another the path takes', source: '/a/:id/:p*', destination: '/page/:id' },
  ])('is not named where it is one that $why', async ({ source, destination }) => {
    const { added } = await addedBy({ source, destination });

    expect(added).toBeUndefined();
  });

  it('is not named for a redirect, whose query is given none', async () => {
    const redirects: Written[] = [{ source: '/a/:path*', destination: '/page', permanent: false }];
    const { beforeMiddleware } = await tablesOf({ redirects });

    expect(beforeMiddleware[0]).not.toHaveProperty('added');
  });
});

/**
 * The conversion adds what a condition on the query found there under the key's own name, and the
 * router reads the first value of a key given twice: a page asked for `?tag=a&tag=b` was told of `a`.
 */
describe('what a condition of a rewrite finds in the query', () => {
  const has = [{ type: 'query' as const, key: 'tag' }];

  it('is left as the request has it, and nothing added', async () => {
    await expect(
      addedBy({ source: '/a', destination: '/page?by=rule', has }),
    ).resolves.toStrictEqual({
      destination: '/page?by=rule',
      added: undefined,
    });
    await expect(addedBy({ source: '/a', destination: '/page', has })).resolves.toStrictEqual({
      destination: '/page',
      added: undefined,
    });
  });

  it('is added still under a name of the rule’s own, or of a value it asks for', async () => {
    const named = { source: '/a', destination: '/page?of=:tag', has };
    const chosen = {
      source: '/a',
      destination: '/page',
      has: [{ type: 'query' as const, key: 'tag', value: '(?<chosen>.+)' }],
    };

    await expect(addedBy(named)).resolves.toStrictEqual({
      destination: '/page?of=$tag',
      added: undefined,
    });
    await expect(addedBy(chosen)).resolves.toStrictEqual({
      destination: '/page?chosen=$chosen',
      added: undefined,
    });
  });

  it('reaches a page as Next.js hands it over', async () => {
    const rule: Written = { source: '/a', destination: '/page?by=rule', has };
    const asked = { path: '/a?tag=one' };
    const { resolvedQuery } = await routed({ rewrites: [rule] }, asked);

    expect(queryOf(resolvedQuery)).toStrictEqual({ tag: 'one', by: 'rule' });
    expect(queryOf(resolvedQuery)).toStrictEqual(queryOf(sentByNext(rule, asked, false).query));
  });
});
