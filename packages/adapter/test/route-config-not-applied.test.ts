import { AdapterOutputType } from 'next/dist/shared/lib/constants.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BuildContext } from '../src/collect.ts';
import type { RouteOutput } from '../src/go-route-output.ts';
import { warnOfRouteConfigNotApplied } from '../src/route-config-not-applied.ts';

/** What a build says of the route segment config that neither target applies. */

type Outputs = BuildContext['outputs'];
type Config = RouteOutput['config'];

function outputs(partial: Partial<Outputs>): Outputs {
  return {
    pages: [],
    appPages: [],
    pagesApi: [],
    appRoutes: [],
    prerenders: [],
    staticFiles: [],
    ...partial,
  };
}

function route<T extends RouteOutput['type']>(
  type: T,
  pathname: string,
  sourcePage: string,
  config: Config,
) {
  return {
    type,
    id: pathname,
    pathname,
    sourcePage,
    filePath: `/project/.next/server/${sourcePage}.js`,
    runtime: 'nodejs' as const,
    assets: {},
    assetsHashes: {},
    config,
  };
}

/** An App Router page as Next.js hands it over: the output of its RSC payload, and then its own. */
function appPages(pathname: string, config: Config): Outputs['appPages'] {
  const twin = `${pathname === '/' ? '/index' : pathname}.rsc`;
  const sourcePage = `${pathname === '/' ? '' : pathname}/page`;
  return [twin, pathname].map((name) =>
    route(AdapterOutputType.APP_PAGE, name, sourcePage, config),
  );
}

function appRoute(pathname: string, config: Config): Outputs['appRoutes'][number] {
  return route(AdapterOutputType.APP_ROUTE, pathname, `${pathname}/route`, config);
}

/** Next.js compiles every Go route into one executable, which is the file of each of them. */
const GO = { runtime: 'go', filePath: '/project/.next/server/go/main' } as const;

describe('warnOfRouteConfigNotApplied', () => {
  const said = vi.fn<(line: string) => void>();

  beforeEach(() => {
    said.mockClear();
    vi.spyOn(console, 'warn').mockImplementation(said);
  });

  afterEach(() => vi.restoreAllMocks());

  it('says nothing of a build that sets neither', () => {
    const build = outputs({
      appPages: appPages('/', {}),
      appRoutes: [appRoute('/api/near', { preferredRegion: 'auto' })],
      pagesApi: [
        route(AdapterOutputType.PAGES_API, '/api/all', 'api/all', { preferredRegion: ['global'] }),
      ],
    });

    warnOfRouteConfigNotApplied(build, 'cloudflare');
    warnOfRouteConfigNotApplied(build, 'node');

    expect(said).not.toHaveBeenCalled();
  });

  it('names each route once, under the URL it answers', () => {
    const config = { maxDuration: 60 };
    const localized = ['/about', '/_next/data/build-1/about.json', '/en/about', '/fr/about'];
    const build = outputs({
      appPages: [...appPages('/', config), ...appPages('/blog/[slug]', config)],
      appRoutes: [
        { ...appRoute('/api/one', config), ...GO },
        { ...appRoute('/api/two', config), ...GO },
      ],
      pages: localized.map((pathname) => route(AdapterOutputType.PAGES, pathname, 'about', config)),
    });

    warnOfRouteConfigNotApplied(build, 'cloudflare');

    expect(said.mock.calls).toStrictEqual([
      [expect.stringMatching(/ Set for \/, \/blog\/\[slug\], \/api\/one, \/api\/two, \/about\.$/u)],
    ]);
  });

  it('names a few of many, in one line', () => {
    const many = Array.from({ length: 40 }, (_, index) =>
      appPages(`/page-${String(index + 1)}`, { maxDuration: 30 }),
    );

    warnOfRouteConfigNotApplied(outputs({ appPages: many.flat() }), 'node');

    expect(said.mock.calls).toStrictEqual([
      [
        expect.stringMatching(
          / Set for \/page-1, \/page-2, \/page-3, \/page-4, \/page-5 and 35 more\.$/u,
        ),
      ],
    ]);
  });

  it('says what stands in the place of each on the target', () => {
    const build = outputs({
      appRoutes: [
        appRoute('/api/long', { maxDuration: 300 }),
        appRoute('/api/near', { preferredRegion: ['iad1', 'global'] }),
      ],
    });

    warnOfRouteConfigNotApplied(build, 'cloudflare');
    warnOfRouteConfigNotApplied(build, 'node');

    expect(said.mock.calls).toStrictEqual([
      [
        '@stayingupwind/adapter: `maxDuration` is not applied: on Cloudflare a request may last as long as its client waits, and its CPU time is what is limited. Set for /api/long.',
      ],
      [
        '@stayingupwind/adapter: `preferredRegion` is not applied: on Cloudflare a Function runs near each visitor. Set for /api/near.',
      ],
      [
        '@stayingupwind/adapter: `maxDuration` is not applied: the server lets a request last as long as it takes, as `next start` does. Set for /api/long.',
      ],
      [
        '@stayingupwind/adapter: `preferredRegion` is not applied: the server runs where you start it. Set for /api/near.',
      ],
    ]);
  });
});
