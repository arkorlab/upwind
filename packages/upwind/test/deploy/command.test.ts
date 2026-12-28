import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { createId } from '@stayingupwind/core/util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OWNER_KEY, readAccount } from '../../src/deploy/account.ts';
import type { DeployOptions } from '../../src/deploy/args.ts';
import { createCloudflareClient } from '../../src/deploy/cloudflare/client.ts';
import { type DeployIo, runDeploy } from '../../src/deploy/command.ts';
import { readDeploySettings } from '../../src/deploy/config.ts';
import { deployToAccount } from '../../src/deploy/deploy-run.ts';
import { runDeployments } from '../../src/deploy/deployments.ts';
import { runDestroy } from '../../src/deploy/destroy.ts';
import {
  deploymentLabel,
  functionScriptName,
  projectNames,
  workflowScriptName,
} from '../../src/deploy/names.ts';
import { BUNDLE_PATH, preflight } from '../../src/deploy/preflight.ts';
import { projectLockBucket } from '../../src/deploy/project-lock.ts';
import { runRollback } from '../../src/deploy/rollback.ts';
import { ownVersion } from '../../src/manifest.ts';
import {
  bundleOf,
  deployableFunction,
  functionOf,
  moduleOf,
  projectDir,
  workflowsOf,
  writeBundle,
} from './bundle.ts';
import { type FakeCloudflare, fakeCloudflare, type FakeScript } from './fake-cloudflare.ts';
import { projectWith } from './project.ts';

/**
 * A project with a build `upwind deploy --build-only` made, and the adapter to read its settings:
 * one Function, or as many as `functions` says, the first one's pages split among the rest.
 */
async function builtProject(
  input: {
    readonly deployable?: boolean;
    readonly noted?: boolean;
    readonly functions?: number;
    readonly crons?: DeploymentBundle['crons'];
    readonly workflows?: boolean;
  } = {},
) {
  const dir = projectDir();
  projectWith({ dir, adapterVersion: await ownVersion(), packageName: 'shop' });
  const app =
    input.deployable === false
      ? functionOf([moduleOf(dir, 'index.mjs', 'esm', 'export default {};')])
      : deployableFunction(dir);
  const split = Array.from(
    { length: (input.functions ?? 1) - 1 },
    (_, index) => `app-${index + 2}`,
  );
  const crons = input.crons === undefined ? {} : { crons: input.crons };
  const { function: workflowFunction, workflow } = workflowsOf(dir);
  const workflows = input.workflows === true && {
    functions: { app, workflow: workflowFunction },
    workflow,
  };
  const bundle = bundleOf(
    app,
    split.length === 0
      ? { ...crons, ...workflows }
      : {
          v: 2,
          entrypoints: [
            { id: '/', kind: 'app-page', pathname: '/' },
            ...split.map((name) => {
              return {
                id: `/${name}`,
                kind: 'app-page' as const,
                pathname: `/${name}`,
                function: name,
              };
            }),
          ],
          functions: { app, split: Object.fromEntries(split.map((name) => [name, app])) },
        },
  );
  writeBundle(dir, bundle);
  if (input.noted !== false) {
    const note = { v: 1, deploymentId: bundle.deploymentId, upwind: '0.4.0', builtAt: 'now' };
    writeFileSync(path.join(dir, '.arkor/upwind-deploy.json'), JSON.stringify(note));
  }
  return { dir, deploymentId: bundle.deploymentId };
}

/** A Worker on the fake account, of any kind: what the account's count of them is made of. */
function workerOn(fake: FakeCloudflare, name: string): void {
  const script: FakeScript = {
    name,
    versions: [],
    deployments: [],
    subdomain: { enabled: true, previews_enabled: true },
    migrationTag: undefined,
    secrets: new Map(),
  };
  fake.scripts.set(name, script);
}

/** Whether anything was built in the project: the directory the bundle is written to. */
function built(dir: string): boolean {
  return existsSync(path.dirname(path.join(dir, BUNDLE_PATH)));
}

function optionsFor(dir: string, overrides: Partial<DeployOptions> = {}): DeployOptions {
  return {
    projectDir: dir,
    prebuilt: true,
    buildOnly: false,
    envFiles: [],
    keep: undefined,
    message: undefined,
    dryRun: true,
    resetCacheKey: false,
    ...overrides,
  };
}

