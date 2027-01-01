import { abortAllDurableObjects, evictDurableObject, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RUN_RETENTION_MS } from '../../src/limits.ts';
import { dateOf, DAY_MS, HOUR_MS, MINUTE_MS, SECOND_MS } from '../../src/time.ts';
import {
  bytes,
  createRun,
  deployed,
  eventually,
  nextRunId,
  passTime,
  projectObject,
  QUEUE_NAME,
  QUEUE_PREFIX,
  queueTurn,
  runAlarm,
  runObject,
  startOf,
  stopClock,
  tablesOf,
  unique,
  wokenAt,
  world,
  write,
} from './helpers.ts';
import { bindFunction, SITE } from './main.ts';

interface QueuedRow extends Record<string, SqlStorageValue> {
  key: string;
  due_at: number;
  attempt: number;
  misses: number;
  state: number;
}

/** What the run's object holds of its queue. */
async function queueOf(runId: string): Promise<QueuedRow[]> {
  return runInDurableObject(runObject(runId), (_instance, state) => {
    return state.storage.sql
      .exec<QueuedRow>('SELECT key, due_at, attempt, misses, state FROM messages ORDER BY due_at')
      .toArray();
  });
}

/** Wait until nothing of the run's queue is out: every delivery that began has come to something. */
async function settled(runId: string): Promise<QueuedRow[]> {
  return eventually(async () => {
    const rows = await queueOf(runId);

    expect(rows.filter(({ state }) => state === 1)).toStrictEqual([]);

    return rows;
  });
}

/** Set what a message was tried so far, which takes too long to come to here. */
async function triedSoFar(runId: string, tries: { attempt: number; misses: number }) {
  await evictDurableObject(runObject(runId));
  await runInDurableObject(runObject(runId), (_instance, state) => {
    state.storage.sql.exec(
      'UPDATE messages SET attempt = ?, misses = ?',
      tries.attempt,
      tries.misses,
    );
  });
}

/** Have the run's next delivery made, `ms` from now, and come to something. */
async function deliverAfter(runId: string, ms: number): Promise<QueuedRow[]> {
  passTime(ms);
  await runAlarm(runId);
  return settled(runId);
}

