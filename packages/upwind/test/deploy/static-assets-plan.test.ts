import type { DeploymentBundle, Prerender, Route } from '@stayingupwind/core/bundle';
import { describe, expect, it } from 'vitest';

import { serverReferences, staticAssetsPlan } from '../../src/deploy/static-assets-plan.ts';
import { deployableFunction, functionOf, moduleOf, projectDir } from './bundle.ts';
import { blobOf, bundleDirOf, pageOutputs, SLASH_REDIRECT, staticBundle } from './static-site.ts';

const NO_ACTIONS = [{ node: {}, edge: {} }];
const BYPASS_TOKEN = 'b'.repeat(32);
const BLOG = '/blog/[slug]';
const STATE = blobOf(projectDir(), 'state', 'text/plain');

/** A site of `/about`, with whatever the test changes. */
function siteWith(extra: Partial<DeploymentBundle> = {}): DeploymentBundle {
  return staticBundle(projectDir(), extra);
}

/** The rule Next.js keeps for a route whose parameters the build closed: for Draft Mode alone. */
const DRAFT_MODE_RULE: Route = {
  source: BLOG,
  sourceRegex: '^/blog/([^/]+?)$',
  destination: BLOG,
  has: [{ type: 'cookie', key: '__prerender_bypass', value: BYPASS_TOKEN }],
};

/** What keeps a build from being a static site, where it has no Server Action. */
function problemsOf(bundle: DeploymentBundle): readonly string[] {
  return staticAssetsPlan(bundle, NO_ACTIONS);
}

/** A rule of `next.config`, for one path. */
function ruleFor(source: string, extra: Partial<Route>): Route {
  return { source, sourceRegex: `^${source}$`, ...extra };
}

/** The site with a dynamic route of one finished page, and the rules of the classes it has. */
function withBlog(dynamicRoutes: readonly Route[]): DeploymentBundle {
  const site = siteWith();
  return {
    ...site,
    bypassToken: BYPASS_TOKEN,
    entrypoints: [...site.entrypoints, { id: 'blog', kind: 'app-page', pathname: BLOG }],
    prerenders: [
      ...site.prerenders,
      ...pageOutputs(projectDir(), '/blog/hello', { route: BLOG, group: 7 }),
    ],
    routing: { ...site.routing, dynamicRoutes: [...dynamicRoutes] },
  };
}

/** The site, with its page's document changed. */
function changed(change: Partial<Prerender>): DeploymentBundle {
  const bundle = siteWith();
  const [document, ...rest] = bundle.prerenders;
  if (document === undefined) {
    throw new Error('the bundle has no page to change');
  }
  return { ...bundle, prerenders: [{ ...document, ...change }, ...rest] };
}

describe('what a static site can be made of', () => {
  it('is an application of finished pages', () => {
    expect(problemsOf(siteWith())).toStrictEqual([]);
  });

  it('is judged with the trailing slash redirect every build has, which the site makes', () => {
    const site = siteWith();
    const routing = { ...site.routing, beforeMiddleware: [SLASH_REDIRECT] };

    expect(problemsOf({ ...site, routing })).toStrictEqual([]);
  });

  it('is nothing with a page the router has no payload of', () => {
    const site = siteWith();
    const bundle = {
      ...site,
      prerenders: site.prerenders.filter((output) => !output.pathname.endsWith('.rsc')),
    };

    expect(problemsOf(bundle)).toContain(
      'no complete static page and client payload found for /about',
    );
  });

  it.each<[string, Partial<Prerender>]>([
    ['has a postponed part', { postponed: STATE }],
    ['is a shell', { response: 'initial' }],
    ['varies by a query', { allowQuery: ['page'] }],
  ])('is nothing with a page that %s', (_what, change) => {
    expect(problemsOf(changed(change))).toContain(
      'no complete static page and client payload found for /about',
    );
  });

  it('is nothing with a page that is rendered again', () => {
    expect(problemsOf(changed({ initialRevalidate: 60 }))).toContain(
      'ISR requires a runtime for /about',
    );
  });

  it('is nothing without the page a miss is answered with', () => {
    expect(problemsOf(siteWith({ staticFiles: [] }))).toStrictEqual([
      expect.stringContaining('the build has no finished not-found page'),
    ]);
  });

  it('is not what `output: export` writes, which has no routes to serve', () => {
    expect(problemsOf(siteWith({ entrypoints: [], prerenders: [] }))).toStrictEqual([
      expect.stringContaining("output: 'export'"),
    ]);
  });

  it.each([
    ['basePath', { basePath: '/docs' }],
    ['trailingSlash', { trailingSlash: true }],
    ['skipTrailingSlashRedirect', { skipTrailingSlashRedirect: true }],
    ['assetPrefix', { assetPrefix: '/files' }],
    // One that is a URL with no path of its own, of which the build serves nothing.
    ['assetPrefix', { assetOrigin: 'https://files.example' }],
  ])('is nothing under another %s', (name, config) => {
    const site = siteWith();
    const bundle = { ...site, config: { ...site.config, ...config } };

    expect(problemsOf(bundle)).toStrictEqual([
      `Static Assets supports the default URL settings only, and next.config sets ${name}`,
    ]);
  });
});

