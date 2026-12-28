import { abortAllDurableObjects } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RUN_RETENTION_MS, START_GRACE_MS } from '../../src/limits.ts';
import { WorkflowProject } from '../../src/project/project-object.ts';
import type { DeploymentStanding } from '../../src/protocol.ts';
import { WorkflowRun } from '../../src/run/run-object.ts';
import { HOUR_MS, MINUTE_MS } from '../../src/time.ts';
import {
  bytes,
  callFrom,
  createRun,
  type Deployment,
  deployed,
  eventually,
  listed,
  nextRunId,
  passTime,
  projectObject,
  queueTurn,
  runAlarm,
  startOf,
  stopClock,
  tablesOf,
  unique,
  untilDeleted,
  WORKFLOW_NAME,
  world,
  write,
} from './helpers.ts';

async function retire(deployment: Deployment): Promise<DeploymentStanding> {
  return projectObject().retire(deployment.id);
}

async function complete(runId: string): Promise<void> {
  await write(runId, { eventType: 'run_completed', eventData: { output: bytes('1') } });
}

/** A run of a workflow of its own, which a list can be asked for without the rest of the file's. */
async function createRunOf(
  deployment: Deployment,
  workflowName: string,
  runId = nextRunId(),
): Promise<string> {
  await write(runId, {
    eventType: 'run_created',
    eventData: { ...startOf(deployment.id), workflowName },
  });
  return runId;
}

describe('a start', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is refused on a deployment the project does not have, in the words the SDK knows', async () => {
    await deployed();
    const id = unique('dpl');
    callFrom(id);
    const runId = nextRunId();
    const [refusal] = await Promise.allSettled([
      write(runId, { eventType: 'run_created', eventData: startOf(id) }),
    ]);

    expect(refusal).toMatchObject({ reason: { code: 'DEPLOYMENT_UNAVAILABLE' } });
    expect(world.isDeploymentUnavailableError?.((refusal as PromiseRejectedResult).reason)).toBe(
      true,
    );
    await expect(queueTurn(runId, {}, { runInput: startOf(id) })).rejects.toMatchObject({
      code: 'DEPLOYMENT_UNAVAILABLE',
    });
    await expect(tablesOf(runId)).resolves.toStrictEqual([]);
    await expect(listed(runId)).resolves.toBeUndefined();
  });

  it('is asked about once for the run and its first turn, sent together', async () => {
    const deployment = await deployed();
    const runId = nextRunId();
    const runInput = startOf(deployment.id);
    await Promise.all([
      write(runId, { eventType: 'run_created', eventData: runInput }),
      queueTurn(runId, { deploymentId: deployment.id }, { runInput }),
    ]);
    await eventually(() => {
      expect(deployment.deliveries).toHaveLength(1);
    });

    await expect(listed(runId)).resolves.toMatchObject({ active: 1, status: 'pending' });
  });

  it('is asked about again where the answer was late, by when the run may be taken for lost', async () => {
    stopClock();
    const deployment = await deployed();
    const asked = vi
      .spyOn(WorkflowProject.prototype, 'admit')
      .mockImplementationOnce(async function admitLate(this: WorkflowProject, start) {
        const admitted = await this.admit(start);
        passTime(MINUTE_MS);
        return admitted;
      });
    const runId = await createRun(deployment);

    // By the run's object twice, and in between by the late answer itself.
    expect(asked).toHaveBeenCalledTimes(3);
    await expect(world.runs.get(runId)).resolves.toMatchObject({ status: 'pending' });
  });

  it('fails an hour on where nothing was ever queued for its run', async () => {
    stopClock();
    const runId = await createRun(await deployed());
    passTime(START_GRACE_MS);
    await runAlarm(runId);

    await expect(world.runs.get(runId)).resolves.toMatchObject({
      status: 'failed',
      errorCode: 'START_NOT_QUEUED',
    });
  });
});

