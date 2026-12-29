import type { NextAdapter } from 'next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAdapter, type UpwindPlugin } from '../src/index.ts';

const BUILD = {
  phase: 'phase-production-build',
  nextVersion: '16.5.3',
  projectDir: '/project',
} as const;

describe('adapter plugins', () => {
  type ModifyConfig = NonNullable<NextAdapter['modifyConfig']>;
  type Config = Parameters<ModifyConfig>[0];

  afterEach(() => vi.unstubAllEnvs());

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
          expect(config.supportsImmutableAssets).toBeUndefined();

          config.trailingSlash = true;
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
