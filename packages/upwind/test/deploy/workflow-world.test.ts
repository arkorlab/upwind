import { createId } from '@stayingupwind/core/util';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentClient } from '../../src/deploy/agent-client.ts';
import { createCloudflareClient } from '../../src/deploy/cloudflare/client.ts';
import { functionScriptName, projectNames, workflowScriptName } from '../../src/deploy/names.ts';
import {
  sha256Of,
  WORKER_ROLES,
  type WorkerRole,
  type WorkerScript,
} from '../../src/deploy/shipped.ts';
import {
  ensureWorld,
  type WorkflowWorld,
  workflowWorld,
  type WorldInput,
} from '../../src/deploy/workflow-world.ts';
import { bundleOf } from './bundle.ts';
import { scriptOf } from './edge-history.ts';
import { type FakeCloudflare, type FakeVersion, fakeCloudflare } from './fake-cloudflare.ts';

const NAMES = projectNames('shop');
const OBJECTS = 'durable_object_namespace';
const FUNCTION = {
  mainModule: 'index.mjs',
  modules: [],
  compatibilityDate: '2026-09-15',
  compatibilityFlags: [],
};

function scripts(
  changed: Partial<Record<WorkerRole, string>> = {},
): Record<WorkerRole, WorkerScript> {
  const all: Partial<Record<WorkerRole, WorkerScript>> = {};
  for (const role of WORKER_ROLES) {
    const script = changed[role] ?? `export default {}; // ${role}`;
    all[role] = { role, script, sha256: sha256Of(script) };
  }
  return all as Record<WorkerRole, WorkerScript>;
}

/** What a deploy makes the World with, on the account as it is now. */
function inputOf(fake: FakeCloudflare, overrides: Partial<WorldInput> = {}): WorldInput {
  return {
    scope: {
      client: createCloudflareClient({
        apiToken: 'token',
        fetch: fake.fetch,
        sleep: () => Promise.resolve(),
      }),
      accountId: 'account-1',
    },
    names: NAMES,
    scripts: scripts(),
    originHost: 'shop.example.com',
    existing: new Set(fake.scripts.keys()),
    ...overrides,
  };
}

/** The Workers a deploy of a build with workflows uploads for them, unless it has none. */
function ensured(
  fake: FakeCloudflare,
  overrides: Partial<WorldInput> & { readonly workflows?: boolean } = {},
): Promise<readonly string[]> {
  const { workflows = true, ...rest } = overrides;
  return ensureWorld({ ...inputOf(fake, rest), workflows });
}

function newest(fake: FakeCloudflare, name: string): FakeVersion {
  const version = fake.scripts.get(name)?.versions[0];
  if (version === undefined) {
    throw new Error(`${name} has no version`);
  }
  return version;
}

/** The World of a project that has one, through an agent that answers every call as told. */
function worldThrough(call: AgentClient['call'], fake = fakeCloudflare()): WorkflowWorld {
  const existing = new Set([...fake.scripts.keys(), NAMES.workflow]);
  return workflowWorld({ ...inputOf(fake, { existing }), agent: { call } });
}

describe("the Workers a project's workflows run on", () => {
  it('are the dispatcher first, and the World bound to it, with its classes', async () => {
    const fake = fakeCloudflare();
    fake.checkBindings = true;

    await expect(ensured(fake)).resolves.toStrictEqual([NAMES.workflowDispatch, NAMES.workflow]);

    const { metadata } = newest(fake, NAMES.workflow);

    expect(metadata['compatibility_flags']).toStrictEqual([
      'durable_object_io_tasks_prevent_eviction',
    ]);
    expect(metadata['migrations']).toStrictEqual({
      new_tag: 'upwind-v1',
      steps: [{ new_sqlite_classes: ['WorkflowRun', 'WorkflowHookToken', 'WorkflowProject'] }],
    });
    expect(metadata['bindings']).toStrictEqual([
      { type: 'plain_text', name: 'UPWIND_PROJECT', text: 'shop' },
      { type: 'service', name: 'UPWIND_WORKFLOW_DISPATCH', service: NAMES.workflowDispatch },
      { type: OBJECTS, name: 'UPWIND_WORKFLOW_RUN', class_name: 'WorkflowRun' },
      { type: OBJECTS, name: 'UPWIND_WORKFLOW_HOOK_TOKEN', class_name: 'WorkflowHookToken' },
      { type: OBJECTS, name: 'UPWIND_WORKFLOW_PROJECT', class_name: 'WorkflowProject' },
    ]);
    expect(newest(fake, NAMES.workflowDispatch).metadata['bindings']).toStrictEqual([
      { type: 'plain_text', name: 'UPWIND_WORKFLOW_ORIGIN', text: 'https://shop.example.com' },
    ]);

    for (const name of [NAMES.workflow, NAMES.workflowDispatch]) {
      expect(fake.scripts.get(name)?.subdomain).toStrictEqual({
        enabled: false,
        previews_enabled: false,
      });
    }
  });

  it('are uploaded again only where this version ships another, the migration not made twice', async () => {
    const fake = fakeCloudflare();
    await ensured(fake);

    await expect(ensured(fake)).resolves.toStrictEqual([]);

    const newer = scripts({ workflow: 'export default {}; // a newer World' });

    // For a build without workflows as well: the project's runs are there still.
    await expect(ensured(fake, { scripts: newer, workflows: false })).resolves.toStrictEqual([
      NAMES.workflow,
    ]);
    expect(newest(fake, NAMES.workflow).metadata['migrations']).toBeUndefined();
  });

  it('are none for a project that never had workflows', async () => {
    const fake = fakeCloudflare();
    fake.scripts.set(NAMES.edge, scriptOf(NAMES.edge));

    await expect(ensured(fake, { workflows: false })).resolves.toStrictEqual([]);
    expect([...fake.scripts.keys()]).toStrictEqual([NAMES.edge]);
  });

  it('refuse a World that applied Durable Object migrations no deploy made', async () => {
    const fake = fakeCloudflare();
    fake.scripts.set(NAMES.workflow, { ...scriptOf(NAMES.workflow), migrationTag: 'v1' });

    await expect(ensured(fake)).rejects.toThrow(
      `${NAMES.workflow} has applied Durable Object migrations up to v1`,
    );
    expect(fake.scripts.get(NAMES.workflow)?.versions).toHaveLength(0);
  });

  it('dispatch to the workflow Functions there are, and to nothing else', async () => {
    const fake = fakeCloudflare();
    const deployments = [createId('dpl'), createId('dpl')];
    const functions = deployments.map((id) => workflowScriptName('shop', id));
    const others = [
      ...deployments.map((id) => functionScriptName('shop', id, 'app')),
      ...deployments.map((id) => workflowScriptName('store', id)),
      'shop-workflow-reports',
    ];
    const call = vi.fn<AgentClient['call']>();
    await worldThrough(call, fake).dispatchTo([...others, ...functions]);
    const bound = newest(fake, NAMES.workflowDispatch).metadata['bindings'];

    expect(bound).toHaveLength(1 + functions.length);

    for (const [index, name] of deployments.entries()) {
      expect(bound).toContainEqual({ type: 'service', name, service: functions[index] });
    }

    // However the account lists them, the same Functions are the same dispatcher.
    await worldThrough(call, fake).dispatchTo(functions.toReversed());

    expect(fake.scripts.get(NAMES.workflowDispatch)?.versions).toHaveLength(1);
    expect(call).not.toHaveBeenCalled();
  });
});

