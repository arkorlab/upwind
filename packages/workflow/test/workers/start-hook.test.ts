import { abortAllDurableObjects } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { WorkflowHookToken } from '../../src/hooks/token-object.ts';
import {
  MAX_PAYLOAD_BYTES,
  RUN_RETENTION_DAYS,
  WITHOUT_RUN_RETENTION_MS,
} from '../../src/limits.ts';
import { WorkflowProject } from '../../src/project/project-object.ts';
import { startHookId } from '../../src/start-hook.ts';
import { DAY_MS, dateOf, SECOND_MS } from '../../src/time.ts';
import {
  bytes,
  createRun,
  datedRunId,
  type Deployment,
  deployed,
  eventually,
  type Handler,
  hookReceived,
  listed,
  passTime,
  queueTurn,
  rowsOf,
  runAlarm,
  runObject,
  startedRun,
  startOf,
  stopClock,
  tablesOf,
  tokenObject,
  unique,
  world,
  write,
} from './helpers.ts';

type Data = Readonly<Record<string, unknown>>;

/** What these starts hand their runs, of which one that is turned down is to leave nothing. */
const SECRET = 'hunter2';

/** What `start(workflow, args, { hook })` sends of the run, and of the hook to make with it. */
function hookedStart(deployment: Deployment, token: string, hook: Data = {}): Data {
  return { ...startOf(deployment.id), startHook: { token, ...hook } };
}

function runCreated(eventData: Data): Data {
  return { eventType: 'run_created', eventData };
}

/** Start a run as `start()` does one with a hook: its first turn is queued before it is written. */
async function start(eventData: Data, runId = datedRunId()): Promise<string> {
  await queueTurn(runId, {}, { runInput: eventData });
  await write(runId, runCreated(eventData));
  return runId;
}

/** A start whose token another run's hook holds, and which was turned down. */
async function turnedDown(): Promise<{
  readonly deployment: Deployment;
  readonly eventData: Data;
  readonly owner: string;
  readonly runId: string;
}> {
  const deployment = await deployed();
  const eventData = hookedStart(deployment, unique('order'));
  const owner = await start(eventData);
  const runId = datedRunId();

  await expect(start(eventData, runId)).rejects.toMatchObject({
    name: 'HookConflictError',
    conflictingRunId: owner,
  });

  return { deployment, eventData, owner, runId };
}

/** What the SDK's handler makes of a run's first turn: the run is started, and made where it is not. */
const startsRun: Handler = async ({ message }) => {
  const { runId, runInput } = message as { readonly runId: string; readonly runInput: Data };
  await write(runId, { eventType: 'run_started', eventData: runInput });
};

