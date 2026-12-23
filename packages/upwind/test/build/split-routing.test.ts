import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { BuildOptions } from '../../src/build/args.ts';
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
      const capabilities = async (options: BuildOptions, forDeploy = false): Promise<unknown> => {
        await expect(spawnBuild(options, { ...run, forDeploy })).resolves.toBe(0);

        return JSON.parse(await readFile(path.join(projectDir, 'capabilities'), 'utf8'));
      };
      const deploy = { routing: '1', deploySplit: '1' };

      await expect(capabilities({ projectDir })).resolves.toStrictEqual({ routing: '1' });
      await expect(capabilities({ projectDir }, true)).resolves.toStrictEqual(deploy);
      await expect(capabilities({ projectDir, target: 'node' })).resolves.toStrictEqual({});

      const stock = path.join(projectDir, 'node_modules/@stayingupwind/adapter');
      const link = path.join(projectDir, 'linked-adapter');
      await symlink(stock, link, 'junction');
      vi.stubEnv(ADAPTER_PATH_ENV, path.join(link, 'index.js'));

      await expect(capabilities({ projectDir }, true)).resolves.toStrictEqual(deploy);

      const custom = path.join(projectDir, 'custom-adapter.js');
      await writeFile(custom, 'module.exports = {};');
      vi.stubEnv(ADAPTER_PATH_ENV, custom);

      await expect(capabilities({ projectDir })).resolves.toStrictEqual({});
      await expect(capabilities({ projectDir }, true)).resolves.toStrictEqual({});
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });
});
