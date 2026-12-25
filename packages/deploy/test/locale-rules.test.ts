import type { DeploymentBundle, Route } from '@stayingupwind/core/bundle';
import {
  documentHeaderRulesFor,
  headerRulesFor,
  isReserved,
  LOCALE_ROUTING_SCHEMA_VERSION,
  parseProjectManifest,
  type ProjectManifest,
} from '@stayingupwind/core/manifest';
import { middlewareRuns } from '@stayingupwind/core/paas';
import { describe, expect, it } from 'vitest';

import { fixtureBundle } from '../../core/test/fixtures/bundle.ts';
import { type AssembledManifest, assembleManifest } from '../src/manifest.ts';

/**
 * What a deploy publishes of the rules of `next.config` and the matchers of a middleware for a build
 * with `i18n`: all of them, and which path they are matched on (`localeRouting`), for the edge to
 * judge each on the request as it judges those of any other build. It published none of them once,
 * and stored on each file and each page what the rules with no condition set there: a redirect of a
 * file, one with a condition and a header with one held of nothing the edge answered.
 */

const ANY_PATH = String.raw`(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))?(?:\/)?$`;
/** The locale group `next build` puts in front of a source (`:nextInternalLocale(en|fr)`). */
const LOCALE = String.raw`(?:\/(en|fr))`;
const POLICY = "default-src 'self'; frame-ancestors 'none'";
const IMMUTABLE = 'public,max-age=31536000,immutable';
const CHUNK = '/_next/static/chunks/main-abc123.js';

/** `{ source: '/:path*' }` as Next.js 16.4.6 hands it on for `i18n` with `en` and `fr`. */
const EVERY_LOCALIZED_PATH: Route = {
  source: '/:nextInternalLocale(en|fr)/:path*',
  sourceRegex: `^${LOCALE}${ANY_PATH}`,
  headers: { 'Content-Security-Policy': POLICY, 'X-Content-Type-Options': 'nosniff' },
};
/** `{ source: '/_next/static/:path*', locale: false }`, as it is handed on. */
const NEXT_STATIC: Route = {
  source: '/_next/static/:path*',
  sourceRegex: String.raw`^\/_next\/static${ANY_PATH}`,
  headers: { 'Cross-Origin-Resource-Policy': 'same-origin' },
};

/** The manifest a deploy assembles of `bundle`, as one serving no runtime cache does. */
async function assembledFrom(
  bundle: DeploymentBundle,
): Promise<Extract<AssembledManifest, { readonly kind: 'assembled' }>> {
  const assembled = await assembleManifest({
    bundle,
    previous: undefined,
    projectId: 'localized',
    runId: 'run',
    originHost: 'localized.example',
    deploymentId: bundle.deploymentId,
    fingerprint: {
      dplId: bundle.deploymentId,
      buildId: bundle.buildId,
      assetSetHash: 'assets',
      observedAt: bundle.generatedAt,
    },
    app: { deploymentId: bundle.deploymentId, scriptName: 'localized-app' },
    generatedAt: bundle.generatedAt,
    encodings: new Map(),
    preloads: {},
    recoverySource: "'sha256-recovery'",
    runtimeCache: false,
    nextVersionJudged: true,
  });
  if (assembled.kind !== 'assembled') throw new Error(assembled.reason);
  return assembled;
}

/** The manifest as the edge reads it back. */
async function publishedFor(bundle: DeploymentBundle): Promise<ProjectManifest> {
  const { serialized } = await assembledFrom(bundle);
  return parseProjectManifest(serialized);
}

/** What the published rules set on a request for `path`. */
function headersAt(
  manifest: ProjectManifest,
  path: string,
  headers: HeadersInit = {},
): Record<string, string> {
  const url = new URL(path, 'https://localized.example');
  return headerRulesFor(manifest, url, new Headers(headers)).headers;
}

function claimed(manifest: ProjectManifest, path: string, headers: HeadersInit = {}): boolean {
  const url = new URL(path, 'https://localized.example');
  return isReserved(manifest, url, new Headers(headers), true);
}

