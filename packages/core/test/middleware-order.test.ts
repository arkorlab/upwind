import { describe, expect, it } from 'vitest';

import { localeRoutingOf } from '../src/bundle/ruled-paths.ts';
import type { DeploymentBundle, Route } from '../src/bundle/schema.ts';
import { dynamicRouting } from '../src/bundle/serving.ts';
import { isReserved, matchDynamicRoute } from '../src/manifest/dynamic.ts';
import { buildProjectManifest, parseProjectManifest } from '../src/manifest/manifest.ts';
import {
  judgesRedirectsAhead,
  manifestAfterMiddleware,
  redirectedAhead,
} from '../src/manifest/middleware-order.ts';
import type { ProjectManifest, RouteEntry } from '../src/manifest/schema.ts';
import { FIXTURE_GENERATED_AT, fixtureBundle, ITEM_SHELL } from './fixtures/bundle.ts';

/**
 * The redirects of `next.config` are asked of a request before the application's middleware runs for
 * it, on the request as the client sent it, and never of what the middleware made of it: Next.js
 * answers one ahead of the middleware (`resolve-routes.ts`). The manifest says of each rule that
 * claims a request where it is judged, and the edge reads it so.
 */

const HOST = 'https://app.example';
const NO_HEADERS = new Headers();
const ITEM: RouteEntry = {
  pathname: '/items/[id]',
  status: 200,
  shell: { ...ITEM_SHELL, encoding: 'identity' },
  headers: {},
  prerenderId: '/items/[id]',
};

/** Every path in English to its bare name, as an application whose middleware picks the language. */
const BARE_NAMES: Route = {
  source: '/en/:path*',
  sourceRegex: String.raw`^\/en(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))?(?:\/)?$`,
  headers: { Location: '/$1' },
  status: 307,
};
/** A visitor without a session, sent to sign in. */
const SIGNED_OUT: Route = {
  source: '/member',
  sourceRegex: String.raw`^\/member(?:\/)?$`,
  headers: { Location: '/login' },
  missing: [{ type: 'cookie', key: 'session' }],
  status: 307,
};
const AHEAD_OF_FILES: Route = {
  source: '/old/:id',
  sourceRegex: String.raw`^\/old(?:\/([^\/]+?))(?:\/)?$`,
  destination: '/items/$1',
};
const BEHIND_FILES: Route = {
  source: '/late',
  sourceRegex: String.raw`^\/late(?:\/)?$`,
  destination: '/static',
};

const PROXY: NonNullable<DeploymentBundle['middleware']> = {
  matchers: [{ sourceRegex: '^/.*$' }],
};

/** A build with a proxy, unless `middleware` says otherwise, whose Functions know the order. */
function bundleOf(extra: Partial<DeploymentBundle> = {}, i18n = false): DeploymentBundle {
  const bundle = fixtureBundle({
    i18n,
    redirects: [BARE_NAMES, SIGNED_OUT],
    beforeFiles: [AHEAD_OF_FILES],
  });
  return {
    ...bundle,
    routing: { ...bundle.routing, afterFiles: [BEHIND_FILES] },
    routesAsWritten: 1,
    middleware: PROXY,
    ...extra,
  };
}

function manifestOf(bundle: DeploymentBundle): ProjectManifest {
  const manifest = buildProjectManifest({
    projectId: 'p',
    runId: 'r',
    generatedAt: FIXTURE_GENERATED_AT,
    originHost: 'app.example',
    deployment: {
      dplId: bundle.deploymentId,
      assetSetHash: 'h',
      observedAt: FIXTURE_GENERATED_AT,
    },
    routes: [ITEM],
    app: { deploymentId: bundle.deploymentId, scriptName: 'app' },
    ...dynamicRouting(bundle, new Set([ITEM.pathname])),
    localeRouting: localeRoutingOf(bundle),
    routesAsWritten: bundle.routesAsWritten === 1,
  });
  return parseProjectManifest(JSON.stringify(manifest));
}

/** The patterns of the rules a manifest says are judged ahead of the middleware. */
function saidAhead(manifest: ProjectManifest): readonly string[] {
  return (manifest.reservedRoutes ?? [])
    .filter((rule) => rule.beforeMiddleware === true)
    .map((rule) => rule.sourceRegex);
}

function at(path: string): URL {
  return new URL(path, HOST);
}

const REDIRECTS = [BARE_NAMES.sourceRegex, SIGNED_OUT.sourceRegex];

describe('what a manifest says of the rules ahead of the middleware', () => {
  it.each([
    ['of one language', false],
    ['with i18n', true],
  ])('names the redirects of an application %s, and no rewrite', (_, i18n) => {
    const manifest = manifestOf(bundleOf({}, i18n));

    expect(saidAhead(manifest)).toStrictEqual(REDIRECTS);
    expect(manifest.reservedRoutes?.map((rule) => rule.sourceRegex)).toContain(
      AHEAD_OF_FILES.sourceRegex,
    );
    expect(judgesRedirectsAhead(manifest)).toBe(true);
  });

  /** Nothing is judged twice where nothing runs between the redirects and the files. */
  it('says it of none in an application without a middleware', () => {
    const manifest = manifestOf(bundleOf({ middleware: undefined }));

    expect(saidAhead(manifest)).toStrictEqual([]);
    expect(judgesRedirectsAhead(manifest)).toBe(false);
  });

  /** Its Functions ask the redirects of what the middleware left whatever the edge tells them. */
  it('says it of none in a build whose Functions do not know the order', () => {
    const manifest = manifestOf(bundleOf({ routesAsWritten: undefined }));

    expect(saidAhead(manifest)).toStrictEqual([]);
    expect(judgesRedirectsAhead(manifest)).toBe(false);
  });
});

