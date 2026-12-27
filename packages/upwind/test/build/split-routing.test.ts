import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { UPWIND_CACHE_HOST_MODULE_ENV } from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BuildOptions } from '../../src/build/args.ts';
import { type BuildRun, spawnBuild } from '../../src/build/run.ts';
import { ADAPTER_PATH_ENV } from '../../src/dev/adapter.ts';
import { ownVersion } from '../../src/manifest.ts';
import { projectWith } from '../deploy/project.ts';

/**
 * What a build is told it may do with the application's routes: that they may be in Workers of their
 * own, and that they may be split by size, which is only for a build this command serves itself.
 */

const BOTH = { routing: '1', bySize: '1' };
const ROUTING = { routing: '1', bySize: '' };
const NEITHER = { bySize: '' };
/** A host with a cache of its own, which takes the bundle and serves it itself. */
const OWN_HOST: BuildRun = { extraEnv: { [UPWIND_CACHE_HOST_MODULE_ENV]: '/its/own/host.mjs' } };
const DEPLOY: BuildRun = { ...OWN_HOST, forDeploy: true };

describe('the splitting a CLI build is told of', () => {
  let projectDir: string;

  /** What a build of that kind hands `next build`, which this project's writes down. */
  async function told(run: BuildRun, options: Partial<BuildOptions> = {}): Promise<unknown> {
    const env: NodeJS.ProcessEnv = { NODE_ENV: 'production', ...run.env };
    const code = await spawnBuild({ projectDir, ...options }, { ...run, env });

    expect(code).toBe(0);

    return JSON.parse(await readFile(path.join(projectDir, 'told.json'), 'utf8')) as unknown;
  }

  beforeEach(async () => {
    vi.stubEnv('VERCEL', '');
    vi.stubEnv(ADAPTER_PATH_ENV, '');
    vi.stubEnv(UPWIND_CACHE_HOST_MODULE_ENV, '');
    projectDir = projectWith({ adapterVersion: await ownVersion() });
    const next = path.join(projectDir, 'node_modules/next');
    await mkdir(next);
    await writeFile(path.join(next, 'package.json'), JSON.stringify({ bin: './build.cjs' }));
    await writeFile(
      path.join(next, 'build.cjs'),
      `require('node:fs').writeFileSync('told.json', JSON.stringify({ routing: process.env.UPWIND_BUILD_SPLIT_ROUTING,
        bySize: process.env.UPWIND_BUILD_SPLIT_BY_SIZE,
      }));`,
    );
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(projectDir, { recursive: true, force: true });
  });

  it('is both kinds for a deploy, and for a build with no cache host but its own', async () => {
    await expect(told(DEPLOY)).resolves.toStrictEqual(BOTH);
    await expect(told({})).resolves.toStrictEqual(BOTH);
  });

  it('is not by size for a host that names a cache host of its own', async () => {
    await expect(told(OWN_HOST)).resolves.toStrictEqual(ROUTING);
    await expect(
      told({
        env: { NODE_ENV: 'production', [UPWIND_CACHE_HOST_MODULE_ENV]: '/its/own/host.mjs' },
      }),
    ).resolves.toStrictEqual(ROUTING);
  });

  it('is neither for the Node.js target, nor in a build that is Vercel’s', async () => {
    await expect(told({}, { target: 'node' })).resolves.toStrictEqual(NEITHER);

    vi.stubEnv('VERCEL', '1');

    await expect(told({})).resolves.toStrictEqual(NEITHER);
    await expect(told(DEPLOY)).resolves.toStrictEqual(BOTH);
  });

  it('is a deploy’s however the project’s own adapter is named', async () => {
    const own = path.join(projectDir, 'node_modules/@stayingupwind/adapter');
    const link = path.join(projectDir, 'linked-adapter');
    await symlink(own, link, 'junction');

    for (const named of [
      path.join(own, 'index.js'),
      path.join(link, 'index.js'),
      '@stayingupwind/adapter',
    ]) {
      vi.stubEnv(ADAPTER_PATH_ENV, named);

      await expect(told(DEPLOY)).resolves.toStrictEqual(BOTH);
      // One that `upwind build` was named is configured by whoever named it, as before.
      await expect(told({})).resolves.toStrictEqual(NEITHER);
    }
  });

  it('is neither for an adapter of the project’s or the host’s own making', async () => {
    const custom = path.join(projectDir, 'custom-adapter.js');
    await writeFile(custom, 'module.exports = {};');
    vi.stubEnv(ADAPTER_PATH_ENV, custom);

    await expect(told({})).resolves.toStrictEqual(NEITHER);
    await expect(told(DEPLOY)).resolves.toStrictEqual(NEITHER);

    vi.stubEnv(ADAPTER_PATH_ENV, path.join(projectDir, 'no-such-adapter.js'));

    await expect(told(DEPLOY)).resolves.toStrictEqual(NEITHER);
  });

  it('is not what a build around this one was told', async () => {
    const around = { NODE_ENV: 'production' as const, UPWIND_BUILD_SPLIT_BY_SIZE: '1' };

    await expect(told({ ...OWN_HOST, env: around })).resolves.toStrictEqual(ROUTING);
    await expect(told({ env: around }, { target: 'node' })).resolves.toStrictEqual(NEITHER);
  });
});
