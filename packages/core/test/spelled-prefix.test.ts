import { describe, expect, it } from 'vitest';

import type { Entrypoint } from '../src/bundle/schema.ts';
import { readsAsWritten, spelledSegmentsOf } from '../src/bundle/spelled-prefix.ts';
import {
  buildProjectManifest,
  parseProjectManifest,
  serializeManifest,
  staticFileKey,
} from '../src/manifest/manifest.ts';
import { pageKeyOf } from '../src/manifest/page-keys.ts';
import { projectManifestSchema } from '../src/manifest/schema.ts';
import { spellsPrefixOf } from '../src/manifest/spelled-prefix.ts';

/**
 * Next.js's router reads the base path and the locale behind it as a path writes them, before it
 * decodes anything: a page or a file a reading that decodes the path finds is the request's only
 * where the path writes them as written.
 */

/** A route record of `keys`, with what the router reads as written in front of them. */
function manifestOf(
  keys: readonly string[],
  spelledPrefix?: { basePath: string; locales?: string[] },
) {
  return {
    routes: Object.fromEntries(keys.map((key) => [key, true])),
    ...(spelledPrefix !== undefined && { spelledPrefix }),
  };
}

const FILE = { sha256: 'a'.repeat(64), byteLength: 1, contentType: 'text/html', immutable: false };

/** A manifest shipping files named `names`, with what the router reads as written. */
function shipping(
  names: readonly string[],
  spelledPrefix?: { basePath: string; locales?: string[] },
) {
  return {
    staticFiles: Object.fromEntries(names.map((name) => [name, FILE])),
    ...(spelledPrefix !== undefined && { spelledPrefix }),
  };
}

const LOCALES = { basePath: '', locales: ['en', 'fr'] };
const BASE = { basePath: '/base' };

describe('a page found by decoding a path', () => {
  it('is no page of a locale the path escapes', () => {
    const manifest = manifestOf(['/en/about', '/fr/about'], LOCALES);
    const found = (path: string): string | undefined => pageKeyOf(manifest.routes, path, manifest);

    expect(found('/%65n/about')).toBeUndefined();
    expect(found('/en%2Fabout')).toBeUndefined();
    expect(found('/%66r/about')).toBeUndefined();
  });

  it('is no page under a base path the path escapes', () => {
    const manifest = manifestOf(['/base/about'], BASE);

    expect(pageKeyOf(manifest.routes, '/b%61se/about', manifest)).toBeUndefined();
  });

  /** Behind the prefix, the reading decodes as it did. */
  it('is the page where the path writes the prefix as written', () => {
    const localized = manifestOf(['/en/a b'], LOCALES);
    const based = manifestOf(['/base/a b'], BASE);

    expect(pageKeyOf(localized.routes, '/en/a%20b', localized)).toBe('/en/a b');
    expect(pageKeyOf(based.routes, '/base/a%20b', based)).toBe('/base/a b');
  });

  /** A manifest from before the prefix was written down is read as it was: decoded whole. */
  it('is the page decoded whole where the manifest says nothing of a prefix', () => {
    const manifest = manifestOf(['/en/about']);

    expect(pageKeyOf(manifest.routes, '/%65n/about', manifest)).toBe('/en/about');
  });
});

describe('a file found by decoding a path', () => {
  it('is no file behind a locale or under a base path the path escapes', () => {
    const localized = shipping(['/en/about'], LOCALES);
    const based = shipping(['/base/x.png'], BASE);

    expect(staticFileKey(localized, '/%65n/about')).toBeUndefined();
    expect(staticFileKey(based, '/b%61se/x.png')).toBeUndefined();
  });

  it('is the file where the path writes the prefix as written', () => {
    const based = shipping(['/base/x.png'], BASE);

    expect(staticFileKey(based, '/base/x%2Epng')).toBe('/base/x.png');
  });

  /**
   * A path made here out of the one the request spelled — the asset prefix put back as the base
   * path, as Next.js's rewrite of it does — writes the base path as the configuration does, past
   * ASCII included: the prefix was asked of the request's own path.
   */
  it('is the file under the asset prefix, a base path past ASCII and an escaped name', () => {
    const chunk = '/文書/_next/static/chunks/[slug]-a1.js';
    const manifest = {
      ...shipping([chunk], { basePath: '/文書' }),
      staticFileAssetPrefix: { basePath: '/文書', assetPrefix: '/assets' },
    };

    expect(staticFileKey(manifest, '/assets/_next/static/chunks/%5Bslug%5D-a1.js')).toBe(chunk);
  });
});

