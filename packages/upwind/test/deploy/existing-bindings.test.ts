/* eslint-disable unicorn/no-keyword-prefix -- `className` is the configuration's key for a Durable Object's class, as Cloudflare's `class_name` is. */
import { writeFileSync } from 'node:fs';
import path from 'node:path';

import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { parseResourcesManifest, RESOURCES_MANIFEST_BINDING } from '@stayingupwind/core/paas';
import { createId } from '@stayingupwind/core/util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CloudflareClient } from '../../src/deploy/cloudflare/client.ts';
import { runDeploy } from '../../src/deploy/command.ts';
import { runDestroy } from '../../src/deploy/destroy.ts';
import {
  bindingProblems,
  checkBindings,
  describeBinding,
  type ExistingBinding,
  existingBindingsOf,
  ownStoreProblems,
  ownWorldProblems,
  uploadBindingOf,
} from '../../src/deploy/existing-bindings.ts';
import { functionScriptName, projectNames } from '../../src/deploy/names.ts';
import { projectLockBucket } from '../../src/deploy/project-lock.ts';
import { runRollback } from '../../src/deploy/rollback.ts';
import { bundleOf, deployableFunction, moduleOf, writeBundle } from './bundle.ts';
import { type FakeCloudflare, fakeCloudflare, type FakeScript } from './fake-cloudflare.ts';
import {
  deployableProject,
  deployOptions,
  type LiveAccount,
  liveAccount,
  rewriteOwnerMark,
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
const NAMESPACE = '00112233445566778899aabbccddeeff';
const DATABASE = '0a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const BUCKET = 'media-eu';

/** One of each kind, as `upwind.config.ts` writes them. */
const BINDINGS = {
  DB: { type: 'hyperdrive', id: HYPERDRIVE },
  IMAGES_API: { type: 'service', service: 'image-worker', entrypoint: 'ImageApi' },
  SITE: { type: 'service', service: NAMES.edge },
  REPOS: { type: 'durable-object', className: 'Repository', scriptName: 'git-worker' },
  STRIPE_KEY: { type: 'secrets-store-secret', storeId: STORE, secretName: 'stripe_key' },
  IMAGES: { type: 'images' },
  SESSIONS: { type: 'kv', id: NAMESPACE },
  MEDIA: { type: 'r2', bucket: BUCKET, jurisdiction: 'eu' },
  ORDERS: { type: 'd1', id: DATABASE },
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
  { type: 'kv_namespace', name: 'SESSIONS', namespace_id: NAMESPACE },
  { type: 'r2_bucket', name: 'MEDIA', bucket_name: BUCKET, jurisdiction: 'eu' },
  { type: 'd1', name: 'ORDERS', database_id: DATABASE },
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

/** What the Functions of a deployment publish for the SDK to find, as the uploaded manifest lists it. */
function publishedIn(account: LiveAccount, deploymentId: string): unknown {
  const [version] = scriptOn(account, functionScriptName(PROJECT, deploymentId, 'app')).versions;
  const bindings = (version?.metadata['bindings'] ?? []) as { name: string; text?: string }[];
  const manifest = bindings.find(({ name }) => name === RESOURCES_MANIFEST_BINDING);
  return parseResourcesManifest(manifest?.text ?? '');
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
  fake.kv.set(NAMESPACE, { id: NAMESPACE, title: 'sessions' });
  fake.d1.set(DATABASE, { uuid: DATABASE, name: 'orders' });
  fake.buckets.set(
    BUCKET,
    new Map([['a.png', { bytes: new Uint8Array([1]), contentType: 'image/png' }]]),
  );
  fake.jurisdictions.set(BUCKET, 'eu');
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
        [NAMESPACE, DATABASE, BUCKET].some((store) => request.path.includes(store)) ||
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

  it('is uploaded with no jurisdiction for a bucket in R2’s `default`, which is none', () => {
    const bindings = existingBindingsOf({
      MEDIA: { type: 'r2', bucket: 'media', jurisdiction: 'default' },
    });

    expect(bindings.map((binding) => uploadBindingOf(binding))).toStrictEqual([
      { type: 'r2_bucket', name: 'MEDIA', bucket_name: 'media' },
    ]);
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
    ]);
  });
});

