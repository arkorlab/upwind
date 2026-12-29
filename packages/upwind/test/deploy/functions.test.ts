import { writeFileSync } from 'node:fs';
import path from 'node:path';

import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { RESOURCES_MANIFEST_BINDING } from '@stayingupwind/core/paas';
import { compareCodeUnits } from '@stayingupwind/core/util';
import {
  CACHE_READ_SERVICE_BINDING,
  CACHE_SERVICE_BINDING,
  CACHE_TOKEN_BINDING,
  DEPLOYMENT_ID_BINDING,
  PREFETCH_SERVICE_BINDING,
} from '@stayingupwind/host/bindings';
import { PREFETCH_DEPLOYMENT_ENTRYPOINT } from '@stayingupwind/host/prefetch-audit';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createCloudflareClient } from '../../src/deploy/cloudflare/client.ts';
import type { AccountScope } from '../../src/deploy/cloudflare/workers.ts';
import { type FunctionsInput, uploadFunctions } from '../../src/deploy/functions.ts';
import { functionScripts, projectNames } from '../../src/deploy/names.ts';
import { BUNDLE_PATH, workerCliFunction } from '../../src/deploy/preflight.ts';
import { projectLockBucket, withProjectLock } from '../../src/deploy/project-lock.ts';
import { errorIdentifier } from '../../src/diagnostics.ts';
import {
  bundleOf,
  deployableFunction,
  functionOf,
  moduleOf,
  projectDir,
  workflowsOf,
} from './bundle.ts';
import { type FakeCloudflare, type FakeVersion, fakeCloudflare } from './fake-cloudflare.ts';

const NAMES = projectNames('shop');

interface Binding {
  readonly type: string;
  readonly name: string;
  readonly [key: string]: unknown;
}

function scopeOf(fake: FakeCloudflare): AccountScope {
  return {
    client: createCloudflareClient({
      apiToken: 'token',
      fetch: fake.fetch,
      sleep: () => Promise.resolve(),
    }),
    accountId: 'account-1',
  };
}

/** A build of an app Function, a split one and the middleware; the app's main module listed last. */
function build(): { readonly dir: string; readonly input: Omit<FunctionsInput, 'scope'> } {
  const dir = projectDir();
  const chunk = moduleOf(dir, 'chunk.js', 'commonjs', 'module.exports = 1;');
  const [main] = deployableFunction(dir).modules;
  if (main === undefined) {
    throw new Error('a deployable Function has a main module');
  }
  const app = functionOf([chunk, main]);
  const bundle = bundleOf(app, {
    functions: {
      app,
      split: { 'app-2': deployableFunction(dir) },
      middleware: functionOf([moduleOf(dir, 'index.mjs', 'esm', 'export default {}; // mw')]),
    },
  });
  return {
    dir,
    input: {
      names: NAMES,
      bundleDir: path.dirname(path.join(dir, BUNDLE_PATH)),
      bundle,
      stores: {
        edgeState: 'kv-edge',
        cacheState: 'kv-cache',
        bucket: NAMES.artifactsBucket,
        storage: [
          { binding: 'SESSIONS', kind: 'kv', id: 'kv-sessions' },
          { binding: 'DB', kind: 'd1', id: 'd1-db' },
          { binding: 'FILES', kind: 'r2', id: 'shop-r2-files' },
        ],
      },
      token: 'v1.token',
      secrets: new Map([['AUTH_SECRET', 'a secret']]),
      logs: true,
      existing: new Set(),
      originHost: 'shop.example.com',
    },
  };
}

function newest(fake: FakeCloudflare, name: string): FakeVersion {
  const version = fake.scripts.get(name)?.versions[0];
  if (version === undefined) {
    throw new Error(`${name} has no version`);
  }
  return version;
}

function bindingsOf(version: FakeVersion): readonly Binding[] {
  return version.metadata['bindings'] as readonly Binding[];
}