/** Entrypoints at `pathnames`. */
function entrypointsAt(pathnames: readonly string[]): Entrypoint[] {
  return pathnames.map((pathname) => ({ id: pathname, kind: 'app-page', pathname }));
}

describe('the segments a build writes out that an encoder of a value would escape', () => {
  it('are those of its routes, each once, and none of a route’s parameters', () => {
    const entrypoints = entrypointsAt([
      '/',
      '/dashboard',
      '/@team/[slug]',
      '/@team/settings',
      "/it's/[...path]",
      '/feed/(.)[id]',
      '/list[a]',
      '/[[...rest]]',
      '/café',
      '/a b',
    ]);

    expect(spelledSegmentsOf({ entrypoints })).toStrictEqual([
      '(.)[id]',
      '@team',
      "it's",
      'list[a]',
    ]);
  });

  /** A folder named with a delimiter's escape has the name of a value that holds the delimiter. */
  it('count one that holds the escape of a delimiter, as a value’s name does', () => {
    const entrypoints = entrypointsAt(['/a%2Fb', '/a%20b', '/100%25']);

    expect(spelledSegmentsOf({ entrypoints })).toStrictEqual(['a%2Fb']);
  });

  /** Next.js always builds the page it answers an unknown path with, but in a static export. */
  it('are none, and said to be, of a build with a router, and unsaid of a static export', () => {
    expect(spelledSegmentsOf({ entrypoints: entrypointsAt(['/', '/_not-found']) })).toStrictEqual(
      [],
    );
    expect(spelledSegmentsOf({ entrypoints: [] })).toBeUndefined();
    expect(readsAsWritten({ entrypoints: entrypointsAt(['/_error']) })).toBe(true);
    expect(readsAsWritten({ entrypoints: [] })).toBe(false);
  });
});

/**
 * Next.js finds a file of `public/` by the path decoded, and a page it wrote as a file by the path a
 * URL gives the page alone. A static export is served by no router.
 */
describe('a file found by a path that escapes more than a URL has to', () => {
  const TEXT = { ...FILE, contentType: 'text/plain' };
  /** Files of `public/`, pages the build wrote as files, and the source of a rewrite to a file. */
  const files = {
    '/robots.txt': TEXT,
    '/dir/notes': { ...FILE, contentType: 'application/octet-stream' },
    '/about': FILE,
    '/café': FILE,
    '/download': { ...TEXT, status: 200 },
  };
  const manifest = { staticFiles: files, spelledSegments: [] };
  const found = (path: string): string | undefined => staticFileKey(manifest, path);

  it('is a file of public/, however the path escapes it', () => {
    expect(found('/r%6Fbots%2Etxt')).toBe('/robots.txt');
    expect(found('/dir%2Fnotes')).toBe('/dir/notes');
  });

  it('is a page only where the path is the one a URL gives it', () => {
    expect(found('/about')).toBe('/about');
    expect(found('/caf%C3%A9')).toBe('/café');
    expect(found('/%61bout')).toBeUndefined();
    expect(found('/c%61f%C3%A9')).toBeUndefined();
  });

  /** The rule of a rewrite is matched against the path as it is written. */
  it('is no rewrite’s source, but where the path is written as the rule has it', () => {
    expect(found('/download')).toBe('/download');
    expect(found('/%64ownload')).toBeUndefined();
  });

  it('is any of them in a static export, and on a manifest from before', () => {
    const exported = { staticFiles: { '/tags/c++': FILE, '/about': FILE } };

    expect(staticFileKey(exported, '/tags/c%2B%2B')).toBe('/tags/c++');
    expect(staticFileKey(exported, '/%61bout')).toBe('/about');
    expect(staticFileKey({ staticFiles: files }, '/%64ownload')).toBe('/download');
  });
});

