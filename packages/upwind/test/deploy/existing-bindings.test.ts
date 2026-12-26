/* eslint-disable unicorn/no-keyword-prefix -- `className` is the configuration's key for a Durable Object's class, as Cloudflare's `class_name` is. */
import { writeFileSync } from 'node:fs';
import path from 'node:path';

import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { createId } from '@stayingupwind/core/util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runDeploy } from '../../src/deploy/command.ts';
import { runDestroy } from '../../src/deploy/destroy.ts';
import {
  bindingProblems,
  type ExistingBinding,
  existingBindingsOf,
  uploadBindingOf,
} from '../../src/deploy/existing-bindings.ts';
import { functionScriptName, objectOwnerName, projectNames } from '../../src/deploy/names.ts';
import { projectLockBucket } from '../../src/deploy/project-lock.ts';
import { runRollback } from '../../src/deploy/rollback.ts';
import { bundleOf, deployableFunction, moduleOf, writeBundle } from './bundle.ts';
import { type FakeCloudflare, fakeCloudflare, type FakeScript } from './fake-cloudflare.ts';
import {
  deployableProject,
  deployOptions,
  type LiveAccount,
  liveAccount,
  scriptOn,
} from './live-account.ts';

/**
 * `deploy.bindings`: resources already on the account, bound to every Function as Cloudflare's API
 * takes them, checked before anything changes, and never made, changed or deleted by a deploy, a
 * rollback or a destroy.
 */

// Bundled once for the file: every run would bundle the five Workers again otherwise.
vi.mock(import('../../src/deploy/shipped.ts'), async (importOriginal) => {
  const actual = await importOriginal();
  const held: { workers?: ReturnType<typeof actual.shippedWorkers> } = {};
  return {
    ...actual,
    shippedWorkers: () => {
      held.workers ??= actual.shippedWorkers();
      return held.workers;
    },
  };
});

const PROJECT = 'shop';
const NAMES = projectNames(PROJECT);
const HYPERDRIVE = '0123456789abcdef0123456789abcdef';
const STORE = 'fedcba9876543210fedcba9876543210';
/** The secrets the store holds, by name: a deploy reads the names and never a value. */
const STORE_SECRETS = ['other', 'stripe_key'];

/** One of each kind, as `upwind.config.ts` writes them. */
const BINDINGS = {
  DB: { type: 'hyperdrive', id: HYPERDRIVE },
  IMAGES_API: { type: 'service', service: 'image-worker', entrypoint: 'ImageApi' },
  SITE: { type: 'service', service: NAMES.edge },
  REPOS: { type: 'durable-object', className: 'Repository', scriptName: 'git-worker' },
  STRIPE_KEY: { type: 'secrets-store-secret', storeId: STORE, secretName: 'stripe_key' },
  IMAGES: { type: 'images' },
} as const;

/** The same, as a Worker's upload metadata binds them. */
const UPLOADED = [
  { type: 'hyperdrive', name: 'DB', id: HYPERDRIVE },
  { type: 'service', name: 'IMAGES_API', service: 'image-worker', entrypoint: 'ImageApi' },
  { type: 'service', name: 'SITE', service: NAMES.edge },
  {
    type: 'durable_object_namespace',
    name: 'REPOS',
    class_name: 'Repository',
    script_name: 'git-worker',
  },
  { type: 'secrets_store_secret', name: 'STRIPE_KEY', store_id: STORE, secret_name: 'stripe_key' },
  { type: 'images', name: 'IMAGES' },
];

/** The same, without the binding to the project's own edge, which a first deploy cannot have. */
const FIRST = Object.fromEntries(Object.entries(BINDINGS).filter(([name]) => name !== 'SITE'));
const FIRST_UPLOADED = UPLOADED.filter((binding) => binding.name !== 'SITE');

/**
 * A project whose adapter reads its `deploy` section from a file each time it is asked, so that a
 * test can change it between deploys: a module is imported once, and a reader that returned what it
 * was written with would return that for good.
 */
async function projectReading(deploy: unknown): Promise<{
  readonly dir: string;
  readonly configure: (next: unknown) => void;
}> {
  const dir = await deployableProject(PROJECT);
  const file = path.join(dir, 'deploy.json');
  const configure = (next: unknown): void => {
    writeFileSync(file, JSON.stringify(next));
  };
  configure(deploy);
  writeFileSync(
    path.join(dir, 'node_modules/@stayingupwind/adapter/index.js'),
    `import { readFileSync } from 'node:fs';\nexport async function readProjectConfig() { return { file: undefined, crons: [], deploy: JSON.parse(readFileSync(${JSON.stringify(file)}, 'utf8')) }; }\n`,
  );
  return { dir, configure };
}

