import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { spawnBuild } from '../../src/build/run.ts';
import { ADAPTER_PATH_ENV } from '../../src/dev/adapter.ts';
import { projectWith } from '../deploy/project.ts';

describe('what a CLI build says its deployment can do', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is told to the default Workers adapter only', async () => {
    const projectDir = projectWith({ adapterVersion: '0.4.0' });
    try {
      vi.stubEnv('VERCEL', '');
      vi.stubEnv(ADAPTER_PATH_ENV, '');
      const next = path.join(projectDir, 'node_modules/next');
      await mkdir(next);
      await writeFile(path.join(next, 'package.json'), JSON.stringify({ bin: './build.cjs' }));
      await writeFile(
        path.join(next, 'build.cjs'),
        `const { UPWIND_BUILD_SPLIT_ROUTING: split, UPWIND_BUILD_NODE_CONTAINERS: containers } = process.env;
        require('node:fs').writeFileSync('capability', JSON.stringify({ split, containers }));`,
      );
      const run = {
        env: { NODE_ENV: 'production' as const },
        extraEnv: { UPWIND_CACHE_HOST_MODULE: '/test/host' },
      };
      const capability = async (): Promise<unknown> =>
        JSON.parse(await readFile(path.join(projectDir, 'capability'), 'utf8'));

      await expect(spawnBuild({ projectDir }, run)).resolves.toBe(0);
      await expect(capability()).resolves.toStrictEqual({ split: '1', containers: '0' });
      await expect(spawnBuild({ projectDir, target: 'node' }, run)).resolves.toBe(0);
      await expect(capability()).resolves.toStrictEqual({});

      vi.stubEnv(ADAPTER_PATH_ENV, '/another/adapter.js');

      await expect(spawnBuild({ projectDir }, run)).resolves.toBe(0);
      await expect(capability()).resolves.toStrictEqual({});

      // A host of its own may run Containers, which it alone knows.
      vi.stubEnv(ADAPTER_PATH_ENV, '');
      const hosted = {
        env: { NODE_ENV: 'production' as const, UPWIND_CACHE_HOST_MODULE: '/host' },
      };

      await expect(spawnBuild({ projectDir }, hosted)).resolves.toBe(0);
      await expect(capability()).resolves.toStrictEqual({ split: '1' });
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });
});
