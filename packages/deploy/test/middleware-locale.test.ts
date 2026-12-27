import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { describe, expect, it } from 'vitest';

/* eslint import-x/no-relative-packages: "off" -- The core package keeps its fixtures to its own tests. */
import { fixtureBundle, ROOT_SHELL } from '../../core/test/fixtures/bundle.ts';
import { assembleManifest } from '../src/manifest.ts';

const HINT = '</style.css>; rel=preload; as=style';
const LOCALE = String.raw`(?:\/((?!_next\/)[^/.]{1,}))`;

/** The hints the root's route is published with, behind a middleware with `sourceRegex`. */
async function hintsBehind(sourceRegex: string, i18n: boolean) {
  const bundle: DeploymentBundle = {
    ...fixtureBundle({ i18n }),
    middleware: { matchers: [{ sourceRegex }] },
  };
  const result = await assembleManifest({
    bundle,
    previous: undefined,
    projectId: 'site',
    runId: 'run',
    originHost: 'site.example',
    deploymentId: bundle.deploymentId,
    fingerprint: {
      dplId: bundle.deploymentId,
      assetSetHash: 'assets',
      observedAt: bundle.generatedAt,
    },
    app: { deploymentId: bundle.deploymentId, scriptName: 'app' },
    generatedAt: bundle.generatedAt,
    encodings: new Map(),
    preloads: { [ROOT_SHELL.sha256]: [HINT] },
    recoverySource: "'sha256-recovery'",
    nextVersionJudged: true,
  });
  if (result.kind !== 'assembled') throw new Error(result.reason);
  return result.manifest.routes['/']?.preloads;
}

/**
 * A page behind a middleware is published without the hints an early answer would send, since the
 * edge has the middleware answer first: read as the edge reads its matchers.
 */
describe('the hints of a page whose middleware asks for a locale', () => {
  const root = String.raw`^(?:\/(_next\/data\/[^/]{1,}))?${LOCALE}(|\.json|\/?index)?[\/#\?]?$`;

  it('are left out where the page is asked for without one', async () => {
    await expect(hintsBehind(root, true)).resolves.toBeUndefined();
  });

  it('are kept where the middleware covers another page', async () => {
    await expect(hintsBehind(String.raw`^${LOCALE}\/account$`, true)).resolves.toStrictEqual([
      HINT,
    ]);
    await expect(hintsBehind(root, false)).resolves.toStrictEqual([HINT]);
  });
});
