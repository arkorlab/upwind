/* eslint-disable unicorn/no-keyword-prefix -- Matches the host registration className field. */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { DeploySettings } from '../../src/deploy/config.ts';
import { preflight } from '../../src/deploy/preflight.ts';
import {
  bundleOf,
  deployableFunction,
  functionOf,
  moduleOf,
  projectDir,
  workflowsOf,
  writeBundle,
} from './bundle.ts';

const SETTINGS: DeploySettings = {
  file: undefined,
  project: 'shop',
  named: false,
  packageName: 'shop',
  workersDev: true,
  hostnames: [],
  keep: 5,
  storage: [],
  secrets: [],
  images: false,
  checks: ['/'],
  cspNonce: undefined,
  logs: false,
  bindings: [],
};

const NO_SECRETS: ReadonlyMap<string, string> = new Map();

/** That many services, each under the longest name a binding may have: 64 characters. */
function longNamedServices(count: number): DeploySettings['bindings'] {
  return Array.from({ length: count }, (_, index) => {
    const name = `${'SERVICE_'.repeat(8).slice(0, 62)}${String(index).padStart(2, '0')}`;
    return { name, type: 'service', service: 'worker' };
  });
}

describe('checking a build before a deploy', () => {
  it('refuses native Function artifacts before any Worker-only deployment preparation', async () => {
    const dir = projectDir();
    const app = deployableFunction(dir);
    writeBundle(
      dir,
      bundleOf(app, {
        v: 11,
        routerReferences: 'one-pass',
        functions: {
          app: {
            runtime: 'node-container',
            entrypoint: 'upwind/server.mjs',
            artifact: { sha256: 'a'.repeat(64), byteLength: 2048, contentType: 'application/gzip' },
            abi: {
              nodeVersion: '24.22.1',
              nodeAbi: '137',
              platform: 'linux',
              arch: 'x64',
              libc: 'glibc',
            },
          },
        },
      }),
    );

    await expect(
      preflight({ projectDir: dir, settings: SETTINGS, secrets: NO_SECRETS }),
    ).rejects.toThrow(/Container-capable host/u);
  });

  it('finds nothing wrong with a build made for one', async () => {
    const dir = projectDir();
    const bundle = bundleOf(deployableFunction(dir));
    writeBundle(dir, bundle);
    const plan = await preflight({ projectDir: dir, settings: SETTINGS, secrets: NO_SECRETS });

    expect(plan.problems).toStrictEqual([]);
    expect(plan.functions.map((script) => script.name)).toStrictEqual(['app']);
    // One Function for each of the five kept, the live one and the one being deployed; five of its own.
    expect(plan.projectedWorkers).toBe(1 * 7 + 5);
  });

  it('weighs every Function a deploy uploads, as the modules it uploads come to', async () => {
    const dir = projectDir();
    const other = moduleOf(dir, 'chunk.mjs', 'esm', 'x'.repeat(1000));
    const app = deployableFunction(dir);
    const [main] = app.modules;
    writeBundle(
      dir,
      bundleOf(app, {
        v: 2,
        entrypoints: [
          { id: '/', kind: 'app-page', pathname: '/' },
          { id: '/two', kind: 'app-page', pathname: '/two', function: 'app-2' },
        ],
        functions: {
          app,
          split: { 'app-2': functionOf([...app.modules, other]) },
          middleware: functionOf([other]),
        },
      }),
    );
    const plan = await preflight({ projectDir: dir, settings: SETTINGS, secrets: NO_SECRETS });

    expect(plan.functions.map(({ name, bytes }) => [name, bytes])).toStrictEqual([
      ['app', main?.blob.byteLength],
      ['app-2', (main?.blob.byteLength ?? 0) + 1000],
      ['middleware', 1000],
    ]);
  });

  it.each([
    ['an app page', '/', 'app-page'],
    ['an app route', '/api/private', 'app-route'],
    ['a dynamic page', '/posts/[slug]', 'app-page'],
  ] as const)('refuses %s whose route gate the command cannot bind', async (_, route, kind) => {
    const dir = projectDir();
    writeBundle(
      dir,
      bundleOf(deployableFunction(dir), {
        entrypoints: [{ id: route, kind, pathname: route }],
        gates: { [route]: 'members' },
      }),
    );
    const plan = await preflight({ projectDir: dir, settings: SETTINGS, secrets: NO_SECRETS });

    expect(plan.problems).toStrictEqual([expect.stringContaining('route gates')]);
    expect(plan.problems[0]).toContain('`upwind deploy` does not bind yet');
  });

  it('refuses a Function built without the runtime cache', async () => {
    const dir = projectDir();
    const plain = functionOf([moduleOf(dir, 'index.mjs', 'esm', 'export default {};')]);
    writeBundle(dir, bundleOf(plain));
    const plan = await preflight({ projectDir: dir, settings: SETTINGS, secrets: NO_SECRETS });

    expect(plan.problems).toStrictEqual([
      expect.stringMatching(/built without the runtime cache's host/u),
    ]);
  });

  it('refuses Cloudflare Workflow artifacts when no scoped execution service is provisioned', async () => {
    const dir = projectDir();
    const app = deployableFunction(dir);
    writeBundle(
      dir,
      bundleOf(app, {
        v: 9,
        routerReferences: 'one-pass',
        cloudflareWorkflows: [{ name: 'JOBS', module: 'jobs.ts', className: 'Job' }],
        functions: { app, cloudflareWorkflows: { JOBS: app } },
      }),
    );
    const plan = await preflight({ projectDir: dir, settings: SETTINGS, secrets: NO_SECRETS });

    expect(plan.problems).toContainEqual(
      expect.stringMatching(/scoped Workflow execution service/u),
    );
  });

  it('takes workflows, whose Function and World are Workers more', async () => {
    const dir = projectDir();
    const app = deployableFunction(dir);
    const { function: workflowFunction, workflow } = workflowsOf(dir);
    writeBundle(dir, bundleOf(app, { functions: { app, workflow: workflowFunction }, workflow }));
    const plan = await preflight({ projectDir: dir, settings: SETTINGS, secrets: NO_SECRETS });

    expect(plan.problems).toStrictEqual([]);
    expect(plan.functions.map(({ name, bytes }) => [name, bytes])).toStrictEqual([
      ['app', app.modules[0]?.blob.byteLength],
      ['workflow', workflowFunction.modules[0]?.blob.byteLength],
    ]);
    // Two Functions for each of seven deployments; five Workers of its own, and the World's two.
    expect(plan.projectedWorkers).toBe(2 * 7 + 5 + 2);
  });

  it('reserves the three namespace names only for a build with a workflow Function', async () => {
    const dir = projectDir();
    const app = deployableFunction(dir);
    const settings: DeploySettings = {
      ...SETTINGS,
      storage: [{ name: 'UPWIND_WORKFLOW_PROJECT', kind: 'kv' }],
      bindings: [{ name: 'UPWIND_WORKFLOW_HOOK_TOKEN', type: 'service', service: 'hooks' }],
    };
    const secrets = new Map([['UPWIND_WORKFLOW_RUN', 'scheduled']]);
    const check = () => preflight({ projectDir: dir, settings, secrets });
    writeBundle(dir, bundleOf(app));

    expect((await check()).problems).toStrictEqual([]);

    const { function: workflowFunction, workflow } = workflowsOf(dir);
    writeBundle(dir, bundleOf(app, { functions: { app, workflow: workflowFunction }, workflow }));
    const plan = await check();

    expect(plan.problems).toStrictEqual([
      expect.stringContaining('UPWIND_WORKFLOW_RUN'),
      expect.stringContaining('UPWIND_WORKFLOW_HOOK_TOKEN'),
      expect.stringContaining('UPWIND_WORKFLOW_PROJECT'),
    ]);
    expect(plan.problems.join(' ')).not.toContain('scheduled');
  });

  it('refuses workflows built without the World a deployment runs them on', async () => {
    const dir = projectDir();
    const app = deployableFunction(dir);
    const plain = functionOf([moduleOf(dir, 'index.mjs', 'esm', 'export default {}; // wf')]);
    const { workflow } = workflowsOf(dir);
    writeBundle(dir, bundleOf(app, { functions: { app, workflow: plain }, workflow }));
    const plan = await preflight({ projectDir: dir, settings: SETTINGS, secrets: NO_SECRETS });

    expect(plan.problems).toStrictEqual([
      expect.stringMatching(/the workflow Function was built without the runtime cache's host/u),
      expect.stringMatching(/built without the World a deployment runs it on/u),
    ]);
  });

  it('counts the one variable more the workflow Function is given', async () => {
    const dir = projectDir();
    const app = deployableFunction(dir);
    const { function: workflowFunction, workflow } = workflowsOf(dir);
    writeBundle(dir, bundleOf(app, { functions: { app, workflow: workflowFunction }, workflow }));
    // With the four every Function has, 128 for each of them, and one more for the workflow Function.
    const secrets = new Map(Array.from({ length: 124 }, (_, index) => [`S_${String(index)}`, 's']));
    const problems = async (): Promise<readonly string[]> =>
      (await preflight({ projectDir: dir, settings: SETTINGS, secrets })).problems;

    await expect(problems()).resolves.toStrictEqual([
      expect.stringMatching(/^the workflow Function would hold 129 variables and secrets/u),
    ]);

    // One of them is the variable: it is not given another.
    secrets.delete('S_0');
    secrets.set('VERCEL_URL', 'shop.example.com');

    await expect(problems()).resolves.toStrictEqual([]);

    secrets.set('S_0', 's');

    await expect(problems()).resolves.toStrictEqual([
      expect.stringMatching(/^each Function would hold 129 variables and secrets/u),
    ]);
  });

  it('refuses a module the upload keeps for itself, in any of the Functions, and takes cron jobs', async () => {
    const dir = projectDir();
    const app = deployableFunction(dir);
    const kept = moduleOf(dir, 'metadata', 'text', '{}');
    const { function: workflowFunction, workflow } = workflowsOf(dir);
    const functions = {
      app: functionOf([...app.modules, kept]),
      workflow: functionOf([...workflowFunction.modules, kept]),
    };
    writeBundle(
      dir,
      bundleOf(app, {
        functions,
        workflow,
        crons: [{ path: '/api/tick', schedule: '0 * * * *' }],
      }),
    );
    const plan = await preflight({ projectDir: dir, settings: SETTINGS, secrets: NO_SECRETS });

    expect(plan.problems).toStrictEqual([
      expect.stringMatching(/the app Function has a module called `metadata`/u),
      expect.stringMatching(/the workflow Function has a module called `metadata`/u),
    ]);
  });

  it('takes cron jobs, and says when they are sent with no secret', async () => {
    const dir = projectDir();
    const crons = [
      { path: '/api/tick', schedule: '0 * * * *' },
      { path: '/api/weekly', schedule: '0 9 * * 1' },
    ];
    writeBundle(dir, bundleOf(deployableFunction(dir), { crons }));
    const plan = await preflight({ projectDir: dir, settings: SETTINGS, secrets: NO_SECRETS });

    expect(plan.problems).toStrictEqual([]);
    expect(plan.warnings).toStrictEqual([expect.stringMatching(/CRON_SECRET is not among/u)]);

    const secret = await preflight({
      projectDir: dir,
      settings: SETTINGS,
      secrets: new Map([['CRON_SECRET', 's'.repeat(32)]]),
    });

    expect(secret.problems).toStrictEqual([]);
    expect(secret.warnings).toStrictEqual([]);

    // Its last character is one a header drops: the route would compare another.
    const cut = await preflight({
      projectDir: dir,
      settings: SETTINGS,
      secrets: new Map([['CRON_SECRET', `${'s'.repeat(32)}\n`]]),
    });

    expect(cut.problems).toStrictEqual([]);
    expect(cut.warnings).toStrictEqual([
      expect.stringMatching(/CRON_SECRET holds what a header does not carry as it is written/u),
    ]);
  });

  it('refuses an edge nothing would reach, and more Workers than an account holds', async () => {
    const dir = projectDir();
    writeBundle(dir, bundleOf(deployableFunction(dir)));
    const plan = await preflight({
      projectDir: dir,
      settings: { ...SETTINGS, workersDev: false, keep: 50 },
      secrets: NO_SECRETS,
    });

    expect(plan.problems).toStrictEqual([expect.stringMatching(/nothing would reach the edge/u)]);

    const split = projectDir();
    const app = deployableFunction(split);
    const names = Array.from({ length: 9 }, (_, index) => `app-${index + 2}`);
    const many = Object.fromEntries(names.map((name) => [name, app]));
    writeBundle(
      split,
      bundleOf(app, {
        v: 2,
        entrypoints: [
          { id: '/', kind: 'app-page', pathname: '/' },
          ...names.map((name) => {
            return {
              id: `/${name}`,
              kind: 'app-page' as const,
              pathname: `/${name}`,
              function: name,
            };
          }),
        ],
        functions: { app, split: many },
      }),
    );
    const crowded = await preflight({
      projectDir: split,
      settings: { ...SETTINGS, keep: 50 },
      secrets: NO_SECRETS,
    });

    expect(crowded.problems).toStrictEqual([
      expect.stringMatching(/over the 500 an account on Workers Paid may hold/u),
    ]);
  });

  it('warns of a project that signs users in with no secret in its environment', async () => {
    const dir = projectDir();
    mkdirSync(path.join(dir, 'app'));
    writeFileSync(path.join(dir, 'auth.ts'), "export { defineAuth } from '@stayingupwind/auth';");
    writeBundle(dir, bundleOf(deployableFunction(dir)));
    const plan = await preflight({ projectDir: dir, settings: SETTINGS, secrets: NO_SECRETS });

    // Its auth configuration may name a secret of its own, which only its code knows.
    expect(plan.problems).toStrictEqual([]);
    expect(plan.warnings).toStrictEqual([expect.stringMatching(/signs users in/u)]);

    const empty = await preflight({
      projectDir: dir,
      settings: SETTINGS,
      secrets: new Map([['AUTH_SECRET', '']]),
    });

    expect(empty.warnings).toStrictEqual([expect.stringMatching(/signs users in/u)]);

    const signed = await preflight({
      projectDir: dir,
      settings: SETTINGS,
      secrets: new Map([['AUTH_SECRET', 'x']]),
    });

    expect(signed.warnings).toStrictEqual([]);
  });

  it("refuses storage named as one of the host's own bindings", async () => {
    const dir = projectDir();
    writeBundle(dir, bundleOf(deployableFunction(dir)));
    const plan = await preflight({
      projectDir: dir,
      settings: {
        ...SETTINGS,
        storage: [
          { name: 'ARKOR_CACHE', kind: 'kv' },
          { name: 'UPWIND_KV', kind: 'kv' },
        ],
      },
      secrets: NO_SECRETS,
    });

    expect(plan.problems).toStrictEqual([
      expect.stringMatching(/^deploy\.storage names ARKOR_CACHE, which the host binds/u),
    ]);
  });

  it('refuses more names than the list every Function is given of them can hold', async () => {
    const dir = projectDir();
    writeBundle(dir, bundleOf(deployableFunction(dir)));
    const problemsWith = async (count: number): Promise<readonly string[]> => {
      const settings = { ...SETTINGS, bindings: longNamedServices(count) };
      const { problems } = await preflight({ projectDir: dir, settings, secrets: NO_SECRETS });
      return problems;
    };

    await expect(problemsWith(55)).resolves.toStrictEqual([]);
    await expect(problemsWith(56)).resolves.toStrictEqual([
      "the names of deploy.storage and deploy.bindings come to 5209 bytes in the list every Function is given of them, over the 5120 a Worker's variable may hold; bind fewer, or give them shorter names",
    ]);
  });

  it('says where to build when there is no build', async () => {
    const dir = projectDir();

    await expect(
      preflight({ projectDir: dir, settings: SETTINGS, secrets: NO_SECRETS }),
    ).rejects.toThrow(/build first/u);
  });
});
