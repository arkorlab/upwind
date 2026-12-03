import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { spawnBuild } from '../../src/build/run.ts';
import { ADAPTER_PATH_ENV } from '../../src/dev/adapter.ts';
import { projectWith } from '../deploy/project.ts';

describe('the split routing available to a CLI build', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('advertises routing to the default Workers adapter and size-based splitting only on deploy', async () => {
    const projectDir = projectWith({ adapterVersion: '0.4.0' });
    try {
      vi.stubEnv('VERCEL', '');
      vi.stubEnv(ADAPTER_PATH_ENV, '');
      const next = path.join(projectDir, 'node_modules/next');
      await mkdir(next);
      await writeFile(path.join(next, 'package.json'), JSON.stringify({ bin: './build.cjs' }));
      await writeFile(
        path.join(next, 'build.cjs'),
        `require('node:fs').writeFileSync('capabilities', JSON.stringify({
          routing: process.env.UPWIND_BUILD_SPLIT_ROUTING,
          deploySplit: process.env.UPWIND_DEPLOY_FUNCTION_SPLIT,
        }));`,
      );
      const run = {
        env: { NODE_ENV: 'production' as const },
        extraEnv: { UPWIND_CACHE_HOST_MODULE: '/test/host' },
      };
      const capabilities = async (): Promise<unknown> =>
        JSON.parse(await readFile(path.join(projectDir, 'capabilities'), 'utf8'));

      await expect(spawnBuild({ projectDir }, run)).resolves.toBe(0);
      await expect(capabilities()).resolves.toStrictEqual({ routing: '1' });
      await expect(spawnBuild({ projectDir }, { ...run, forDeploy: true })).resolves.toBe(0);
      await expect(capabilities()).resolves.toStrictEqual({ routing: '1', deploySplit: '1' });
      await expect(spawnBuild({ projectDir, target: 'node' }, run)).resolves.toBe(0);
      await expect(capabilities()).resolves.toStrictEqual({});

      vi.stubEnv(
        ADAPTER_PATH_ENV,
        path.join(projectDir, 'node_modules/@stayingupwind/adapter/index.js'),
      );
      await expect(spawnBuild({ projectDir }, { ...run, forDeploy: true })).resolves.toBe(0);
      await expect(capabilities()).resolves.toStrictEqual({ routing: '1', deploySplit: '1' });

      vi.stubEnv(ADAPTER_PATH_ENV, '/another/adapter.js');

      await expect(spawnBuild({ projectDir }, run)).resolves.toBe(0);
      await expect(capabilities()).resolves.toStrictEqual({});
      await expect(spawnBuild({ projectDir }, { ...run, forDeploy: true })).resolves.toBe(0);
      await expect(capabilities()).resolves.toStrictEqual({});
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });
});
