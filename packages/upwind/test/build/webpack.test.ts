import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseBuildRequest } from '../../src/build/args.ts';
import { spawnBuild } from '../../src/build/run.ts';
import { ADAPTER_PATH_ENV } from '../../src/dev/adapter.ts';
import { projectWith } from '../deploy/project.ts';

/**
 * `upwind build --webpack`: the one flag of `next build`'s that is passed on. A project that had to
 * run `next build --webpack` itself got a build with no cache host named, and none a deploy takes.
 */
describe('a webpack build', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is asked for with --webpack, for either target, and is no part of a build that did not ask', () => {
    expect(parseBuildRequest(['--webpack'])).toStrictEqual({
      answer: undefined,
      options: { projectDir: path.resolve('.'), webpack: true },
    });
    expect(parseBuildRequest(['site', '--webpack', '--target=node'])).toStrictEqual({
      answer: undefined,
      options: { projectDir: path.resolve('site'), target: 'node', webpack: true },
    });
    expect(parseBuildRequest([])).toStrictEqual({
      answer: undefined,
      options: { projectDir: path.resolve('.') },
    });
  });

  it('keeps the requested bundler when reporting a build as JSON', () => {
    const options = ['--webpack', '--report', '--json', '--target=node', 'site'];

    expect(parseBuildRequest(options)).toStrictEqual({
      answer: undefined,
      options: {
        projectDir: path.resolve('site'),
        target: 'node',
        webpack: true,
        report: true,
        json: true,
      },
    });
  });

  it('still refuses the flags of `next build` that this command would ignore', () => {
    for (const flag of ['--turbopack', '--debug', '--profile', '--no-lint']) {
      expect(() => parseBuildRequest([flag])).toThrow(/Unknown option/u);
    }
  });

  it('runs the project’s `next build --webpack`, and `next build` where it was not asked for', async () => {
    const projectDir = projectWith({ adapterVersion: '0.4.0' });
    try {
      vi.stubEnv('VERCEL', '');
      vi.stubEnv(ADAPTER_PATH_ENV, '');
      const next = path.join(projectDir, 'node_modules/next');
      await mkdir(next);
      await writeFile(path.join(next, 'package.json'), JSON.stringify({ bin: './build.cjs' }));
      await writeFile(
        path.join(next, 'build.cjs'),
        "require('node:fs').writeFileSync('given', JSON.stringify(process.argv.slice(2)));",
      );
      const run = {
        env: { NODE_ENV: 'production' as const },
        extraEnv: { UPWIND_CACHE_HOST_MODULE: '/test/host' },
      };
      const given = async (): Promise<unknown> =>
        JSON.parse(await readFile(path.join(projectDir, 'given'), 'utf8'));

      await expect(spawnBuild({ projectDir, webpack: true }, run)).resolves.toBe(0);
      await expect(given()).resolves.toStrictEqual(['build', '--webpack', projectDir]);
      await expect(spawnBuild({ projectDir, target: 'node', webpack: true }, run)).resolves.toBe(0);
      await expect(given()).resolves.toStrictEqual(['build', '--webpack', projectDir]);
      await expect(spawnBuild({ projectDir }, run)).resolves.toBe(0);
      await expect(given()).resolves.toStrictEqual(['build', projectDir]);
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });
});
