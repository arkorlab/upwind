import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { NextAdapter } from 'next';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { BuildContext } from '../src/collect.ts';
import { environmentOptions } from '../src/environment-options.ts';
import { createAdapter } from '../src/index.ts';
import { emitNativeDeployment } from '../src/native/emit.ts';
import { assertNativeOptions } from '../src/native/refusals.ts';
import { runtimeTargetOf } from '../src/native/target.ts';

type ModifyConfig = NonNullable<NextAdapter['modifyConfig']>;
type Context = Parameters<ModifyConfig>[1];
const BUILD = { phase: 'phase-production-build', projectDir: '/project' } as Context;
const DEV = { phase: 'phase-development-server', projectDir: '/project' } as Context;

describe('native target selection', () => {
  type Config = Parameters<ModifyConfig>[0];

  afterEach(() => vi.unstubAllEnvs());

  it('keeps Cloudflare as the default and accepts an explicit Node target', () => {
    vi.stubEnv('UPWIND_BUILD_TARGET', '');

    expect(runtimeTargetOf()).toBe('cloudflare');
    expect(runtimeTargetOf('node')).toBe('node');
    expect(createAdapter({ target: 'node' }).name).toBe('upwind');
  });

  it('honors the CLI selection even when next.config creates its adapter directly', () => {
    vi.stubEnv('UPWIND_BUILD_TARGET', 'node');

    expect(runtimeTargetOf()).toBe('node');
    expect(runtimeTargetOf('node')).toBe('node');
    expect(() => createAdapter({ target: 'cloudflare' })).toThrow('conflicts');
  });

  it('diagnoses a native Go Proxy before reading its executable or touching the deployment', async () => {
    const ctx = {
      config: {},
      outputs: { middleware: { runtime: 'go' }, appRoutes: [] },
    } as unknown as BuildContext;

    await expect(emitNativeDeployment(ctx, {})).rejects.toThrow(
      'Go Proxy requires the cloudflare target',
    );
  });

  it.each([
    [{ storage: { DB: 'd1' } }, 'Cloudflare storage bindings'],
    [
      { bindings: { DB: { type: 'hyperdrive', id: '0123456789abcdef0123456789abcdef' } } },
      'the Cloudflare resources named in deploy.bindings (DB)',
    ],
  ])('refuses %j, which no Node server binds, and keeps the last build', async (deploy, said) => {
    const projectDir = mkdtempSync(path.join(tmpdir(), 'upwind-native-refused-'));
    onTestFinished(() => {
      rmSync(projectDir, { recursive: true, force: true });
    });
    const distDir = path.join(projectDir, '.next');
    const built = path.join(projectDir, '.arkor', 'node', 'server.mjs');
    mkdirSync(distDir);
    mkdirSync(path.dirname(built), { recursive: true });
    writeFileSync(built, '');
    writeFileSync(path.join(projectDir, 'upwind.json'), JSON.stringify({ deploy }));
    const ctx = {
      config: {},
      projectDir,
      distDir,
      outputs: { middleware: undefined, appRoutes: [] },
    } as unknown as BuildContext;

    await expect(emitNativeDeployment(ctx, {})).rejects.toThrow(said);
    expect(existsSync(built)).toBe(true);
  });

  it.each([
    ['UPWIND_DURABLE_OBJECTS', '[{"name":"COUNTERS","module":"a.ts","className":"Counter"}]'],
    ['UPWIND_CLOUDFLARE_WORKFLOWS', '[{"name":"JOBS","module":"a.ts","className":"Jobs"}]'],
  ])('refuses the classes %s registers, which no Node server runs', (name, registered) => {
    vi.stubEnv(name, registered);

    expect(() => {
      assertNativeOptions({});
    }).toThrow('do not provide Cloudflare Durable Objects, Containers, or Workflows');
    // A host that passes a list of its own, an empty one too, is not asked about the environment's.
    expect(() => {
      assertNativeOptions({ durableObjects: [], cloudflareWorkflows: [] });
    }).not.toThrow();
  });

  it('refuses an unknown target before building anything', () => {
    vi.stubEnv('UPWIND_BUILD_TARGET', 'workers');

    expect(() => createAdapter()).toThrow('must be cloudflare or node');
  });

  it('refuses a custom cache host rather than replacing the native persistent cache silently', () => {
    vi.stubEnv('UPWIND_BUILD_TARGET', '');

    expect(() => createAdapter({ target: 'node', cacheHostModule: '/host/cache.ts' })).toThrow(
      'remove cacheHostModule',
    );
    expect(createAdapter({ target: 'cloudflare', cacheHostModule: '/host/cache.ts' }).name).toBe(
      'upwind',
    );
  });

  it('publishes a config-selected native target before prerender workers fork without restricting their count', async () => {
    vi.stubEnv('UPWIND_BUILD_TARGET', '');
    vi.stubEnv('UPWIND_LOCAL_RESOURCES', '1');
    createAdapter();
    const adapter = createAdapter({ target: 'node' });
    const config = { experimental: {} } as Config;

    expect(process.env['UPWIND_BUILD_TARGET']).toBe('');

    await adapter.modifyConfig?.(config, BUILD);

    expect(process.env['UPWIND_BUILD_TARGET']).toBe('node');
    expect(config.experimental).not.toHaveProperty('cpus');
  });

  it.each([
    { target: 'node', storage: true, single: false },
    { target: 'cloudflare', storage: false, single: false },
    { target: 'cloudflare', storage: true, single: true },
  ] as const)(
    'configures Bun workers for $target builds with storage=$storage',
    async ({ target, storage, single }) => {
      vi.stubEnv('UPWIND_BUILD_TARGET', '');
      vi.stubEnv('UPWIND_LOCAL_RESOURCES', storage ? '1' : undefined);
      const config = {
        experimental: { workerThreads: false, cpus: 3, memoryBasedWorkersCount: true },
      } as Config;
      const original = Object.getOwnPropertyDescriptor(process.versions, 'bun');
      try {
        Object.defineProperty(process.versions, 'bun', { value: '1.4.5', configurable: true });
        await createAdapter({ target }).modifyConfig?.(config, {
          ...BUILD,
          projectDir: import.meta.dirname,
        });

        expect(config.experimental.workerThreads).toBe(true);
        expect(config.experimental.cpus).toBe(single ? 1 : 3);
        expect(config.experimental.memoryBasedWorkersCount).toBe(!single);
        expect(config.experimental.useTypeScriptCli).toBe(false);
      } finally {
        if (original === undefined) Reflect.deleteProperty(process.versions, 'bun');
        else Object.defineProperty(process.versions, 'bun', original);
      }
    },
  );

  it('does not publish a native build target during development', async () => {
    vi.stubEnv('UPWIND_BUILD_TARGET', '');
    const adapter = createAdapter({ target: 'node' });

    await adapter.modifyConfig?.({ experimental: {} } as Config, DEV);

    expect(process.env['UPWIND_BUILD_TARGET']).toBe('');
  });

  it('preserves an explicit environment conflict detected after adapter construction', async () => {
    vi.stubEnv('UPWIND_BUILD_TARGET', '');
    const adapter = createAdapter({ target: 'node' });
    vi.stubEnv('UPWIND_BUILD_TARGET', 'cloudflare');

    await expect(adapter.modifyConfig?.({ experimental: {} } as Config, BUILD)).rejects.toThrow(
      'conflicts',
    );
    expect(process.env['UPWIND_BUILD_TARGET']).toBe('cloudflare');
  });

  it('removes only the CLI-generated cache host before a native renderer imports the default adapter', async () => {
    vi.stubEnv('UPWIND_BUILD_TARGET', '');
    vi.stubEnv('UPWIND_CACHE_HOST_MODULE', '/generated/cache-host.mjs');
    vi.stubEnv('UPWIND_BUILD_CACHE_HOST_MODULE', '/generated/cache-host.mjs');
    // Named beside it, and of no consequence here: only what writes a deployment reads it.
    vi.stubEnv('UPWIND_WORKFLOW_WORLD_MODULE', '/generated/workflow-world.mjs');
    const adapter = createAdapter({ target: 'node' });

    await adapter.modifyConfig?.({ experimental: {} } as Config, BUILD);

    expect(process.env['UPWIND_CACHE_HOST_MODULE']).toBeUndefined();
    expect(process.env['UPWIND_BUILD_CACHE_HOST_MODULE']).toBeUndefined();
    expect(() => createAdapter(environmentOptions())).not.toThrow();
  });

  it('keeps an explicit user cache host even when a CLI-generated marker was inherited', async () => {
    vi.stubEnv('UPWIND_BUILD_TARGET', '');
    vi.stubEnv('UPWIND_CACHE_HOST_MODULE', '/user/cache-host.mjs');
    vi.stubEnv('UPWIND_BUILD_CACHE_HOST_MODULE', '/generated/cache-host.mjs');
    const adapter = createAdapter({ target: 'node' });

    await adapter.modifyConfig?.({ experimental: {} } as Config, BUILD);

    expect(process.env['UPWIND_CACHE_HOST_MODULE']).toBe('/user/cache-host.mjs');
    expect(process.env['UPWIND_BUILD_CACHE_HOST_MODULE']).toBeUndefined();
    expect(() => createAdapter(environmentOptions())).toThrow('remove cacheHostModule');
  });
});
