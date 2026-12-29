import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { NextAdapter } from 'next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import defaultAdapter, { createAdapter, type UpwindPlugin } from '../src/index.ts';

const BUILD = {
  phase: 'phase-production-build',
  nextVersion: '16.5.3',
  projectDir: '/project',
} as const;

describe('adapter plugins', () => {
  type ModifyConfig = NonNullable<NextAdapter['modifyConfig']>;
  type Config = Parameters<ModifyConfig>[0];

  afterEach(() => vi.unstubAllEnvs());

  it('installs Phinbel in the default Turbopack build and keeps native SSH compression', async () => {
    vi.stubEnv('TURBOPACK', '1');
    const config = { experimental: {} } as Config;
    await defaultAdapter.modifyConfig?.(config, BUILD);

    expect(config.transpilePackages).toContain('fast-crc32c');
    expect(config.turbopack.rules?.['**/node_modules/fast-crc32c/loader.js']).toMatchObject({
      condition: { all: ['production', { not: 'browser' }] },
      loaders: [{ loader: expect.stringMatching(/upwind-loader\.cjs$/u) as unknown }],
    });
    expect(config.transpilePackages).not.toContain('ssh2');
    expect(config.serverExternalPackages).toContain('ssh2');
  });

  it('respects project externals and applies the Webpack plugin only to server builds', async () => {
    vi.stubEnv('TURBOPACK', undefined);
    const custom = createAdapter({
      plugins: [
        {
          name: 'external',
          modifyConfig(config) {
            config.serverExternalPackages = ['bufferutil'];
            config.transpilePackages = ['ssh2'];
          },
        },
      ],
    });
    const config = { experimental: {} } as Config;
    await custom.modifyConfig?.(config, BUILD);

    expect(config.transpilePackages).not.toContain('bufferutil');
    expect(config.transpilePackages).toContain('ssh2');
    expect(config.serverExternalPackages).not.toContain('ssh2');

    for (const isServer of [false, true]) {
      const base = { plugins: [] };
      config.webpack?.(base, { isServer, dev: false } as Parameters<
        NonNullable<Config['webpack']>
      >[1]);

      expect(base.plugins).toHaveLength(isServer ? 1 : 0);
    }
  });

  it('keeps an explicit Phinbel registration in place and skips the default', async () => {
    const hook = vi.fn();
    const custom = createAdapter({ plugins: [{ name: 'phinbel', modifyConfig: hook }] });
    const config = { experimental: {} } as Config;
    await custom.modifyConfig?.(config, BUILD);

    expect(hook).toHaveBeenCalledExactlyOnceWith(config, { ...BUILD, target: 'cloudflare' });
    expect(config.transpilePackages).toBeUndefined();
    expect(config.webpack).toBeUndefined();
  });

  it('reads the app registry only for Cloudflare production builds', async () => {
    const projectDir = await mkdtemp(path.join(tmpdir(), 'upwind-phinbel-'));
    const file = path.join(projectDir, 'phinbel.config.json');
    const context = { ...BUILD, projectDir };
    try {
      await writeFile(file, '{"registry":false}');
      const config = { experimental: {} } as Config;
      await defaultAdapter.modifyConfig?.(config, context);

      expect(config.transpilePackages).toBeUndefined();
      expect(config.webpack).toBeUndefined();

      await writeFile(file, '{"mode":"invalid"}');

      await expect(defaultAdapter.modifyConfig?.({} as Config, context)).rejects.toThrow(
        'plugin "phinbel" failed in modifyConfig',
      );

      await defaultAdapter.modifyConfig?.({ experimental: {} } as Config, {
        ...context,
        phase: 'phase-development-server',
      });
      vi.stubEnv('UPWIND_BUILD_TARGET', 'node');
      const node = createAdapter({ target: 'node' });
      await node.modifyConfig?.({ experimental: {} } as Config, context);
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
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