describe('what the World is told through the deploy agent', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is that runs may start on a deployment, once its Function is dispatched to', async () => {
    const fake = fakeCloudflare();
    const deploymentId = createId('dpl');
    const workflow = workflowScriptName('shop', deploymentId);
    const bound: unknown[] = [];
    const call = vi.fn<AgentClient['call']>(() => {
      bound.push(newest(fake, NAMES.workflowDispatch).metadata['bindings']);
      return Promise.resolve(undefined);
    });
    const world = worldThrough(call, fake);
    const functions = { app: FUNCTION, workflow: FUNCTION };
    await world.open(bundleOf(FUNCTION, { deploymentId, functions }), [workflow]);

    expect(call.mock.calls).toStrictEqual([
      [
        'POST',
        '/v1/workflows/register',
        {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ deploymentId }),
        },
      ],
    ]);
    expect(bound).toStrictEqual([
      expect.arrayContaining([{ type: 'service', name: deploymentId, service: workflow }]),
    ]);

    // Nothing of a build without workflows, on which none starts.
    await world.open(bundleOf(FUNCTION), [workflow]);

    expect(call).toHaveBeenCalledTimes(1);
  });

  it('is asked what a deployment has to finish', async () => {
    const standing = { unfinishedRuns: 2, retired: false };
    const call = vi.fn<AgentClient['call']>(() => Promise.resolve(Response.json(standing)));

    await expect(worldThrough(call).retire('dpl_two')).resolves.toStrictEqual(standing);
    expect(call.mock.calls[0]?.[1]).toBe('/v1/workflows/retire');
  });

  it.each([
    ['nothing', []],
    ['something else', [{ unfinishedRuns: '2' }]],
    ['null', [null]],
  ])('takes no answer of %s for a deployment with no runs left', async (_, said) => {
    const [answer] = said.map((body) => Response.json(body));
    const world = worldThrough(() => Promise.resolve(answer));

    await expect(world.retire('dpl_two')).rejects.toThrow(
      'did not say whether dpl_two has workflow runs to finish',
    );
  });

  it('is said to have been missed where it could not be told what is live, and stops nothing', async () => {
    const warnings: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((text: string) => {
      warnings.push(text);
    });
    const world = worldThrough(() => Promise.reject(new Error('the agent is not reached')));
    await world.tellLive('dpl_one');

    expect(warnings).toStrictEqual([
      "upwind: warning: the World of the project's workflows was not told that dpl_one is live, so a run started on the latest deployment goes to the one before: the agent is not reached; the next deploy tells it",
    ]);
  });

  it('is nothing for a project that has none', async () => {
    const fake = fakeCloudflare();
    const call = vi.fn<AgentClient['call']>();
    const world = workflowWorld({ ...inputOf(fake), agent: { call } });
    await world.open(bundleOf(FUNCTION, { functions: { app: FUNCTION, workflow: FUNCTION } }), []);
    await world.tellLive('dpl_one');
    await world.dispatchTo([]);

    await expect(world.retire('dpl_one')).resolves.toStrictEqual({
      unfinishedRuns: 0,
      retired: true,
    });
    expect(call).not.toHaveBeenCalled();
    expect(fake.scripts.size).toBe(0);
  });
});
