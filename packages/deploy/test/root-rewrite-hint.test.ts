import { type DeploymentBundle, deploymentBundleSchema } from '@stayingupwind/core/bundle';
import {
  documentRewriteEntry,
  findRouteEntry,
  parseProjectManifest,
} from '@stayingupwind/core/manifest';
import { describe, expect, it } from 'vitest';

import { fixtureBundle, rootPrerender, staticPrerender } from '../../core/test/fixtures/bundle.ts';
import { assembleManifest } from '../src/manifest.ts';

const ROUTE = '/[language]';
const MEMBER = '/welcome';

/** The build emitted a concrete member as well as a complete static page. */
function build(member = MEMBER, bundle = fixtureBundle()) {
  return {
    ...bundle,
    entrypoints: [...bundle.entrypoints, { id: ROUTE, pathname: ROUTE, kind: 'app-page' as const }],
    prerenders: [
      ...bundle.prerenders,
      { ...rootPrerender(), id: member, pathname: member, route: ROUTE, parentOutputId: ROUTE },
    ],
  };
}

async function publish(bundle: DeploymentBundle) {
  const result = await assembleManifest({
    bundle: deploymentBundleSchema.parse(bundle),
    previous: undefined,
    projectId: 'rewrite',
    runId: 'run',
    originHost: 'app.example',
    deploymentId: bundle.deploymentId,
    fingerprint: {
      dplId: bundle.deploymentId,
      assetSetHash: 'assets',
      observedAt: bundle.generatedAt,
    },
    app: { deploymentId: bundle.deploymentId, scriptName: 'application' },
    generatedAt: bundle.generatedAt,
    encodings: new Map(),
    preloads: {},
    recoverySource: "'sha256-recovery'",
  });
  if (result.kind !== 'assembled') throw new Error(result.reason);
  return parseProjectManifest(result.serialized);
}

describe('publication of a document rewrite hint', () => {
  it('publishes one prefix pair for the concrete resumable member', async () => {
    const documentRewriteHint = { fromPrefix: '/enter', toPrefix: MEMBER };
    const manifest = await publish({ ...build(), documentRewriteHint, rootRewriteHint: MEMBER });

    expect(manifest.documentRewriteHint).toStrictEqual(documentRewriteHint);
    expect(manifest.rootRewriteHint).toBe(MEMBER);
  });

  it('drops only the prefixes without a resumable destination', async () => {
    const good = { fromPrefix: '/source', toPrefix: MEMBER };
    const bad = { fromPrefix: '/unused', toPrefix: '/unpublished' };
    const manifest = await publish({ ...build(), documentRewriteHints: [bad, good] });

    expect(manifest.documentRewriteHints).toStrictEqual([good]);
    await expect(publish({ ...build(), documentRewriteHints: [bad] })).resolves.not.toHaveProperty(
      'documentRewriteHints',
    );
  });

  it.each([
    { member: '/café', toPrefix: '/caf%C3%A9' },
    { member: '/café', toPrefix: '/caf%c3%a9' },
    { member: '/café/setup', toPrefix: '/caf%C3%A9' },
    { member: '/guides/café', toPrefix: '/guides' },
  ])('publishes $toPrefix when $member is the only matching page', async ({ member, toPrefix }) => {
    const documentRewriteHint = { fromPrefix: '/start', toPrefix };
    const manifest = await publish({ ...build(member), documentRewriteHint });

    expect(manifest.routes[member]?.cache?.delivery).toBe('resume');
    expect(manifest.documentRewriteHint).toStrictEqual(documentRewriteHint);
  });

  it.each([
    { toPrefix: '/b%61se/en/guides', published: false },
    { toPrefix: '/b%61se', published: false },
    { toPrefix: '/base/%65n/guides', published: false },
    { toPrefix: '/base/en/gu%69des', published: true },
    { toPrefix: '/base/en/guides', published: true },
  ])(
    'checks the configured spelling of $toPrefix against the router',
    async ({ toPrefix, published }) => {
      const member = '/base/en/guides/café';
      const bundle = build(member, fixtureBundle({ basePath: '/base', i18n: true }));
      const documentRewriteHint = { fromPrefix: '/start', toPrefix };
      const manifest = await publish({ ...bundle, documentRewriteHint });

      expect(manifest.routes[member]?.cache?.delivery).toBe('resume');
      expect(manifest.documentRewriteHint).toStrictEqual(
        published ? documentRewriteHint : undefined,
      );
    },
  );

  it('keeps alternative suffix spellings that can reach a shadowed resumable member', async () => {
    const member = '/guides/café';
    const shadow = '/guides/caf%C3%A9';
    const bundle = build(member);
    const withShadow = {
      ...bundle,
      prerenders: [
        ...bundle.prerenders,
        {
          ...staticPrerender(),
          id: shadow,
          pathname: shadow,
          route: shadow,
          parentOutputId: shadow,
        },
      ],
      entrypoints: [
        ...bundle.entrypoints,
        { id: shadow, pathname: shadow, kind: 'app-page' as const },
      ],
    };
    const documentRewriteHint = { fromPrefix: '/start', toPrefix: '/guides' };
    const manifest = await publish({ ...withShadow, documentRewriteHint });
    const fixed = await publish({
      ...withShadow,
      documentRewriteHint: { fromPrefix: '/start', toPrefix: shadow },
    });

    expect(findRouteEntry(manifest, shadow)?.pathname).toBe(shadow);
    expect(documentRewriteEntry(manifest, shadow)).toBeUndefined();
    expect(documentRewriteEntry(manifest, '/guides/caf%c3%a9')?.pathname).toBe(member);
    expect(manifest.documentRewriteHint).toStrictEqual(documentRewriteHint);
    expect(fixed).not.toHaveProperty('documentRewriteHint');
  });

  it.each(['/guides/a%2Fb', '/guides/a%252Fb', '/guides/%5Bslug%5D'])(
    'omits the prefix when the only descendant is ambiguous: %s',
    async (member) => {
      const manifest = await publish({
        ...build(member),
        documentRewriteHint: { fromPrefix: '/start', toPrefix: '/guides' },
      });

      expect(manifest).not.toHaveProperty('documentRewriteHint');
    },
  );

  it.each(['/absent', '/wel', '/static', '/items'])(
    'omits a prefix with no matching concrete resumable page under %s',
    async (toPrefix) => {
      const manifest = await publish({
        ...build(),
        documentRewriteHint: { fromPrefix: '/enter', toPrefix },
      });

      expect(manifest).not.toHaveProperty('documentRewriteHint');
    },
  );
});

describe('publication of a root rewrite hint', () => {
  it('carries the exact resumable member even when its source route is dynamic', async () => {
    const manifest = await publish({ ...build(), rootRewriteHint: MEMBER });

    expect(manifest.rootRewriteHint).toBe(MEMBER);
    expect(manifest.routes[MEMBER]?.cache?.delivery).toBe('resume');
  });

  it.each([undefined, '/absent', '/static', '/items/unbuilt', '/welcome/'])(
    'omits %s when it does not name an exact resumable document in this publication',
    async (rootRewriteHint) => {
      const manifest = await publish({ ...build(), rootRewriteHint });

      expect(manifest).not.toHaveProperty('rootRewriteHint');
    },
  );
});