describe('a message of a run’s', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is posted to the run’s own deployment, with what the SDK reads of one', async () => {
    const deployment = await deployed();
    const requests: Request[] = [];
    bindFunction(deployment.id, (request) => {
      requests.push(request.clone());
      return Response.json({ ok: true });
    });
    const runId = await createRun(deployment);
    // Another deployment serves by now, and it is from that one that the run's turn is queued.
    await deployed();
    const messageId = await queueTurn(runId, {}, { requestedAt: dateOf(0), body: bytes('é') });
    await eventually(() => {
      expect(requests).toHaveLength(1);
    });
    const [request] = requests;

    expect(request?.url).toBe(SITE);
    expect(request?.method).toBe('POST');
    expect(Object.fromEntries(request?.headers ?? [])).toMatchObject({
      'x-workflow-queue-name': QUEUE_NAME,
      'x-workflow-message-id': messageId,
      'x-workflow-message-attempt': '1',
    });
    expect(Number(request?.headers.get('x-workflow-deadline'))).toBeGreaterThan(Date.now());
    await expect(settled(runId)).resolves.toStrictEqual([]);
  });

  it('reaches the handler as it was queued, its bytes and its dates with it', async () => {
    const deployment = await deployed();
    const runId = await createRun(deployment);
    const requestedAt = dateOf(0);
    await queueTurn(runId, {}, { requestedAt, body: bytes('é') });
    await eventually(() => {
      expect(deployment.deliveries).toHaveLength(1);
    });

    expect(deployment.deliveries[0]).toMatchObject({
      attempt: 1,
      message: { runId, requestedAt, body: bytes('é') },
      queueName: QUEUE_NAME,
    });
  });

  it('is of a workflow whose file may be named in any script', async () => {
    const deployment = await deployed();
    const runId = await createRun(deployment);
    await world.queue(`${QUEUE_PREFIX}./注文//処理`, { runId });
    await eventually(() => {
      expect(deployment.deliveries).toHaveLength(1);
    });

    expect(deployment.deliveries[0]?.queueName).toBe(`${QUEUE_PREFIX}./注文//処理`);
  });

  it('comes again when its handler wants it to, however often, and never as a first delivery', async () => {
    stopClock();
    const deployment = await deployed(() => Promise.resolve({ timeoutSeconds: 1 }));
    const runId = await createRun(deployment);
    await queueTurn(runId);
    for (let turn = 0; turn < 60; turn += 1) {
      await deliverAfter(runId, SECOND_MS);
    }

    expect(deployment.deliveries).toHaveLength(60);
    // Past 48 the SDK gives a message up for one that keeps failing, which this one never did.
    expect(deployment.deliveries.map(({ attempt }) => attempt)).toStrictEqual([
      1,
      ...Array.from({ length: 59 }, () => 2),
    ]);
    expect(new Set(deployment.deliveries.map(({ messageId }) => messageId)).size).toBe(1);
  });

  it('is tried again a while after it was refused, and says which try it is', async () => {
    stopClock();
    const deployment = await deployed(() => Promise.reject(new Error('refused')));
    const runId = await createRun(deployment);
    await queueTurn(runId);
    const [first] = await deliverAfter(runId, 0);

    expect(first).toMatchObject({ attempt: 1, due_at: Date.now() + 5 * SECOND_MS });

    await deliverAfter(runId, 5 * SECOND_MS);
    await deliverAfter(runId, 5 * SECOND_MS);

    expect(deployment.deliveries.map(({ attempt }) => attempt)).toStrictEqual([1, 2, 3]);
  });

  it('is left alone, once nothing answered it, for as long as its Function may still be going', async () => {
    stopClock();
    const deployment = await deployed();
    bindFunction(deployment.id, () => {
      throw new Error('exceeded its CPU');
    });
    const runId = await createRun(deployment);
    await queueTurn(runId);
    const [first] = await deliverAfter(runId, 0);

    expect(first).toMatchObject({ attempt: 1, due_at: Date.now() + 45 * SECOND_MS });
  });

  it('ends the run once every try of it has failed, for a reason the SDK can read', async () => {
    stopClock();
    const deployment = await deployed(() => Promise.reject(new Error('refused')));
    const runId = await createRun(deployment);
    await queueTurn(runId, { delaySeconds: 60 });
    await triedSoFar(runId, { attempt: 255, misses: 0 });
    await deliverAfter(runId, MINUTE_MS);

    await expect(world.runs.get(runId)).resolves.toMatchObject({
      status: 'failed',
      errorCode: 'DELIVERY_FAILED',
      error: bytes('devl["The workflow Function failed every delivery of this run."]'),
    });
    await expect(queueOf(runId)).resolves.toStrictEqual([]);
  });

  it('waits for as long as it was asked to', async () => {
    stopClock();
    const deployment = await deployed();
    const runId = await createRun(deployment);
    await queueTurn(runId, { delaySeconds: 3600 });
    await deliverAfter(runId, HOUR_MS - SECOND_MS);

    expect(deployment.deliveries).toStrictEqual([]);

    await deliverAfter(runId, SECOND_MS);

    expect(deployment.deliveries).toMatchObject([{ attempt: 1 }]);
  });

  it('is the one queued before it under the same key, for a day after it was taken', async () => {
    stopClock();
    const deployment = await deployed();
    const runId = await createRun(deployment);
    const first = await queueTurn(runId, { idempotencyKey: 'step_1' });
    const beside = await queueTurn(runId, { idempotencyKey: 'step_1' });
    await deliverAfter(runId, 0);
    const after = await queueTurn(runId, { idempotencyKey: 'step_1' });

    expect([beside, after]).toStrictEqual([first, first]);

    await deliverAfter(runId, 0);

    expect(deployment.deliveries).toHaveLength(1);

    passTime(DAY_MS);

    await expect(queueTurn(runId, { idempotencyKey: 'step_1' })).resolves.not.toBe(first);

    await deliverAfter(runId, 0);

    expect(deployment.deliveries).toHaveLength(2);
  });

  it('goes with the run as it ends, and one queued after is taken for nothing', async () => {
    stopClock();
    const deployment = await deployed();
    const runId = await createRun(deployment);
    await queueTurn(runId, { delaySeconds: 60 });
    await write(runId, { eventType: 'run_cancelled' });

    await expect(queueOf(runId)).resolves.toStrictEqual([]);
    await expect(queueTurn(runId)).resolves.toMatch(/^msg_/u);
    await expect(queueOf(runId)).resolves.toStrictEqual([]);
  });

  it('is refused for a run that is not there, or with what no message carries', async () => {
    const deployment = await deployed();
    const runId = nextRunId();

    await expect(queueTurn(runId)).rejects.toMatchObject({ name: 'WorkflowRunNotFoundError' });
    await expect(tablesOf(runId)).resolves.toStrictEqual([]);

    await createRun(deployment, runId);

    await expect(queueTurn(runId, { delaySeconds: NaN })).rejects.toMatchObject({
      status: 400,
    });
    await expect(queueTurn(runId, { idempotencyKey: '' })).rejects.toMatchObject({ status: 400 });
    await expect(world.queue('', { runId })).rejects.toMatchObject({
      status: 400,
    });
    await expect(world.queue(QUEUE_NAME, { nothing: true } as never)).rejects.toMatchObject({
      status: 400,
    });
  });
});

