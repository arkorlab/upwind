import { describe, expect, it } from 'vitest';

import { type DeploymentBundle, onDemandEntrypoints } from '../src/bundle/index.ts';

type Built = Parameters<typeof onDemandEntrypoints>[0];

const BLOB = { sha256: 'a'.repeat(64), byteLength: 1, contentType: 'text/html' };

/** A build of the routes named, each a page of the App Router's but where it says otherwise. */
function built(
  entrypoints: readonly (string | DeploymentBundle['entrypoints'][number])[],
  written: { readonly prerendered?: readonly string[]; readonly files?: readonly string[] } = {},
  basePath = '',
): Built {
  return {
    config: { basePath } as Built['config'],
    entrypoints: entrypoints.map((entry) =>
      typeof entry === 'string' ? { id: entry, kind: 'app-page', pathname: entry } : entry,
    ),
    prerenders: (written.prerendered ?? []).map(
      (route) => ({ route }) as Built['prerenders'][number],
    ),
    staticFiles: (written.files ?? []).map((pathname) => {
      return {
        pathname,
        blob: BLOB,
        immutable: false,
      };
    }),
  };
}

function pathnamesOf(bundle: Built): string[] {
  return onDemandEntrypoints(bundle).map(({ pathname }) => pathname);
}

describe('the routes a request runs the code of', () => {
  it('leaves out each the build wrote an answer for', () => {
    const bundle = built(['/', '/cart', '/blog/[slug]', '/photo/[id]', '/about'], {
      // A member of `/blog/[slug]`, whose prerender names its route.
      prerendered: ['/', '/blog/[slug]'],
      files: ['/about'],
    });

    expect(pathnamesOf(bundle)).toStrictEqual(['/cart', '/photo/[id]']);
  });

  it('leaves out what nobody asks for by its name, under a base path too', () => {
    for (const basePath of ['', '/docs']) {
      const routes = [
        '/_not-found',
        '/_error',
        '/ssr',
        '/_next/data/build/ssr.json',
        '/(.)photo/[id]',
        '/feed/(..)photo/[id]',
        '/feed/(..)(..)photo/[id]',
        '/feed/(...)photo/[id]',
      ];
      const bundle = built(
        routes.map((route) => `${basePath}${route}`),
        {},
        basePath,
      );

      expect(pathnamesOf(bundle)).toStrictEqual([`${basePath}/ssr`]);
    }
  });
});
