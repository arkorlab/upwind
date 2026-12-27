import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { wranglerConfig, workspaceConfig, writeConfig } from '../../src/account/opennext.ts';
import { packageOf, projectOf } from '../../src/account/project.ts';

/** As the five fixtures of Next.js's suite that are workspaces hand themselves over. */
describe('where the application of a suite is', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function handedOver(files: Readonly<Record<string, unknown>>): string {
    const root = mkdtempSync(path.join(os.tmpdir(), 'upwind-project-'));
    dirs.push(root);
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), JSON.stringify(content));
    }
    return root;
  }

  it('is the directory itself for most', () => {
    const root = handedOver({
      'package.json': { scripts: { build: 'next build && pnpm post-build' } },
    });

    expect(projectOf(root)).toEqual({ app: '.', output: '.', isPackage: true });
    expect(packageOf(root)).toBe(root);
  });

  it('is the package a workspace builds', () => {
    const root = handedOver({
      'package.json': {
        scripts: { build: 'pnpm i && pnpm run --dir apps/web build && pnpm post-build' },
      },
      'apps/web/package.json': { scripts: { build: 'next build' } },
      'vercel.json': { outputDirectory: 'apps/web/.next' },
    });

    expect(projectOf(root)).toEqual({ app: 'apps/web', output: 'apps/web', isPackage: true });
    expect(packageOf(root)).toBe(path.join(root, 'apps/web'));
  });

  it('is the project Nx builds, whose output is elsewhere', () => {
    const root = handedOver({
      'package.json': { scripts: { build: 'rm -rf dist; nx run site:build && pnpm post-build' } },
      'apps/next/project.json': { name: 'site' },
      'vercel.json': { outputDirectory: 'dist/apps/next/.next' },
    });

    expect(projectOf(root)).toEqual({
      app: 'apps/next',
      output: 'dist/apps/next',
      isPackage: false,
    });
    expect(packageOf(root)).toBe(root);

    writeConfig(root, 'dt', []);
    const written: unknown = JSON.parse(readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8'));

    expect(written).toMatchObject({
      main: 'dist/apps/next/.open-next/worker.js',
      assets: { directory: 'dist/apps/next/.open-next/assets' },
    });
  });

  it('is the directory `next build` is given, or run in', () => {
    const given = handedOver({
      'package.json': { scripts: { build: 'pnpm next build apps/site && pnpm post-build' } },
      'vercel.json': { outputDirectory: 'apps/.next' },
    });
    const entered = handedOver({
      'package.json': {
        scripts: {
          build: 'pnpm run build-project-a && pnpm post-build',
          'build-project-a': 'cd project-a && next build',
        },
      },
      'vercel.json': { outputDirectory: 'project-a/.next' },
    });

    expect(projectOf(given)).toEqual({ app: 'apps/site', output: 'apps', isPackage: false });
    expect(projectOf(entered)).toEqual({
      app: 'project-a',
      output: 'project-a',
      isPackage: false,
    });
  });

  it('takes no argument of `next build` for a directory', () => {
    const root = handedOver({
      'package.json': { scripts: { build: 'next build --experimental-app-only' } },
    });

    expect(projectOf(root).app).toBe('.');
  });
});

describe('OpenNext’s configuration', () => {
  it('serves public files behind the application, as its guide says to', () => {
    expect(wranglerConfig('dt', [])['assets']).toEqual({
      directory: '.open-next/assets',
      binding: 'ASSETS',
      run_worker_first: true,
      html_handling: 'none',
      not_found_handling: 'none',
    });
  });

  it('says where the application of a workspace is', () => {
    const file = path.join(import.meta.dirname, '../../adapters/opennext/open-next.config.ts');
    const config = workspaceConfig(readFileSync(file, 'utf8'), 'apps/next', 'dist/apps/next');

    expect(config).toContain('const cloudflare = defineCloudflareConfig({');
    expect(config).toContain(
      'export default { ...cloudflare, ...{"appPath":"apps/next","buildOutputPath":"dist/apps/next","packageJsonPath":".","buildCommand":"exit 0"} };',
    );
  });
});
