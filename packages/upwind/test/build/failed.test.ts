import { mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { failedSince } from '../../src/build/failed.ts';
import { spawnBuild } from '../../src/build/run.ts';
import { ADAPTER_PATH_ENV } from '../../src/dev/adapter.ts';
import { projectWith } from '../deploy/project.ts';

/** What a failed build leaves of the one before it: its bundle, and a note that it is not the last. */

describe('a build that fails over an earlier one', () => {
  const work = { dir: '' };
  const next = (file: string): string => path.join(work.dir, 'node_modules/next', file);
  const bundleDir = (): string => path.join(work.dir, '.arkor');
  const bundle = (): string => path.join(bundleDir(), 'bundle.json');

  /** A build whose `next build` only exits, with this code. */
  async function build(exitCode: number): Promise<number> {
    await writeFile(next('build.cjs'), `process.exit(${String(exitCode)});`);
    return spawnBuild(
      { projectDir: work.dir },
      {
        env: { NODE_ENV: 'production' },
        extraEnv: { UPWIND_CACHE_HOST_MODULE: '/test/host' },
      },
    );
  }

  /** As if the bundle had been written this many seconds from now. */
  async function writtenIn(seconds: number): Promise<void> {
    const at = new Date(Date.now() + seconds * 1000);
    await utimes(bundle(), at, at);
  }

  beforeEach(async () => {
    vi.stubEnv('VERCEL', '');
    vi.stubEnv(ADAPTER_PATH_ENV, '');
    work.dir = projectWith({ adapterVersion: '0.4.0' });
    await mkdir(next(''));
    await writeFile(next('package.json'), JSON.stringify({ bin: './build.cjs' }));
    await mkdir(bundleDir());
    await writeFile(bundle(), '{}');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(work.dir, { recursive: true, force: true });
  });

  it('is noted beside the bundle until a build writes another', async () => {
    await expect(build(1)).resolves.toBe(1);
    await expect(failedSince(bundleDir())).resolves.toBe(true);

    // A plain `next build` writes a bundle after it, and knows nothing of the note.
    await writtenIn(60);

    await expect(failedSince(bundleDir())).resolves.toBe(false);
  });

  it('is not noted where there is no bundle', async () => {
    await rm(bundle());

    await expect(build(3)).resolves.toBe(3);

    await writeFile(bundle(), '{}');

    await expect(failedSince(bundleDir())).resolves.toBe(false);
  });

  it('is noted where the build could not be started', async () => {
    await writeFile(next('package.json'), '{}');

    await expect(build(0)).rejects.toThrow(/declares no `next` command/u);
    await expect(failedSince(bundleDir())).resolves.toBe(true);
  });

  it('stays noted after a build that ends well and writes no bundle', async () => {
    await writtenIn(-60);
    await build(1);

    // As with an adapter of the project's own: the bundle is as old as it was.
    await expect(build(0)).resolves.toBe(0);
    await expect(failedSince(bundleDir())).resolves.toBe(true);
  });
});
