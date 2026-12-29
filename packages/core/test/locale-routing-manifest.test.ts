import { describe, expect, it } from 'vitest';

import { localeRoutingOf } from '../src/bundle/ruled-paths.ts';
import { headerRulesFor, isReserved } from '../src/manifest/dynamic.ts';
import {
  type BuildProjectManifestInput,
  buildProjectManifest,
  parseProjectManifest,
  serializeManifest,
} from '../src/manifest/manifest.ts';
import {
  LOCALE_ROUTING_SCHEMA_VERSION,
  MANIFEST_SCHEMA_VERSION,
  type RouteEntry,
} from '../src/manifest/schema.ts';
import { compactManifestForStorage, fromStoredManifest } from '../src/manifest/stored.ts';
import { middlewareRuns } from '../src/paas/middleware-runs.ts';
import type { LocaleRouting } from '../src/request/locale-routing.ts';
import { fixtureBundle } from './fixtures/bundle.ts';

/**
 * The manifest of a build with `i18n`: it says which path its rules are matched on, at a version of
 * its own, since a reader that matched them on the path as it came would serve a request what a rule
 * claims, and never ask the middleware for a file it guards. Such a reader refuses the manifest, and
 * passes the project on to its Function.
 */

const STAMP = '2026-12-24T00:00:00.000Z';
const ROUTING: LocaleRouting = { basePath: '', locales: ['en', 'fr'], defaultLocale: 'en' };
const SHARED = Object.fromEntries(
  Array.from({ length: 8 }, (_, at) => [`x-shared-${at}`, 'a value every page has'.repeat(8)]),
);

function page(pathname: string): RouteEntry {
  return {
    pathname,
    status: 200,
    shell: {
      sha256: '1'.repeat(64),
      byteLength: 15,
      contentType: 'text/html',
      encoding: 'identity',
    },
    headers: SHARED,
    cache: {
      entryId: pathname,
      kind: 'app-page',
      delivery: 'complete',
      buildTags: [{ kind: 'next-explicit', value: 'a tag every page of the build has' }],
    },
  };
}

function manifestOf(fields: Partial<BuildProjectManifestInput> = {}) {
  return buildProjectManifest({
    projectId: 'localized',
    runId: 'run',
    generatedAt: STAMP,
    originHost: 'site.example',
    app: { deploymentId: 'deployment', scriptName: 'app' },
    deployment: { assetSetHash: 'assets', observedAt: STAMP },
    routes: ['/en/a', '/en/b', '/fr/a', '/fr/b'].map((pathname) => page(pathname)),
    headerRules: [{ sourceRegex: '^/a$', headers: { 'x-a': '1' }, internal: true }],
    reservedRoutes: [{ sourceRegex: '^/(en|fr)/old$', beforeFiles: true }],
    ...fields,
  });
}

describe('the manifest of a build with i18n', () => {
  it('has a version of its own, and any other build the one it had', () => {
    expect(manifestOf({ localeRouting: ROUTING }).schemaVersion).toBe(
      LOCALE_ROUTING_SCHEMA_VERSION,
    );
    expect(manifestOf().schemaVersion).toBe(MANIFEST_SCHEMA_VERSION);
    expect(manifestOf()).not.toHaveProperty('localeRouting');
  });

  it.each<LocaleRouting>([
    ROUTING,
    {
      basePath: '/docs',
      assetPrefix: '/assets',
      locales: ['en', 'pt-BR'],
      defaultLocale: 'en',
      domains: [
        { domain: 'example.br', defaultLocale: 'pt-BR' },
        { domain: 'example.test', defaultLocale: 'en', locales: ['en-GB'], http: true },
      ],
      detectsLocale: true,
      trailingSlash: true,
    },
  ])('is read as it was written', (localeRouting) => {
    const manifest = manifestOf({ localeRouting, staticFileRequestKeys: true });

    expect(parseProjectManifest(serializeManifest(manifest))).toStrictEqual(manifest);
  });

  /** What its routes repeat is stored once at this version already, as at those before it. */
  it('is stored compactly at its own version', () => {
    const app = { deploymentId: 'deployment', scriptName: 'app', functions: { 'app-2': 'two' } };
    const manifest = manifestOf({ localeRouting: ROUTING, app });
    const compact = compactManifestForStorage(manifest);

    expect(compact?.serialized).toBe(serializeManifest(manifest));
    expect(JSON.parse(compact?.serialized ?? '')).toMatchObject({
      schemaVersion: LOCALE_ROUTING_SCHEMA_VERSION,
      tables: { buildTags: [expect.anything()] },
    });
    expect(compact?.manifest).toStrictEqual(manifest);
    // Which Function a path is answered by is packed for version 10 alone.
    expect(compactManifestForStorage(manifest, true)).toBeUndefined();
  });

  it('says how its paths are read, at that version', () => {
    const { localeRouting, ...manifest } = manifestOf({ localeRouting: ROUTING });

    expect(localeRouting).toStrictEqual(ROUTING);
    expect(() => parseProjectManifest(JSON.stringify(manifest))).toThrow('localeRouting');
    expect(() =>
      parseProjectManifest(JSON.stringify({ ...manifest, localeRouting: { locales: [] } })),
    ).toThrow('localeRouting');
  });
});

/**
 * What 0.10.0 and 0.11.0 published of such a build, which an edge goes on serving until it is
 * deployed again: at the version it had, with which path its rules are matched on as `i18n`. For an
 * edge from before it, it holds what no condition limits a second time, beside its routes and on its
 * files.
 */
