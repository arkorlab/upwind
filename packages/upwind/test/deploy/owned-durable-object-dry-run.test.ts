/* eslint-disable unicorn/no-keyword-prefix -- className is the Durable Object bundle and configuration key. */
import { createHash } from 'node:crypto';
import { readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { DURABLE_OBJECT_BUNDLE_VERSION } from '@stayingupwind/core/bundle';
import { GO_PROXY_BINDING } from '@stayingupwind/core/paas/go-proxy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DeployOptions } from '../../src/deploy/args.ts';
import { runDeploy } from '../../src/deploy/command.ts';
import { objectOwnerName } from '../../src/deploy/names.ts';
import { ownVersion } from '../../src/manifest.ts';
import {
  bundleOf,
  deployableFunction,
  functionOf,
  moduleOf,
  projectDir,
  writeBundle,
} from './bundle.ts';
import { fakeCloudflare } from './fake-cloudflare.ts';
import { projectWith } from './project.ts';

// This prebuilt command path never starts Next’s dev WebSocket bridge.
vi.mock(import('../../src/dev/websocket-loader.ts'), () => {
  return {
    installWebSocketDev: () => {
      throw new Error('A deploy dry run must not start the dev WebSocket bridge');
    },
  };
});

const VALID_SOURCE = [
  'throw new Error("A dry run must never evaluate the Durable Object entry");',
  'class Counter {}',
  'export { Counter as UpwindDurableObject };',
].join('\n');

async function builtObject(
  source: string | undefined,
  config?: unknown,
  name = 'COUNTERS',
): Promise<DeployOptions> {
  const dir = projectDir();
  projectWith({ dir, adapterVersion: await ownVersion(), packageName: 'shop', config });
  const bundle = bundleOf(deployableFunction(dir));
  writeBundle(
    dir,
    source === undefined
      ? bundle
      : {
          ...bundle,
          v: DURABLE_OBJECT_BUNDLE_VERSION,
          routerReferences: 'one-pass',
          durableObjects: [{ name, module: 'src/counter.ts', className: 'Counter' }],
          functions: {
            ...bundle.functions,
            durableObjects: { [name]: functionOf([moduleOf(dir, 'index.mjs', 'esm', source)]) },
          },
        },
  );
  writeFileSync(
    path.join(dir, '.arkor/upwind-deploy.json'),
    JSON.stringify({
      v: 1,
      deploymentId: bundle.deploymentId,
      upwind: await ownVersion(),
      builtAt: 'now',
    }),
  );
  return {
    projectDir: dir,
    prebuilt: true,
    buildOnly: false,
    envFiles: [],
    keep: undefined,
    message: undefined,
    dryRun: true,
    resetCacheKey: false,
  };
}

describe('owned Durable Objects through deploy --dry-run', () => {
  let printed: string[];
  let errors: string[];

  beforeEach(() => {
    printed = [];
    errors = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => {
      printed.push(line);
    });
    vi.spyOn(console, 'error').mockImplementation((line: string) => {
      errors.push(line);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the same offline plan twice without evaluating the bundle', async () => {
    const options = await builtObject(VALID_SOURCE);
    const fetch = vi.fn<typeof globalThis.fetch>();

    await expect(runDeploy(options, undefined, { fetch })).resolves.toBe(0);

    const initial = [...printed];

    expect(initial.join('\n')).toMatch(/COUNTERS: Counter, in shop-do-[a-f\d]{24}/u);
    // The class's Worker is one more on a first deploy, and none on a later one.
    expect(initial.join('\n')).toContain(
      "7 Workers on the project's first deploy, 1 Worker on a later one",
    );

    printed.length = 0;

    await expect(runDeploy(options, undefined, { fetch })).resolves.toBe(0);
    expect(printed).toStrictEqual(initial);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('allows the Go proxy binding name when no Go middleware uses it', async () => {
    const options = await builtObject(VALID_SOURCE, undefined, GO_PROXY_BINDING);
    const fetch = vi.fn<typeof globalThis.fetch>();
    const exitCode = await runDeploy(options, undefined, { fetch });

    expect(exitCode).toBe(0);
    expect(printed.join('\n')).toContain(`${GO_PROXY_BINDING}: Counter`);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('still rejects an external binding that takes the same name', async () => {
    const options = await builtObject(
      VALID_SOURCE,
      {
        deploy: {
          bindings: {
            [GO_PROXY_BINDING]: {
              type: 'durable-object',
              className: 'ExternalCounter',
              scriptName: 'another-worker',
            },
          },
        },
      },
      GO_PROXY_BINDING,
    );
    const fetch = vi.fn<typeof globalThis.fetch>();

    await expect(runDeploy(options, undefined, { fetch })).resolves.toBe(1);
    expect(errors.join('\n')).toContain(`deploy.bindings names ${GO_PROXY_BINDING}`);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses only the existing read-only account inspection', async () => {
    const options = await builtObject(VALID_SOURCE);
    const fake = fakeCloudflare();

    await expect(
      runDeploy(options, { apiToken: 'fake', accountId: undefined }, { fetch: fake.fetch }),
    ).resolves.toBe(0);
    expect(fake.requests.length).toBeGreaterThan(0);
    expect(fake.requests.every(({ method }) => method === 'GET')).toBe(true);
    expect(
      fake.requests.every(({ path: requestPath }) => !requestPath.includes('/durable_objects/')),
    ).toBe(true);

    const created = printed.find((text) => text.includes('to create: 7 Workers'));

    expect(created).toContain(objectOwnerName('shop', 'COUNTERS'));
  });

  it('refuses a commented-out export before reaching account inspection', async () => {
    const options = await builtObject(
      '// export { Counter as UpwindDurableObject };\nexport class Counter {}',
    );
    const fake = fakeCloudflare();

    await expect(
      runDeploy(options, { apiToken: 'fake', accountId: undefined }, { fetch: fake.fetch }),
    ).resolves.toBe(1);
    expect(errors.join('\n')).toContain('missing bundled export "UpwindDurableObject"');
    expect(fake.requests).toStrictEqual([]);
  });

  it('keeps app-owned binding names distinct from external names', async () => {
    const options = await builtObject(VALID_SOURCE, {
      deploy: {
        bindings: {
          COUNTERS: {
            type: 'durable-object',
            className: 'ExternalCounter',
            scriptName: 'another-worker',
          },
        },
      },
    });
    const fake = fakeCloudflare();

    await expect(
      runDeploy(options, { apiToken: 'fake', accountId: undefined }, { fetch: fake.fetch }),
    ).resolves.toBe(1);
    expect(errors.join('\n')).toContain(
      'Durable Object binding "COUNTERS" conflicts with an existing binding.',
    );
    expect(fake.requests).toStrictEqual([]);
  });

  it('leaves the stateless offline path unchanged', async () => {
    const options = await builtObject(undefined);
    const fetch = vi.fn<typeof globalThis.fetch>();

    await expect(runDeploy(options, undefined, { fetch })).resolves.toBe(0);
    expect(printed.join('\n')).toContain('account: not read');
    expect(printed.join('\n')).not.toContain('Durable Objects');
    expect(printed.join('\n')).toContain('nothing on the account was changed');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects a corrupted entry blob before reading the account', async () => {
    const options = await builtObject(VALID_SOURCE);
    const fake = fakeCloudflare();
    const blobs = path.join(options.projectDir, '.arkor/blobs');
    const digest = createHash('sha256').update(VALID_SOURCE).digest('hex');

    expect(readdirSync(blobs)).toContain(digest);

    writeFileSync(path.join(blobs, digest), VALID_SOURCE.replace('Counter', 'Pretend'));

    await expect(
      runDeploy(options, { apiToken: 'fake', accountId: undefined }, { fetch: fake.fetch }),
    ).resolves.toBe(1);
    expect(errors.join('\n')).toContain('stale or corrupt entry blob');
    expect(fake.requests).toStrictEqual([]);
  });

  it('refuses a deploy, not only a dry run, of a class it cannot read, before the account', async () => {
    const options = await builtObject('export class Counter {}');
    const fake = fakeCloudflare();

    await expect(
      runDeploy(
        { ...options, dryRun: false },
        { apiToken: 'fake', accountId: undefined },
        { fetch: fake.fetch },
      ),
    ).resolves.toBe(1);
    expect(errors.join('\n')).toContain('missing bundled export "UpwindDurableObject"');
    expect(fake.requests).toStrictEqual([]);
  });
});
