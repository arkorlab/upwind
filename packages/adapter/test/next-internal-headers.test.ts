import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { NEXT_INTERNAL_REQUEST_HEADERS } from '@stayingupwind/core/request';
import { describe, expect, it } from 'vitest';

/**
 * Every `x-next-` header a supported Next.js names in its published code is one the platform takes off a
 * client's request (`NEXT_INTERNAL_REQUEST_HEADERS`, or `x-next-internal-` by prefix): what a release
 * adds there must be added to that list, or a client could send it as the server's own.
 */

const require = createRequire(import.meta.url);
const RELEASES = [
  'next',
  'next-16-4-3',
  'next-16-4-6',
  'next-16-5-0',
  'next-16-5-1',
  'next-16-5-2',
  'next-16-5-3',
];
const NAMED = /["'`](x-next-[a-z0-9-]+)["'`]/gu;
const INTERNAL_PREFIX = 'x-next-internal-';

/**
 * What of `dist` is Next.js's own code: everything but the ESM copy of the same modules and the
 * packages it vendors, save the server runtimes `next start` loads (`compiled/next-server`).
 */
function sources(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const file = path.join(directory, name);
    if (statSync(file).isDirectory()) {
      if (name === 'esm') return [];
      if (name === 'compiled') return sources(path.join(file, 'next-server'));
      return sources(file);
    }
    return name.endsWith('.js') ? [file] : [];
  });
}

function named(release: string): Set<string> {
  const root = path.dirname(require.resolve(`${release}/package.json`));
  const names = new Set<string>();
  const files = sources(path.join(root, 'dist'));
  for (const file of files) {
    const matches = readFileSync(file, 'utf8').matchAll(NAMED);
    for (const [, name = ''] of matches) names.add(name);
  }
  return names;
}

describe('the x-next- headers Next.js names', () => {
  it.each(RELEASES)('are all taken off a client’s request, in %s', (release) => {
    const loose = [...named(release)].filter(
      (name) => !name.startsWith(INTERNAL_PREFIX) && !NEXT_INTERNAL_REQUEST_HEADERS.includes(name),
    );

    expect(loose).toStrictEqual([]);
  });
});
