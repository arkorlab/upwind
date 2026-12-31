import { publishFunctionEnv } from '@stayingupwind/core/paas';
import type { World } from '@workflow/world';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createWorld, createWorldOver } from '../src/client/world.ts';
import type { ProjectCalls, RunCalls, WorkflowNamespaces, WorldOutcome } from '../src/protocol.ts';

/**
 * A deployment's client of the World by itself: which object it asks what, and what it makes of an
 * answer, a refusal and a call that failed.
 */

type Objects = Record<string, unknown>;

/** A namespace whose every object is the stand-in `make` answers for its name. */
function namespaceOf(make: (name: string) => unknown) {
  return { idFromName: (name: string) => name, get: (name: string) => make(name) };
}

/** A World over stand-ins: one run object's calls, the project's, and none a test did not give. */
function worldOver(run: Partial<RunCalls>, project: Partial<ProjectCalls> = {}): World {
  return createWorldOver(() => {
    return {
      run: namespaceOf(() => run),
      hookToken: namespaceOf(() => ({ owner: () => Promise.resolve(undefined) })),
      project: namespaceOf(() => project),
    } as unknown as WorkflowNamespaces;
  });
}

function answered<T>(value: T): Promise<WorldOutcome<T>> {
  return Promise.resolve({ ok: true, value });
}

/** An error as workerd marks one of a Durable Object's. */
function fault(message: string, marks: Readonly<Record<string, unknown>> = {}): Error {
  return Object.assign(new Error(message), marks);
}

function write(world: World, event: Objects, params?: Objects) {
  return world.events.create('wrun_1', event as never, params);
}

function delivery(headers: Record<string, string>): Request {
  return new Request('https://site.example/.well-known/workflow/v1/flow', {
    method: 'POST',
    headers,
    body: '{"runId":"wrun_1"}',
  });
}

describe('the World of a deployment', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is reached by the bindings of the request that asks, and says so where there are none', async () => {
    const world = createWorld();

    await expect(async () => world.runs.get('wrun_1')).rejects.toThrow('UPWIND_WORKFLOW_RUN');

    const getRun = vi.fn<RunCalls['getRun']>(() => answered({ runId: 'wrun_1' }));
    publishFunctionEnv({
      UPWIND_WORKFLOW_RUN: namespaceOf(() => ({ getRun })),
      UPWIND_WORKFLOW_HOOK_TOKEN: {},
      UPWIND_WORKFLOW_PROJECT: {},
    });

    await expect(world.runs.get('wrun_1', { resolveData: 'none' })).resolves.toStrictEqual({
      runId: 'wrun_1',
    });
    expect(getRun).toHaveBeenCalledWith('wrun_1', 'none');
  });

  it('names the deployment it is built into, and refuses to guess', async () => {
    const world = worldOver({});
    vi.stubEnv('NEXT_DEPLOYMENT_ID', 'dpl_1');

    await expect(world.getDeploymentId()).resolves.toBe('dpl_1');

    vi.stubEnv('NEXT_DEPLOYMENT_ID', '');

    expect(() => world.getDeploymentId()).toThrow('NEXT_DEPLOYMENT_ID');
  });

  it('offers what it keeps, and nothing the SDK would then rest on', () => {
    const { capabilities, queueAuthMode, specVersion } = worldOver({});

    expect({ capabilities, queueAuthMode, specVersion }).toStrictEqual({
      capabilities: {
        atomicStartHook: { active: true },
        deploymentAffinity: true,
        hookResumeDedup: true,
        hookRetention: { active: true },
      },
      queueAuthMode: 'skip',
      specVersion: 8,
    });
  });
});

describe('a refusal of the World’s', () => {
  it('is the SDK’s own error of its name, with the fields its handlers read', async () => {
    const world = worldOver({
      createEvent: () => {
        return Promise.resolve({
          ok: false,
          failure: { name: 'TooEarlyError', message: 'not yet', status: 425, retryAfter: 7 },
        });
      },
    });
    const [refusal] = await Promise.allSettled([write(world, { eventType: 'step_started' })]);

    expect(refusal).toMatchObject({
      status: 'rejected',
      reason: { name: 'TooEarlyError', message: 'not yet', retryAfter: 7, status: 425 },
    });
    expect((refusal as PromiseRejectedResult).reason).toBeInstanceOf(Error);
    expect((refusal as PromiseRejectedResult).reason).not.toHaveProperty('runId');
  });

  it('is not asked about again', async () => {
    const createEvent = vi.fn<RunCalls['createEvent']>(() => {
      return Promise.resolve({
        ok: false,
        failure: { name: 'EntityConflictError', message: 'there already' },
      });
    });

    await expect(
      write(worldOver({ createEvent }), { eventType: 'run_created' }),
    ).rejects.toMatchObject({ name: 'EntityConflictError' });
    expect(createEvent).toHaveBeenCalledTimes(1);
  });
});