describe('a request a redirect claims ahead of the middleware', () => {
  const manifest = manifestOf(bundleOf());

  it.each([
    ['/en/about', {}, true],
    ['/en', {}, true],
    ['/member', {}, true],
    ['/member', { cookie: 'session=1' }, false],
    ['/about', {}, false],
    // The rewrites are judged once the middleware ran, on what it left.
    ['/old/7', {}, false],
    ['/late', {}, false],
  ])('reads %s, sent with %o: %s', (path, headers, claimed) => {
    expect(redirectedAhead(manifest, at(path), new Headers(headers))).toBe(claimed);
  });

  it('is none in a manifest that does not say which rules those are', () => {
    const silent = manifestOf(bundleOf({ routesAsWritten: undefined }));

    expect(redirectedAhead(silent, at('/en/about'), NO_HEADERS)).toBe(false);
    expect(isReserved(silent, at('/en/about'), NO_HEADERS, true)).toBe(true);
  });

  /** Next.js puts the default locale in front of a path that names none before any rule is read. */
  it('is read behind the locale a path is asked in, in an application with i18n', () => {
    const localized: Route = {
      source: '/:nextInternalLocale(en|fr)/gone',
      sourceRegex: String.raw`^(?:\/(en|fr))\/gone(?:\/)?$`,
      headers: { Location: '/$1/about' },
      status: 307,
    };
    const bundle = fixtureBundle({ i18n: true, redirects: [localized] });
    const ruled = manifestOf({ ...bundle, routesAsWritten: 1, middleware: PROXY });

    expect(redirectedAhead(ruled, at('/gone'), NO_HEADERS)).toBe(true);
    expect(redirectedAhead(ruled, at('/fr/gone'), NO_HEADERS)).toBe(true);
    expect(redirectedAhead(ruled, at('/kept'), NO_HEADERS)).toBe(false);
  });
});

/** Next.js answers it ahead of every rule there is (`getLocaleRedirect`, `router-server.ts`). */
describe('a request sent to the locale its visitor prefers, ahead of the middleware', () => {
  const FRENCH = { 'accept-language': 'fr' };
  const bundle = fixtureBundle({ i18n: true, detectsLocale: true });
  const manifest = manifestOf({ ...bundle, routesAsWritten: 1, middleware: PROXY });

  it.each([
    ['/', FRENCH, true],
    ['/?q=1', { cookie: 'NEXT_LOCALE=fr' }, true],
    ['/', {}, false],
    ['/', { ...FRENCH, cookie: 'NEXT_LOCALE=en' }, false],
    ['/en', FRENCH, false],
    ['/about', FRENCH, false],
  ])('is one of %s, sent with %o: %s', (path, headers, claimed) => {
    expect(redirectedAhead(manifest, at(path), new Headers(headers))).toBe(claimed);
  });

  /** No rule stands for it, and the application may have none. */
  it('is judged ahead in an application with no redirect of its own', () => {
    expect(saidAhead(manifest)).toStrictEqual([]);
    expect(judgesRedirectsAhead(manifest)).toBe(true);
    // What the middleware rewrites to the root is not sent to another locale any more.
    expect(judgesRedirectsAhead(manifestAfterMiddleware(manifest))).toBe(true);
  });

  it('is none where the application detects no locale', () => {
    const fixed = manifestOf({
      ...fixtureBundle({ i18n: true }),
      routesAsWritten: 1,
      middleware: PROXY,
    });

    expect(redirectedAhead(fixed, at('/'), new Headers(FRENCH))).toBe(false);
    expect(judgesRedirectsAhead(fixed)).toBe(false);
  });
});

describe('the manifest a request is judged by once the middleware let it on', () => {
  const manifest = manifestOf(bundleOf());
  const after = manifestAfterMiddleware(manifest);

  it('holds the rewrites, and no redirect', () => {
    expect(isReserved(after, at('/en/about'), NO_HEADERS, true)).toBe(false);
    expect(isReserved(after, at('/member'), NO_HEADERS, true)).toBe(false);
    expect(isReserved(after, at('/old/7'), NO_HEADERS, true)).toBe(true);
    expect(isReserved(after, at('/late'), NO_HEADERS, false)).toBe(true);
    // The manifest itself still holds them all, for the request as the client sent it.
    expect(isReserved(manifest, at('/en/about'), NO_HEADERS, true)).toBe(true);
  });

  it('is one object for each manifest, and the manifest itself where it says nothing', () => {
    const silent = manifestOf(bundleOf({ middleware: undefined }));

    expect(manifestAfterMiddleware(manifest)).toBe(after);
    expect(manifestAfterMiddleware(silent)).toBe(silent);
  });

  /** `/items/[id]` under `/en`, which every visitor's own request for is redirected away from. */
  it('finds the class of a path only a middleware can lead to', () => {
    const ruled: ProjectManifest = {
      ...manifest,
      dynamicRoutes: [{ sourceRegex: '^/en/items/([^/]+?)(?:/)?$', route: ITEM.pathname }],
    };
    const asked = at('/en/items/7');
    const found = matchDynamicRoute(manifestAfterMiddleware(ruled), asked, NO_HEADERS);

    expect(matchDynamicRoute(ruled, asked, NO_HEADERS)).toBeUndefined();
    expect(found?.pathname).toBe(ITEM.pathname);
  });
});
