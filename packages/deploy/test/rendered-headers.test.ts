import type { DeploymentBundle, Prerender, Route } from '@stayingupwind/core/bundle';
import {
  headerRulesFor,
  parseProjectManifest,
  type ProjectManifest,
} from '@stayingupwind/core/manifest';
import { seedRouteFor } from '@stayingupwind/host/bundle';
import { seedEntriesInputSchema } from '@stayingupwind/host/cache';
import { describe, expect, it } from 'vitest';

import { fixtureBundle, rootPrerender } from '../../core/test/fixtures/bundle.ts';
import { assembleManifest } from '../src/manifest.ts';

/**
 * What a deploy keeps of a page's headers, in its route and in the cache's record of the build: what
 * its render set, and nothing a rule of `next.config` does, which the edge and the Functions judge
 * on the path each request asks for.
 */

const SITE = '/sites/acme';
const WRITTEN = '/blog/日本';
const PAGE_LINK = '</_next/static/media/font.woff2>; rel=preload; as="font"; crossorigin=""';
const SCRIPT_LINK = '</_next/static/chunks/app.js>; rel=preload; as="script"; fetchpriority="low"';
const RECOVERY = "'sha256-recovery'";

/** `{ source: '/sites/:path*' }`, as `next build` compiles it. */
const SITES: Route = {
  source: '/sites/:path*',
  sourceRegex: String.raw`^\/sites(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))?(?:\/)?$`,
  headers: { 'X-Robots-Tag': 'noindex' },
};
/** `{ source: '/:path*' }` with a canonical `Link` of the path. */
const CANONICAL: Route = {
  source: '/:path*',
  sourceRegex: String.raw`^(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))?(?:\/)?$`,
  headers: { Link: '<https://site.example/$1>; rel="canonical"' },
};

/** A page of the App Router the build finished, at `pathname`. */
function finished(pathname: string, initialHeaders: Prerender['initialHeaders'] = {}): Prerender {
  return {
    ...rootPrerender(),
    id: pathname,
    pathname,
    route: pathname,
    parentOutputId: pathname,
    postponed: undefined,
    response: 'complete',
    compute: 'static',
    initialHeaders: { 'content-type': 'text/html; charset=utf-8', ...initialHeaders },
  };
}

function bundleOf(
  prerenders: readonly Prerender[],
  headerRules: readonly Route[],
): DeploymentBundle {
  return {
    ...fixtureBundle({ headerRules }),
    routerReferences: 'one-pass',
    entrypoints: prerenders.map(({ pathname }) => ({ id: pathname, pathname, kind: 'app-page' })),
    prerenders: [...prerenders],
  };
}

async function publishedFor(
  bundle: DeploymentBundle,
  preloads: Readonly<Record<string, readonly string[]>> = {},
): Promise<ProjectManifest> {
  const assembled = await assembleManifest({
    bundle,
    previous: undefined,
    projectId: 'rendered',
    runId: 'run',
    originHost: 'site.example',
    deploymentId: bundle.deploymentId,
    fingerprint: {
      dplId: bundle.deploymentId,
      buildId: bundle.buildId,
      assetSetHash: 'assets',
      observedAt: bundle.generatedAt,
    },
    app: { deploymentId: bundle.deploymentId, scriptName: 'rendered-app' },
    generatedAt: bundle.generatedAt,
    encodings: new Map(),
    preloads,
    recoverySource: RECOVERY,
    nextVersionJudged: true,
  });
  if (assembled.kind !== 'assembled') throw new Error(assembled.reason);
  return parseProjectManifest(assembled.serialized);
}

/** The build's record of `prerender`, as the cache is seeded with it. */
async function recordOf(bundle: DeploymentBundle, prerender: Prerender) {
  const scopeId = bundle.deploymentId;
  const seeded = await seedRouteFor(bundle, prerender, { scopeId, generatedAt: 1_800_000_000_000 });
  if (seeded === undefined) throw new Error('the build has a record of every page it finished');
  return seedEntriesInputSchema.parse({ scopeId, batchIndex: 0, entries: [seeded.input] });
}

describe('the headers a deploy keeps of a page', () => {
  /** A middleware's rewrite of `/` to `/sites/acme` answers the front page with that page. */
  it('hold nothing a rule sets on the page’s own path', async () => {
    const page = finished(SITE);
    const bundle = bundleOf([page], [SITES]);
    const manifest = await publishedFor(bundle);
    const { entries } = await recordOf(bundle, page);
    const asked = (path: string) =>
      headerRulesFor(manifest, new URL(path, 'https://site.example'), new Headers()).headers;

    expect(manifest.headersAsRendered).toBe(true);
    expect(manifest.routes[SITE]?.headers).toStrictEqual({
      'content-type': 'text/html; charset=utf-8',
    });
    expect(entries[0]?.generation.headers).not.toHaveProperty('x-robots-tag');
    expect(asked(SITE)).toHaveProperty('x-robots-tag', 'noindex');
    expect(asked('/')).not.toHaveProperty('x-robots-tag');
  });

  /** What the rule captures of the path as asked for is percent-encoded, and is a header's value. */
  it('are ones a header can hold for a page named past ASCII', async () => {
    const page = finished(WRITTEN, { link: PAGE_LINK });
    const bundle = bundleOf([page], [CANONICAL]);
    const manifest = await publishedFor(bundle);
    const { entries } = await recordOf(bundle, page);
    const url = new URL(WRITTEN, 'https://site.example');

    expect(Object.values(manifest.routes)[0]?.headers).toHaveProperty('link', PAGE_LINK);
    expect(entries[0]?.generation.headers).toHaveProperty('link', PAGE_LINK);
    expect(headerRulesFor(manifest, url, new Headers()).headers).toStrictEqual({
      link: '<https://site.example/blog/%E6%97%A5%E6%9C%AC>; rel="canonical"',
    });
  });
});

describe('what a deploy decides of a page by the rules at its own path', () => {
  /** Both go out on the document there, the rule's ahead of the page's. */
  it('repeats none of the preloads either Link names', async () => {
    const page = finished('/static', { link: PAGE_LINK });
    const ruled = { ...CANONICAL, headers: { Link: SCRIPT_LINK } };
    const style = '</_next/static/chunks/app.css>; rel=preload; as="style"';
    const manifest = await publishedFor(bundleOf([page], [ruled]), {
      [page.body?.sha256 ?? '']: [PAGE_LINK, SCRIPT_LINK, style],
    });

    expect(manifest.routes['/static']?.preloads).toStrictEqual([style]);
  });

  it('marks a page whose rule’s policy permits inline scripts', async () => {
    const policy = "script-src 'self' 'unsafe-inline'";
    const ruled = { ...CANONICAL, headers: { 'Content-Security-Policy': policy } };
    const manifest = await publishedFor(bundleOf([finished('/static')], [ruled]));

    expect(manifest.routes['/static']?.cspUnsafeInline).toBe(true);
    expect(manifest.routes['/static']?.headers).not.toHaveProperty('content-security-policy');
  });
});
