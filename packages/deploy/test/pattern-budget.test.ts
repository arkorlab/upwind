import {
  BuildPatternBudget,
  BuildPatternBudgetExceededError,
  type DeploymentBundle,
} from '@stayingupwind/core/bundle';
import { describe, expect, it, vi } from 'vitest';

import { FALLBACK_PAGE, fallbackBundle } from '../../core/test/fallback-pages-fixtures.ts';
import { fixtureBundle, rootPrerender } from '../../core/test/fixtures/bundle.ts';
import { type DeployTarget, stageDeployment } from '../src/deploy.ts';
import { assembleManifest } from '../src/manifest.ts';
import { shellsOf } from '../src/shells.ts';

/** 2026-10-20T00:00:00.000Z, as the clock a staging reads gives it. */
const STAGED_AT = 1_792_454_400_000;

function assemble(bundle: DeploymentBundle) {
  return assembleManifest({
    bundle,
    previous: undefined,
    projectId: 'pattern-budget',
    runId: 'run',
    originHost: 'patterns.example',
    deploymentId: bundle.deploymentId,
    fingerprint: {
      dplId: bundle.deploymentId,
      assetSetHash: 'assets',
      observedAt: bundle.generatedAt,
    },
    app: { deploymentId: bundle.deploymentId, scriptName: 'patterns-app' },
    generatedAt: bundle.generatedAt,
    encodings: new Map(),
    preloads: {},
    recoverySource: "'sha256-recovery'",
    runtimeCache: false,
    nextVersionJudged: true,
  });
}

function expensiveBundle(kind: 'middleware' | 'policy'): DeploymentBundle {
  const pathname = `/${'a'.repeat(200)}b`;
  const bundle = fixtureBundle();
  bundle.entrypoints = [{ id: pathname, pathname, kind: 'app-page' }];
  bundle.prerenders = [
    { ...rootPrerender(), id: pathname, pathname, route: pathname, parentOutputId: pathname },
  ];
  const rule = { sourceRegex: '^/a*a*a*a*!$' };
  if (kind === 'middleware') bundle.middleware = { matchers: [rule] };
  else
    bundle.routing.beforeMiddleware = [
      {
        ...rule,
        has: [{ type: 'header', key: 'x-policy' }],
        headers: { 'content-security-policy': "script-src 'none'" },
      },
    ];

  return bundle;
}

/** The budget that each pattern `work` runs is held to. */
async function budgetsOf(work: () => unknown): Promise<unknown[]> {
  const test = vi.spyOn(BuildPatternBudget.prototype, 'test');
  const exec = vi.spyOn(BuildPatternBudget.prototype, 'exec');
  try {
    await work();
    return [...test.mock.contexts, ...exec.mock.contexts];
  } finally {
    test.mockRestore();

    exec.mockRestore();
  }
}

/** A Pages Router build whose header rule costs more on a fallback route's name than a test may. */
function costlyFallback(): DeploymentBundle {
  const pathname = `/${'a'.repeat(200)}/[slug]`;
  const base = fallbackBundle();
  return {
    ...base,
    routing: {
      ...base.routing,
      onMatch: [{ sourceRegex: '^/(.*)(.*)(.*)(.*)!$', headers: { 'x-page': 'yes' } }],
    },
    entrypoints: [{ id: 'page', kind: 'pages', pathname }],
    prerenders: [{ ...FALLBACK_PAGE, id: pathname, pathname, route: pathname }],
  };
}

describe('manifest assembly pattern refusals', () => {
  it('assembles many document paths beside an affordable static-asset header rule', async () => {
    const bundle = fixtureBundle();
    const page = rootPrerender();
    const pathnames = Array.from(
      { length: 1500 },
      (_, index) => `/en/acme/docs/${'reference-section/'.repeat(5)}page-${index}`,
    );
    bundle.entrypoints = pathnames.map((pathname) => {
      return {
        id: pathname,
        pathname,
        kind: 'app-page',
      };
    });
    bundle.prerenders = pathnames.map((pathname) => {
      return {
        ...page,
        id: pathname,
        pathname,
        route: pathname,
        parentOutputId: pathname,
      };
    });
    bundle.routing.beforeMiddleware.push({
      sourceRegex:
        '/_next/static/(?:[^/]+/pages|pages|chunks|immutable|runtime|css|image|media|build-example)/.+',
      headers: { 'cache-control': 'public, max-age=31536000, immutable' },
    });

    const assembled = await assemble(bundle);

    expect(assembled.kind).toBe('assembled');
    expect(assembled).toHaveProperty('routes.length', pathnames.length);
  });

  it.each(['middleware', 'policy'] as const)('refuses an expensive %s expression', async (kind) => {
    const bundle = expensiveBundle(kind);

    await expect(assemble(bundle)).resolves.toStrictEqual({
      kind: 'refused',
      reason: 'the build exceeds the routing pattern execution budget',
    });
  });

  it('passes one context through header, rewrite and routing assembly', async () => {
    const contexts = await budgetsOf(async () => {
      expect((await assemble(fixtureBundle())).kind).toBe('assembled');
    });

    expect(contexts.length).toBeGreaterThan(1);
    expect(new Set(contexts).size).toBe(1);
  });
});

/** What a deployment stores for the edge is judged ahead of the assembly, by the same patterns. */
describe('staged shells pattern refusals', () => {
  it('judges every page, segment and payload within one budget', async () => {
    const contexts = await budgetsOf(() => {
      expect(shellsOf(fixtureBundle())).not.toHaveLength(0);
    });

    expect(contexts.length).toBeGreaterThan(1);
    expect(new Set(contexts).size).toBe(1);
  });

  it('refuses the fallback route of a build whose header rule costs too much', () => {
    expect(() => shellsOf(costlyFallback())).toThrow(BuildPatternBudgetExceededError);
  });

  it('stages no part of such a build, and says why', async () => {
    const bundle = costlyFallback();
    const write = vi.fn(() => Promise.reject(new Error('written')));
    const read = vi.fn(() => Promise.reject(new Error('read')));
    const target: DeployTarget = {
      blobs: { uploaded: true, read },
      bucket: { get: read, put: write },
      edgeState: { get: read, put: write },
      cache: { seedScope: write, seedEntries: write },
    };
    const staged = stageDeployment(target, {
      bundle,
      json: JSON.stringify(bundle),
      projectId: 'pattern-budget',
      runId: 'run',
      originHost: 'patterns.example',
      environment: 'production',
      owner: 'owner',
      app: { deploymentId: bundle.deploymentId, scriptName: 'patterns-app' },
      recoverySource: "'sha256-recovery'",
      now: () => STAGED_AT,
    });

    await expect(staged).rejects.toMatchObject({
      name: 'DeployRefusalError',
      code: 'bundle_invalid',
      message: 'the build exceeds the routing pattern execution budget',
    });
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });
});