function mutatingCommands(dir: string) {
  const credentials = { apiToken: 'token', accountId: 'account-1' };
  return [
    (io: DeployIo) => runDeploy(optionsFor(dir, { dryRun: false }), credentials, io),
    (io: DeployIo) => runRollback({ projectDir: dir, to: undefined }, credentials, io),
    (io: DeployIo) =>
      runDestroy({ projectDir: dir, yes: true, includeStorage: true }, credentials, io),
  ];
}

describe('`upwind deploy --dry-run`', () => {
  let printed: string[];
  let errors: string[];

  beforeEach(() => {
    printed = [];
    errors = [];
    vi.spyOn(console, 'log').mockImplementation((text: string) => {
      printed.push(text);
    });
    vi.spyOn(console, 'error').mockImplementation((text: string) => {
      errors.push(text);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('says what it would deploy, without an account to read', async () => {
    const { dir, deploymentId } = await builtProject();

    await expect(runDeploy(optionsFor(dir), undefined)).resolves.toBe(0);
    // The project's own Workers apart from this deployment's, and a first deploy's six never
    // mistaken for the twelve the project holds at most with five deployments kept.
    expect(printed).toStrictEqual([
      `upwind: shop, deployment ${deploymentId}`,
      `  this deployment: 1 Worker of its own — app as shop-${deploymentLabel(deploymentId)}-app`,
      '  shared by every deployment: shop-edge, shop-cache, shop-cache-read, shop-prefetch, shop-agent',
      "  to create (an estimate, the account was not read): 6 Workers on the project's first deploy, 1 Worker on a later one",
      '  kept to roll back to: 5 earlier deployments, each with its Functions; with them, this project holds at most 12 Workers (500 is the most a deploy lets an account hold)',
      "  upwind's own storage: KV upwind:shop:edge-state, upwind:shop:cache-state; R2 shop-artifacts; the R2 bucket upwind--shop--deploy-lock only while a deploy runs",
      '  reached at: shop-edge on workers.dev',
      '  account: not read, so nothing about it was checked — what it holds, its limits and what is live there (set CLOUDFLARE_API_TOKEN, or log in with `cf auth login` or `wrangler login`, to check them)',
      'upwind: a dry run: nothing on the account was changed',
    ]);
    expect(errors).toStrictEqual([]);
  });

  it('names each Worker of an application split across several, with its size', async () => {
    const { dir, deploymentId } = await builtProject({ functions: 3 });
    const script = `shop-${deploymentLabel(deploymentId)}`;

    await expect(runDeploy(optionsFor(dir), undefined)).resolves.toBe(0);
    expect(printed.slice(1, 5)).toStrictEqual([
      '  this deployment: 3 Workers of its own, its routes split across 3',
      `    app as ${script}-app, 0.0 MiB`,
      `    app-2 as ${script}-app-2, 0.0 MiB`,
      `    app-3 as ${script}-app-3, 0.0 MiB`,
    ]);
  });

  it('says how many cron jobs it would schedule, on how many triggers', async () => {
    const { dir } = await builtProject({
      crons: [
        { path: '/api/tick', schedule: '0 * * * *' },
        { path: '/api/tick-too', schedule: '0 */1 * * *' },
        { path: '/api/weekly', schedule: '0 9 * * 1' },
      ],
    });

    await expect(runDeploy(optionsFor(dir), undefined)).resolves.toBe(0);
    expect(printed).toContain(
      '  cron jobs: 3, on 2 Cron Triggers of shop-edge; an account holds 5 on Workers Free, 250 on Workers Paid',
    );
  });

  it('reads the account it would deploy to, and changes nothing on it', async () => {
    const { dir, deploymentId } = await builtProject();
    const fake = fakeCloudflare();

    await expect(
      runDeploy(
        optionsFor(dir),
        { apiToken: 'token', accountId: undefined },
        { fetch: fake.fetch },
      ),
    ).resolves.toBe(0);
    expect(printed).toContain('  reached at: https://shop-edge.example.workers.dev');
    expect(printed).toContain(
      "  account account-1: 0 Workers, 0 of them this project's; with this project's at most, 12 of 500",
    );
    expect(printed).toContain('  live: nothing yet; this would be the first deployment');
    expect(printed).toContain(
      `  to create: 6 Workers — shop-${deploymentLabel(deploymentId)}-app, shop-edge, shop-cache, shop-cache-read, shop-prefetch, shop-agent`,
    );
    expect(printed).toContain(
      "  upwind's own storage: KV upwind:shop:edge-state (to create), upwind:shop:cache-state (to create); R2 shop-artifacts (to create); the R2 bucket upwind--shop--deploy-lock only while a deploy runs",
    );
    expect(fake.requests.every((request) => request.method === 'GET')).toBe(true);
  });

  it('says what the workflows of a build run on, and that their runs stay', async () => {
    const { dir, deploymentId } = await builtProject({ workflows: true });
    const label = deploymentLabel(deploymentId);

    await expect(runDeploy(optionsFor(dir), undefined)).resolves.toBe(0);
    expect(printed.slice(1, 6)).toStrictEqual([
      `  this deployment: 2 Workers of its own — app as shop-${label}-app, workflow as shop-${label}-wf`,
      '  shared by every deployment: shop-edge, shop-cache, shop-cache-read, shop-prefetch, shop-agent, shop-workflow, shop-workflow-dispatch',
      "  to create (an estimate, the account was not read): 9 Workers on the project's first deploy, 2 Workers on a later one, with shop-workflow and shop-workflow-dispatch on the first that has workflows",
      '  kept to roll back to: 5 earlier deployments, each with its Functions; with them, this project holds at most 21 Workers (500 is the most a deploy lets an account hold)',
      '  workflows: the Workflow SDK 5.13.2, its runs kept in shop-workflow, in Durable Objects of its 3 classes (WorkflowRun, WorkflowHookToken, WorkflowProject), across deployments until `upwind destroy`; a run finishes on the deployment it began on, which keeps its workflow Function for it past deploy.keep',
    ]);
  });

  it('counts the Workers a project keeps for the runs of its workflows', async () => {
    // Of an earlier build: the World's two, and the workflow Functions of two deployments, of which
    // one has its app still. The build being deployed has no workflows.
    const { dir, deploymentId } = await builtProject();
    const fake = fakeCloudflare();
    const names = projectNames('shop');
    const [kept, left] = [createId('dpl'), createId('dpl')];
    for (const name of [
      names.edge,
      names.cache,
      names.cacheRead,
      names.prefetch,
      names.agent,
      names.workflow,
      names.workflowDispatch,
      functionScriptName('shop', kept, 'app'),
      workflowScriptName('shop', kept),
      workflowScriptName('shop', left),
    ]) {
      workerOn(fake, name);
    }
    const mark = new TextEncoder().encode(JSON.stringify({ v: 1, project: 'shop', made: {} }));
    fake.buckets.set(
      names.artifactsBucket,
      new Map([[OWNER_KEY, { bytes: mark, contentType: 'application/json' }]]),
    );

    await expect(
      runDeploy(
        optionsFor(dir),
        { apiToken: 'token', accountId: undefined },
        { fetch: fake.fetch },
      ),
    ).resolves.toBe(0);
    expect(printed).toContain(
      '  shared by every deployment: shop-edge, shop-cache, shop-cache-read, shop-prefetch, shop-agent, shop-workflow, shop-workflow-dispatch',
    );
    expect(printed).toContain(`  to create: 1 Worker — shop-${deploymentLabel(deploymentId)}-app`);
    // Twelve of a build this size, the World's two, and the Function left for its runs.
    expect(printed).toContain(
      "  account account-1: 10 Workers, 10 of them this project's; with this project's at most, 15 of 500",
    );
  });

  it('refuses a deployment the account has no room for, counting its other Workers', async () => {
    const { dir } = await builtProject();
    const fake = fakeCloudflare();
    for (let index = 0; index < 490; index += 1) {
      workerOn(fake, `other-${index}`);
    }

    await expect(
      runDeploy(
        optionsFor(dir),
        { apiToken: 'token', accountId: undefined },
        { fetch: fake.fetch },
      ),
    ).resolves.toBe(1);
    expect(errors).toStrictEqual([
      'upwind: one thing stops this deployment:',
      expect.stringContaining(
        "holds 490 Workers besides this project's, and with this project's at most it would hold 502, over the 500",
      ),
    ]);
  });

  it('refuses a deployment the account has no room for at its peak, before older ones are cleaned up', async () => {
    // Six deployments of seven Functions each, kept or live, beside 450 Workers of others: 497 in
    // all. A build of four Functions keeps to 483 once it has cleaned up, and needs 501 before.
    const { dir } = await builtProject({ functions: 4 });
    const fake = fakeCloudflare();
    for (let index = 0; index < 450; index += 1) {
      workerOn(fake, `other-${index}`);
    }
    const names = projectNames('shop');
    for (const own of [names.edge, names.cache, names.cacheRead, names.prefetch, names.agent]) {
      workerOn(fake, own);
    }
    const roles = ['app', ...Array.from({ length: 6 }, (_, index) => `app-${index + 2}`)];
    for (let deployment = 0; deployment < 6; deployment += 1) {
      const deploymentId = createId('dpl');
      for (const role of roles) {
        workerOn(fake, functionScriptName('shop', deploymentId, role));
      }
    }
    // The project's own, marked as such, so nothing but room stops the deploy.
    const mark = new TextEncoder().encode(JSON.stringify({ v: 1, project: 'shop', made: {} }));
    fake.buckets.set(
      names.artifactsBucket,
      new Map([[OWNER_KEY, { bytes: mark, contentType: 'application/json' }]]),
    );

    await expect(
      runDeploy(
        optionsFor(dir),
        { apiToken: 'token', accountId: undefined },
        { fetch: fake.fetch },
      ),
    ).resolves.toBe(1);
    expect(printed).toContain(
      "  account account-1: 497 Workers, 47 of them this project's; with this project's at most, 501 of 500",
    );
    expect(errors).toStrictEqual([
      'upwind: one thing stops this deployment:',
      expect.stringContaining(
        "holds 497 Workers, 47 of them this project's, and this deploy would bring it to 501 before it cleans any up, over the 500",
      ),
    ]);
  });

  it('refuses what a deployment would get wrong, and says each thing', async () => {
    const { dir } = await builtProject({ deployable: false });

    await expect(runDeploy(optionsFor(dir), undefined)).resolves.toBe(1);
    expect(errors).toStrictEqual([
      'upwind: one thing stops this deployment:',
      expect.stringMatching(/built without the runtime cache's host/u),
    ]);
  });

  it('reports local build problems without reaching the account or creating a lock', async () => {
    const { dir } = await builtProject({ deployable: false });
    const fake = fakeCloudflare();
    fake.buckets.set(projectLockBucket(projectNames('shop')), new Map());

    await expect(
      runDeploy(
        optionsFor(dir, { dryRun: false }),
        { apiToken: 'token', accountId: undefined },
        fake,
      ),
    ).resolves.toBe(1);
    expect(errors).toStrictEqual([
      'upwind: one thing stops this deployment:',
      expect.stringMatching(/built without the runtime cache's host/u),
    ]);
    expect(printed).toContain('  account: not read, since local build checks failed');
    expect(fake.requests).toStrictEqual([]);
  });

  it('rejects a direct deploy with local plan problems before acquiring a lock', async () => {
    const { dir } = await builtProject({ deployable: false });
    const fake = fakeCloudflare();
    const scope = {
      client: createCloudflareClient({ apiToken: 'token', fetch: fake.fetch }),
      accountId: 'account-1',
    };
    const settings = await readDeploySettings(dir);
    const secrets = new Map<string, string>();
    const plan = await preflight({ projectDir: dir, settings, secrets });

    await expect(
      deployToAccount({
        scope,
        settings,
        plan,
        secrets,
        message: undefined,
        resetCacheKey: false,
        fetch: fake.fetch,
      }),
    ).rejects.toThrow(/built without the runtime cache's host/u);
    expect(fake.requests).toStrictEqual([]);
  });

  it('deploys with --prebuilt only what a deploy built', async () => {
    const { dir } = await builtProject({ noted: false });

    await expect(runDeploy(optionsFor(dir), undefined)).resolves.toBe(1);
    expect(errors).toStrictEqual([expect.stringMatching(/nothing it built is here/u)]);
  });

  it('stops before building where neither a token nor a login reaches the account', async () => {
    // No build is here, and none is made: a deploy that would build first stops before it does.
    const dir = projectWith({ adapterVersion: await ownVersion(), packageName: 'shop' });

    await expect(
      runDeploy(optionsFor(dir, { dryRun: false, prebuilt: false }), undefined),
    ).resolves.toBe(1);
    expect(errors).toStrictEqual([
      [
        'upwind: the deploy stopped before building: nothing was built, nothing on the account changed, and whatever is live stays live.',
        '  - CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used, and a deploy reaches your Cloudflare account with one of them',
        "    fix: log in with `cf auth login` or `wrangler login`; or make an API token (https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) with the permissions upwind deploy needs (https://upwind.surf/docs/deploy/cloudflare#create-an-api-token), and set CLOUDFLARE_API_TOKEN in this shell's environment or your CI's secrets — never in upwind.config.ts or the repository",
        `  then run: upwind deploy ${dir}`,
        `  to see the plan without an account: upwind deploy ${dir} --dry-run`,
      ].join('\n'),
    ]);
    expect(printed).toStrictEqual([]);
    expect(built(dir)).toBe(false);
  });

  it('stops before building where the adapter is another version, and says how to match them', async () => {
    const dir = projectWith({ adapterVersion: '0.0.1', packageName: 'shop' });

    await expect(
      runDeploy(optionsFor(dir, { prebuilt: false }), { apiToken: 'token', accountId: 'a' }),
    ).resolves.toBe(1);
    expect(errors.join('\n')).toMatch(/the deploy stopped before building/u);
    expect(errors.join('\n')).toMatch(/@stayingupwind\/adapter 0\.0\.1 is installed/u);
    expect(errors.join('\n')).toMatch(
      /install `upwind` and `@stayingupwind\/adapter` at the same version/u,
    );
    expect(built(dir)).toBe(false);
  });

  it('stops before building on settings and secrets no deploy could use, saying each', async () => {
    const dir = projectWith({
      adapterVersion: await ownVersion(),
      packageName: 'shop',
      config: {
        file: 'upwind.config.ts',
        crons: [],
        deploy: { workersDev: false, secrets: ['STRIPE_KEY'] },
      },
    });

    await expect(runDeploy(optionsFor(dir, { prebuilt: false }), undefined)).resolves.toBe(1);

    const said = errors.join('\n');

    expect(said).toMatch(/deploy\.workersDev is false and deploy\.hostnames names nothing/u);
    expect(said).toMatch(
      /deploy\.secrets names STRIPE_KEY, which neither the environment nor an --env-file sets/u,
    );
    expect(said).toContain(`then run: upwind deploy ${dir} --dry-run`);
    expect(said).not.toMatch(/CLOUDFLARE_API_TOKEN is not set/u);
    expect(built(dir)).toBe(false);
  });

  it('asks no secret of a build for a later deploy: the deploy that takes it reads them', async () => {
    const dir = projectWith({
      adapterVersion: await ownVersion(),
      packageName: 'shop',
      config: {
        file: 'upwind.config.ts',
        crons: [],
        deploy: { workersDev: false, secrets: ['STRIPE_KEY'] },
      },
    });

    await expect(
      runDeploy(optionsFor(dir, { prebuilt: false, buildOnly: true, dryRun: false }), undefined),
    ).resolves.toBe(1);

    const said = errors.join('\n');

    // Refused for what a build cannot do without, and not for a secret only the deploy needs.
    expect(said).toMatch(/deploy\.workersDev is false and deploy\.hostnames names nothing/u);
    expect(said).not.toMatch(/STRIPE_KEY/u);
  });

  it('says a build made for a deploy is the one --prebuilt deploys, and that the account was not read', async () => {
    const { dir } = await builtProject();

    await expect(runDeploy(optionsFor(dir, { prebuilt: true }), undefined)).resolves.toBe(0);
    // A dry run of what is built already has nothing to point --prebuilt at.
    expect(printed.join('\n')).not.toMatch(/--prebuilt/u);
  });

  it('refuses every mutating command before reading the project while another host holds it', async () => {
    const { dir } = await builtProject();
    const fake = fakeCloudflare();
    const bucket = projectLockBucket(projectNames('shop'));
    fake.buckets.set(bucket, new Map());
    for (const command of mutatingCommands(dir)) {
      const from = fake.requests.length;

      await expect(command(fake)).rejects.toThrow(/could not acquire the project lock/u);
      expect(
        fake.requests.slice(from).map(({ method, path: pathname }) => ({ method, path: pathname })),
      ).toStrictEqual([{ method: 'POST', path: '/accounts/account-1/r2/buckets' }]);
    }

    expect([...fake.buckets.keys()]).toStrictEqual([bucket]);
    expect(fake.kv.size).toBe(0);
    expect(fake.scripts.size).toBe(0);
  });

  it('waits for the lock name in every mutating command and respects a host that takes it first', async () => {
    const { dir } = await builtProject();
    const bucket = projectLockBucket(projectNames('shop'));
    const create = { method: 'POST', path: '/accounts/account-1/r2/buckets' };
    vi.spyOn(console, 'warn').mockReturnValue(undefined);
    for (const command of mutatingCommands(dir)) {
      const fake = fakeCloudflare();
      fake.fail(create, 409, {
        error: {
          code: 10_073,
          message:
            'Bucket was deleted at 2026-12-26T16:07:31.433Z; same-name recreation is blocked until 2026-12-26T16:08:31.433Z',
        },
      });
      let time = Date.parse('2026-12-26T16:07:33.433Z');
      const sleep = vi.fn((ms: number) => {
        time += ms;
        fake.buckets.set(bucket, new Map());
        return Promise.resolve();
      });

      await expect(command({ fetch: fake.fetch, now: () => time, sleep })).rejects.toThrow(
        /could not acquire the project lock/u,
      );
      expect(sleep).toHaveBeenCalledExactlyOnceWith(58_000);
      expect(fake.requests).toMatchObject([create, create]);
      expect(fake.buckets.has(bucket)).toBe(true);
    }
  });

  it('keeps planning and listing read-only while a project lock is held', async () => {
    const { dir } = await builtProject();
    const fake = fakeCloudflare();
    const bucket = projectLockBucket(projectNames('shop'));
    fake.buckets.set(bucket, new Map());
    const credentials = { apiToken: 'token', accountId: 'account-1' };

    await expect(runDeploy(optionsFor(dir), credentials, fake)).resolves.toBe(0);
    await expect(runDeployments({ projectDir: dir }, credentials, fake)).resolves.toBe(0);
    expect(fake.requests.every((request) => request.method === 'GET')).toBe(true);
    expect([...fake.buckets.keys()]).toStrictEqual([bucket]);
  });

  it('replaces a direct deploy caller account snapshot only after acquiring the lock', async () => {
    const { dir } = await builtProject();
    const fake = fakeCloudflare();
    const names = projectNames('shop');
    const scope = {
      client: createCloudflareClient({ apiToken: 'token', fetch: fake.fetch }),
      accountId: 'account-1',
    };
    const settings = await readDeploySettings(dir);
    const account = await readAccount(scope, names, settings);
    const secrets = new Map<string, string>();
    const plan = await preflight({ projectDir: dir, settings, secrets });
    // A caller's valid earlier snapshot must not authorize provisioning against the changed account.
    fake.subdomain = undefined;
    const from = fake.requests.length;

    await expect(
      deployToAccount({
        scope,
        account,
        settings,
        plan,
        secrets,
        message: undefined,
        resetCacheKey: false,
        fetch: fake.fetch,
      }),
    ).rejects.toThrow(/the account has no workers.dev subdomain/u);

    const requests = fake.requests.slice(from);

    expect(requests[0]).toMatchObject({ method: 'POST', path: '/accounts/account-1/r2/buckets' });
    expect(requests.at(-1)).toMatchObject({
      method: 'DELETE',
      path: `/accounts/account-1/r2/buckets/${projectLockBucket(names)}`,
    });
    expect(requests.slice(1, -1).every((request) => request.method === 'GET')).toBe(true);
    expect(fake.buckets.size).toBe(0);
    expect(fake.kv.size).toBe(0);
    expect(fake.scripts.size).toBe(0);
  });
});
