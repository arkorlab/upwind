import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import {
  findRouteEntry,
  parseProjectManifest,
  type ProjectManifest,
  serializeManifest,
} from '@stayingupwind/core/manifest';
import { describe, expect, it } from 'vitest';

/* eslint import-x/no-relative-packages: "off" -- The core package keeps its fixtures to its own tests. */
import { fixtureBundle } from '../../core/test/fixtures/bundle.ts';
import { assembleManifest } from '../src/manifest.ts';

/**
 * What a deploy says of the paths its build's pages are asked for by (`spelledSegments`): the edge
 * reads a path as Next.js's router does only where the manifest says so, and what the application
 * named itself is found by the path that writes it as a URL does. A manifest that said nothing had a
 * page served where a rule of `next.config`, or a middleware, for that page had not held.
 */

/** The manifest a deploy of `bundle` publishes, read back as an edge reads it. */
async function published(bundle: DeploymentBundle): Promise<ProjectManifest> {
  const assembled = await assembleManifest({
    bundle,
    previous: undefined,
    projectId: 'spelled',
    runId: 'run',
    originHost: 'spelled.example',
    deploymentId: bundle.deploymentId,
    fingerprint: {
      dplId: bundle.deploymentId,
      assetSetHash: 'assets',
      observedAt: bundle.generatedAt,
    },
    app: { deploymentId: bundle.deploymentId, scriptName: 'app' },
    generatedAt: bundle.generatedAt,
    encodings: new Map(),
    preloads: {},
    recoverySource: "'sha256-recovery'",
    nextVersionJudged: true,
  });
  if (assembled.kind !== 'assembled') throw new Error(assembled.reason);
  return parseProjectManifest(serializeManifest(assembled.manifest));
}

describe('the segments a published manifest says an application’s routes write out', () => {
  it('are the ones an encoder of a value would escape', async () => {
    const bundle = fixtureBundle();
    const team = { id: '/@team/[id]', kind: 'app-page', pathname: '/@team/[id]' } as const;
    const manifest = await published({ ...bundle, entrypoints: [...bundle.entrypoints, team] });

    expect(manifest.spelledSegments).toStrictEqual(['@team']);
  });

  it('are none, and said to be, for a build that writes out no such segment', async () => {
    const manifest = await published(fixtureBundle());

    expect(manifest.spelledSegments).toStrictEqual([]);
    expect(findRouteEntry(manifest, '/')).toBeDefined();
    expect(findRouteEntry(manifest, '/%2F')).toBeUndefined();
  });

  it('are not said for a static export, whose files are found by the path decoded', async () => {
    const manifest = await published({ ...fixtureBundle(), entrypoints: [], prerenders: [] });

    expect(manifest.spelledSegments).toBeUndefined();
  });
});
