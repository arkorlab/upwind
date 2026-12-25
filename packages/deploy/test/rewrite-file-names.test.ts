import type { StaticFile } from '@stayingupwind/core/bundle';
import { staticFileKey } from '@stayingupwind/core/manifest';
import { describe, expect, it } from 'vitest';

import { fixtureBundle } from '../../core/test/fixtures/bundle.ts';
import { staticFilesOf } from '../src/static-files.ts';

/** Too large to travel with the Function, so the edge answers a rewrite to it. */
const LARGE = 100_000_000;

function largeFile(file: StaticFile): StaticFile {
  const blob = { ...file.blob, byteLength: LARGE };
  return { ...file, pathname: '/icon%402x.png', blob };
}

describe('the files of a manifest, asked for by a name written unescaped', () => {
  it('finds a file of public/, and no rewrite’s source, which its rule alone matches', () => {
    const bundle = fixtureBundle();
    bundle.staticFiles = bundle.staticFiles.slice(0, 1).map((file) => largeFile(file));
    bundle.routing.beforeMiddleware = [];
    bundle.routing.beforeFiles = [
      {
        source: '/download%40latest',
        sourceRegex: '^/download%40latest$',
        destination: '/icon@2x.png',
      },
    ];
    const manifest = { staticFiles: staticFilesOf(bundle, undefined) };

    expect(staticFileKey(manifest, '/icon@2x.png')).toBe('/icon%402x.png');
    expect(staticFileKey(manifest, '/download%40latest')).toBe('/download%40latest');
    expect(staticFileKey(manifest, '/download@latest')).toBeUndefined();
  });

  /** The name a rewrite is asked by says nothing of the file, and a page alone takes a nonce. */
  it('says of a rewrite’s file whether it is a page of the build or HTML of public/', () => {
    const bundle = fixtureBundle();
    const [file] = bundle.staticFiles;
    // Too large for the Function to carry, which leaves the edge to answer the rewrites to them.
    const blob = { ...file!.blob, contentType: 'text/html', byteLength: LARGE };
    bundle.staticFiles = [
      { ...file!, pathname: '/about', blob },
      { ...file!, pathname: '/landing.html', blob },
    ];
    bundle.routing.beforeMiddleware = [];
    bundle.routing.beforeFiles = [
      { source: '/who', sourceRegex: '^/who$', destination: '/about' },
      { source: '/welcome', sourceRegex: '^/welcome$', destination: '/landing.html' },
    ];
    const held = staticFilesOf(bundle, undefined);

    expect(held['/who']).toMatchObject({ status: 200, page: true });
    expect(held['/welcome']).toMatchObject({ status: 200 });
    expect(['/welcome', '/about', '/landing.html'].map((name) => held[name]?.page)).toStrictEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});