describe('the list of runs', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('has them newest first, a page at a time, each as its own object has it', async () => {
    const deployment = await deployed();
    const workflowName = unique('workflow');
    const runIds = ['wrun_01A', 'wrun_01B', 'wrun_01C'].map((id) => `${id}${unique('x')}`);
    for (const runId of runIds) {
      await createRunOf(deployment, workflowName, runId);
    }
    const [first, second, third] = runIds;
    const page = await world.runs.list({ workflowName, pagination: { limit: 2 } });

    expect(page.data.map((run) => run.runId)).toStrictEqual([third, second]);
    expect(page).toMatchObject({ hasMore: true });
    expect(page.data[0]).toMatchObject({ input: bytes('[]'), workflowName });

    const rest = await world.runs.list({
      workflowName,
      pagination: { limit: 2, cursor: page.cursor ?? '' },
    });

    expect(rest.data.map((run) => run.runId)).toStrictEqual([first]);
    expect(rest.hasMore).toBe(false);

    const oldest = await world.runs.list({
      workflowName,
      pagination: { sortOrder: 'asc' },
      resolveData: 'none',
    });

    expect(oldest.data.map((run) => run.runId)).toStrictEqual(runIds);
    expect(oldest.data[0]?.input).toBeUndefined();
  });

  it('hears of a run’s status soon after it changes, and is asked by it', async () => {
    const deployment = await deployed();
    const workflowName = unique('workflow');
    const done = await createRunOf(deployment, workflowName);
    const waiting = await createRunOf(deployment, workflowName);
    await write(done, { eventType: 'run_started' });
    await complete(done);
    await eventually(async () => {
      await expect(listed(done)).resolves.toMatchObject({ active: 0, status: 'completed' });
    });

    const completed = await world.runs.list({ workflowName, status: 'completed' });

    expect(completed.data.map((run) => run.runId)).toStrictEqual([done]);

    const unfinished = await world.runs.list({ workflowName, status: ['pending', 'running'] });

    expect(unfinished.data.map((run) => run.runId)).toStrictEqual([waiting]);
    await expect(world.runs.list({ workflowName, status: [] })).resolves.toMatchObject({
      data: [],
      hasMore: false,
    });
  });

  it('takes no older word of a run for a newer', async () => {
    const deployment = await deployed();
    const report = { deploymentId: deployment.id, runId: nextRunId(), workflowName: WORKFLOW_NAME };
    await projectObject().report({ ...report, status: 'completed', revision: 3 });
    await projectObject().report({ ...report, status: 'running', revision: 2 });

    await expect(listed(report.runId)).resolves.toMatchObject({ active: 0, status: 'completed' });
  });

  it('loses a run a month after it ended, as its own object empties itself', async () => {
    stopClock();
    const runId = await createRun(await deployed());
    await complete(runId);
    await eventually(async () => {
      await expect(listed(runId)).resolves.toMatchObject({ status: 'completed' });
    });
    passTime(RUN_RETENTION_MS - HOUR_MS);
    await runAlarm(runId);

    await expect(world.runs.get(runId)).resolves.toMatchObject({ status: 'completed' });

    passTime(HOUR_MS);
    await untilDeleted(runId);

    await expect(listed(runId)).resolves.toBeUndefined();
    await expect(world.runs.get(runId)).rejects.toMatchObject({ name: 'WorkflowRunNotFoundError' });
  });
});