describe('a start that asks for a hook with its run', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('makes both by the first turn, where nothing else came of it', async () => {
    const deployment = await deployed(startsRun);
    const runId = datedRunId();
    const token = unique('order');
    const eventData = hookedStart(deployment, token);
    await queueTurn(runId, {}, { runInput: eventData });
    await eventually(async () => {
      await expect(world.runs.get(runId)).resolves.toMatchObject({ status: 'running' });
    });
    const { event, run } = await write(runId, runCreated(eventData));

    expect(event).toMatchObject({
      eventType: 'run_created',
      eventId: `evnt_${'1'.padStart(26, '0')}`,
    });
    expect(run).toMatchObject({ status: 'running', startHook: { token } });
    await expect(world.hooks.getByToken(token)).resolves.toMatchObject({
      hookId: startHookId(runId),
      runId,
    });

    const { data: events } = await world.events.list({ runId });

    expect(events.map(({ eventType }) => eventType)).toStrictEqual(['run_created', 'run_started']);
  });

  it('makes one run of however many are sent for one token at once', async () => {
    const deployment = await deployed();
    const eventData = hookedStart(deployment, unique('order'));
    const runIds = Array.from({ length: 12 }, () => datedRunId());
    const starts = await Promise.allSettled(runIds.map((runId) => start(eventData, runId)));
    const made = runIds.filter((_, index) => starts[index]?.status === 'fulfilled');
    const refused = starts.filter(({ status }) => status === 'rejected');

    expect(made).toHaveLength(1);
    expect(refused).toMatchObject(
      Array.from({ length: 11 }, () => ({ reason: { conflictingRunId: made[0] } })),
    );

    // The project has that one alone to wait for, as the deployment is taken down.
    await eventually(async () => {
      const there = await Promise.all(runIds.map(async (runId) => listed(runId)));

      expect(there.filter((row) => row !== undefined)).toHaveLength(1);
    });
  });

  it('is turned down for good, with nothing left to deliver, nor on the project’s list', async () => {
    stopClock();
    const { deployment, eventData, owner, runId } = await turnedDown();
    await runAlarm(runId);
    await write(owner, { eventType: 'run_cancelled' });
    const queued = await queueTurn(runId, {}, { runInput: eventData });
    await runAlarm(runId);

    expect(queued).toMatch(/^msg_/u);
    expect(deployment.deliveries).toStrictEqual([]);
    await expect(runObject(runId).standing()).resolves.toBe('absent');
    await expect(write(runId, runCreated(eventData))).rejects.toMatchObject({
      name: 'HookConflictError',
      conflictingRunId: owner,
    });

    await eventually(async () => {
      await expect(listed(runId)).resolves.toBeUndefined();
    });
  });

  it('is forgotten once it can no longer come again, whichever way it was turned down', async () => {
    stopClock();
    const { eventData, runId } = await turnedDown();
    // One whose run was written alone, for which no turn has set an alarm.
    const other = datedRunId();

    await expect(write(other, runCreated(eventData))).rejects.toMatchObject({
      name: 'HookConflictError',
    });

    passTime(WITHOUT_RUN_RETENTION_MS - 1);
    await Promise.all([runAlarm(runId), runAlarm(other)]);

    await expect(tablesOf(runId)).resolves.not.toStrictEqual([]);
    await expect(write(runId, runCreated(eventData))).rejects.toMatchObject({ reason: 'expired' });

    passTime(1);
    await Promise.all([runAlarm(runId), runAlarm(other)]);

    await expect(tablesOf(runId)).resolves.toStrictEqual([]);
    await expect(tablesOf(other)).resolves.toStrictEqual([]);
  });

  it('keeps nothing of what it brought once it is turned down, nor of what comes after', async () => {
    const deployment = await deployed();
    const metadata = bytes(SECRET);
    const eventData = {
      ...hookedStart(deployment, unique('order'), { metadata }),
      input: bytes(SECRET),
    };
    const [cancelled, refused] = [datedRunId(), datedRunId()];
    for (const runId of [cancelled, refused]) {
      await world.streams.write(runId, 'early', SECRET);
      await queueTurn(runId, { delaySeconds: 60 }, { runInput: eventData });

      await expect(rowsOf(runId)).resolves.toContain(SECRET);
    }
    const waiting = [
      await world.streams.get(cancelled, 'early', 1),
      await world.streams.get(refused, 'never written'),
    ].map((stream) => stream.getReader().read());

    await expect(write(cancelled, { eventType: 'run_cancelled' })).rejects.toThrow('cancelled');

    await start(eventData);

    await expect(write(refused, runCreated(eventData))).rejects.toThrow('already in use');
    await expect(Promise.all(waiting)).resolves.toMatchObject([{ done: true }, { done: true }]);

    for (const runId of [cancelled, refused]) {
      await world.streams.write(runId, 'late', SECRET);

      await expect(rowsOf(runId)).resolves.not.toContain(SECRET);
    }
  });

  it('is told again how its run stands, days after it made that', async () => {
    stopClock();
    const deployment = await deployed();
    const eventData = hookedStart(deployment, unique('order'));
    const runId = await start(eventData);
    passTime(2 * DAY_MS);
    const { run } = await write(runId, { eventType: 'run_started', eventData });

    expect(run).toMatchObject({ status: 'running', startHook: eventData['startHook'] });
  });

  it('is refused another token, and a run that was started without one', async () => {
    const { deployment, owner, runId } = await turnedDown();
    const other = runCreated(hookedStart(deployment, unique('order')));
    const plain = await createRun(deployment, datedRunId());

    await expect(write(runId, other)).rejects.toMatchObject({
      code: 'START_HOOK_ADMISSION_REJECTED',
      reason: 'token_mismatch',
    });
    await expect(write(owner, other)).rejects.toMatchObject({ reason: 'ordinary_run' });
    await expect(write(plain, other)).rejects.toMatchObject({ reason: 'ordinary_run' });
  });

  it('is not queued where its run could not be made of it', async () => {
    const deployment = await deployed();
    const runId = datedRunId();
    const until = dateOf(Date.now() + (RUN_RETENTION_DAYS + 1) * DAY_MS);
    const turns = [
      hookedStart(deployment, 'x'.repeat(256)),
      hookedStart(deployment, ''),
      hookedStart(deployment, unique('order'), { tokenRetentionUntil: until }),
      { ...startOf(deployment.id), startHook: 'order' },
    ];
    for (const runInput of turns) {
      await expect(queueTurn(runId, {}, { runInput })).rejects.toMatchObject({
        status: 400,
        code: 'START_HOOK_ADMISSION_REJECTED',
        reason: 'invalid',
      });
    }
    const large = startOf(deployment.id, new Uint8Array(MAX_PAYLOAD_BYTES));

    await expect(queueTurn(runId, {}, { runInput: large })).rejects.toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
    });
    await expect(tablesOf(runId)).resolves.toStrictEqual([]);
  });

  it('gives the token back where the run is not made after all', async () => {
    const deployment = await deployed();
    const token = unique('order');
    // As no start of the SDK's is: with nothing to run the workflow on.
    const eventData = { ...hookedStart(deployment, token), input: undefined };

    await expect(
      write(datedRunId(), { eventType: 'run_started', eventData }),
    ).rejects.toMatchObject({ name: 'WorkflowRunNotFoundError' });
    await expect(tokenObject(token).owner()).resolves.toBeUndefined();
  });

  it('asks again where the answers it waits for are late, taken together', async () => {
    stopClock();
    const deployment = await deployed();
    const late = 20 * SECOND_MS;
    const admit = vi
      .spyOn(WorkflowProject.prototype, 'admit')
      .mockImplementationOnce(async function admitLate(this: WorkflowProject, asked) {
        const admitted = await this.admit(asked);
        passTime(late);
        return admitted;
      });
    vi.spyOn(WorkflowHookToken.prototype, 'claim').mockImplementationOnce(async function claimLate(
      this: WorkflowHookToken,
      claimant,
    ) {
      const claim = await this.claim(claimant);
      passTime(late);
      return claim;
    });
    const runId = datedRunId();
    const eventData = hookedStart(deployment, unique('order'));
    const { run } = await write(runId, runCreated(eventData));

    // By the run's object twice, and in between by the late answer itself.
    expect(admit).toHaveBeenCalledTimes(3);
    expect(run).toMatchObject({ runId, status: 'pending' });
  });

  it('is decided on as before by an object that was restarted', async () => {
    stopClock();
    const { eventData, owner, runId } = await turnedDown();
    const undecided = datedRunId();
    await queueTurn(undecided, {}, { runInput: eventData });
    await abortAllDurableObjects();

    await expect(write(runId, runCreated(eventData))).rejects.toMatchObject({
      conflictingRunId: owner,
    });
    await expect(runObject(undecided).standing()).resolves.toBe('unfinished');
    await expect(write(undecided, { eventType: 'run_cancelled' })).rejects.toMatchObject({
      code: 'START_HOOK_CANDIDATE_CANCELLED',
    });
  });
});

