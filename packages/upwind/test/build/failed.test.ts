import { mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { failedSince } from '../../src/build/failed.ts';
import { spawnBuild } from '../../src/build/run.ts';
import { ADAPTER_PATH_ENV } from '../../src/dev/adapter.ts';
import { projectWith } from '../deploy/project.ts';

/** What a failed build leaves of the one before it: its bundle, and a note that it is not the last. */

describe('a build that fails over an earlier one', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is noted beside the bundle until a build succeeds, and not where there is no bundle', async () => {
    vi.stubEnv('VERCEL', '');
    vi.stubEnv(ADAPTER_PATH_ENV, '');
    const projectDir = projectWith({ adapterVersion: '0.4.0' });
    const bundleDir = path.join(projectDir, '.arkor');
    const next = path.join(projectDir, 'node_modules/next');
    const run = {
      env: { NODE_ENV: 'production' as const },
      extraEnv: { UPWIND_CACHE_HOST_MODULE: '/test/host' },
    };
    const build = async (exitCode: number): Promise<number> => {
      await writeFile(path.join(next, 'build.cjs'), `process.exit(${String(exitCode)});`);
      return spawnBuild({ projectDir }, run);
    };
    try {
      await mkdir(next);
      await writeFile(path.join(next, 'package.json'), JSON.stringify({ bin: './build.cjs' }));

      await expect(build(3)).resolves.toBe(3);
      await expect(failedSince(bundleDir)).resolves.toBe(false);

      await mkdir(bundleDir);
      await writeFile(path.join(bundleDir, 'bundle.json'), '{}');

      await expect(build(1)).resolves.toBe(1);
      await expect(failedSince(bundleDir)).resolves.toBe(true);

      // A plain `next build` writes a bundle after it, and knows nothing of the note.
      const later = new Date(Date.now() + 60_000);
      await utimes(path.join(bundleDir, 'bundle.json'), later, later);

      await expect(failedSince(bundleDir)).resolves.toBe(false);

      await build(1);

      await expect(build(0)).resolves.toBe(0);
      await expect(failedSince(bundleDir)).resolves.toBe(false);
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });
});