describe('checking the bindings against the account', () => {
  it('asks about all of them at once, and says them in the order they are listed', async () => {
    const bindings = existingBindingsOf({
      SESSIONS: BINDINGS.SESSIONS,
      MEDIA: BINDINGS.MEDIA,
      ORDERS: BINDINGS.ORDERS,
      DB: BINDINGS.DB,
    });
    const asked: (() => void)[] = [];
    // Answers none until every one is asked about, and then the last first: a check that waited for
    // one before it asked about the next would never end.
    const request = async (): Promise<unknown> => {
      await new Promise<void>((resolve) => {
        asked.push(resolve);
        if (asked.length === bindings.length) {
          for (const answer of asked.toReversed()) answer();
        }
      });
      return { result: {}, resultInfo: undefined };
    };
    const client = { request } as unknown as CloudflareClient;

    await expect(
      checkBindings({ client, accountId: 'account-1' }, bindings, NAMES),
    ).resolves.toStrictEqual({
      problems: [],
      unchecked: [],
      found: bindings.map((binding) => describeBinding(binding)),
      inherited: [],
    });
  });
});

describe('a binding to a Worker the workflows run on', () => {
  const bindings: ExistingBinding[] = [
    { name: 'FLOWS', type: 'service', service: NAMES.workflow },
    {
      name: 'RUNS',
      type: 'durable-object',
      className: 'WorkflowRun',
      scriptName: NAMES.workflow,
    },
    { name: 'SENDS', type: 'service', service: NAMES.workflowDispatch },
    { name: 'IMAGES_API', type: 'service', service: 'image-worker' },
  ];

  it('is refused, once upwind has made them for the project', () => {
    const made = [NAMES.edge, NAMES.workflow, NAMES.workflowDispatch];

    expect(ownWorldProblems(bindings, NAMES, made)).toStrictEqual([
      `deploy.bindings.FLOWS names ${NAMES.workflow}, a Worker upwind deploy makes and replaces for shop; bind a Worker of your own`,
      `deploy.bindings.RUNS names ${NAMES.workflow}, a Worker upwind deploy makes and replaces for shop; bind a Worker of your own`,
      `deploy.bindings.SENDS names ${NAMES.workflowDispatch}, a Worker upwind deploy makes and replaces for shop; bind a Worker of your own`,
    ]);
  });

  it('is bound where the Worker of that name is the account’s own', () => {
    expect(ownWorldProblems(bindings, NAMES, [NAMES.edge])).toStrictEqual([]);
  });
});

