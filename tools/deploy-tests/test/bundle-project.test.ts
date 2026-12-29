import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it, onTestFinished } from 'vitest';

import { bundleProject } from '../src/bundle-project.ts';

const DEPLOYMENT = 'dpl_4GHrBzjL5kp57E6xpwYdK';
/** The id of the build alone, which its server keeps its cache under. */
const BUILD = 'dpl_7yTqMZ3nWc2RsVbXgKdPh';
const ANOTHER = 'dpl_9fJkNpQrStUvWxYzAbCdE';

/** An application with the files of a build at these paths, each saying which deployment it is. */
function application(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'upwind-bundle-project-'));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  for (const [file, deploymentId] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), JSON.stringify({ deploymentId }));
  }
  return root;
}

describe('where a build of an application is', () => {
  it('is by the deployment its bundle names, for Cloudflare', async () => {
    const root = application({
      '.arkor/bundle.json': ANOTHER,
      'apps/web/.arkor/bundle.json': DEPLOYMENT,
    });

    await expect(bundleProject(root, DEPLOYMENT)).resolves.toBe(path.join(root, 'apps/web'));
  });

  it('is by the deployment its manifest names, for Node.js, and not by the build’s own id', async () => {
    const root = application({
      '.arkor/node/manifest.json': DEPLOYMENT,
      '.arkor/node/runtime.json': BUILD,
    });

    await expect(bundleProject(root, DEPLOYMENT, 'node')).resolves.toBe(root);
    await expect(bundleProject(root, BUILD, 'node')).rejects.toThrow(
      `the build wrote no bundle for ${BUILD}`,
    );
  });

  it('is refused where two are of the deployment, or none is', async () => {
    const twice = application({
      '.arkor/bundle.json': DEPLOYMENT,
      'apps/web/.arkor/bundle.json': DEPLOYMENT,
    });

    await expect(bundleProject(twice, DEPLOYMENT)).rejects.toThrow('in more than one place');
    await expect(bundleProject(application({}), DEPLOYMENT)).rejects.toThrow('wrote no bundle');
  });
});
