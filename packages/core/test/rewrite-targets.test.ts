import { describe, expect, it } from 'vitest';

import { rewriteTargetFiles } from '../src/bundle/rewrite-targets.ts';
import type { Route } from '../src/bundle/schema.ts';

/** Which files of `_next/static` a build's rewrites may land a request on. */
describe('rewriteTargetFiles', () => {
  const built = [
    { pathname: '/_next/static/chunks/a.js' },
    { pathname: '/_next/static/media/logo.png' },
    { pathname: '/_next/static/BUILD/_buildManifest.js' },
    { pathname: '/favicon.ico' },
  ];

  /** Rewrites as `next build` hands them over: the source as written, the destination converted. */
  function listed(afterFiles: readonly Omit<Route, 'sourceRegex'>[]): string[] {
    const routing = {
      beforeFiles: [],
      afterFiles: afterFiles.map((rewrite) => ({ sourceRegex: '^/x$', ...rewrite })),
      fallback: [],
    };
    return rewriteTargetFiles(built, routing, '').map((file) => file.pathname);
  }

  it('lists what a catch-all mounting the application elsewhere can land on', () => {
    expect(listed([{ source: '/docs/:path*', destination: '/$1' }])).toStrictEqual([
      '/_next/static/chunks/a.js',
      '/_next/static/media/logo.png',
      '/_next/static/BUILD/_buildManifest.js',
    ]);
    expect(listed([{ source: '/assets/:path*', destination: '/_next/$1' }])).toHaveLength(3);
  });

  it('lists only what a destination can produce', () => {
    expect(listed([{ source: '/img/:file', destination: '/_next/static/media/$1' }])).toStrictEqual(
      ['/_next/static/media/logo.png'],
    );
    // One segment at a time, where every file of the build is three deep or more.
    expect(listed([{ source: '/:slug', destination: '/$1' }])).toStrictEqual([]);
    expect(listed([{ source: '/:locale/old', destination: '/$1/new' }])).toStrictEqual([]);
  });

  it('lists none for a redirect, another origin, or a build with no such rewrite', () => {
    expect(listed([{ source: '/docs/:path*', destination: '/$1', status: 308 }])).toStrictEqual([]);
    expect(
      listed([{ source: '/docs/:path*', destination: 'https://example.com/$1' }]),
    ).toStrictEqual([]);
    expect(listed([])).toStrictEqual([]);
  });
});