describe('a call that failed', () => {
  it('is made again, on an object asked for anew, where it does no more by being made twice', async () => {
    const createEvent = vi
      .fn<RunCalls['createEvent']>()
      .mockRejectedValueOnce(fault('the object was reset'))
      .mockRejectedValueOnce(fault('network connection lost', { retryable: true }))
      .mockResolvedValue({ ok: true, value: { event: {} } });
    const make = vi.fn(() => ({ createEvent }));
    const world = createWorldOver(
      () => ({ run: namespaceOf(make) }) as unknown as WorkflowNamespaces,
    );

    await expect(write(world, { eventType: 'step_completed' })).resolves.toStrictEqual({
      event: {},
    });
    expect(make).toHaveBeenCalledTimes(3);
  });

  it('is told of as a World out of reach once it has failed for good, which the SDK tries again', async () => {
    const cause = fault('the object was reset');
    const createEvent = vi.fn<RunCalls['createEvent']>().mockRejectedValue(cause);

    await expect(
      write(worldOver({ createEvent }), { eventType: 'step_completed' }),
    ).rejects.toMatchObject({
      name: 'WorkflowWorldError',
      cause,
      code: 'TRANSPORT',
      status: 503,
    });
    expect(createEvent).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['counts a try of its step', { eventType: 'step_started' }, {}],
    ['puts off its step', { eventType: 'step_retrying' }, {}],
    ['hands a hook something', { eventType: 'hook_received' }, {}],
  ])('is not made again where it %s', async (_what, event, params) => {
    const createEvent = vi.fn<RunCalls['createEvent']>().mockRejectedValue(fault('reset'));

    await expect(write(worldOver({ createEvent }), event, params)).rejects.toMatchObject({
      status: 503,
    });
    expect(createEvent).toHaveBeenCalledTimes(1);
  });

  it('is made again for a resume the World knows a repeat of', async () => {
    const createEvent = vi
      .fn<RunCalls['createEvent']>()
      .mockRejectedValueOnce(fault('reset'))
      .mockResolvedValue({ ok: true, value: {} });

    await write(worldOver({ createEvent }), { eventType: 'hook_received' }, { resumeId: 'r_1' });

    expect(createEvent).toHaveBeenCalledTimes(2);
  });

  it('is left at that where the object has more to do than it can', async () => {
    const getRun = vi
      .fn<RunCalls['getRun']>()
      .mockRejectedValue(fault('too many requests', { overloaded: true, retryable: true }));

    await expect(worldOver({ getRun }).runs.get('wrun_1')).rejects.toMatchObject({ status: 503 });
    expect(getRun).toHaveBeenCalledTimes(1);
  });
});

describe('what is too large for the World', () => {
  it('is refused as the World would refuse it, and not sent', async () => {
    vi.stubEnv('NEXT_DEPLOYMENT_ID', 'dpl_1');
    const call = vi.fn(() => answered(null));
    const world = worldOver({
      createEvent: call,
      enqueue: call as unknown as RunCalls['enqueue'],
      writeStream: call,
    });
    const refusal = { name: 'WorkflowWorldError', code: 'PAYLOAD_TOO_LARGE', status: 413 };
    const result = new Uint8Array(7_900_001);
    const chunk = new Uint8Array(16_000_001);

    await expect(
      write(world, { eventType: 'step_completed', eventData: { result } }),
    ).rejects.toMatchObject({ ...refusal, message: expect.stringContaining('R2') as string });
    await expect(
      world.queue('__wkf_workflow_greet', {
        runId: 'wrun_1',
        runInput: { input: new Uint8Array(8_000_000) },
      } as never),
    ).rejects.toMatchObject(refusal);

    // Large strings and mixed payloads also have to fit before the request is sent.
    const text = 'x'.repeat(34_000_000);

    await expect(
      write(world, { eventType: 'step_failed', eventData: { error: text } }),
    ).rejects.toMatchObject(refusal);
    await expect(
      world.queue('__wkf_workflow_greet', { runId: 'wrun_1', message: text } as never),
    ).rejects.toMatchObject(refusal);
    await expect(
      write(world, {
        eventType: 'step_completed',
        eventData: { result: new Uint8Array(4_000_000), text: 'x'.repeat(4_000_000) },
      }),
    ).rejects.toMatchObject(refusal);
    // None of a write goes where one of its chunks cannot.
    await expect(world.streams.writeMulti?.('wrun_1', 'out', ['a', chunk])).rejects.toMatchObject(
      refusal,
    );
    expect(call).not.toHaveBeenCalled();

    vi.unstubAllEnvs();
  });
});