describe('the manifest of a build with i18n', () => {
  it('has every rule judged on the path its router matches it on', async () => {
    const manifest = await publishedFor(
      fixtureBundle({ i18n: true, headerRules: [EVERY_LOCALIZED_PATH, NEXT_STATIC] }),
    );

    expect(manifest.schemaVersion).toBe(LOCALE_ROUTING_SCHEMA_VERSION);
    expect(manifest.localeRouting).toStrictEqual({
      basePath: '',
      locales: ['en', 'fr'],
      defaultLocale: 'en',
    });
    expect(headersAt(manifest, '/hello.txt')).toStrictEqual({
      'content-security-policy': POLICY,
      'x-content-type-options': 'nosniff',
    });
    expect(headersAt(manifest, '/fr/static')).toMatchObject({
      'x-content-type-options': 'nosniff',
    });
    expect(headersAt(manifest, CHUNK)).toStrictEqual({
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': IMMUTABLE,
    });
  });

  /** What a manifest stored on its files and folded into its routes before it carried the rules. */
  it('stores nothing of the rules on its files, nor apart', async () => {
    const manifest = await publishedFor(
      fixtureBundle({ i18n: true, headerRules: [EVERY_LOCALIZED_PATH, NEXT_STATIC] }),
    );

    expect(manifest).not.toHaveProperty('foldedHeaderRules');
    expect(manifest).not.toHaveProperty('staticFileHeaders');
    expect(manifest.staticFiles?.['/hello.txt']).toStrictEqual({
      sha256: '5'.repeat(64),
      byteLength: 12,
      contentType: 'text/plain',
      immutable: false,
    });
  });

  /** The policy of a document a resume completes permits the script the edge may append to it. */
  it('has a rule’s policy permit the recovery script on a document alone', async () => {
    const manifest = await publishedFor(
      fixtureBundle({ i18n: true, headerRules: [EVERY_LOCALIZED_PATH] }),
    );
    const url = new URL('https://localized.example/static');

    const document = documentHeaderRulesFor(manifest, url, new Headers()).headers;

    expect(document['content-security-policy']).toContain("'sha256-recovery'");
    expect(headersAt(manifest, '/static')['content-security-policy']).toBe(POLICY);
  });

  it('carries the rules with a condition, and those that claim a page or a file', async () => {
    const onCookie = [{ type: 'cookie' as const, key: 'beta' }];
    const redirect: Route = {
      source: '/:nextInternalLocale(en|fr)/hello.txt',
      sourceRegex: String.raw`^${LOCALE}\/hello\.txt(?:\/)?$`,
      headers: { Location: '/$1/elsewhere' },
      status: 307,
      has: onCookie,
    };
    const manifest = await publishedFor(
      fixtureBundle({
        i18n: true,
        headerRules: [{ ...EVERY_LOCALIZED_PATH, headers: { 'X-Beta': '1' }, has: onCookie }],
        redirects: [redirect],
      }),
    );
    const beta = { cookie: 'beta=1' };

    expect(headersAt(manifest, '/hello.txt')).toStrictEqual({});
    expect(headersAt(manifest, '/fr/static', beta)).toStrictEqual({ 'x-beta': '1' });
    expect(claimed(manifest, '/hello.txt')).toBe(false);
    expect(claimed(manifest, '/hello.txt', beta)).toBe(true);
    expect(claimed(manifest, '/fr/hello.txt', beta)).toBe(true);
  });

  it('has a middleware asked for a file behind the default locale', async () => {
    const bundle = fixtureBundle({ i18n: true });
    const manifest = await publishedFor({
      ...bundle,
      middleware: {
        matchers: [{ source: '/hello.txt', sourceRegex: String.raw`^${LOCALE}\/hello\.txt$` }],
      },
    });
    const asked = (path: string): boolean =>
      middlewareRuns(manifest, new URL(path, 'https://localized.example'), new Headers());

    expect(asked('/hello.txt')).toBe(true);
    expect(asked('/fr/hello.txt')).toBe(true);
    expect(asked('/other.txt')).toBe(false);
  });
});

describe('the manifest of a build without i18n', () => {
  it('is of the version it was, and names no locale', async () => {
    const manifest = await publishedFor(fixtureBundle({ headerRules: [NEXT_STATIC] }));

    expect(manifest.schemaVersion).toBeLessThan(LOCALE_ROUTING_SCHEMA_VERSION);
    expect(manifest).not.toHaveProperty('localeRouting');
    expect(headersAt(manifest, CHUNK)).toStrictEqual({
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': IMMUTABLE,
    });
  });
});

/**
 * An application with an `assetPrefix` has its pages ask for every file of its `_next` under the
 * prefix — `/assets/_next/static/…` — which `next build` rewrites to the file after its header rules
 * have been judged on the path asked for (`beforeFiles`). So a rule written for the prefixed path
 * sets its headers on that spelling and not on the file's own name, and one for `/_next/static/`
 * the other way round.
 */
describe('the rules of a build asked for its files under its asset prefix', () => {
  /** `next build`'s rewrite of the prefix, first of its `beforeFiles` (`loadRewrites`). */
  const prefixRewrite: Route = {
    source: '/assets/_next/:path+',
    sourceRegex: String.raw`^\/assets\/_next(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))$`,
    destination: '/_next/$1',
  };
  /** `{ source: '/assets/_next/static/:path*', locale: false }`, as it is handed on. */
  const prefixedRule: Route = {
    source: '/assets/_next/static/:path*',
    sourceRegex: String.raw`^\/assets\/_next\/static${ANY_PATH}`,
    headers: { 'X-Prefixed': 'yes' },
  };
  const ownRule: Route = { ...NEXT_STATIC, headers: { 'X-Canonical': 'yes' } };

  it('are judged on the spelling asked for, whose file the prefix’s rewrite does not claim', async () => {
    const bundle = fixtureBundle({
      i18n: true,
      beforeFiles: [prefixRewrite],
      headerRules: [prefixedRule, ownRule],
    });
    const manifest = await publishedFor({
      ...bundle,
      config: { ...bundle.config, assetPrefix: '/assets' },
    });

    expect(headersAt(manifest, CHUNK)).toMatchObject({ 'x-canonical': 'yes' });
    expect(headersAt(manifest, CHUNK)).not.toHaveProperty('x-prefixed');
    expect(headersAt(manifest, `/assets${CHUNK}`)).toMatchObject({ 'x-prefixed': 'yes' });
    expect(headersAt(manifest, `/assets${CHUNK}`)).not.toHaveProperty('x-canonical');
    expect(claimed(manifest, `/assets${CHUNK}`)).toBe(false);
    expect(manifest.staticFileAssetPrefix).toStrictEqual({ basePath: '', assetPrefix: '/assets' });
  });
});