/** The bindings a Function of the deployment was uploaded with that name a resource of the account. */
function boundIn(account: LiveAccount, deploymentId: string, role: string): unknown[] {
  const [version] = scriptOn(account, functionScriptName(PROJECT, deploymentId, role)).versions;
  const bindings = (version?.metadata['bindings'] ?? []) as { readonly name: string }[];
  const named = new Set(Object.keys(BINDINGS));
  return bindings.filter((binding) => named.has(binding.name));
}

/** The Workers the bindings name that are the account's own, not the project's. */
const THEIRS = ['image-worker', 'git-worker'];

function workerOn(fake: FakeCloudflare, name: string): void {
  const script: FakeScript = {
    name,
    versions: [],
    deployments: [],
    subdomain: { enabled: false, previews_enabled: false },
    migrationTag: undefined,
    secrets: new Map(),
  };
  fake.scripts.set(name, script);
}

/** What the account holds of its own before the project's first deploy. */
function holdTheirs(fake: FakeCloudflare): void {
  fake.hyperdrive.set(HYPERDRIVE, { id: HYPERDRIVE, name: 'orders' });
  fake.secretsStores.set(STORE, new Set(STORE_SECRETS));
  for (const name of THEIRS) {
    workerOn(fake, name);
  }
}

/** A build of two app Functions, as `upwind deploy --build-only` leaves one. */
function buildSplit(dir: string): DeploymentBundle {
  const app = deployableFunction(dir);
  const bundle = bundleOf(app, {
    v: 2,
    entrypoints: [
      { id: '/', kind: 'app-page', pathname: '/' },
      { id: '/split', kind: 'app-page', pathname: '/split', function: 'app-2' },
    ],
    functions: { app, split: { 'app-2': app } },
  });
  const robots = moduleOf(dir, 'robots.txt', 'text', `User-agent: *\n# ${bundle.deploymentId}\n`);
  const built = {
    ...bundle,
    staticFiles: [
      {
        pathname: '/robots.txt',
        blob: { ...robots.blob, contentType: 'text/plain; charset=utf-8' },
        immutable: false,
      },
    ],
  };
  writeBundle(dir, built);
  const note = { v: 1, deploymentId: built.deploymentId, upwind: 'test', builtAt: 'now' };
  writeFileSync(path.join(dir, '.arkor/upwind-deploy.json'), JSON.stringify(note));
  return built;
}

/** Every request that named a resource of the account's own, other than to read it. */
function writesToTheirs(fake: FakeCloudflare): string[] {
  return fake.requests
    .filter((request) => request.method !== 'GET')
    .filter((request) => {
      return (
        request.path.includes('/hyperdrive/') ||
        request.path.includes('/secrets_store/') ||
        THEIRS.some((name) => request.path.includes(`/${name}`))
      );
    })
    .map((request) => `${request.method} ${request.path}`);
}

