import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { NextAdapter } from 'next';
import { cloneObject } from 'next/dist/server/lib/clone-object.js';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { buildPlugins } from '../src/build-config.ts';
import { createAdapter, type UpwindPlugin } from '../src/index.ts';

const BUILD = {
  phase: 'phase-production-build',
  nextVersion: '16.5.3',
  projectDir: '/project',
} as const;

async function projectWith(source: string, file = 'upwind.config.ts'): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'upwind-plugins-'));
  onTestFinished(async () => rm(dir, { force: true, recursive: true }));
  await writeFile(path.join(dir, file), source);
  return dir;
}

describe('adapter plugins', () => {
  type ModifyConfig = NonNullable<NextAdapter['modifyConfig']>;
  type Config = Parameters<ModifyConfig>[0];

  afterEach(() => vi.unstubAllEnvs());

  it('runs project hooks after adapter hooks and before Upwind configures the build', async () => {
    const projectDir = await projectWith(`
      class Append {
        name = 'append';
        #entry = 'project';
        async modifyConfig(config, context) {
          await Promise.resolve();
          config.transpilePackages.push(this.#entry, context.target, context.projectDir);
        }
      }
      export default async () => ({
        plugins: [
          new Append(),
          { name: 'last', modifyConfig(config) {
            config.transpilePackages.push('last');
            config.supportsImmutableAssets = false;
          } },
        ],
      });`);
    const adapter = createAdapter({
      plugins: [
        {
          name: 'adapter',
          modifyConfig(config) {
            config.transpilePackages = ['adapter'];
          },
        },
      ],
    });
    const config = { experimental: {} } as Config;
    await adapter.modifyConfig?.(config, { ...BUILD, projectDir });

    expect(config.transpilePackages).toStrictEqual([
      'adapter',
      'project',
      'cloudflare',
      projectDir,
      'last',
    ]);
    expect(config.supportsImmutableAssets).toBe(true);
    expect(config).not.toHaveProperty('plugins');
  });

  it.each([
    ['{}', 'plugins must be an array'],
    ['[{ name: "ok" }, null]', 'plugins[1] needs a name'],
    ['[{ name: "bad", modifyConfig: 1 }]', 'plugin "bad" needs a function for modifyConfig'],
  ])('validates %s before running any hook', async (plugins, message) => {
    const projectDir = await projectWith(`export default { plugins: ${plugins} };`);
    const first = vi.fn();
    const adapter = createAdapter({ plugins: [{ name: 'first', modifyConfig: first }] });

    await expect(adapter.modifyConfig?.({} as Config, { ...BUILD, projectDir })).rejects.toThrow(
      `upwind.config.ts: ${message}`,
    );
    expect(first).not.toHaveBeenCalled();
  });

  it.each(['phase-development-server', 'phase-production-server'] as const)(
    'leaves the project file alone during %s',
    async (phase) => {
      const projectDir = await projectWith("throw new Error('build only');");
      const config = { experimental: {} } as Config;

      await expect(
        createAdapter().modifyConfig?.(config, { ...BUILD, projectDir, phase }),
      ).resolves.toBe(config);
    },
  );

  it('keeps overlapping builds of the same directory separate through the Next.js config copy', async () => {
    const projectDir = await projectWith(`
      let reads = 0;
      export default () => ({ deploy: { name: 'app-' + ++reads } });`);
    const plugins = buildPlugins({});
    const first = {} as Config;
    const second = {} as Config;
    const context = { ...BUILD, projectDir, target: 'cloudflare' } as const;
    await plugins.modifyConfig(first, context);
    await plugins.modifyConfig(second, context);

    expect(JSON.stringify(first)).toBe('{}');
    await expect(plugins.takeProject(projectDir, cloneObject(first))).resolves.toHaveProperty(
      'deploy.name',
      'app-1',
    );
    await expect(plugins.takeProject(projectDir, cloneObject(second))).resolves.toHaveProperty(
      'deploy.name',
      'app-2',
    );
  });

  it('uses the selected file once through build completion and forgets it even if the build fails', async () => {
    vi.stubEnv('UPWIND_BUILD_TARGET', 'node');
    const projectDir = await projectWith(
      `
      let reads = 0;
      export default () => {
        if (++reads > 1) throw new Error('read again');
        return {
          plugins: [{ name: 'headers', modifyConfig(config) { config.poweredByHeader = false; } }],
          deploy: { storage: { DB: 'd1' } },
        };
      };`,
      'host.config.ts',
    );
    const adapter = createAdapter({ hostConfigFiles: ['host.config.ts'] });
    const config = { experimental: {} } as Config;
    await adapter.modifyConfig?.(config, { ...BUILD, projectDir });

    expect(config.poweredByHeader).toBe(false);

    const distDir = path.join(projectDir, '.next');
    await mkdir(distDir);
    const build = {
      ...BUILD,
      projectDir,
      distDir,
      config: { ...config },
      outputs: { appRoutes: [], prerenders: [], staticFiles: [] },
    } as unknown as Parameters<NonNullable<NextAdapter['onBuildComplete']>>[0];

    await expect(adapter.onBuildComplete?.(build)).rejects.toThrow('Cloudflare storage bindings');
    await expect(adapter.onBuildComplete?.(build)).rejects.toThrow('host.config.ts: read again');
  });

  it('awaits each edit on the same config before applying the host settings', async () => {
    const plugins: readonly UpwindPlugin[] = [
      {
        name: 'first',
        async modifyConfig(config, context) {
          expect(context).toStrictEqual({ ...BUILD, target: 'cloudflare' });

          await Promise.resolve();
          config.poweredByHeader = false;
        },
      },
      { name: 'no hook' },
      {
        name: 'second',
        modifyConfig(config) {
          expect(config.poweredByHeader).toBe(false);

          config.trailingSlash = true;
          config.supportsImmutableAssets = false;
        },
      },
    ];
    const config = { experimental: {}, poweredByHeader: true } as Config;
    const adapter = createAdapter({ plugins });

    await expect(adapter.modifyConfig?.(config, BUILD)).resolves.toBe(config);
    expect(config.trailingSlash).toBe(true);
    expect(config.supportsImmutableAssets).toBe(true);
    expect(config).not.toHaveProperty('plugins');
  });

  it('passes the selected target in development and reserves the dev prefix ahead of plugin rewrites', async () => {
    vi.stubEnv('UPWIND_BUILD_TARGET', 'node');
    vi.stubEnv('UPWIND_DEV_ADDRESS', 'http://127.0.0.1:3010');
    const dev = { ...BUILD, phase: 'phase-development-server' } as const;
    const rule = { source: '/from', destination: '/to' };
    const adapter = createAdapter({
      plugins: [
        {
          name: 'routes',
          modifyConfig(config, context) {
            expect(context).toStrictEqual({ ...dev, target: 'node' });

            config.rewrites = () => Promise.resolve([rule]);
          },
        },
      ],
    });
    const config = { experimental: {} } as Config;
    await adapter.modifyConfig?.(config, dev);
    const rewrites = await config.rewrites();

    expect(rewrites).toHaveProperty('afterFiles.0.source', '/__upwind');
    expect(rewrites).toHaveProperty('afterFiles.2', rule);
  });

  it.each([
    ['distDir', '.'],
    ['distDir', 'public/build'],
    ['distDirRoot', '..'],
    ['basePath', '/shop'],
    ['adapterPath', './other.mjs'],
  ])(
    'stops a JavaScript plugin changing %s to %s after Next.js resolved it',
    async (key, value) => {
      const later = vi.fn();
      const adapter = createAdapter({
        plugins: [
          {
            name: 'paths',
            modifyConfig(config) {
              Object.assign(config, { [key]: value });
            },
          },
          { name: 'later', modifyConfig: later },
        ],
      });

      await expect(adapter.modifyConfig?.({ experimental: {} } as Config, BUILD)).rejects.toThrow(
        `plugin "paths" failed in modifyConfig: ${key} is already resolved`,
      );
      expect(later).not.toHaveBeenCalled();
    },
  );

  it('keeps the separate output directory Next.js chose for development', async () => {
    const adapter = createAdapter({
      plugins: [
        {
          name: 'output',
          modifyConfig(config) {
            Object.assign(config, { distDir: 'build' });
          },
        },
      ],
    });
    const config = { distDir: 'build/dev', distDirRoot: 'build' } as Config;

    await expect(
      adapter.modifyConfig?.(config, { ...BUILD, phase: 'phase-development-server' }),
    ).rejects.toThrow('distDir is already resolved');
  });

  it.each(['throw', 'reject'])('stops at a failed plugin (%s) and names it', async (failure) => {
    const cause = new Error('missing input');
    const later = vi.fn();
    const adapter = createAdapter({
      plugins: [
        {
          name: 'broken',
          modifyConfig() {
            if (failure === 'throw') throw cause;
            return Promise.reject(cause);
          },
        },
        { name: 'later', modifyConfig: later },
      ],
    });

    await expect(adapter.modifyConfig?.({} as Config, BUILD)).rejects.toMatchObject({
      message: '@stayingupwind/adapter: plugin "broken" failed in modifyConfig: missing input',
      cause,
    });
    expect(later).not.toHaveBeenCalled();
  });

  it('preserves the plugin name and cause even when the rejection cannot be printed', async () => {
    const cause: unknown = Object.create(null);
    const adapter = createAdapter({
      plugins: [{ name: 'broken', modifyConfig: vi.fn().mockRejectedValue(cause) }],
    });

    await expect(adapter.modifyConfig?.({} as Config, BUILD)).rejects.toMatchObject({
      message: '@stayingupwind/adapter: plugin "broken" failed in modifyConfig: unprintable error',
      cause,
    });
  });

  it.each([
    { plugins: {}, message: 'plugins must be an array' },
    { plugins: [null], message: 'plugins[0] needs a name' },
    { plugins: [{ name: ' ' }], message: 'plugins[0] needs a name' },
    { plugins: [{ name: 'bad', modifyConfig: true }], message: 'plugin "bad"' },
  ])('rejects malformed registrations from JavaScript: $message', ({ plugins, message }) => {
    expect(() => createAdapter({ plugins: plugins as UpwindPlugin[] })).toThrow(message);
  });
});