describe('a batch of messages', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is queued a few at a time, each answered in its place', async () => {
    vi.stubEnv('NEXT_DEPLOYMENT_ID', 'dpl_1');
    let underWay = 0;
    let most = 0;
    const enqueue = vi.fn<RunCalls['enqueue']>(async (_runId, { idempotencyKey = '' }) => {
      underWay += 1;
      most = Math.max(most, underWay);
      await Promise.resolve();
      underWay -= 1;
      return { ok: true, value: { messageId: `msg_${idempotencyKey}` } };
    });
    const keys = Array.from({ length: 20 }, (_, index) => String(index));
    const results = await worldOver({ enqueue }).queueBatch?.(
      '__wkf_workflow_greet',
      keys.map((idempotencyKey) => {
        return {
          message: { runId: 'wrun_1' } as never,
          opts: { idempotencyKey },
        };
      }),
    );

    expect(results?.map(({ messageId }) => messageId)).toStrictEqual(
      keys.map((key) => `msg_${key}`),
    );
    expect(most).toBe(6);
  });

  it('says of each one that failed whether to queue it again', async () => {
    vi.stubEnv('NEXT_DEPLOYMENT_ID', 'dpl_1');
    const enqueue = vi
      .fn<RunCalls['enqueue']>()
      .mockResolvedValueOnce({
        ok: false,
        failure: { name: 'WorkflowRunNotFoundError', message: 'no such run' },
      })
      .mockRejectedValue(fault('too many requests', { overloaded: true }));
    const results = await worldOver({ enqueue }).queueBatch?.('__wkf_workflow_greet', [
      { message: { runId: 'wrun_1' } },
      { message: { runId: 'wrun_2' } },
    ]);

    expect(results).toMatchObject([
      { messageId: null, error: 'no such run', retryable: false },
      { messageId: null, retryable: true },
    ]);
  });
});

describe('a request to delete the data of runs', () => {
  it('says of a run it could not reach that it may be asked again, and fails none of the rest', async () => {
    const world = createWorldOver(() => {
      const objects: Record<string, Partial<RunCalls>> = {
        wrun_1: { deleteData: (runId) => answered({ runId, outcome: 'deleted' }) },
        wrun_2: { deleteData: () => Promise.reject(fault('overloaded', { overloaded: true })) },
      };
      return { run: namespaceOf((name) => objects[name]) } as unknown as WorkflowNamespaces;
    });

    await expect(
      world.runs.deleteDataMany?.({ runIds: ['wrun_2', 'wrun_1'] }),
    ).resolves.toMatchObject({
      summary: { requested: 2, deleted: 1, failed: 1 },
      results: [
        { runId: 'wrun_2', outcome: 'failed', code: 'TRANSPORT', retryable: true },
        { runId: 'wrun_1', outcome: 'deleted' },
      ],
    });
  });

  it('fails as a whole where no World is bound, rather than of every run', async () => {
    publishFunctionEnv({});

    await expect(createWorld().runs.deleteDataMany?.({ runIds: ['wrun_1'] })).rejects.toThrow(
      'UPWIND_WORKFLOW_RUN',
    );
  });
});

describe('a stream written in one go', () => {
  it('goes in calls of a bounded size, in order, and none of them twice', async () => {
    const writeStream = vi.fn<RunCalls['writeStream']>(() => answered(null));
    const chunk = new Uint8Array(3_000_000);
    await worldOver({ writeStream }).streams.writeMulti?.('wrun_1', 'out', [
      chunk,
      chunk,
      chunk,
      'text',
    ]);

    expect(writeStream.mock.calls.map((call) => call[2].chunks.length)).toStrictEqual([2, 2]);

    writeStream.mockRejectedValue(fault('reset'));

    await expect(
      worldOver({ writeStream }).streams.write('wrun_1', 'out', 'a'),
    ).rejects.toMatchObject({ status: 503 });
    expect(writeStream).toHaveBeenCalledTimes(3);
  });
});

