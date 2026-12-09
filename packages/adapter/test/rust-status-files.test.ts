import type { Entrypoint, StaticFile } from '@stayingupwind/core/bundle';
import { describe, expect, it } from 'vitest';

import { rustStatusFilesOf } from '../src/rust-routes/status-files.ts';

function entry(pathname: string): Entrypoint {
  return { id: pathname, pathname, kind: 'app-route', sourceLanguage: 'rust' };
}

function html(pathname: string): StaticFile {
  return {
    pathname,
    blob: { sha256: 'a'.repeat(64), byteLength: 123, contentType: 'text/html' },
    immutable: false,
  };
}

describe('rust routes at built-in status URLs', () => {
  it('reserves the URL for the handler and keeps the fallback body privately', () => {
    const fallback = html('/site/404');
    const asset = html('/site/public.html');

    expect(
      rustStatusFilesOf([entry('/site/404'), entry('/site/500')], [fallback, asset], '/site'),
    ).toStrictEqual({
      staticFiles: [asset],
      rustStatusFiles: { '/site/404': fallback, '/site/500': null },
      fallbackFiles: [fallback],
    });
  });

  it('preserves an ordinary build and its existing status files', () => {
    const files = [html('/site/404')];

    expect(rustStatusFilesOf([entry('/site/api/404')], files, '/site')).toStrictEqual({
      staticFiles: files,
      fallbackFiles: [],
    });
  });
});