describe('cancelling a start that asked for a hook', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps its run from ever being made, however often it is asked for', async () => {
    stopClock();
    const deployment = await deployed();
    const eventData = hookedStart(deployment, unique('order'));
    const runId = datedRunId();
    await queueTurn(runId, {}, { runInput: eventData });

    await expect(write(runId, { eventType: 'run_cancelled' })).rejects.toMatchObject({
      name: 'WorkflowWorldError',
      code: 'START_HOOK_CANDIDATE_CANCELLED',
    });
    await expect(write(runId, { eventType: 'run_cancelled' })).rejects.toMatchObject({
      code: 'START_HOOK_CANDIDATE_CANCELLED',
    });

    await runAlarm(runId);

    expect(deployment.deliveries).toStrictEqual([]);
    await expect(write(runId, runCreated(eventData))).rejects.toMatchObject({
      code: 'START_HOOK_ADMISSION_REJECTED',
    });
    await expect(world.runs.get(runId)).rejects.toMatchObject({ name: 'WorkflowRunNotFoundError' });
    await expect(world.runs.deleteDataMany?.({ runIds: [runId] })).resolves.toMatchObject({
      results: [{ runId, outcome: 'not_created' }],
      summary: { notCreated: 1 },
    });
  });

  it('frees a token it held already, at once', async () => {
    stopClock();
    const deployment = await deployed();
    const token = unique('order');
    const eventData = hookedStart(deployment, token);
    const runId = datedRunId();
    await queueTurn(runId, {}, { runInput: eventData });
    await tokenObject(token).claim({ runId, hookId: startHookId(runId) });

    await expect(write(runId, { eventType: 'run_cancelled' })).rejects.toMatchObject({
      code: 'START_HOOK_CANDIDATE_CANCELLED',
    });

    const next = await start(eventData);

    await expect(world.hooks.getByToken(token)).resolves.toMatchObject({ runId: next });
  });

  it('waits for a start that is being decided on, and cancels its run', async () => {
    const eventData = hookedStart(await deployed(), unique('order'));
    const runId = datedRunId();
    const [made, cancelled] = await Promise.all([
      write(runId, runCreated(eventData)),
      write(runId, { eventType: 'run_cancelled' }),
    ]);

    expect(made.run).toMatchObject({ status: 'pending' });
    expect(cancelled.run).toMatchObject({ status: 'cancelled' });
  });

  it('finds nothing to cancel where it was turned down, or nobody started it', async () => {
    const { runId } = await turnedDown();
    const deployment = await deployed();
    const plain = datedRunId();
    await queueTurn(plain, { delaySeconds: 60 }, { runInput: startOf(deployment.id) });
    for (const id of [runId, plain, datedRunId()]) {
      await expect(write(id, { eventType: 'run_cancelled' })).rejects.toMatchObject({
        name: 'WorkflowRunNotFoundError',
      });
    }

    await expect(world.runs.deleteDataMany?.({ runIds: [runId, plain] })).resolves.toMatchObject({
      summary: { notFound: 2 },
    });
  });
});

