import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  isReviewedFrameworkPath,
  isReviewedFrameworkSource,
} from '../src/node-manifest-framework.ts';
import {
  protectedTemplateImport,
  reviewedNextSource,
} from '../src/node-manifest-template-release.ts';

const require = createRequire(import.meta.url);
/**
 * 16.4.3, whose route templates and imports 16.4.4 to 16.4.6 publish alike, and 16.5.0, whose 16.5.1
 * to 16.5.3 publish alike.
 */
const ROOTS = {
  '16.4.3': path.dirname(require.resolve('next-16-4-3/package.json')),
  '16.4.6': path.dirname(require.resolve('next-16-4-6/package.json')),
  '16.5.0': path.dirname(require.resolve('next-16-5-0/package.json')),
  '16.5.1': path.dirname(require.resolve('next-16-5-1/package.json')),
  '16.5.2': path.dirname(require.resolve('next-16-5-2/package.json')),
  '16.5.3': path.dirname(require.resolve('next-16-5-3/package.json')),
} as const;
const TEMPLATES = ['dist/build/templates/app-route.js', 'dist/build/templates/pages-api.js'];
const IMPORTS = ['dist/server/route-kind.js', 'dist/server/route-modules/pages/pages-handler.js'];
const SHARED: ReadonlyMap<string, string> = new Map([
  [
    'dist/server/request-meta.js',
    'd91bfe6253f61ada12eb73650589cee8e8cd3eb038c35e0550d242bb6c31803d',
  ],
]);

function sha256(root: string, relative: string): string {
  return createHash('sha256')
    .update(readFileSync(path.join(root, relative)))
    .digest('hex');
}

describe('route templates and their imports, by the release the package is', () => {
  it.each(Object.entries(ROOTS))('reviews %s’s own templates and imports', (_version, root) => {
    for (const relative of TEMPLATES)
      expect(reviewedNextSource(relative, root, undefined)).toBe(sha256(root, relative));
    for (const relative of IMPORTS)
      expect(protectedTemplateImport(relative, root, SHARED)).toBe(sha256(root, relative));
  });

  it.each([...TEMPLATES, ...IMPORTS, 'dist/server/load-manifest.external.js'])(
    'holds 16.4 and 16.5.0 to their own bytes of %s, never the other’s',
    (relative) => {
      const older = sha256(ROOTS['16.4.3'], relative);
      const newer = sha256(ROOTS['16.5.0'], relative);

      expect(sha256(ROOTS['16.4.6'], relative)).toBe(older);
      expect(sha256(ROOTS['16.5.1'], relative)).toBe(newer);
      expect(sha256(ROOTS['16.5.2'], relative)).toBe(newer);
      expect(sha256(ROOTS['16.5.3'], relative)).toBe(newer);
      expect(newer).not.toBe(older);
      expect(reviewedNextSource(relative, ROOTS['16.5.0'], undefined)).not.toBe(older);
      expect(reviewedNextSource(relative, ROOTS['16.4.3'], undefined)).not.toBe(newer);
    },
  );

  it('keeps a shared pin, and protects a release import under no supported release', () => {
    const pages = 'dist/build/templates/pages.js';

    expect(reviewedNextSource(pages, '/no/such/next', 'f'.repeat(64))).toBe('f'.repeat(64));
    expect(reviewedNextSource(TEMPLATES[0]!, '/no/such/next', undefined)).toBeUndefined();
    expect(protectedTemplateImport(IMPORTS[0]!, '/no/such/next', SHARED)).toBe('');
    expect(protectedTemplateImport('dist/server/request-meta.js', '/no/such/next', SHARED)).toBe(
      SHARED.get('dist/server/request-meta.js'),
    );
    expect(
      protectedTemplateImport('dist/server/other.js', ROOTS['16.5.0'], SHARED),
    ).toBeUndefined();
  });

  it('reviews each release’s route module sources as framework sources, and no other moved pin', () => {
    const modules = [
      'dist/server/route-modules/app-page/module.js',
      'dist/server/route-modules/app-route/module.js',
      'dist/server/route-modules/route-module.js',
    ];

    for (const root of Object.values(ROOTS))
      for (const relative of modules)
        expect(isReviewedFrameworkSource(relative, sha256(root, relative))).toBe(true);
    for (const relative of [...TEMPLATES, ...IMPORTS, 'dist/server/load-manifest.external.js']) {
      expect(isReviewedFrameworkPath(relative)).toBe(false);
      expect(isReviewedFrameworkSource(relative, sha256(ROOTS['16.5.0'], relative))).toBe(false);
    }
  });
});