describe('a deployment that is taken down', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is gone at once where it has no run to finish', async () => {
    const deployment = await deployed();
    const runId = await createRun(deployment);
    await complete(runId);
    await eventually(async () => {
      await expect(listed(runId)).resolves.toMatchObject({ active: 0 });
    });

    await expect(retire(deployment)).resolves.toStrictEqual({ retired: true, unfinishedRuns: 0 });
    await expect(createRun(deployment)).rejects.toMatchObject({ code: 'DEPLOYMENT_UNAVAILABLE' });
    // Asked for again, as a deploy that broke off would.
    await expect(retire(deployment)).resolves.toMatchObject({ retired: true });
  });

  it('stays until its last run has ended, and that run may still start others on it', async () => {
    const deployment = await deployed();
    const runId = await createRun(deployment);
    const standing = { retired: false, unfinishedRuns: 1 };

    await expect(retire(deployment)).resolves.toStrictEqual(standing);

    const child = await createRun(deployment);
    await complete(runId);

    await eventually(async () => {
      await expect(retire(deployment)).resolves.toStrictEqual(standing);
    });

    await complete(child);
    await eventually(async () => {
      await expect(retire(deployment)).resolves.toMatchObject({ retired: true });
    });

    await expect(createRun(deployment)).rejects.toMatchObject({ code: 'DEPLOYMENT_UNAVAILABLE' });
  });

  it('is not held by a run that was let start and never came', async () => {
    stopClock();
    const deployment = await deployed();
    const runId = nextRunId();
    await projectObject().admit({
      runId,
      deploymentId: deployment.id,
      workflowName: WORKFLOW_NAME,
    });

    // It may still be on its way.
    await expect(retire(deployment)).resolves.toMatchObject({ retired: false, unfinishedRuns: 1 });

    passTime(MINUTE_MS + 1);

    await expect(retire(deployment)).resolves.toMatchObject({ retired: true, unfinishedRuns: 0 });
  });

  it('is held by a run that is let start again, by then or as it is asked for', async () => {
    stopClock();
    const deployment = await deployed();
    const start = {
      runId: nextRunId(),
      deploymentId: deployment.id,
      workflowName: WORKFLOW_NAME,
    };
    const held = { retired: false, unfinishedRuns: 1 };
    await projectObject().admit(start);
    passTime(MINUTE_MS + 1);
    await projectObject().admit(start);

    await expect(retire(deployment)).resolves.toStrictEqual(held);

    passTime(MINUTE_MS + 1);
    vi.spyOn(WorkflowRun.prototype, 'standing').mockImplementationOnce(async () => {
      await projectObject().admit(start);
      return 'absent';
    });

    await expect(retire(deployment)).resolves.toStrictEqual(held);

    passTime(MINUTE_MS + 1);

    await expect(retire(deployment)).resolves.toStrictEqual({ retired: true, unfinishedRuns: 0 });
  });

  it('is held by a run whose first turn is queued, though nothing else is there of it', async () => {
    stopClock();
    const deployment = await deployed();
    const runId = nextRunId();
    await queueTurn(runId, { delaySeconds: 3600 }, { runInput: startOf(deployment.id) });
    passTime(2 * MINUTE_MS);

    await expect(retire(deployment)).resolves.toMatchObject({ retired: false, unfinishedRuns: 1 });
  });

  it('resolves latest only for an active caller before the first deployment is live', async () => {
    const first = await deployed();
    const next = await deployed();

    await expect(world.resolveLatestDeploymentId?.()).resolves.toBe(next.id);
    await expect(projectObject().liveDeployment()).resolves.toBeUndefined();

    callFrom(first.id);

    await expect(world.resolveLatestDeploymentId?.()).resolves.toBe(first.id);

    const runId = await createRun(first);

    await expect(retire(first)).resolves.toMatchObject({ retired: false });
    await expect(world.resolveLatestDeploymentId?.()).rejects.toMatchObject({ status: 404 });

    await complete(runId);
    await projectObject().makeLive(next.id);

    await expect(world.resolveLatestDeploymentId?.()).resolves.toBe(next.id);
  });

  it('is not the one visitors are served by', async () => {
    const deployment = await deployed();
    await projectObject().makeLive(deployment.id);

    await expect(world.resolveLatestDeploymentId?.()).resolves.toBe(deployment.id);
    await expect(retire(deployment)).resolves.toMatchObject({ retired: false });
    await expect(createRun(deployment)).resolves.toMatch(/^wrun_/u);

    const next = await deployed();
    await projectObject().makeLive(next.id);
    callFrom(deployment.id);

    // What a run started long ago asks for, to start another on the newest code.
    await expect(world.resolveLatestDeploymentId?.()).resolves.toBe(next.id);
  });

  it('takes runs again once it is brought back', async () => {
    const deployment = await deployed();
    await retire(deployment);
    await projectObject().register(deployment.id);

    await expect(createRun(deployment)).resolves.toMatch(/^wrun_/u);
  });
});

describe('what a run owes the project', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is seen to by its alarm where the object died before it could', async () => {
    stopClock();
    const runId = await createRun(await deployed());
    await write(runId, { eventType: 'run_started' });
    // Two seconds are left for a run that may be over sooner than it is told of: it dies in them.
    await abortAllDurableObjects();

    await expect(listed(runId)).resolves.toMatchObject({ status: 'pending' });

    passTime(MINUTE_MS);
    await runAlarm(runId);

    await expect(listed(runId)).resolves.toMatchObject({ status: 'running' });
  });
});