describe('the hook a run was started with', () => {
  it('has what the start gave it, until that is deleted', async () => {
    const deployment = await deployed();
    const token = unique('order');
    const metadata = bytes('"for order 7"');
    const tokenRetentionUntil = dateOf(Date.now() + DAY_MS);
    const runId = await start(hookedStart(deployment, token, { metadata, tokenRetentionUntil }));
    const hookId = startHookId(runId);

    await expect(world.hooks.getByToken(token)).resolves.toMatchObject({ metadata });
    await expect(world.hooks.get(hookId)).resolves.toMatchObject({ metadata, token });
    await expect(world.hooks.get(hookId, { resolveData: 'none' })).resolves.not.toHaveProperty(
      'metadata',
    );

    // The run says which hook it has, and leaves what that holds to the hook.
    const { startHook } = await world.runs.get(runId);

    expect(startHook).toStrictEqual({ token, hookId, tokenRetentionUntil });

    await write(runId, { eventType: 'run_cancelled' });
    await world.runs.deleteDataMany?.({ runIds: [runId] });
    const left = await world.hooks.getByToken(token);

    expect(left).toMatchObject({ hookId, tokenRetentionUntil });
    expect(left.metadata).toBeUndefined();
  });

  it('is found by its id, which no other hook is', async () => {
    const runId = await startedRun();
    const [refusal] = await Promise.allSettled([world.hooks.get(startHookId(runId))]);

    expect(refusal).toMatchObject({ reason: { name: 'WorkflowWorldError', status: 400 } });
    await expect(world.hooks.get('hook_1')).rejects.toMatchObject({ status: 400 });

    const eventData = hookedStart(await deployed(), unique('order'));
    const hooked = await start(eventData);
    const hookId = startHookId(hooked);
    await write(hooked, { eventType: 'hook_disposed', correlationId: hookId });

    await expect(world.hooks.get(hookId)).rejects.toMatchObject({ name: 'HookNotFoundError' });
    await expect(write(hooked, hookReceived(hookId, '1'))).rejects.toMatchObject({
      name: 'HookNotFoundError',
    });
  });
});