function named(version: FakeVersion, name: string): Binding | undefined {
  return bindingsOf(version).find((binding) => binding.name === name);
}

/** Every digest of a bundle's Functions' modules, once each, in order. */
function digestsOf(bundle: DeploymentBundle): string[] {
  const { app, split, middleware } = bundle.functions;
  const specs = [
    app,
    ...Object.values(split ?? {}),
    ...(middleware === undefined ? [] : [middleware]),
  ];
  const digests = new Set<string>();
  for (const spec of specs) {
    for (const module of workerCliFunction(spec).modules) {
      digests.add(module.blob.sha256);
    }
  }
  return [...digests].toSorted(compareCodeUnits);
}

/** The deployment's Functions uploaded, and the newest version of its first app Function. */
async function uploadedApp(): Promise<{
  readonly input: Omit<FunctionsInput, 'scope'>;
  readonly version: FakeVersion;
}> {
  const fake = fakeCloudflare();
  const { input } = build();
  await uploadFunctions({ ...input, scope: scopeOf(fake) });
  const [app] = functionScripts(NAMES.project, input.bundle);
  return { input, version: newest(fake, app?.scriptName ?? '') };
}

/** What an upload of the build is thrown where Cloudflare refuses the Function of that name. */
async function refusedFor(
  name: string,
  error: { readonly code: number; readonly message: string },
): Promise<unknown> {
  const fake = fakeCloudflare();
  const { input } = build();
  const script = functionScripts(NAMES.project, input.bundle).find((each) => each.name === name);
  const put = { method: 'PUT', path: `/workers/scripts/${script?.scriptName ?? ''}` };
  fake.fail(put, 400, { error });
  try {
    return await uploadFunctions({ ...input, scope: scopeOf(fake) });
  } catch (error_) {
    return error_;
  }
}

