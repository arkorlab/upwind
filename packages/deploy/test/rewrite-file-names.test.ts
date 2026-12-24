import type { DeploymentBundle, StaticFile } from '@stayingupwind/core/bundle';
import {
  parseProjectManifest,
  type ProjectManifest,
  staticFileKey,
} from '@stayingupwind/core/manifest';
import { describe, expect, it } from 'vitest';

import { fixtureBundle } from '../../core/test/fixtures/bundle.ts';
import { assembleManifest } from '../src/manifest.ts';

/** Too large to travel with the Function, so the edge answers a rewrite to it. */
const LARGE = 100_000_000;

function largeFile(file: StaticFile): StaticFile {
  const blob = { ...file.blob, byteLength: LARGE };
  return { ...file, pathname: '/icon%402x.png', blob, public: true };
}

/** The manifest a deploy of `bundle` publishes, as the edge reads it back. */
async function deployedManifestOf(bundle: DeploymentBundle): Promise<ProjectManifest> {
  const { buildId, deploymentId, generatedAt } = bundle;
  const assembled = await assembleManifest({
    bundle,
    previous: undefined,
    projectId: 'icons',
    runId: 'run',
    originHost: 'icons.example',
    deploymentId,
    fingerprint: {
      dplId: deploymentId,
      buildId,
      assetSetHash: 'assets',
      observedAt: generatedAt,
    },
    app: { deploymentId, scriptName: 'icons-app' },
    generatedAt,
    encodings: new Map(),
    preloads: {},
    recoverySource: "'sha256-recovery'",
    runtimeCache: false,
    nextVersionJudged: true,
  });
  if (assembled.kind !== 'assembled') throw new Error(assembled.reason);
  return parseProjectManifest(assembled.serialized);
}

describe('the files of a deployed manifest, asked for by a name written unescaped', () => {
  it('finds a file of public/, and no rewrite’s source, which its rule alone matches', async () => {
    const bundle = fixtureBundle();
    bundle.staticFiles = bundle.staticFiles.slice(0, 1).map((file) => largeFile(file));
    bundle.routing.beforeMiddleware = [];
    bundle.routing.beforeFiles = [
      {
        source: '/download%40latest',
        sourceRegex: '^/download%40latest$',
        destination: '/icon@2x.png',
      },
    ];
    const manifest = await deployedManifestOf(bundle);

    expect(staticFileKey(manifest, '/icon@2x.png')).toBe('/icon%402x.png');
    expect(staticFileKey(manifest, '/download%40latest')).toBe('/download%40latest');
    expect(staticFileKey(manifest, '/download@latest')).toBeUndefined();
  });
});
