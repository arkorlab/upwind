import type { StaticFile } from '@stayingupwind/core/bundle';
import { staticFileKey } from '@stayingupwind/core/manifest';
import { describe, expect, it } from 'vitest';

import { fixtureBundle } from '../../core/test/fixtures/bundle.ts';
import { staticFilesWithoutHeadersOf } from '../src/static-files.ts';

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
    const manifest = { staticFiles: staticFilesWithoutHeadersOf(bundle, undefined) };

    expect(staticFileKey(manifest, '/icon@2x.png')).toBe('/icon%402x.png');
    expect(staticFileKey(manifest, '/download%40latest')).toBe('/download%40latest');
    expect(staticFileKey(manifest, '/download@latest')).toBeUndefined();
  });
});
