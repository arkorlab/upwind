import { randomUUID } from 'node:crypto';

import { type DeploymentStanding, projectObjectOf } from '@stayingupwind/workflow/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DeployOptions } from '../../src/deploy/args.ts';
import { runDeploy } from '../../src/deploy/command.ts';
import { runDeployments } from '../../src/deploy/deployments.ts';
import { runDestroy } from '../../src/deploy/destroy.ts';
import { functionScriptName, projectNames, workflowScriptName } from '../../src/deploy/names.ts';
import { runRollback } from '../../src/deploy/rollback.ts';
import type { FakeVersion } from './fake-cloudflare.ts';
import {
  boundIn,
  buildIn,
  deployableProject,
  deployOptions,
  type LiveAccount,
  liveAccount,
  ownWorker,
  pointerOf,
  scriptOn,
  servedBy,
  sorted,
} from './live-account.ts';

/**
 * The workflows of a project on an account that answers as Cloudflare's does, from its first deploy
 * to its destroy (`live-account.ts`): the World runs as uploaded, and what it delivers goes where
 * the dispatcher the deploy uploaded would send it.
 */

// Bundled once for the file, as in the deploy's own suite.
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
const OWN_WORKERS = [NAMES.agent, NAMES.cache, NAMES.cacheRead, NAMES.edge, NAMES.prefetch];
const WORLD_WORKERS = [NAMES.workflow, NAMES.workflowDispatch];
const SPEC_VERSION = 8;

function appOf(deploymentId: string): string {
  return functionScriptName(PROJECT, deploymentId, 'app');
}

function workflowOf(deploymentId: string): string {
  return workflowScriptName(PROJECT, deploymentId);
}

/** Queue the run's next turn, as the SDK's runtime does. */
async function queueTurn(live: LiveAccount, runId: string, deploymentId: string): Promise<void> {
  await live.world.queue('__wkf_workflow_order', { runId }, { deploymentId });
}

/** Start a run on a deployment from inside it, as `start()` in one of its Functions does. */
async function start(live: LiveAccount, deploymentId: string): Promise<string> {
  vi.stubEnv('NEXT_DEPLOYMENT_ID', deploymentId);
  const runId = `wrun_${randomUUID().replaceAll('-', '')}`;
  await live.world.events.create(runId, {
    eventType: 'run_created',
    specVersion: SPEC_VERSION,
    eventData: {
      deploymentId,
      workflowName: 'workflow//./workflows/order//order',
      input: new Uint8Array(),
    },
  } as never);
  await queueTurn(live, runId, deploymentId);
  return runId;
}

/** End a run, and have the project's list of its runs say so. */
async function finish(live: LiveAccount, runId: string): Promise<void> {
  const write = async (event: Readonly<Record<string, unknown>>): Promise<void> => {
    await live.world.events.create(runId, { specVersion: SPEC_VERSION, ...event } as never);
  };
  await write({ eventType: 'run_started' });
  await write({ eventType: 'run_completed', eventData: { output: new Uint8Array() } });
  await vi.waitFor(async () => {
    const { data } = await live.world.runs.list({ status: 'completed' });

    expect(data.map((run) => run.runId)).toContain(runId);
  });
}

/** The newest version of a Worker of the account. */
function newest(live: LiveAccount, name: string): FakeVersion | undefined {
  return scriptOn(live, name).versions[0];
}

/** What the newest version of a Worker is bound to, of one type. */
function boundOf(live: LiveAccount, name: string, type: string): ReturnType<typeof boundIn> {
  return boundIn(newest(live, name)).filter((binding) => binding.type === type);
}

/** The workflow Functions the dispatcher is bound to, each by its deployment. */
function dispatchedTo(live: LiveAccount): Record<string, string> {
  const functions: Record<string, string> = {};
  for (const { name, service = '' } of boundOf(live, NAMES.workflowDispatch, 'service')) {
    functions[name] = service;
  }
  return functions;
}

const OBJECTS = 'durable_object_namespace';

/** The World's namespaces, as a Function is bound to them. */
const WORLD_OBJECTS = [
  ['UPWIND_WORKFLOW_RUN', 'WorkflowRun'],
  ['UPWIND_WORKFLOW_HOOK_TOKEN', 'WorkflowHookToken'],
  ['UPWIND_WORKFLOW_PROJECT', 'WorkflowProject'],
].map(([name, objectClass]) => {
  const binding = { type: OBJECTS, name, class_name: objectClass };
  return { ...binding, script_name: NAMES.workflow };
});

