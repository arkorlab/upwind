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
  return { ...file, pathname: '/icon%402x.png', blob };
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

  /**
   * A path under the asset prefix is read as one under the base path as it is configured, which a
   * URL would write escaped: what a URL keeps is asked of the file's own name alone.
   */
  it('finds one under the asset prefix, a base path past ASCII', async () => {
    const basePath = '/文書';
    // With `i18n`, whose builds store what the rules set on a file by each of its names.
    const base = fixtureBundle({
      i18n: true,
      basePath,
      beforeFiles: [
        {
          source: '/assets/_next/:path+',
          sourceRegex: String.raw`^\/assets\/_next(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))$`,
          destination: `${basePath}/_next/$1`,
        },
      ],
      headerRules: [
        {
          source: '/assets/_next/static/media/logo@2x.png',
          sourceRegex: String.raw`^\/assets\/_next\/static\/media\/logo@2x\.png(?:\/)?$`,
          headers: { 'X-Frame-Options': 'DENY' },
        },
      ],
    });
    const blob = { sha256: 'c'.repeat(64), byteLength: 3, contentType: 'image/png' };
    const logo = `${basePath}/_next/static/media/logo%402x.png`;
    const manifest = await deployedManifestOf({
      ...base,
      config: { ...base.config, assetPrefix: '/assets' },
      staticFiles: [{ pathname: logo, blob, immutable: false }],
    });

    expect(staticFileKey(manifest, '/assets/_next/static/media/logo@2x.png')).toBe(logo);
    expect(staticFileKey(manifest, '/assets/_next/static/media/logo%402x.png')).toBe(logo);
    expect(manifest.staticFiles?.[logo]?.unescaped?.assetPrefixHeaders).toMatchObject({
      'x-frame-options': 'DENY',
    });
    expect(manifest.staticFiles?.[logo]?.assetPrefixHeaders).not.toHaveProperty('x-frame-options');
  });
});