describe('a dynamic route', () => {
  it('accepts the anchored Draft Mode cookie pattern from the adapter', () => {
    const rule: Route = {
      ...DRAFT_MODE_RULE,
      has: [{ type: 'cookie', key: '__prerender_bypass', value: `^${BYPASS_TOKEN}$` }],
    };

    expect(problemsOf(withBlog([rule]))).toStrictEqual([]);
  });

  it('is served where the build closed it to every other parameter', () => {
    expect(problemsOf(withBlog([DRAFT_MODE_RULE]))).toStrictEqual([]);
  });

  it('is refused where a parameter the build did not list is rendered when it is asked for', () => {
    const open = { source: BLOG, sourceRegex: '^/blog/([^/]+?)$', destination: BLOG };

    expect(problemsOf(withBlog([open]))).toStrictEqual([
      expect.stringContaining(`rendered on demand for parameters the build did not list: ${BLOG}`),
    ]);
  });

  /** The rules Next.js 16.5.3 writes for one with `cacheComponents`, its table not collapsed. */
  it('is refused by its name alone, once, where nothing could close it', () => {
    const sourceRegex = '^/blog/([^/]+?)';
    const site = withBlog([
      {
        source: BLOG,
        sourceRegex: `${sourceRegex}.segments/blog/__PAGE__.segment.rsc$`,
        destination: `${BLOG}.segments/blog/$d$slug$segment`,
      },
      { source: `${BLOG}.rsc`, sourceRegex: `${sourceRegex}(.rsc)$`, destination: `${BLOG}$2` },
      { source: BLOG, sourceRegex: `${sourceRegex}$`, destination: BLOG },
    ]);

    expect(
      problemsOf({ ...site, config: { ...site.config, cacheComponents: true } }),
    ).toStrictEqual([
      `rendered on demand for parameters the build did not list: ${BLOG}. cacheComponents closes no dynamic route, so each needs a runtime`,
    ]);
  });

  it('is refused where it is closed as a whole and open for some of its parameters', () => {
    const narrower = '/blog/team/[item]';
    const open = { source: narrower, sourceRegex: '^/blog/team/([^/]+?)$', destination: narrower };

    expect(problemsOf(withBlog([DRAFT_MODE_RULE, open]))).toStrictEqual([
      expect.stringContaining(
        `rendered on demand for parameters the build did not list: ${narrower}`,
      ),
    ]);
  });

  it('is refused where its rule only looks like the one Draft Mode has', () => {
    const rule = {
      ...DRAFT_MODE_RULE,
      has: [{ type: 'cookie' as const, key: '__prerender_bypass', value: 'another' }],
    };

    expect(problemsOf(withBlog([rule]))).toHaveLength(1);
  });
});

describe('what needs something to run it', () => {
  it.each([
    [
      'a route handler',
      'app-route',
      '/api/ping',
      'route handlers and generated metadata images are not supported: /api/ping. Keep a finished file in public/ instead',
    ],
    ['a Pages Router page', 'page', '/old', 'only App Router pages are supported: /old'],
    ['an API route', 'api-route', '/api/old', 'only App Router pages are supported: /api/old'],
  ] as const)('refuses %s by its name', (_what, kind, pathname, problem) => {
    const site = siteWith();
    const entrypoints = [...site.entrypoints, { id: pathname, kind, pathname }];

    expect(problemsOf({ ...site, entrypoints } as DeploymentBundle)).toContain(problem);
  });

  it('refuses the rules of next.config', () => {
    const site = siteWith();
    const routing = {
      ...site.routing,
      beforeMiddleware: [
        SLASH_REDIRECT,
        ruleFor('/old', { status: 307, headers: { Location: '/about' } }),
      ],
      afterFiles: [ruleFor('/alias', { destination: '/about' })],
      onMatch: [
        {
          sourceRegex: '/_next/static/(.+)$',
          headers: { 'cache-control': 'public, max-age=31536000, immutable' },
        },
        ruleFor('/about', { headers: { 'x-frame-options': 'DENY' } }),
      ],
    };

    expect(problemsOf({ ...site, routing })).toStrictEqual([
      expect.stringMatching(
        /^Static Assets applies no redirect, rewrite or header rule.*: \/old, \/alias, \/about$/u,
      ),
    ]);
  });

  it('refuses a Server Action, and not a function `use cache` made', () => {
    const action = { node: { [`40${'a'.repeat(40)}`]: {} }, edge: {} };
    const cached = { node: { [`80${'a'.repeat(40)}`]: {}, [`c0${'b'.repeat(40)}`]: {} }, edge: {} };

    expect(staticAssetsPlan(siteWith(), [action])).toStrictEqual([
      'Next.js Server Actions require a runtime',
    ]);
    expect(staticAssetsPlan(siteWith(), [cached])).toStrictEqual([]);
  });

  it.each([
    ['no manifest', []],
    ['one it cannot read', [{}]],
  ])('refuses a build whose Server Actions it cannot rule out: %s', (_what, references) => {
    expect(staticAssetsPlan(siteWith(), references)).toStrictEqual([
      'cannot verify the absence of Next.js Server Actions',
    ]);
  });
});

describe('the manifest of what a client may call', () => {
  it('is read from the build’s Functions, wherever the build put it', async () => {
    const dir = projectDir();
    const manifest = JSON.stringify({ node: {}, edge: {} });
    const app = functionOf([
      ...deployableFunction(dir).modules,
      moduleOf(dir, 'build/out/server/server-reference-manifest.json', 'json', manifest),
    ]);
    const bundle = { ...staticBundle(dir), functions: { app } };

    await expect(serverReferences(bundle, bundleDirOf(dir))).resolves.toStrictEqual([
      { node: {}, edge: {} },
    ]);
  });
});