describe('files listed by their request names', () => {
  const basePath = '/assets/_next/site';
  const assetPrefix = '/assets';
  const alias = `${assetPrefix}/_next/static/chunks/app.js`;
  const canonical = `${basePath}/_next/static/chunks/app.js`;
  const prefix = { basePath, assetPrefix };

  it('finds the actual alias without exposing a hidden canonical key', () => {
    const manifest = {
      ...shipping([alias]),
      staticFileAssetPrefix: prefix,
      schemaVersion: 7 as const,
      staticFileRequestKeys: true as const,
    };

    expect(staticFileKey(manifest, alias)).toBe(alias);
    expect(staticFileKey(manifest, canonical)).toBeUndefined();
  });

  it('does not interpret a request name as the destination of another rewrite', () => {
    const pathname = '/assets/_next/_buildManifest.js';
    const wire = '/assets/_next/static/_next/_buildManifest.js';
    const manifest = {
      ...shipping([wire]),
      staticFileAssetPrefix: { basePath: '/assets/_next/static', assetPrefix },
      schemaVersion: 7 as const,
      staticFileRequestKeys: true as const,
    };

    expect(staticFileKey(manifest, wire)).toBe(wire);
    expect(staticFileKey(manifest, pathname)).toBeUndefined();
  });

  it('decodes the file name while retaining the literal asset prefix', () => {
    const bracketed = '/assets/_next/static/chunks/[slug].js';
    const manifest = {
      ...shipping([bracketed], { basePath }),
      staticFileAssetPrefix: prefix,
      schemaVersion: 7 as const,
      staticFileRequestKeys: true as const,
    };

    expect(staticFileKey(manifest, '/assets/_next/static/chunks/%5Bslug%5D.js')).toBe(bracketed);
    expect(staticFileKey(manifest, '/%61ssets/_next/static/chunks/%5Bslug%5D.js')).toBeUndefined();
  });

  it('escapes the file name while retaining the literal asset prefix', () => {
    const chunk = '/%40a/_next/static/chunks/%40slot.js';
    const manifest = {
      ...shipping([chunk], { basePath: '/%40a/_next/site' }),
      staticFileAssetPrefix: { basePath: '/%40a/_next/site', assetPrefix: '/%40a' },
      schemaVersion: 7 as const,
      staticFileRequestKeys: true as const,
    };

    expect(staticFileKey(manifest, chunk)).toBe(chunk);
    expect(staticFileKey(manifest, '/@a/_next/static/chunks/@slot.js')).toBeUndefined();
    expect(staticFileKey(manifest, '/@a/_next/static/chunks/%40slot.js')).toBeUndefined();
  });

  it('retains literal percent names and a prefix past ASCII', () => {
    const bracketed = '/資産/_next/static/chunks/[slug].js';
    const percent = '/資産/_next/static/chunks/%5Bslug%5D.js';
    const manifest = {
      ...shipping([bracketed, percent]),
      staticFileAssetPrefix: { basePath: '/資産/_next/site', assetPrefix: '/資産' },
      schemaVersion: 7 as const,
      staticFileRequestKeys: true as const,
    };
    const escaped = new URL('/資産/_next/static/chunks/%5Bslug%5D.js', 'https://x.invalid')
      .pathname;

    expect(staticFileKey(manifest, percent)).toBe(percent);
    expect(staticFileKey(manifest, escaped)).toBe(bracketed);
    expect(staticFileKey(manifest, escaped.replaceAll('%E8%B3%87', '%e8%b3%87'))).toBeUndefined();
  });

  it('finds a request alias behind a default locale after leaving the nested base path', () => {
    const manifest = {
      ...shipping([alias]),
      staticFileLocales: LOCALES,
      staticFileAssetPrefix: { basePath: '', assetPrefix },
      schemaVersion: 7 as const,
      staticFileRequestKeys: true as const,
    };

    expect(staticFileKey(manifest, `/en${alias}`)).toBe(alias);
    expect(staticFileKey(manifest, `/fr${alias}`)).toBe(alias);
    expect(staticFileKey(manifest, `/%65n${alias}`)).toBeUndefined();
  });

  it('keeps a legacy materialized alias and its previous bytes ahead of canonical fallback', () => {
    const previous = { ...FILE, deploymentId: 'dpl_before' };
    const manifest = {
      staticFiles: { [alias]: { ...FILE, previous }, [canonical]: FILE },
      staticFileAssetPrefix: prefix,
    };

    expect(staticFileKey(manifest, alias)).toBe(alias);
    expect(manifest.staticFiles[alias]).toHaveProperty('previous', previous);
    expect(staticFileKey(manifest, canonical)).toBe(canonical);
  });

  it('round-trips the optional format through compact serialization without defaulting legacy', () => {
    const input = {
      projectId: 'p',
      runId: 'r',
      generatedAt: '2026-10-19T00:00:00.000Z',
      originHost: 'app.example',
      deployment: { dplId: 'dpl', assetSetHash: 'h', observedAt: '2026-10-19T00:00:00.000Z' },
      routes: [],
      app: { deploymentId: 'dpl', scriptName: 'app' },
      staticFiles: shipping([alias]).staticFiles,
      staticFileAssetPrefix: prefix,
    };
    const legacy = serializeManifest(buildProjectManifest(input));
    const current = serializeManifest(
      buildProjectManifest({ ...input, staticFileRequestKeys: true }),
    );
    const parsed = parseProjectManifest(current);

    expect(parsed.staticFileRequestKeys).toBe(true);
    expect(parsed.schemaVersion).toBe(7);
    expect(staticFileKey(parsed, alias)).toBe(alias);
    expect(serializeManifest(parsed)).toBe(current);
    expect(serializeManifest(parseProjectManifest(legacy))).toBe(legacy);
    expect(legacy).not.toContain('staticFileRequestKeys');
    expect(parseProjectManifest(legacy).schemaVersion).toBe(6);
    expect(
      serializeManifest(buildProjectManifest({ ...input, staticFileRequestKeys: false })),
    ).toBe(legacy);
  });
});

