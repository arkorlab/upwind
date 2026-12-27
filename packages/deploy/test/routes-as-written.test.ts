import { type DeploymentBundle, deploymentBundleSchema } from '@stayingupwind/core/bundle';
import {
  findRouteEntry,
  isExactPathname,
  parseProjectManifest,
  type ProjectManifest,
} from '@stayingupwind/core/manifest';
import { describe, expect, it } from 'vitest';

import { fixtureBundle, rootPrerender } from '../../core/test/fixtures/bundle.ts';
import { assembleManifest } from '../src/manifest.ts';

const PAGE = '/a b';

/** The fixture's build with a page whose name a URL does not write as it is. */
function build(extra: Partial<DeploymentBundle> = {}): DeploymentBundle {
  const bundle = fixtureBundle();
  return {
    ...bundle,
    entrypoints: [...bundle.entrypoints, { id: PAGE, pathname: PAGE, kind: 'app-page' as const }],
    prerenders: [
      ...bundle.prerenders,
      { ...rootPrerender(), id: PAGE, pathname: PAGE, route: PAGE, parentOutputId: PAGE },
    ],
    ...extra,
  };
}

/** The manifest as the edge reads it back. */
async function published(bundle: DeploymentBundle): Promise<ProjectManifest> {
  const result = await assembleManifest({
    bundle: deploymentBundleSchema.parse(bundle),
    previous: undefined,
    projectId: 'as-written',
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

describe('a deployment whose Functions read a path as Next.js does', () => {
  it('is published as one, and has its page found by the one path a URL writes', async () => {
    const manifest = await published(build({ routesAsWritten: 1 }));

    expect(manifest.routesAsWritten).toBe(true);
    expect(findRouteEntry(manifest, '/a%20b')?.pathname).toBe(PAGE);
    expect(findRouteEntry(manifest, '/%61%20b')).toBeUndefined();
  });

  /**
   * What an earlier adapter built: its Functions may find the page by any spelling of its name, and
   * answer a path that is no URL's of the page themselves.
   */
  it('is not told from an earlier one by anything but the build saying so', async () => {
    const manifest = await published(build());

    expect(manifest).not.toHaveProperty('routesAsWritten');
    expect(findRouteEntry(manifest, '/a%20b')?.pathname).toBe(PAGE);
    expect(findRouteEntry(manifest, '/%61%20b')).toBeUndefined();
    expect(isExactPathname(manifest, '/%61%20b')).toBe(true);
  });
});