describe('a manifest 0.10.0 or 0.11.0 wrote of a build with i18n', () => {
  const HELD = { 'x-every': 'yes' };
  const FILE = {
    sha256: '2'.repeat(64),
    byteLength: 1,
    contentType: 'text/plain',
    immutable: false,
  };
  const every = { sourceRegex: '^(?:/(en|fr))(?:/(.*))?$', phase: 'beforeMiddleware' as const };
  const fields = {
    headerRules: [
      { ...every, headers: HELD },
      { ...every, headers: { 'x-plan': 'paid' }, has: [{ type: 'cookie', key: 'paid' }] },
    ],
    reservedRoutes: [{ sourceRegex: '^/(en|fr)/old\\.txt$', beforeFiles: true }],
    middleware: {
      matchers: [
        {
          sourceRegex: String.raw`^(?:\/(_next\/data\/[^/]{1,}))?(?:\/((?!_next\/)[^/.]{1,}))\/kept\.txt[\/#\?]?$`,
        },
      ],
    },
    staticFileAssetPrefix: { basePath: '', assetPrefix: '/assets' },
  } satisfies Partial<BuildProjectManifestInput>;
  const files = { '/kept.txt': FILE, '/old.txt': FILE };

  /** As its deploy stored one, by the names it used. */
  function written(): Record<string, unknown> {
    const { tables, ...stored } = JSON.parse(
      serializeManifest(manifestOf({ ...fields, staticFiles: files })),
    ) as Record<string, unknown> & { readonly tables: { readonly headers: readonly unknown[] } };
    return {
      ...stored,
      i18n: { ...ROUTING, domains: [{ domain: 'example.fr', defaultLocale: 'fr' }] },
      foldedHeaderRules: [{ ...every, headers: HELD }],
      staticFileHeaders: true,
      staticFiles: { ...files, '/kept.txt': { ...FILE, headers: 1, assetPrefixHeaders: 1 } },
      spelledSegments: ['kept'],
      tables: { ...tables, headers: [...tables.headers, HELD] },
    };
  }

  const localeRouting: LocaleRouting = {
    ...ROUTING,
    assetPrefix: '/assets',
    domains: [{ domain: 'example.fr', defaultLocale: 'fr' }],
  };
  const read = parseProjectManifest(JSON.stringify(written()));

  it('says which path its rules are matched on, as one written since does', () => {
    expect(read).toStrictEqual({
      ...manifestOf({ ...fields, staticFiles: files }),
      localeRouting,
    });
    expect(read.schemaVersion).toBe(MANIFEST_SCHEMA_VERSION);
  });

  /** The edge's own reading, which takes a digest for the schema (`vouchedManifest`). */
  it('is read the same without the schema, but for a field nothing reads', () => {
    const { spelledSegments, ...vouched } = fromStoredManifest(written()) as Record<
      string,
      unknown
    >;

    expect(spelledSegments).toStrictEqual(['kept']);
    expect(vouched).toStrictEqual(read);
  });

  it('is judged on it, for a file asked for without a locale as well', () => {
    const kept = new URL('https://site.example/kept.txt');
    const old = new URL('https://site.example/old.txt');
    const headers = new Headers({ cookie: 'paid=1' });

    expect(isReserved(read, old, headers, true)).toBe(true);
    expect(isReserved(read, kept, headers, true)).toBe(false);
    expect(middlewareRuns(read, kept, headers)).toBe(true);
    expect(headerRulesFor(read, kept, headers).headers).toStrictEqual({
      ...HELD,
      'x-plan': 'paid',
    });
  });
});

describe('what a build says of its locales', () => {
  it('is nothing without i18n', () => {
    expect(localeRoutingOf(fixtureBundle())).toBeUndefined();
    expect(
      localeRoutingOf(fixtureBundle({ basePath: '/docs', trailingSlash: true })),
    ).toBeUndefined();
  });

  it('is what the router reads of next.config', () => {
    const bundle = fixtureBundle({ basePath: '/docs', i18n: true, localeDomains: true });
    const prefixed = { ...bundle.config, assetPrefix: '/assets', trailingSlash: true };

    expect(localeRoutingOf(fixtureBundle({ i18n: true }))).toStrictEqual({
      basePath: '',
      locales: ['en', 'fr'],
      defaultLocale: 'en',
    });
    expect(localeRoutingOf({ config: prefixed })).toStrictEqual({
      basePath: '/docs',
      assetPrefix: '/assets',
      locales: ['en', 'fr'],
      defaultLocale: 'en',
      domains: [{ domain: 'example.fr', defaultLocale: 'fr' }],
      trailingSlash: true,
    });
    // Next.js sends a visitor of the root to the locale they prefer, unless told not to.
    expect(localeRoutingOf(fixtureBundle({ i18n: true, detectsLocale: true }))).toStrictEqual({
      basePath: '',
      locales: ['en', 'fr'],
      defaultLocale: 'en',
      detectsLocale: true,
    });
    // The router leaves a path's slash as it came where the application says so.
    expect(
      localeRoutingOf({ config: { ...prefixed, skipProxyUrlNormalize: true } }),
    ).not.toHaveProperty('trailingSlash');
  });

  it('is what it says of each domain', () => {
    const { config } = fixtureBundle({ i18n: true });
    const domains = [
      { domain: 'example.fr', defaultLocale: 'fr', locales: ['fr-CA'], http: true as const },
      { domain: 'example.com', defaultLocale: 'en' },
    ];
    const i18n = { defaultLocale: 'en', locales: ['en', 'fr'], domains };

    expect(localeRoutingOf({ config: { ...config, i18n } })?.domains).toStrictEqual(domains);
  });
});