describe("a deployment's Functions", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([false, true])(
    'uploads the Go guest before its callers (conditional: %s)',
    async (conditional) => {
      const { input } = build();
      const fake = fakeCloudflare();
      const middleware = workerCliFunction(input.bundle.functions.app);
      const bundle: DeploymentBundle = {
        ...input.bundle,
        middleware: { runtime: 'go', matchers: [] },
        functions: { ...input.bundle.functions, ...(conditional && { goProxy: middleware }) },
      };
      const uploaded = await uploadFunctions({ ...input, bundle, scope: scopeOf(fake) });
      const [guestName = '', ...callers] = uploaded;

      expect(guestName).toMatch(conditional ? /-go-proxy$/u : /-mw$/u);
      expect(named(newest(fake, guestName), 'UPWIND_GO_PROXY')).toBeUndefined();
      expect(callers).toHaveLength(conditional ? 3 : 2);

      for (const script of callers) {
        expect(named(newest(fake, script), 'UPWIND_GO_PROXY')).toStrictEqual({
          type: 'service',
          name: 'UPWIND_GO_PROXY',
          service: guestName,
        });
      }
    },
  );

  it('are each made unreachable, and uploaded with its modules, the main one first', async () => {
    const fake = fakeCloudflare();
    const { input } = build();
    const scripts = functionScripts(NAMES.project, input.bundle).map((script) => script.scriptName);

    const uploaded = await uploadFunctions({ ...input, scope: scopeOf(fake) });

    expect(uploaded.toSorted(compareCodeUnits)).toStrictEqual(scripts.toSorted(compareCodeUnits));

    for (const name of scripts) {
      const script = fake.scripts.get(name);

      expect(script?.subdomain).toStrictEqual({ enabled: false, previews_enabled: false });

      const version = newest(fake, name);

      expect(version.metadata).toMatchObject({
        main_module: 'index.mjs',
        compatibility_date: '2026-09-15',
        // The build's own, and the one no Function goes without (below).
        compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
        annotations: { 'workers/tag': input.bundle.deploymentId },
        observability: { enabled: true },
      });
      expect(version.modules[0]).toBe('index.mjs');
    }

    expect(newest(fake, scripts[0] ?? '').modules).toStrictEqual(['index.mjs', 'chunk.js']);
  });

  it.each([
    { says: 'none', flags: [], uploaded: ['global_fetch_strictly_public'] },
    {
      says: 'the ones the adapter writes',
      flags: ['nodejs_compat', 'global_fetch_strictly_public', 'enable_request_signal'],
      uploaded: ['nodejs_compat', 'global_fetch_strictly_public', 'enable_request_signal'],
    },
  ] as const)(
    'are each uploaded with the flag that sends a fetch out the front door, once: $says',
    async ({ flags, uploaded }) => {
      const { input } = build();
      const fake = fakeCloudflare();
      const built = workerCliFunction(input.bundle.functions.app);
      const spec = { ...built, compatibilityFlags: [...flags] };
      const bundle: DeploymentBundle = {
        ...input.bundle,
        middleware: { runtime: 'go', matchers: [] },
        functions: { app: spec, split: { 'app-2': spec }, middleware: spec, goProxy: spec },
      };

      const scripts = await uploadFunctions({ ...input, bundle, scope: scopeOf(fake) });

      expect(scripts).toHaveLength(4);
      expect(
        scripts.map((name) => newest(fake, name).metadata['compatibility_flags']),
      ).toStrictEqual(scripts.map(() => uploaded));
    },
  );

  it('are each bound to the cache and its read gateway, with the token to their scope', async () => {
    const { input, version } = await uploadedApp();

    expect(named(version, CACHE_SERVICE_BINDING)).toStrictEqual({
      type: 'service',
      name: CACHE_SERVICE_BINDING,
      service: NAMES.cache,
    });
    expect(named(version, CACHE_READ_SERVICE_BINDING)).toStrictEqual({
      type: 'service',
      name: CACHE_READ_SERVICE_BINDING,
      service: NAMES.cacheRead,
    });
    expect(named(version, CACHE_TOKEN_BINDING)).toStrictEqual({
      type: 'secret_text',
      name: CACHE_TOKEN_BINDING,
      text: 'v1.token',
    });
    expect(named(version, DEPLOYMENT_ID_BINDING)).toStrictEqual({
      type: 'plain_text',
      name: DEPLOYMENT_ID_BINDING,
      text: input.bundle.deploymentId,
    });
  });

  it("reach the prefetch Worker for their own bundle's blobs, and none else", async () => {
    const { input, version } = await uploadedApp();
    const prefetch = named(version, PREFETCH_SERVICE_BINDING);
    const props = prefetch?.['props'] as { readonly allowedSha256: Record<string, true> };

    expect(prefetch).toMatchObject({
      type: 'service',
      service: NAMES.prefetch,
      entrypoint: PREFETCH_DEPLOYMENT_ENTRYPOINT,
    });
    expect(Object.keys(props.allowedSha256).toSorted(compareCodeUnits)).toStrictEqual(
      digestsOf(input.bundle),
    );
  });

  it('are bound to the storage the project asked for, listed, and to its secrets', async () => {
    const { version } = await uploadedApp();

    expect(named(version, 'SESSIONS')).toStrictEqual({
      type: 'kv_namespace',
      name: 'SESSIONS',
      namespace_id: 'kv-sessions',
    });
    expect(named(version, 'DB')).toStrictEqual({
      type: 'd1',
      name: 'DB',
      database_id: 'd1-db',
    });
    expect(named(version, 'FILES')).toStrictEqual({
      type: 'r2_bucket',
      name: 'FILES',
      bucket_name: 'shop-r2-files',
    });

    const listed = String(named(version, RESOURCES_MANIFEST_BINDING)?.['text']);

    expect(JSON.parse(listed)).toStrictEqual([
      { name: 'DB', type: 'd1' },
      { name: 'FILES', type: 'r2_bucket' },
      { name: 'SESSIONS', type: 'kv_namespace' },
    ]);
    expect(named(version, 'AUTH_SECRET')).toStrictEqual({
      type: 'secret_text',
      name: 'AUTH_SECRET',
      text: 'a secret',
    });

    // No name is bound twice.
    const names = bindingsOf(version).map((binding) => binding.name);

    expect(new Set(names).size).toBe(names.length);
  });

  it('all reach the World of a build with workflows, whose own Function is told the host', async () => {
    const { dir, input } = build();
    const { function: workflowFunction, workflow } = workflowsOf(dir);
    const functions = { ...input.bundle.functions, workflow: workflowFunction };
    const bundle = { ...input.bundle, functions, workflow };
    const uploaded = async (
      overrides: Partial<FunctionsInput> = {},
    ): Promise<Record<string, FakeVersion>> => {
      const fake = fakeCloudflare();
      await uploadFunctions({ ...input, bundle, ...overrides, scope: scopeOf(fake) });
      const versions: Record<string, FakeVersion> = {};
      for (const { name, scriptName } of functionScripts(NAMES.project, bundle)) {
        versions[name] = newest(fake, scriptName);
      }
      return versions;
    };
    const versions = await uploaded();

    expect(Object.keys(versions)).toStrictEqual(['app', 'app-2', 'middleware', 'workflow']);

    for (const version of Object.values(versions)) {
      expect(named(version, 'UPWIND_WORKFLOW_RUN')).toStrictEqual({
        type: 'durable_object_namespace',
        name: 'UPWIND_WORKFLOW_RUN',
        class_name: 'WorkflowRun',
        script_name: NAMES.workflow,
      });
    }

    const { workflow: own, ...others } = versions;

    expect(own === undefined ? undefined : named(own, 'VERCEL_URL')).toStrictEqual({
      type: 'plain_text',
      name: 'VERCEL_URL',
      text: 'shop.example.com',
    });

    for (const version of Object.values(others)) {
      expect(named(version, 'VERCEL_URL')).toBeUndefined();
    }

    // A project that says it itself is not told otherwise, nor bound to the name twice.
    const { workflow: told } = await uploaded({
      secrets: new Map([['VERCEL_URL', 'shop.example.org']]),
    });

    expect(
      told === undefined
        ? undefined
        : bindingsOf(told).filter((binding) => binding.name === 'VERCEL_URL'),
    ).toStrictEqual([{ type: 'secret_text', name: 'VERCEL_URL', text: 'shop.example.org' }]);
  });

  it('are given no way to a cache without a token, and keep no logs unless asked', async () => {
    const fake = fakeCloudflare();
    const { input } = build();
    await uploadFunctions({
      ...input,
      scope: scopeOf(fake),
      token: undefined,
      logs: false,
      stores: { ...input.stores, storage: [] },
      secrets: new Map(),
    });
    const [app] = functionScripts(NAMES.project, input.bundle);
    const version = newest(fake, app?.scriptName ?? '');

    expect(named(version, CACHE_SERVICE_BINDING)).toBeUndefined();
    expect(named(version, CACHE_TOKEN_BINDING)).toBeUndefined();
    expect(named(version, RESOURCES_MANIFEST_BINDING)).toBeUndefined();
    expect(named(version, PREFETCH_SERVICE_BINDING)).toBeDefined();
    // Nor to a World, in a build that uses none.
    expect(named(version, 'UPWIND_WORKFLOW_RUN')).toBeUndefined();
    expect(version.metadata['observability']).toBeUndefined();
  });

  it('stop being taken up once one of them fails to upload, and settle before it is said', async () => {
    const fake = fakeCloudflare();
    const { input } = build();
    const { app } = input.bundle.functions;
    const names = Array.from({ length: 8 }, (_, index) => `app-${String(index + 2)}`);
    const split = Object.fromEntries(names.map((name) => [name, app]));
    const bundle = { ...input.bundle, functions: { app, split } };
    const scripts = functionScripts(NAMES.project, bundle);
    const [first] = scripts;
    fake.fail({ method: 'PUT', path: `/workers/scripts/${first?.scriptName ?? ''}` }, 400);

    await expect(uploadFunctions({ ...input, bundle, scope: scopeOf(fake) })).rejects.toThrow(
      /Cloudflare answered PUT/u,
    );

    const made = (): number =>
      scripts.filter((script) => fake.scripts.has(script.scriptName)).length;
    const when = made();
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });

    // As many as were being uploaded beside it, at most; none after it failed, nor after it said so.
    expect(when).toBeLessThanOrEqual(4);
    expect(made()).toBe(when);
  });

  it('say what to do where Cloudflare finds that one takes too long to start', async () => {
    const error = { code: 10_021, message: 'Script startup exceeded CPU time limit' };
    const refused = await refusedFor('app-2', error);

    expect(refused).toMatchObject({
      message: expect.stringContaining(
        "time limit (10021). A Worker has 1 second to start in, and most of a start is spent compiling its code. For Workers with less code each, set functions.split in the project's configuration to true",
      ) as string,
    });
    expect(errorIdentifier(refused)).toBe('cloudflare-api-10021');
  });

  it('say only what Cloudflare said where a split would not help', async () => {
    const tooLong = { code: 10_021, message: 'Script startup exceeded CPU time limit' };
    const broken = { code: 10_021, message: 'Uncaught ReferenceError: window is not defined' };

    await expect(refusedFor('middleware', tooLong)).resolves.toMatchObject({
      message: expect.stringMatching(/time limit \(10021\)$/u) as string,
    });
    await expect(refusedFor('app', broken)).resolves.toMatchObject({
      message: expect.stringMatching(/is not defined \(10021\)$/u) as string,
    });
  });

  it.each([
    ['its answer was lost', 0],
    ['Cloudflare failed it', 502],
  ])(
    "are each uploaded again under the project's lock where %s, which is left unlocked",
    async (_, status) => {
      const fake = fakeCloudflare();
      const { input } = build();
      const failed = new Set<string>();
      const scope = scopeOf({
        ...fake,
        fetch: async (asked, init) => {
          const request = new Request(asked, init);
          const response = await fake.fetch(request);
          if (request.method !== 'PUT' || failed.has(request.url)) return response;
          // It was made all the same: the same upload finds the Worker as it left it.
          failed.add(request.url);
          if (status === 0) throw new Error('read ECONNRESET');
          return new Response(null, { status });
        },
      });
      vi.spyOn(console, 'warn').mockImplementation(() => {
        // Told that an answer was lost.
      });

      const uploaded = await withProjectLock(scope, NAMES, ({ scope: locked }) =>
        uploadFunctions({ ...input, scope: locked }),
      );

      expect(uploaded).toHaveLength(3);
      expect(failed.size).toBe(3);
      expect(fake.buckets.has(projectLockBucket(NAMES))).toBe(false);
    },
  );

  it('are not uploaded, nor made, where a module is not the blob its bundle names', async () => {
    const fake = fakeCloudflare();
    const { input } = build();
    const [chunk] = workerCliFunction(input.bundle.functions.app).modules;
    writeFileSync(
      path.join(input.bundleDir, 'blobs', chunk?.blob.sha256 ?? ''),
      'module.exports = 2;',
    );

    await expect(uploadFunctions({ ...input, scope: scopeOf(fake) })).rejects.toThrow(
      `chunk.js is not the blob its bundle names (${chunk?.blob.sha256 ?? ''})`,
    );

    const [app] = functionScripts(NAMES.project, input.bundle);

    expect(fake.scripts.has(app?.scriptName ?? '')).toBe(false);
  });
});