/** Have the agent refuse one of its paths, until what comes back is called. */
function refusing(live: LiveAccount, path: string): () => void {
  const { workersDev } = live.fake;
  const agent = workersDev.get(NAMES.agent);
  if (agent === undefined) {
    throw new Error('the agent is not answered on workers.dev');
  }
  workersDev.set(NAMES.agent, (request, version, script) => {
    return new URL(request.url).pathname === path
      ? new Response('refused', { status: 422 })
      : agent(request, version, script);
  });
  return () => {
    workersDev.set(NAMES.agent, agent);
  };
}

describe("a project's workflows on an account", () => {
  const held: { account?: LiveAccount; printed: string[]; errors: string[]; warnings: string[] } = {
    printed: [],
    errors: [],
    warnings: [],
  };
  const account = (): LiveAccount => {
    if (held.account === undefined) {
      throw new Error('no account yet');
    }
    return held.account;
  };

  beforeEach(async () => {
    held.account = await liveAccount(PROJECT);
    // As Cloudflare does: an upload bound to a Worker that is not there is refused.
    held.account.fake.checkBindings = true;
    held.printed = [];
    held.errors = [];
    held.warnings = [];
    vi.spyOn(console, 'log').mockImplementation((text: string) => {
      held.printed.push(text);
    });
    vi.spyOn(console, 'warn').mockImplementation((text: string) => {
      held.warnings.push(text);
    });
    vi.spyOn(console, 'error').mockImplementation((text: string) => {
      held.errors.push(text);
    });
  }, 60_000);

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await held.account?.dispose();
  });

  const deploy = (dir: string, options: Partial<DeployOptions> = {}): Promise<number> =>
    runDeploy(deployOptions(dir, options), account().credentials, account().io);

  const destroy = (dir: string): Promise<number> => {
    const options = { projectDir: dir, yes: true, includeStorage: false };
    return runDestroy(options, account().credentials, account().io);
  };

  /** Build a deployment and make it live; its id. */
  async function deployed(
    dir: string,
    options: Partial<DeployOptions> & { readonly workflows?: boolean } = {},
  ): Promise<string> {
    const { workflows = true, ...rest } = options;
    const { deploymentId } = buildIn(dir, { workflows });
    const exitCode = await deploy(dir, rest);

    expect(held.errors).toStrictEqual([]);
    expect(exitCode).toBe(0);
    expect(servedBy(account(), NAMES.edge)).toBe(deploymentId);

    return deploymentId;
  }

  /** The World's object for the project, as a deploy tells it of its deployments. */
  function projectObject(): {
    liveDeployment(): Promise<string | undefined>;
    retire(deploymentId: string): Promise<DeploymentStanding>;
  } {
    return projectObjectOf(account().namespaces.project);
  }

  /** What the World has delivered, once it has delivered `count` times. */
  async function deliveries(count: number): Promise<readonly string[]> {
    return vi.waitFor(() => {
      expect(account().delivered.length).toBeGreaterThanOrEqual(count);

      return account().delivered;
    });
  }

  it('makes the World, reached by nothing but a binding, and binds the Functions to it', async () => {
    const dir = await deployableProject(PROJECT);
    const deploymentId = await deployed(dir);
    const { fake } = account();
    const functions = [appOf(deploymentId), workflowOf(deploymentId)];

    expect(sorted(fake.scripts.keys())).toStrictEqual(
      sorted([...OWN_WORKERS, ...WORLD_WORKERS, ...functions]),
    );

    for (const name of [...WORLD_WORKERS, workflowOf(deploymentId)]) {
      expect(scriptOn(account(), name).subdomain).toStrictEqual({
        enabled: false,
        previews_enabled: false,
      });
    }

    for (const name of functions) {
      expect(boundOf(account(), name, OBJECTS)).toStrictEqual(WORLD_OBJECTS);
    }

    expect(dispatchedTo(account())).toStrictEqual({ [deploymentId]: workflowOf(deploymentId) });
    await expect(projectObject().liveDeployment()).resolves.toBe(deploymentId);
  });

  it('starts on latest during the first workflow rollout, without making a failed check live', async () => {
    const dir = await deployableProject(PROJECT, { checks: ['/start'] });
    const previous = await deployed(dir, { workflows: false });
    const failed = buildIn(dir, { workflows: true }).deploymentId;
    const targets: string[] = [];
    const live: (string | undefined)[] = [];
    account().site = async (_, version) => {
      const { deploymentId } = pointerOf(version);
      vi.stubEnv('NEXT_DEPLOYMENT_ID', deploymentId);
      const target = await account().world.resolveLatestDeploymentId?.();
      if (target === undefined) throw new Error('missing workflow target');
      targets.push(target);
      live.push(await projectObject().liveDeployment());
      if (deploymentId === failed) return new Response('another check failed', { status: 500 });
      await start(account(), target);
      return new Response('started');
    };

    await expect(deploy(dir)).resolves.toBe(1);
    expect(servedBy(account(), NAMES.edge)).toBe(previous);
    await expect(projectObject().liveDeployment()).resolves.toBeUndefined();

    vi.stubEnv('NEXT_DEPLOYMENT_ID', previous);

    await expect(account().world.resolveLatestDeploymentId?.()).rejects.toMatchObject({
      status: 404,
    });

    held.errors.length = 0;
    const next = await deployed(dir);

    expect(targets).toStrictEqual([failed, next]);
    expect(live).toStrictEqual([undefined, undefined]);
    await expect(deliveries(1)).resolves.toStrictEqual([workflowOf(next)]);
    await expect(projectObject().liveDeployment()).resolves.toBe(next);
  });

  it("hands a run's messages to the workflow Function of its own deployment, across deploys", async () => {
    const dir = await deployableProject(PROJECT);
    const first = await deployed(dir);
    const runId = await start(account(), first);

    await expect(deliveries(1)).resolves.toStrictEqual([workflowOf(first)]);

    const second = await deployed(dir);

    // The World holds the runs, and is not uploaded again for a deployment: that would restart it.
    expect(scriptOn(account(), NAMES.workflow).versions).toHaveLength(1);
    expect(dispatchedTo(account())).toStrictEqual({
      [first]: workflowOf(first),
      [second]: workflowOf(second),
    });

    await queueTurn(account(), runId, first);
    await start(account(), second);
    const expected = [workflowOf(first), workflowOf(first), workflowOf(second)];

    expect(sorted(await deliveries(3))).toStrictEqual(sorted(expected));
  });

  // An alarm lost on the way leaves a run standing for good, with nothing said. It takes workerd's own
  // alarms, and chance: of the World without a remedy, one run in three to ten stood still.
  it('delivers every message of a run that was sent several at once', async () => {
    const deploymentId = await deployed(await deployableProject(PROJECT));
    for (let runs = 1; runs <= 20; runs += 1) {
      const runId = await start(account(), deploymentId);
      const more = Array.from({ length: 7 }, () => queueTurn(account(), runId, deploymentId));
      await Promise.all(more);

      await expect(deliveries(runs * (1 + more.length))).resolves.toBeDefined();
    }
  });

  it('keeps a workflow Function past deploy.keep until its last run has ended', async () => {
    const dir = await deployableProject(PROJECT);
    const first = await deployed(dir);
    const runId = await start(account(), first);
    const second = await deployed(dir, { keep: 0 });
    const { fake } = account();

    expect(fake.scripts.has(appOf(first))).toBe(false);
    expect(fake.scripts.has(workflowOf(first))).toBe(true);
    expect(held.printed).toContain(
      `upwind: kept the workflow Function of ${first}, with 1 workflow run to finish; a deploy after that deletes it`,
    );

    // Its run goes on, and nobody starts another on it.
    account().delivered.length = 0;
    await queueTurn(account(), runId, first);

    await expect(deliveries(1)).resolves.toStrictEqual([workflowOf(first)]);

    await finish(account(), runId);

    // Asked with no run of its own under way: only those may start others on it now.
    await expect(start(account(), first)).rejects.toMatchObject({ code: 'DEPLOYMENT_UNAVAILABLE' });

    const third = await deployed(dir, { keep: 0 });

    expect(sorted(fake.scripts.keys())).toStrictEqual(
      sorted([...OWN_WORKERS, ...WORLD_WORKERS, appOf(third), workflowOf(third)]),
    );
    expect(fake.scripts.has(workflowOf(second))).toBe(false);
    expect(dispatchedTo(account())).toStrictEqual({ [third]: workflowOf(third) });
  });

  it('says of a deployment that only its workflow Function is left', async () => {
    const dir = await deployableProject(PROJECT);
    const first = await deployed(dir);
    await start(account(), first);
    await deployed(dir, { keep: 0 });
    held.printed.length = 0;

    await expect(
      runDeployments({ projectDir: dir }, account().credentials, account().io),
    ).resolves.toBe(0);
    expect(held.printed).toContainEqual(expect.stringContaining(`  ${first}  runs left `));
  });

  it('deletes it on another run of the live deployment, once the runs are over', async () => {
    const dir = await deployableProject(PROJECT);
    const first = await deployed(dir);
    const runId = await start(account(), first);
    const second = await deployed(dir, { keep: 0 });
    await finish(account(), runId);

    await expect(deploy(dir, { keep: 0 })).resolves.toBe(0);
    expect(account().fake.scripts.has(workflowOf(first))).toBe(false);
    expect(dispatchedTo(account())).toStrictEqual({ [second]: workflowOf(second) });
  });

  it('keeps them running where a later build of the project has none', async () => {
    const dir = await deployableProject(PROJECT);
    const first = await deployed(dir);
    const runId = await start(account(), first);
    await deliveries(1);
    const second = await deployed(dir, { keep: 0, workflows: false });

    expect(boundOf(account(), appOf(second), OBJECTS)).toStrictEqual([]);
    expect(account().fake.scripts.has(workflowOf(first))).toBe(true);
    await expect(projectObject().liveDeployment()).resolves.toBe(second);

    await queueTurn(account(), runId, first);

    await expect(deliveries(2)).resolves.toStrictEqual([workflowOf(first), workflowOf(first)]);
  });

  it('makes none of it for a project without workflows', async () => {
    const dir = await deployableProject(PROJECT);
    const deploymentId = await deployed(dir, { workflows: false });

    expect(sorted(account().fake.scripts.keys())).toStrictEqual(
      sorted([...OWN_WORKERS, appOf(deploymentId)]),
    );
    expect(boundOf(account(), NAMES.agent, OBJECTS)).toStrictEqual([]);
  });

  it.each(WORLD_WORKERS)(
    'takes over no %s of the application, which only a project without workflows leaves be',
    async (name) => {
      const { fake } = account();
      const theirs = ownWorker(account(), name);
      const dir = await deployableProject(PROJECT);
      const refusedFor = async (reason: string): Promise<void> => {
        held.errors.length = 0;
        buildIn(dir, { workflows: true });

        await expect(deploy(dir)).resolves.toBe(1);
        expect(held.errors.join('\n')).toContain(reason);

        held.errors.length = 0;
      };

      await refusedFor(`the account has Workers named for shop (${name}) and no shop-artifacts`);

      expect(sorted(fake.scripts.keys())).toStrictEqual([name]);
      expect(fake.buckets.has(NAMES.artifactsBucket)).toBe(false);

      await deployed(dir, { workflows: false });
      await refusedFor(
        `the Worker ${name} is already on the account, and was not made by upwind deploy for shop`,
      );

      await expect(destroy(dir)).resolves.toBe(0);
      expect(sorted(fake.scripts.keys())).toStrictEqual([name]);
      expect(theirs.versions).toHaveLength(1);
      expect(theirs.secrets.get('THEIR_KEY')).toBe('theirs');
    },
  );

  it('lets runs start again on a deployment gone back to, which a stopped cleanup had closed', async () => {
    const dir = await deployableProject(PROJECT);
    const first = await deployed(dir);
    const second = await deployed(dir);
    const runId = await start(account(), second);

    // What a cleanup does first of a deployment it takes down.
    await expect(projectObject().retire(first)).resolves.toMatchObject({ retired: true });
    await expect(start(account(), first)).rejects.toMatchObject({ code: 'DEPLOYMENT_UNAVAILABLE' });

    await expect(
      runRollback({ projectDir: dir, to: undefined }, account().credentials, account().io),
    ).resolves.toBe(0);
    expect(servedBy(account(), NAMES.edge)).toBe(first);
    await expect(projectObject().liveDeployment()).resolves.toBe(first);

    account().delivered.length = 0;
    await start(account(), first);
    // The runs of the one gone back from are left to finish where they are.
    await queueTurn(account(), runId, second);

    expect(sorted(await deliveries(2))).toStrictEqual(
      sorted([workflowOf(first), workflowOf(second)]),
    );
  });

  it.each([
    ['its workflow Function', (deploymentId: string) => workflowOf(deploymentId)],
    ['the World', () => NAMES.workflow],
  ])('refuses to go back to a deployment whose workflows have lost %s', async (_, lost) => {
    const dir = await deployableProject(PROJECT);
    const first = await deployed(dir);
    const second = await deployed(dir);
    account().fake.scripts.delete(lost(first));

    await expect(
      runRollback({ projectDir: dir, to: first }, account().credentials, account().io),
    ).resolves.toBe(1);
    expect(held.errors.join('\n')).toContain(
      `its workflows run on ${lost(first)}, no longer on the account`,
    );
    expect(servedBy(account(), NAMES.edge)).toBe(second);
  });

  it('keeps a deployment live that the World could not be told of, and says so', async () => {
    const dir = await deployableProject(PROJECT);
    await deployed(dir);
    const reached = refusing(account(), '/v1/workflows/make-live');
    const second = await deployed(dir);

    expect(held.warnings).toContainEqual(
      expect.stringContaining(`was not told that ${second} is live`),
    );

    reached();

    await expect(deploy(dir)).resolves.toBe(0);
    await expect(projectObject().liveDeployment()).resolves.toBe(second);
  });

  it('is deleted with the project, whatever its runs have left to do', async () => {
    const dir = await deployableProject(PROJECT);
    const first = await deployed(dir);
    await start(account(), first);
    await deployed(dir, { keep: 0 });

    await expect(destroy(dir)).resolves.toBe(0);
    expect(sorted(account().fake.scripts.keys())).toStrictEqual([]);
  });
});