describe('a run’s messages together', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('go out side by side, up to a number, and the rest as those come back', async () => {
    const { promise, resolve } = Promise.withResolvers<undefined>();
    const deployment = await deployed(() => promise);
    const runId = await createRun(deployment);
    const queued = await world.queueBatch?.(
      QUEUE_NAME,
      Array.from({ length: 40 }, () => ({ message: { runId } as never })),
    );

    expect(queued?.filter(({ messageId }) => messageId !== null)).toHaveLength(40);

    await eventually(() => {
      expect(deployment.deliveries).toHaveLength(32);
    });
    resolve(undefined);
    await eventually(() => {
      expect(deployment.deliveries).toHaveLength(40);
    });

    await expect(settled(runId)).resolves.toStrictEqual([]);
  });

  it('are each queued or not by themselves', async () => {
    const deployment = await deployed();
    const runId = await createRun(deployment);
    const missing = nextRunId();
    const results = await world.queueBatch?.(QUEUE_NAME, [
      { message: { runId } },
      { message: { runId: missing } },
    ]);

    expect(results).toMatchObject([
      { messageId: expect.stringMatching(/^msg_/u) as string },
      { messageId: null, retryable: false },
    ]);
  });

  it('keep one delivery to each alarm, whose calls of other Workers are counted together', async () => {
    stopClock();
    const { promise, resolve } = Promise.withResolvers<undefined>();
    const deployment = await deployed(() => promise);
    const runId = await createRun(deployment);
    await queueTurn(runId);
    await queueTurn(runId);
    await runAlarm(runId);
    const first = await queueOf(runId);

    expect(first).toHaveLength(2);
    expect(first.filter(({ state }) => state === 1)).toHaveLength(1);

    await runAlarm(runId);
    const second = await queueOf(runId);

    expect(second.map(({ state }) => state)).toStrictEqual([1, 1]);

    resolve(undefined);

    await expect(settled(runId)).resolves.toStrictEqual([]);
  });
});

describe('an object of which nothing is out', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is not woken before its run is to be deleted, once that is over', async () => {
    stopClock();
    const runId = nextRunId();
    const deployment = await deployed(async () => {
      await write(runId, { eventType: 'run_started' });
      await write(runId, { eventType: 'run_completed', eventData: { output: bytes('[]') } });
    });
    await createRun(deployment, runId);
    await queueTurn(runId);
    await deliverAfter(runId, 0);

    await eventually(async () => {
      await expect(wokenAt(runId)).resolves.toBe(Date.now() + RUN_RETENTION_MS);
    });
  });

  it('is not woken before its run is, where that sleeps', async () => {
    stopClock();
    const deployment = await deployed(() => Promise.resolve({ timeoutSeconds: 86_400 }));
    const runId = await createRun(deployment);
    await write(runId, { eventType: 'run_started' });
    await queueTurn(runId);
    await deliverAfter(runId, 0);

    await eventually(async () => {
      await expect(wokenAt(runId)).resolves.toBe(Date.now() + DAY_MS);
    });
  });
});