describe('a binding to a store upwind made', () => {
  const made = {
    [NAMES.edgeStateTitle]: '11112222333344445555666677778888',
    'kv:HITS': NAMESPACE,
    'r2:UPLOADS': 'shop-r2-uploads',
    'd1:NOTES': DATABASE,
  };

  it('is refused, with what holds it: deploy.storage, or what the project is served from', () => {
    const bindings: ExistingBinding[] = [
      { name: 'A', type: 'kv', id: NAMESPACE },
      { name: 'B', type: 'r2', bucket: 'shop-r2-uploads' },
      { name: 'C', type: 'd1', id: DATABASE },
      { name: 'D', type: 'kv', id: made[NAMES.edgeStateTitle] ?? '' },
      { name: 'E', type: 'r2', bucket: NAMES.artifactsBucket },
    ];

    expect(ownStoreProblems(bindings, NAMES, made)).toStrictEqual([
      `deploy.bindings.A refers to KV namespace ${NAMESPACE}, which upwind deploy made for deploy.storage's HITS and deletes with the project's storage; name it in deploy.storage`,
      "deploy.bindings.B refers to R2 bucket shop-r2-uploads, which upwind deploy made for deploy.storage's UPLOADS and deletes with the project's storage; name it in deploy.storage",
      `deploy.bindings.C refers to D1 database ${DATABASE}, which upwind deploy made for deploy.storage's NOTES and deletes with the project's storage; name it in deploy.storage`,
      `deploy.bindings.D refers to KV namespace ${made[NAMES.edgeStateTitle] ?? ''}, which holds what upwind deploy serves shop from; bind a store of your own`,
      `deploy.bindings.E refers to R2 bucket ${NAMES.artifactsBucket}, which holds what upwind deploy serves shop from; bind a store of your own`,
    ]);
  });

  it('is told from a store of the account’s own, and from what is no store', () => {
    expect(ownStoreProblems(existingBindingsOf(BINDINGS), NAMES, {})).toStrictEqual([]);
  });

  it('is told from a bucket of its name in a jurisdiction, where upwind makes none', () => {
    const inJurisdiction = (jurisdiction: string): ExistingBinding[] => {
      return existingBindingsOf({
        B: { type: 'r2', bucket: 'shop-r2-uploads', jurisdiction },
        E: { type: 'r2', bucket: NAMES.artifactsBucket, jurisdiction },
      });
    };

    expect(ownStoreProblems(inJurisdiction('eu'), NAMES, made)).toStrictEqual([]);
    // R2's word for none, which is where the project's own are.
    expect(ownStoreProblems(inJurisdiction('default'), NAMES, made)).toStrictEqual([
      expect.stringMatching(
        /deploy\.bindings\.B refers to R2 bucket shop-r2-uploads, which upwind/u,
      ),
      expect.stringMatching(/deploy\.bindings\.E refers to R2 bucket shop-artifacts, which holds/u),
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

  it.each([
    {
      name: 'SESSIONS',
      what: `KV namespace ${NAMESPACE}`,
      lose: (fake: FakeCloudflare): void => {
        fake.kv.clear();
      },
    },
    {
      name: 'ORDERS',
      what: `D1 database ${DATABASE}`,
      lose: (fake: FakeCloudflare): void => {
        fake.d1.clear();
      },
    },
    {
      name: 'MEDIA',
      what: `R2 bucket ${BUCKET}, jurisdiction eu`,
      // There, but not in the jurisdiction the binding says: Cloudflare finds none of its name.
      lose: (fake: FakeCloudflare): void => {
        fake.jurisdictions.clear();
      },
    },
  ])('refuses a store the account does not hold, $name', async ({ name, what, lose }) => {
    const dir = await deployableProject(PROJECT, { bindings: FIRST });
    buildSplit(dir);
    const fake = fakeCloudflare();
    holdTheirs(fake);
    lose(fake);

    await expect(
      runDeploy(deployOptions(dir), { apiToken: 't', accountId: 'account-1' }, fake),
    ).resolves.toBe(1);
    expect(errors.join('\n')).toContain(
      `deploy.bindings.${name} refers to ${what}, which the account does not hold`,
    );
    expect(fake.requests.filter((request) => request.method !== 'GET')).toStrictEqual([]);
  });

  it('says that a bucket it does not find may be in a jurisdiction the binding leaves out', async () => {
    const dir = await deployableProject(PROJECT, {
      bindings: { MEDIA: { type: 'r2', bucket: BUCKET } },
    });
    buildSplit(dir);
    const fake = fakeCloudflare();
    // Holds the bucket in `eu`.
    holdTheirs(fake);

    await expect(
      runDeploy(deployOptions(dir), { apiToken: 't', accountId: 'account-1' }, fake),
    ).resolves.toBe(1);
    expect(errors.join('\n')).toContain(
      `deploy.bindings.MEDIA refers to R2 bucket ${BUCKET}, which the account does not hold; upwind deploy binds what is there and makes none of it — if it was made in a jurisdiction, name that too (\`jurisdiction\`)`,
    );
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
    fake.fail({ method: 'GET', path: /\/d1\/database\/[^/]+$/u }, 403);

    await expect(
      runDeploy(
        deployOptions(dir, { dryRun: true }),
        { apiToken: 't', accountId: 'account-1' },
        fake,
      ),
    ).resolves.toBe(0);

    const said = printed.join('\n');

    for (const line of [
      `DB (Hyperdrive ${HYPERDRIVE}) — found`,
      'REPOS (Durable Object Repository of git-worker) — found',
      `SESSIONS (KV namespace ${NAMESPACE}) — found`,
      `MEDIA (R2 bucket ${BUCKET}, jurisdiction eu) — found`,
      `STRIPE_KEY (secret stripe_key of store ${STORE}) — not checked`,
      `ORDERS (D1 database ${DATABASE}) — not checked`,
      `deploy.bindings STRIPE_KEY (secret stripe_key of store ${STORE}) was not checked: the token cannot read it`,
      `deploy.bindings ORDERS (D1 database ${DATABASE}) was not checked: the token cannot read it`,
    ]) {
      expect(said).toContain(line);
    }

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
      published: publishedIn(account(), second.deploymentId),
      writes: writesToTheirs(account().fake),
    }).toStrictEqual({
      first: [FIRST_UPLOADED, FIRST_UPLOADED],
      second: [UPLOADED, UPLOADED],
      storage: ['r2_bucket'],
      // What the SDK's `kv()`, `blob()`, `d1()`, `service()` and `durableObject()` find by name.
      published: [
        { name: 'IMAGES_API', type: 'service' },
        { name: 'MEDIA', type: 'r2_bucket' },
        { name: 'ORDERS', type: 'd1' },
        { name: 'REPOS', type: 'durable_object_namespace' },
        { name: 'SESSIONS', type: 'kv_namespace' },
        { name: 'SITE', type: 'service' },
        { name: 'UPLOADS', type: 'r2_bucket' },
      ],
      writes: [],
    });
  });

  it.each([
    { how: 'made for deploy.storage', pending: [] },
    { how: 'made for deploy.storage and stopped before it recorded', pending: ['kv:HITS'] },
  ])('refuses a store an earlier deploy $how, which a destroy deletes', async ({ pending }) => {
    const { dir, configure } = await projectReading({ storage: { HITS: 'kv' } });
    buildSplit(dir);

    await expect(runDeploy(deployOptions(dir), account().credentials, account().io)).resolves.toBe(
      0,
    );

    await rewriteOwnerMark(account(), (mark) => {
      for (const name of pending) {
        Reflect.deleteProperty(mark.made, name);
        mark.pending.push(name);
      }
    });
    const { fake } = account();
    const ids = new Map([...fake.kv.values()].map(({ title, id }) => [title, id]));
    configure({
      bindings: { HITS: { type: 'kv', id: ids.get(`upwind:${PROJECT}:kv:HITS`) ?? '' } },
    });
    buildSplit(dir);
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((text: string) => {
      errors.push(text);
    });
    const before = fake.scripts.size;

    await expect(runDeploy(deployOptions(dir), account().credentials, account().io)).resolves.toBe(
      1,
    );
    expect(errors.join('\n')).toContain(
      "which upwind deploy made for deploy.storage's HITS and deletes with the project's storage",
    );
    expect(fake.scripts.size).toBe(before);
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
      stores: [fake.kv.has(NAMESPACE), fake.d1.has(DATABASE), fake.buckets.get(BUCKET)?.size],
      project: [...fake.scripts.keys()].filter((name) => name.startsWith(`${PROJECT}-`)),
      writes: writesToTheirs(fake),
    }).toStrictEqual({
      workers: THEIRS,
      hyperdrive: [HYPERDRIVE],
      secrets: [...STORE_SECRETS],
      stores: [true, true, 1],
      project: [],
      writes: [],
    });
  });
});
