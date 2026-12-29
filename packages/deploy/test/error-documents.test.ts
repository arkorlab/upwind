import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { describe, expect, it } from 'vitest';

import { type FixtureBundleOptions, fixtureBundle } from '../../core/test/fixtures/bundle.ts';
import { staticFilesOf } from '../src/static-files.ts';

/** The fixture's build with a document of the build at each of `pathnames`, served as a file. */
function build(pathnames: readonly string[], options?: FixtureBundleOptions): DeploymentBundle {
  const blob = {
    sha256: 'e'.repeat(64),
    byteLength: 1,
    contentType: 'text/html; charset=utf-8',
  };
  const documents = pathnames.map((pathname) => ({ pathname, blob, immutable: false }));
  return { ...fixtureBundle(options), staticFiles: documents };
}

/** The status each file is answered with, by its name. */
function statuses(bundle: DeploymentBundle): Record<string, number | undefined> {
  const files = Object.entries(staticFilesOf(bundle, undefined));
  return Object.fromEntries(files.map(([pathname, file]) => [pathname, file.status]));
}

/**
 * `next build` writes an error page with no props as a file, which the edge answers with the status
 * the page stands for: `next start` answers a request for `/404` with a 404.
 */
describe('the status an error document is published with', () => {
  it('is the one its name says, and a 200 is left unsaid', () => {
    expect(statuses(build(['/404', '/500', '/about/404']))).toStrictEqual({
      '/404': 404,
      '/500': 500,
      '/about/404': undefined,
    });
  });

  /** `next build` writes one for every locale the application has, and none under the bare name. */
  it('is read behind a locale of the application, and behind its base path', () => {
    const localized = build(['/en/404', '/fr/500', '/de/404'], { i18n: true });
    const under = build(['/docs/fr/404'], { i18n: true, basePath: '/docs' });

    expect(statuses(localized)).toStrictEqual({
      '/en/404': 404,
      '/fr/500': 500,
      '/de/404': undefined,
    });
    expect(statuses(under)).toStrictEqual({ '/docs/fr/404': 404 });
  });
});