describe('a message whose object died as it was out', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is delivered again a while on, as the next of its deliveries', async () => {
    stopClock();
    const { promise, resolve } = Promise.withResolvers<undefined>();
    const deployment = await deployed(() => promise);
    const runId = await createRun(deployment);
    await queueTurn(runId);
    await runAlarm(runId);
    await eventually(() => {
      expect(deployment.deliveries).toHaveLength(1);
    });
    await abortAllDurableObjects();
    resolve(undefined);
    // Woken by the alarm the object left set: the message is found out, and its Function may be going.
    passTime(MINUTE_MS);
    await runAlarm(runId);

    expect(deployment.deliveries).toHaveLength(1);

    await deliverAfter(runId, MINUTE_MS);

    expect(deployment.deliveries.map(({ attempt }) => attempt)).toStrictEqual([1, 2]);
    await expect(queueOf(runId)).resolves.toStrictEqual([]);
  });

  it('is delivered again where the object leaves memory between its alarms too', async () => {
    stopClock();
    const { promise, resolve } = Promise.withResolvers<undefined>();
    const deployment = await deployed(() => promise);
    const runId = await createRun(deployment);
    await queueTurn(runId);
    await runAlarm(runId);
    await eventually(() => {
      expect(deployment.deliveries).toHaveLength(1);
    });
    await abortAllDurableObjects();
    resolve(undefined);
    passTime(MINUTE_MS);
    await runAlarm(runId);
    // As Cloudflare has it of one that nothing calls for ten seconds.
    await evictDurableObject(runObject(runId));
    await deliverAfter(runId, MINUTE_MS);

    expect(deployment.deliveries.map(({ attempt }) => attempt)).toStrictEqual([1, 2]);
    await expect(queueOf(runId)).resolves.toStrictEqual([]);
  });
});

describe('a message whose deployment has no workflow Function', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits for one that is still to come, and is not counted as delivered', async () => {
    stopClock();
    const id = unique('dpl');
    await projectObject().register(id);
    const deliveries: string[] = [];
    const runId = nextRunId();
    await write(runId, { eventType: 'run_created', eventData: startOf(id) });
    vi.stubEnv('NEXT_DEPLOYMENT_ID', id);
    await queueTurn(runId);

    await expect(deliverAfter(runId, 0)).resolves.toMatchObject([
      { attempt: 0, misses: 1, due_at: Date.now() + SECOND_MS },
    ]);

    bindFunction(id, (request) => {
      deliveries.push(request.headers.get('x-workflow-message-attempt') ?? '');
      return Response.json({ ok: true });
    });
    await deliverAfter(runId, SECOND_MS);

    expect(deliveries).toStrictEqual(['1']);
  });

  it('ends the run where the deployment was taken down, and not where it is kept', async () => {
    stopClock();
    const kept = unique('dpl');
    await projectObject().register(kept);
    const gone = unique('dpl');
    await projectObject().register(gone);
    vi.stubEnv('NEXT_DEPLOYMENT_ID', gone);
    const lost = nextRunId();
    const waiting = nextRunId();
    await write(lost, { eventType: 'run_created', eventData: startOf(gone) });
    await write(waiting, { eventType: 'run_created', eventData: startOf(kept) });
    await queueTurn(lost, { delaySeconds: 60 });
    await queueTurn(waiting, { delaySeconds: 60 });
    await triedSoFar(lost, { attempt: 0, misses: 11 });
    await triedSoFar(waiting, { attempt: 0, misses: 11 });
    await runInDurableObject(projectObject(), (_instance, state) => {
      state.storage.sql.exec('DELETE FROM deployments WHERE deployment_id = ?', gone);
    });
    passTime(MINUTE_MS);
    await runAlarm(lost);
    await runAlarm(waiting);
    await settled(lost);

    await expect(settled(waiting)).resolves.toMatchObject([{ attempt: 0, misses: 12 }]);
    await expect(world.runs.get(waiting)).resolves.toMatchObject({ status: 'pending' });
    await expect(world.runs.get(lost)).resolves.toMatchObject({
      status: 'failed',
      errorCode: 'DEPLOYMENT_RETIRED',
    });
  });
});

describe('a health check’s message', () => {
  it('needs no run, and is answered on a stream of its own', async () => {
    const deployment = await deployed(async () => {
      await world.streams.write('wrun_hc_1', 'health', 'ok');
      await world.streams.close('wrun_hc_1', 'health');
    });
    await world.queue(
      `${QUEUE_PREFIX}health_check`,
      { __healthCheck: true, correlationId: '1' } as never,
      { deploymentId: deployment.id },
    );
    const answer = await world.streams.get('wrun_hc_1', 'health');

    await expect(new Response(answer).text()).resolves.toBe('ok');
  });
});