describe('a binding to a resource on the account', () => {
  it('is uploaded as Cloudflare’s API takes it, field for field', () => {
    expect(existingBindingsOf(BINDINGS).map((binding) => uploadBindingOf(binding))).toStrictEqual(
      UPLOADED,
    );
  });

  it('is refused under a name the deployment binds itself, or for a Worker upwind makes', () => {
    const bindings: ExistingBinding[] = [
      { name: 'NEXT_DEPLOYMENT_ID', type: 'images' },
      { name: 'UPLOADS', type: 'images' },
      { name: 'STRIPE', type: 'images' },
      { name: 'CACHE', type: 'service', service: NAMES.cache },
      {
        name: 'OLD',
        type: 'service',
        service: functionScriptName(PROJECT, createId('dpl'), 'app'),
      },
      { name: 'EDGE_DO', type: 'durable-object', className: 'X', scriptName: NAMES.edge },
      {
        name: 'OWN_DO',
        type: 'durable-object',
        className: 'X',
        scriptName: objectOwnerName(PROJECT, 'COUNTERS'),
      },
      { name: 'SITE', type: 'service', service: NAMES.edge },
    ];

    expect(
      bindingProblems({
        bindings,
        names: NAMES,
        storage: [{ name: 'UPLOADS' }],
        secrets: ['STRIPE'],
      }),
    ).toStrictEqual([
      expect.stringMatching(
        /names NEXT_DEPLOYMENT_ID, which the deployment binds in every Function itself/u,
      ),
      expect.stringMatching(/deploy\.bindings and deploy\.storage both name UPLOADS/u),
      expect.stringMatching(/names STRIPE, which is also a secret's name/u),
      expect.stringMatching(
        /deploy\.bindings\.CACHE names shop-cache, a Worker upwind deploy makes/u,
      ),
      expect.stringMatching(
        /deploy\.bindings\.OLD names shop-[a-z\d]{25}-app, a Worker upwind deploy makes/u,
      ),
      expect.stringMatching(/deploy\.bindings\.EDGE_DO names a Durable Object of shop-edge/u),
      expect.stringMatching(
        /deploy\.bindings\.OWN_DO names shop-do-[a-f\d]{24}, a Worker upwind deploy makes/u,
      ),
    ]);
  });
});

describe('`upwind deploy` with deploy.bindings', () => {
  let printed: string[];
  let errors: string[];

  beforeEach(() => {
    printed = [];
    errors = [];
    vi.spyOn(console, 'log').mockImplementation((text: string) => {
      printed.push(text);
    });
    vi.spyOn(console, 'warn').mockImplementation((text: string) => {
      printed.push(text);
    });
    vi.spyOn(console, 'error').mockImplementation((text: string) => {
      errors.push(text);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stops before building on a name another binding of the deployment has, reaching nothing', async () => {
    const dir = await deployableProject(PROJECT, {
      storage: { DB: 'd1' },
      bindings: { DB: BINDINGS.DB },
    });
    const fake = fakeCloudflare();

    await expect(
      runDeploy(
        deployOptions(dir, { prebuilt: false }),
        { apiToken: 't', accountId: 'account-1' },
        fake,
      ),
    ).resolves.toBe(1);
    expect(errors.join('\n')).toContain('the deploy stopped before building');
    expect(errors.join('\n')).toContain('deploy.bindings and deploy.storage both name DB');
    expect(fake.requests).toStrictEqual([]);
  });

  it('refuses a reference the account does not hold, having written nothing to it', async () => {
    const dir = await deployableProject(PROJECT, { bindings: BINDINGS });
    buildSplit(dir);
    const fake = fakeCloudflare();
    holdTheirs(fake);
    fake.hyperdrive.clear();

    await expect(
      runDeploy(deployOptions(dir), { apiToken: 't', accountId: 'account-1' }, fake),
    ).resolves.toBe(1);
    expect(errors.join('\n')).toMatch(
      /deploy\.bindings\.DB refers to Hyperdrive 0123456789abcdef0123456789abcdef, which the account does not hold/u,
    );
    expect(fake.requests.filter((request) => request.method !== 'GET')).toStrictEqual([]);
    expect(fake.buckets.has(projectLockBucket(NAMES))).toBe(false);
  });

  it("refuses a first deploy's binding to its own edge, which it would upload after its Functions", async () => {
    const dir = await deployableProject(PROJECT, { bindings: { SITE: BINDINGS.SITE } });
    buildSplit(dir);
    const fake = fakeCloudflare();

    await expect(
      runDeploy(deployOptions(dir), { apiToken: 't', accountId: 'account-1' }, fake),
    ).resolves.toBe(1);
    expect(errors.join('\n')).toMatch(
      /deploy\.bindings\.SITE refers to shop-edge, which a project's first deploy makes after its Functions; deploy once without this binding, then add it/u,
    );
    expect(fake.requests.filter((request) => request.method !== 'GET')).toStrictEqual([]);
  });

  it('refuses a secret whose scopes leave out Workers, which Cloudflare would not bind', async () => {
    const dir = await deployableProject(PROJECT, { bindings: FIRST });
    buildSplit(dir);
    const fake = fakeCloudflare();
    holdTheirs(fake);
    fake.secretScopes.set(`${STORE}/stripe_key`, ['ai_gateway']);

    await expect(
      runDeploy(
        deployOptions(dir, { dryRun: true }),
        { apiToken: 't', accountId: 'account-1' },
        fake,
      ),
    ).resolves.toBe(1);
    expect(errors.join('\n')).toContain(
      `deploy.bindings.STRIPE_KEY refers to secret stripe_key of store ${STORE}, whose scopes leave out Workers`,
    );
  });

  it('does not take a secret whose scopes are its store’s as checked, and says so', async () => {
    const dir = await deployableProject(PROJECT, { bindings: FIRST });
    buildSplit(dir);
    const fake = fakeCloudflare();
    holdTheirs(fake);
    const warned: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((text: string) => {
      warned.push(text);
    });

    await expect(
      runDeploy(
        deployOptions(dir, { dryRun: true }),
        { apiToken: 't', accountId: 'account-1' },
        fake,
      ),
    ).resolves.toBe(0);
    expect(warned.join('\n')).toContain(
      `deploy.bindings STRIPE_KEY (secret stripe_key of store ${STORE}) was found, and its scopes are its store's, which were not checked`,
    );
  });

  it('says in a dry run what it found, and what the token could not read', async () => {
    const dir = await deployableProject(PROJECT, { bindings: FIRST });
    buildSplit(dir);
    const fake = fakeCloudflare();
    holdTheirs(fake);
    fake.fail({ method: 'GET', path: /\/secrets_store\//u }, 403);

    await expect(
      runDeploy(
        deployOptions(dir, { dryRun: true }),
        { apiToken: 't', accountId: 'account-1' },
        fake,
      ),
    ).resolves.toBe(0);

    const said = printed.join('\n');

    expect(said).toMatch(/DB \(Hyperdrive 0123456789abcdef0123456789abcdef\) — found/u);
    expect(said).toMatch(/REPOS \(Durable Object Repository of git-worker\) — found/u);
    expect(said).toMatch(/STRIPE_KEY \(secret stripe_key of store [\da-f]+\) — not checked/u);
    expect(said).toContain(
      `deploy.bindings STRIPE_KEY (secret stripe_key of store ${STORE}) was not checked: the token cannot read it`,
    );
    expect(fake.requests.every((request) => request.method === 'GET')).toBe(true);
  });
});

describe('a deployment bound to resources on the account', () => {
  const held: { account?: LiveAccount } = {};
  const account = (): LiveAccount => {
    if (held.account === undefined) {
      throw new Error('no account yet');
    }
    return held.account;
  };

  beforeEach(async () => {
    held.account = await liveAccount(PROJECT);
    holdTheirs(held.account.fake);
    // Cloudflare refuses an upload that binds what the account does not hold.
    held.account.fake.checkBindings = true;
    vi.spyOn(console, 'log').mockImplementation(() => {
      // What a run says is not what is tested here: the account is.
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // As above.
    });
    vi.spyOn(console, 'error').mockImplementation(() => {
      // As above.
    });
  }, 60_000);

  afterEach(async () => {
    vi.restoreAllMocks();
    await held.account?.dispose();
  });

  it('binds each to every Function, beside its storage, and leaves each as it was', async () => {
    const { dir, configure } = await projectReading({
      bindings: FIRST,
      storage: { UPLOADS: 'r2' },
    });
    const first = buildSplit(dir);

    await expect(runDeploy(deployOptions(dir), account().credentials, account().io)).resolves.toBe(
      0,
    );

    configure({ bindings: BINDINGS, storage: { UPLOADS: 'r2' } });
    const second = buildSplit(dir);

    await expect(runDeploy(deployOptions(dir), account().credentials, account().io)).resolves.toBe(
      0,
    );
    expect({
      first: ['app', 'app-2'].map((role) => boundIn(account(), first.deploymentId, role)),
      second: ['app', 'app-2'].map((role) => boundIn(account(), second.deploymentId, role)),
      storage: (
        (scriptOn(account(), functionScriptName(PROJECT, second.deploymentId, 'app')).versions[0]
          ?.metadata['bindings'] ?? []) as { readonly name: string; readonly type: string }[]
      )
        .filter((binding) => binding.name === 'UPLOADS')
        .map((binding) => binding.type),
      writes: writesToTheirs(account().fake),
    }).toStrictEqual({
      first: [FIRST_UPLOADED, FIRST_UPLOADED],
      second: [UPLOADED, UPLOADED],
      storage: ['r2_bucket'],
      writes: [],
    });
  });

  it('keeps each through a rollback and a destroy that takes the storage with it', async () => {
    const { dir, configure } = await projectReading({ bindings: FIRST });
    const { fake } = account();
    buildSplit(dir);

    await expect(runDeploy(deployOptions(dir), account().credentials, account().io)).resolves.toBe(
      0,
    );

    configure({ bindings: BINDINGS });
    buildSplit(dir);

    await expect(runDeploy(deployOptions(dir), account().credentials, account().io)).resolves.toBe(
      0,
    );
    await expect(
      runRollback({ projectDir: dir, to: undefined }, account().credentials, account().io),
    ).resolves.toBe(0);
    await expect(
      runDestroy(
        { projectDir: dir, yes: true, includeStorage: true },
        account().credentials,
        account().io,
      ),
    ).resolves.toBe(0);

    expect({
      workers: THEIRS.filter((name) => fake.scripts.has(name)),
      hyperdrive: [...fake.hyperdrive.keys()],
      secrets: [...(fake.secretsStores.get(STORE) ?? [])],
      project: [...fake.scripts.keys()].filter((name) => name.startsWith(`${PROJECT}-`)),
      writes: writesToTheirs(fake),
    }).toStrictEqual({
      workers: THEIRS,
      hyperdrive: [HYPERDRIVE],
      secrets: [...STORE_SECRETS],
      project: [],
      writes: [],
    });
  });
});
