import { describe, expect, it } from 'vitest';

import type { DeploymentBundle, Route } from '../src/bundle/schema.ts';
import { headerRuleSetOf } from '../src/bundle/serving.ts';
import { headerRulesFor } from '../src/manifest/dynamic.ts';
import { type FixtureBundleOptions, fixtureBundle } from './fixtures/bundle.ts';

/**
 * What the header rules of `next.config` set on a request, for a build with `i18n`, as `next start`
 * sets them: its router matches a `public/` file and a page with the default locale put in front of
 * the path and a file under `_next/` as it is (`resolve-routes.js`), and a rule `next build` writes
 * itself with the default locale taken out again (`handleRoute`).
 *
 * The rules are written as Next.js 16.4.6 hands them to an adapter for `i18n` with `en` and `fr`
 * (`loadCustomRoutes`, then `buildRouteFromHeader` in `build-complete.js`): a source the locale is
 * put in front of unless the rule says `locale: false`, under the base path.
 */

const ANY_PATH = String.raw`(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))?(?:\/)?$`;
/** The locale group `next build` puts in front of a source (`:nextInternalLocale(en|fr)`). */
const LOCALE = String.raw`(?:\/(en|fr))`;
const PUBLIC_FILE = '/hello.txt';
const CHUNK = '/_next/static/chunks/main-abc123.js';
const IMMUTABLE = 'public,max-age=31536000,immutable';

/** A source path written as path-to-regexp escapes it, as `next build` compiles a literal. */
function escaped(path: string): string {
  return path.replaceAll('/', String.raw`\/`);
}

/** `{ source: '/:path*', headers }`: the locale in front of it, under the base path. */
function everyLocalizedPath(headers: Record<string, string>, basePath = ''): Route {
  return {
    source: `${basePath}/:nextInternalLocale(en|fr)/:path*`,
    sourceRegex: `^${escaped(basePath)}${LOCALE}${ANY_PATH}`,
    headers,
  };
}

/** `{ source, locale: false, headers }`: the path as written, under the base path. */
function unlocalized(source: string, headers: Record<string, string>, basePath = ''): Route {
  const literal = basePath + source.replace(/\/:path\*$/u, '');
  return {
    source: basePath + source,
    sourceRegex: `^${escaped(literal)}${ANY_PATH}`,
    headers,
  };
}

/** What a request for each of the paths is given, asked as `host` with `headers`. */
function setIn(
  bundle: DeploymentBundle,
  paths: readonly string[],
  { host = 'site.example', headers = {} }: { host?: string; headers?: HeadersInit } = {},
): Record<string, string>[] {
  const rules = headerRuleSetOf(bundle);
  return paths.map(
    (path) => headerRulesFor(rules, new URL(path, `https://${host}`), new Headers(headers)).headers,
  );
}

function setOn(
  options: FixtureBundleOptions,
  ...paths: readonly string[]
): Record<string, string>[] {
  return setIn(fixtureBundle(options), paths);
}