describe('the prefix a path writes', () => {
  /** A base path past ASCII is written as a request's URL escapes it, which is how one asks. */
  it('reads a base path as a URL writes it', () => {
    const basePath = '/文書';
    const spelled = new URL(basePath, 'https://x.invalid').pathname;

    expect(spellsPrefixOf({ basePath }, `${spelled}/a%20b`, '/文書/a b')).toBe(true);
    expect(spellsPrefixOf({ basePath }, '/%E6%96%87/a%20b', '/文書/a b')).toBe(false);
  });

  /** The router compares a locale with the path as written, case aside. */
  it('reads a locale as written, case aside', () => {
    expect(spellsPrefixOf(LOCALES, '/EN/a%20b', '/en/a b')).toBe(true);
    expect(spellsPrefixOf(LOCALES, '/%45N/a%20b', '/en/a b')).toBe(false);
  });

  /** A name that begins with no locale is the reading's to find, its first segment and all. */
  it('leaves a name with no locale in front of it to the reading', () => {
    expect(spellsPrefixOf(LOCALES, '/%61bout', '/about')).toBe(true);
    expect(spellsPrefixOf(undefined, '/%65n/about', '/en/about')).toBe(true);
  });

  it.each([3, 4, 5, 6])('still reads every previously published version %s', (schemaVersion) => {
    const manifest = buildProjectManifest({
      projectId: 'p',
      runId: 'r',
      generatedAt: '2026-10-18T00:00:00.000Z',
      originHost: 'app.example',
      deployment: { assetSetHash: 'a'.repeat(64), observedAt: '2026-10-18T00:00:00.000Z' },
      app: { deploymentId: 'dpl_current', scriptName: 'app' },
      routes: [],
    });

    expect(parseProjectManifest(JSON.stringify({ ...manifest, schemaVersion })).schemaVersion).toBe(
      schemaVersion,
    );
  });

  it.each([
    { schemaVersion: 3, value: true },
    { schemaVersion: 4, value: false },
    { schemaVersion: 5, value: 'formerly unknown' },
    { schemaVersion: 6, value: true },
  ])('ignores the formerly unknown field in version $schemaVersion', ({ schemaVersion, value }) => {
    const manifest = buildProjectManifest({
      projectId: 'p',
      runId: 'r',
      generatedAt: '2026-10-18T00:00:00.000Z',
      originHost: 'app.example',
      deployment: { assetSetHash: 'a'.repeat(64), observedAt: '2026-10-18T00:00:00.000Z' },
      app: { deploymentId: 'dpl_current', scriptName: 'app' },
      routes: [],
      staticFiles: { '/docs/_next/static/app.js': FILE },
      staticFileAssetPrefix: { assetPrefix: '/cdn', basePath: '/docs' },
    });
    const input = { ...manifest, schemaVersion, staticFileRequestKeys: value };
    const parsed = parseProjectManifest(JSON.stringify(input));

    expect(parsed.staticFileRequestKeys).toBeUndefined();
    expect(projectManifestSchema.parse(input)).not.toHaveProperty('staticFileRequestKeys');
    expect(staticFileKey(parsed, '/cdn/_next/static/app.js')).toBe('/docs/_next/static/app.js');
  });

  it('validates the new flag strictly only in version seven', () => {
    const legacy = buildProjectManifest({
      projectId: 'p',
      runId: 'r',
      generatedAt: '2026-10-18T00:00:00.000Z',
      originHost: 'app.example',
      deployment: { assetSetHash: 'a'.repeat(64), observedAt: '2026-10-18T00:00:00.000Z' },
      app: { deploymentId: 'dpl_current', scriptName: 'app' },
      routes: [],
    });

    expect(
      projectManifestSchema.safeParse({ ...legacy, schemaVersion: 7, staticFileRequestKeys: false })
        .success,
    ).toBe(false);
    expect(
      projectManifestSchema.safeParse({ ...legacy, schemaVersion: 7, staticFileRequestKeys: true })
        .success,
    ).toBe(true);
  });
});