describe('a page of the project’s runs', () => {
  it('leaves out a run that is gone, or that has another status by now', async () => {
    const runs: Record<string, WorldOutcome<unknown>> = {
      wrun_1: { ok: true, value: { runId: 'wrun_1', status: 'running' } },
      wrun_2: { ok: true, value: { runId: 'wrun_2', status: 'completed' } },
      wrun_3: { ok: false, failure: { name: 'WorkflowRunNotFoundError', message: 'gone' } },
    };
    const listRuns = vi.fn<ProjectCalls['listRuns']>(() =>
      answered({ runIds: Object.keys(runs), cursor: 'wrun_3', hasMore: true }),
    );
    const world = worldOver({ getRun: (runId) => Promise.resolve(runs[runId]!) }, { listRuns });
    const page = await world.runs.list({ status: 'running', pagination: { limit: 1000 } });

    expect(page).toStrictEqual({
      data: [{ runId: 'wrun_1', status: 'running' }],
      cursor: 'wrun_3',
      hasMore: true,
    });
    // Each run is a call of its own, so a page has fewer of them than the SDK lets one ask for.
    expect(listRuns).toHaveBeenCalledWith({
      pagination: { limit: 100 },
      statuses: ['running'],
      workflowName: undefined,
    });
  });

  it('ends early where its payloads grow too large, and goes on from there', async () => {
    const runIds = Array.from({ length: 30 }, (_, index) => `wrun_${String(index)}`);
    const world = worldOver(
      {
        getRun: (runId) => answered({ runId, status: 'running', input: new Uint8Array(2_000_000) }),
      },
      { listRuns: () => answered({ runIds, cursor: 'wrun_29', hasMore: false }) },
    );
    const page = await world.runs.list();

    expect(page.data).toHaveLength(12);
    expect(page).toMatchObject({ cursor: 'wrun_11', hasMore: true });
  });
});

describe('a delivery to the workflow Function', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const DELIVERY = {
    'x-workflow-queue-name': encodeURIComponent('__wkf_workflow_./注文//greet'),
    'x-workflow-message-id': 'msg_1',
    'x-workflow-message-attempt': '2',
    'x-workflow-deadline': '1790000000000',
  };

  it('is handed on with what it says of itself, and until when it may run', async () => {
    const world = worldOver({});
    const handler = vi.fn(async () => {
      const deadline = await world.getRuntimeDeadline?.();
      return deadline === undefined ? undefined : { timeoutSeconds: 30 };
    });
    const handle = world.createQueueHandler('__wkf_workflow_', handler);
    const response = await handle(delivery(DELIVERY));

    await expect(response.json()).resolves.toStrictEqual({ timeoutSeconds: 30 });
    expect(handler).toHaveBeenCalledWith(
      { runId: 'wrun_1' },
      { attempt: 2, messageId: 'msg_1', queueName: '__wkf_workflow_./注文//greet' },
    );
    // Outside of a delivery nobody has said how long there is.
    await expect(world.getRuntimeDeadline?.()).resolves.toBeUndefined();
  });

  it('is said to be done with where its handler asks for nothing more', async () => {
    const handle = worldOver({}).createQueueHandler('__wkf_workflow_', () =>
      Promise.resolve(undefined),
    );
    const response = await handle(delivery(DELIVERY));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toStrictEqual({ ok: true });
  });

  it('is refused where the SDK gave it up, its reason in the log and not in the answer', async () => {
    const error = vi.spyOn(console, 'error').mockReturnValue(undefined);
    const handle = worldOver({}).createQueueHandler('__wkf_workflow_', () =>
      Promise.reject(new Error('the World is out of reach')),
    );
    const response = await handle(delivery(DELIVERY));

    expect(response.status).toBe(500);
    await expect(response.text()).resolves.not.toContain('out of reach');
    expect(error).toHaveBeenCalledWith(expect.stringContaining('out of reach'));
  });

  it.each([
    ['another queue’s', { ...DELIVERY, 'x-workflow-queue-name': '__wkf_step_add' }],
    ['a request without a message', { ...DELIVERY, 'x-workflow-message-attempt': '' }],
    ['a visitor’s request', {}],
  ])('is not made of %s', async (_what, headers) => {
    const handler = vi.fn();
    const handle = worldOver({}).createQueueHandler('__wkf_workflow_', handler as never);
    const response = await handle(delivery(headers));

    expect(response.status).toBe(400);
    expect(handler).not.toHaveBeenCalled();
  });
});