describe('the headers a request to an application with i18n is given', () => {
  it('gives a public file the rules that match it behind the default locale', () => {
    const headerRules = [
      everyLocalizedPath({ 'X-Content-Type-Options': 'nosniff' }),
      unlocalized('/en/:path*', { 'Content-Language': 'en' }),
      unlocalized('/fr/:path*', { 'Content-Language': 'fr' }),
      // A locale the rule captured, which Next.js fills from the path it matched.
      everyLocalizedPath({ 'X-Locale': '$1' }),
    ];

    expect(setOn({ i18n: true, headerRules }, PUBLIC_FILE)).toStrictEqual([
      { 'x-content-type-options': 'nosniff', 'content-language': 'en', 'x-locale': 'en' },
    ]);
  });

  /**
   * Next.js puts no locale in front of a path under `_next/`, so a rule the locale is put in front
   * of never matches one of its files; one written with `locale: false` does — and the year-long
   * lifetime `next build` gives the files it names by hash, a rule of its own that runs on a match.
   */
  it('gives a file under _next the rules that match it as it is', () => {
    const headerRules = [
      everyLocalizedPath({ 'X-Content-Type-Options': 'nosniff' }),
      unlocalized('/_next/static/:path*', { 'Cross-Origin-Resource-Policy': 'same-origin' }),
    ];

    expect(setOn({ i18n: true, headerRules }, CHUNK)).toStrictEqual([
      { 'cross-origin-resource-policy': 'same-origin', 'cache-control': IMMUTABLE },
    ]);
  });

  it('gives a rule with locale: false every file it matches as written', () => {
    const headerRules = [unlocalized('/:path*', { 'X-Frame-Options': 'DENY' })];

    expect(setOn({ i18n: true, headerRules }, PUBLIC_FILE, CHUNK)).toStrictEqual([
      { 'x-frame-options': 'DENY' },
      { 'x-frame-options': 'DENY', 'cache-control': IMMUTABLE },
    ]);
  });

  it('matches under the base path, with the locale behind it', () => {
    const basePath = '/docs';
    const headerRules = [
      everyLocalizedPath({ 'X-Content-Type-Options': 'nosniff' }, basePath),
      unlocalized(
        '/_next/static/:path*',
        { 'Cross-Origin-Resource-Policy': 'cross-origin' },
        basePath,
      ),
    ];

    expect(
      setOn(
        { basePath, i18n: true, headerRules },
        `${basePath}${PUBLIC_FILE}`,
        `${basePath}${CHUNK}`,
      ),
    ).toStrictEqual([
      { 'x-content-type-options': 'nosniff' },
      { 'cross-origin-resource-policy': 'cross-origin', 'cache-control': IMMUTABLE },
    ]);
  });

  /**
   * A rule with `has` or `missing` sets its headers on some requests and not others, on a file as on
   * a page. Published for no build with `i18n` once, such a rule held of nothing the edge answered.
   */
  it('gives a rule with a condition to the requests it holds for', () => {
    const headerRules = [
      { ...everyLocalizedPath({ 'X-Beta': '1' }), has: [{ type: 'cookie' as const, key: 'beta' }] },
      {
        ...unlocalized('/:path*', { 'X-Gamma': '1' }),
        missing: [{ type: 'header' as const, key: 'x-gamma' }],
      },
      everyLocalizedPath({ 'X-Content-Type-Options': 'nosniff' }),
    ];
    const bundle = fixtureBundle({ i18n: true, headerRules });
    const asked = [PUBLIC_FILE, '/fr/about'];

    expect(setIn(bundle, asked, { headers: { 'x-gamma': '1' } })).toStrictEqual([
      { 'x-content-type-options': 'nosniff' },
      { 'x-content-type-options': 'nosniff' },
    ]);
    expect(setIn(bundle, asked, { headers: { cookie: 'beta=yes' } })).toStrictEqual([
      { 'x-beta': '1', 'x-gamma': '1', 'x-content-type-options': 'nosniff' },
      { 'x-beta': '1', 'x-gamma': '1', 'x-content-type-options': 'nosniff' },
    ]);
  });

  /** The deployment id `next build` puts on a response to the client's router, and on its data. */
  it('gives a response to the client’s router the rule next build writes for it', () => {
    const deployment = { 'x-nextjs-deployment-id': 'dpl_4Fixture2Minima1AppXy' };
    const bundle = fixtureBundle({ i18n: true });
    const asked = ['/about', '/fr/about', '/_next/data/a.json'];

    expect(setIn(bundle, asked)).toStrictEqual([{}, {}, deployment]);
    expect(setIn(bundle, asked, { headers: { rsc: '1' } })).toStrictEqual([
      deployment,
      deployment,
      deployment,
    ]);
  });

  /**
   * With `i18n.domains` Next.js puts the default locale of the host a request is asked on in front
   * of the path: the same path is given other headers on another host.
   */
  it('gives a path the rules of the default locale of its host', () => {
    const headerRules = [
      everyLocalizedPath({ 'X-Content-Type-Options': 'nosniff' }),
      unlocalized('/en/:path*', { 'Content-Language': 'en' }),
      everyLocalizedPath({ 'X-Locale': '$1' }),
      unlocalized('/_next/static/:path*', { 'Cross-Origin-Resource-Policy': 'same-origin' }),
    ];
    const bundle = fixtureBundle({ i18n: true, localeDomains: true, headerRules });
    const chunk = { 'cross-origin-resource-policy': 'same-origin', 'cache-control': IMMUTABLE };
    const everywhere = { 'x-content-type-options': 'nosniff' };

    expect(setIn(bundle, [PUBLIC_FILE, CHUNK])).toStrictEqual([
      { ...everywhere, 'content-language': 'en', 'x-locale': 'en' },
      chunk,
    ]);
    expect(setIn(bundle, [PUBLIC_FILE, CHUNK], { host: 'example.fr' })).toStrictEqual([
      { ...everywhere, 'x-locale': 'fr' },
      chunk,
    ]);
  });

  /**
   * Next.js sends the cookie of every rule that matches (`resolve-routes.js`), each a field of its
   * own. A map holds one value a name, the later rule's, so all of them are kept beside it.
   */
  it('keeps the cookie of every rule that matches, as for any other build', () => {
    const cookies = ['first=1; Path=/', 'second=2; Path=/'];
    const { sourceRegex } = unlocalized('/:path*', {});
    const headerRules = cookies.map((cookie) => {
      return {
        source: '/:path*',
        sourceRegex,
        headers: { 'Set-Cookie': cookie },
      };
    });
    const asked = new URL(PUBLIC_FILE, 'https://site.example');

    for (const options of [{ headerRules }, { i18n: true, headerRules }]) {
      const rules = headerRuleSetOf(fixtureBundle(options));
      const set = headerRulesFor(rules, asked, new Headers());

      expect(set.headers).toStrictEqual({ 'set-cookie': 'second=2; Path=/' });
      expect(set.setCookies).toStrictEqual(cookies);
    }
  });

  /**
   * A rule `next build` writes itself is matched with the default locale taken out of the path
   * again (`handleRoute`), so one for a public file names it without the locale — and a rule of
   * `next.config` written the same way does not match it, being matched behind the locale.
   */
  it('matches a rule next build writes itself without the default locale', () => {
    const literal = { source: PUBLIC_FILE, sourceRegex: String.raw`^\/hello\.txt(?:\/)?$` };
    const headerRules = [
      { ...literal, headers: { 'X-Internal': 'yes' }, priority: true },
      { ...literal, headers: { 'X-Application': 'yes' } },
    ];

    expect(setOn({ i18n: true, headerRules }, PUBLIC_FILE)).toStrictEqual([
      { 'x-internal': 'yes' },
    ]);
  });

  it('gives a service worker the scope next build allows it', () => {
    const headerRules = [
      {
        source: '/_next/static/service-worker/:path*',
        sourceRegex: String.raw`^\/_next\/static\/service-worker(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))?$`,
        headers: { 'Service-Worker-Allowed': '/' },
        priority: true,
      },
    ];

    expect(setOn({ i18n: true, headerRules }, '/_next/static/service-worker/sw.js')).toStrictEqual([
      { 'service-worker-allowed': '/' },
    ]);
  });

  /**
   * Next.js takes the asset prefix off before it asks whether the path names a locale, and puts no
   * locale in front of a path that is then under `_next/` (`resolveRoutes`): a file asked for under
   * the prefix is matched as it was asked for, `/assets/_next/static/…`, and not behind the default
   * locale. So a rule the locale is put in front of does not match it, and one for the prefixed path
   * with `locale: false` does.
   */
  it('matches a path under the asset prefix as it is asked for', () => {
    const headerRules = [
      everyLocalizedPath({ 'X-Localized': 'yes' }),
      unlocalized('/assets/_next/static/:path*', { 'X-Prefixed': 'yes' }),
    ];
    const bundle = fixtureBundle({ i18n: true, headerRules });
    const prefixed = { ...bundle, config: { ...bundle.config, assetPrefix: '/assets' } };

    expect(setIn(prefixed, [`/assets${CHUNK}`])).toStrictEqual([
      { 'x-prefixed': 'yes', 'cache-control': IMMUTABLE },
    ]);
  });
});
