import type { Event } from '@workflow/world';
import { describe, expect, it } from 'vitest';

import { dateOf, HOUR_MS, MINUTE_MS } from '../../src/time.ts';
import {
  bytes,
  createRun,
  deployed,
  nextRunId,
  queueTurn,
  startOf,
  tablesOf,
  world,
  write,
} from './helpers.ts';

function typesOf(events: readonly Event[] | undefined): string[] {
  return (events ?? []).map((event) => event.eventType);
}

function slotsOf(events: readonly Event[] | undefined): number[] {
  return (events ?? []).map((event) => Number(event.eventId.replace('evnt_', '')));
}

/** A run under way, its log at `run_started`. */
async function startedRun(): Promise<string> {
  const runId = await createRun(await deployed());
  await write(runId, { eventType: 'run_started' });
  return runId;
}

async function makeStep(runId: string, stepId: string): Promise<void> {
  await write(runId, {
    eventType: 'step_created',
    correlationId: stepId,
    eventData: { stepName: 'add', input: bytes(`["${stepId}"]`) },
  });
}

async function endedRun(): Promise<string> {
  const runId = await startedRun();
  await makeStep(runId, 'step_1');
  await makeStep(runId, 'step_2');
  await write(runId, { eventType: 'step_started', correlationId: 'step_1' });
  await write(runId, { eventType: 'run_completed', eventData: { output: bytes('42') } });
  return runId;
}

function attributesSet(
  correlationId: string | undefined,
  writer: Readonly<Record<string, unknown>>,
  changes: readonly { readonly key: string; readonly value: string | null }[],
) {
  return {
    eventType: 'attr_set',
    ...(correlationId !== undefined && { correlationId }),
    eventData: { changes, writer },
  };
}

describe('a run’s event log', () => {
  it('numbers events densely, in the order they were written', async () => {
    const runId = await startedRun();
    await makeStep(runId, 'step_1');
    const { event } = await write(runId, { eventType: 'step_started', correlationId: 'step_1' });

    expect(event).toMatchObject({
      eventId: 'evnt_00000000000000000000000004',
      eventType: 'step_started',
      runId,
      specVersion: 8,
    });
    expect(event?.createdAt).toBeInstanceOf(Date);

    const { data } = await world.events.list({ runId });

    expect(slotsOf(data)).toStrictEqual([1, 2, 3, 4]);
    expect(typesOf(data)).toStrictEqual([
      'run_created',
      'run_started',
      'step_created',
      'step_started',
    ]);
  });

  it('pages the log from the cursor of the page before, in either order', async () => {
    const runId = await startedRun();
    await makeStep(runId, 'step_1');
    const first = await world.events.list({ runId, pagination: { limit: 2 } });

    expect(slotsOf(first.data)).toStrictEqual([1, 2]);
    expect(first.hasMore).toBe(true);

    const second = await world.events.list({
      runId,
      pagination: { limit: 2, cursor: first.cursor ?? '' },
    });

    expect(slotsOf(second.data)).toStrictEqual([3]);
    expect(second.hasMore).toBe(false);

    const newest = await world.events.list({ runId, pagination: { limit: 2, sortOrder: 'desc' } });

    expect(slotsOf(newest.data)).toStrictEqual([3, 2]);

    // What a replay reads on from: the end of the log gives a cursor too, and nothing is past it.
    const past = await world.events.list({ runId, pagination: { cursor: second.cursor ?? '' } });

    expect(past).toMatchObject({ data: [], hasMore: false });
  });

  it('refuses a cursor it did not give', async () => {
    const runId = await startedRun();

    await expect(world.events.list({ runId, pagination: { cursor: 'evnt_x' } })).rejects.toThrow(
      'is not a cursor this World gave',
    );
  });

  it('answers a run’s start with its log, unless told to leave it out', async () => {
    const runId = await createRun(await deployed());
    const started = await write(runId, { eventType: 'run_started' });

    expect(typesOf(started.events)).toStrictEqual(['run_created', 'run_started']);
    expect(started).toMatchObject({
      hasMore: false,
      maxEvents: 25_000,
      run: { runId, status: 'running' },
    });

    const again = await write(runId, { eventType: 'run_started' }, { skipPreload: true });

    expect(again.events).toBeUndefined();

    // Started already: nothing is written, since a replay must not find it started twice.
    const { data } = await world.events.list({ runId });

    expect(typesOf(data)).toStrictEqual(['run_created', 'run_started']);
  });

  it('answers a writer whose copy of the log was behind with what it had not seen', async () => {
    const runId = await startedRun();
    await makeStep(runId, 'step_1');
    await makeStep(runId, 'step_2');
    const written = await write(
      runId,
      { eventType: 'step_started', correlationId: 'step_1' },
      { eventCount: 2 },
    );

    expect(slotsOf(written.events)).toStrictEqual([3, 4]);
    expect(written).toMatchObject({ cursor: null, hasMore: false });

    const upToDate = await write(
      runId,
      { eventType: 'step_started', correlationId: 'step_2' },
      { eventCount: 5 },
    );

    expect(upToDate.events).toBeUndefined();
  });

  it('answers a writer that names its cursor with everything since, its own event with it', async () => {
    const runId = await startedRun();
    const { cursor } = await world.events.list({ runId });
    await makeStep(runId, 'step_1');
    const written = await write(
      runId,
      { eventType: 'step_started', correlationId: 'step_1' },
      { sinceCursor: cursor },
    );

    expect(slotsOf(written.events)).toStrictEqual([3, 4]);
    expect(written.hasMore).toBe(false);
  });

  it('lists the events about one step, hook or wait', async () => {
    const runId = await startedRun();
    await makeStep(runId, 'step_1');
    await makeStep(runId, 'step_2');
    await write(runId, { eventType: 'step_started', correlationId: 'step_1' });
    const { data } = await world.events.listByCorrelationId({ correlationId: 'step_1', runId });

    expect(typesOf(data)).toStrictEqual(['step_created', 'step_started']);
  });

  it('reads one event by its id, and refuses one there is not', async () => {
    const runId = await startedRun();

    await expect(world.events.get(runId, 'evnt_00000000000000000000000002')).resolves.toMatchObject(
      { eventType: 'run_started' },
    );
    await expect(world.events.get(runId, 'evnt_00000000000000000000000099')).rejects.toMatchObject({
      name: 'WorkflowWorldError',
      status: 404,
    });
  });

  it('leaves the payloads out of what is read without them, but never what an entity ended in', async () => {
    const runId = await startedRun();
    await write(runId, {
      eventType: 'run_failed',
      eventData: { error: bytes('"broken"'), errorCode: 'USER_ERROR' },
    });
    const run = await world.runs.get(runId, { resolveData: 'none' });

    expect(run.input).toBeUndefined();
    expect(run).toMatchObject({ status: 'failed', error: bytes('"broken"') });

    const { data } = await world.events.list({ runId, resolveData: 'none' });

    expect(data[0]).toMatchObject({ eventType: 'run_created' });
    expect(data[0]).not.toHaveProperty('eventData.input');

    // What every runtime asks a replay's log with: the payloads are all in it.
    const { data: replayed } = await world.events.list({ runId, resolveData: 'skip-step-inputs' });

    expect(replayed[0]).toHaveProperty('eventData.input', bytes('[]'));
  });
});

describe('a run that is made', () => {
  it('is what its first event carried, bytes and all', async () => {
    const deployment = await deployed();
    const runId = nextRunId();
    const input = Uint8Array.from({ length: 70_000 }, (_, index) => index % 256);
    const { run } = await write(runId, {
      eventType: 'run_created',
      eventData: {
        ...startOf(deployment.id, input),
        attributes: { team: 'payments' },
        executionContext: { traceCarrier: { traceparent: '00-1' } },
      },
    });

    expect(run).toMatchObject({ runId, status: 'pending', deploymentId: deployment.id });

    const read = await world.runs.get(runId);

    expect(read.input).toStrictEqual(input);
    expect(read).toMatchObject({
      attributes: { team: 'payments' },
      executionContext: { traceCarrier: { traceparent: '00-1' } },
      specVersion: 8,
    });
    expect(read.createdAt).toBeInstanceOf(Date);
  });

  it('is made once', async () => {
    const deployment = await deployed();
    const runId = await createRun(deployment);

    await expect(
      write(runId, { eventType: 'run_created', eventData: startOf(deployment.id) }),
    ).rejects.toMatchObject({ name: 'EntityConflictError' });
  });

  it('is made by its first turn where its own event never came', async () => {
    const deployment = await deployed();
    const runId = nextRunId();
    const start = startOf(deployment.id, bytes('["late"]'));
    await queueTurn(runId, {}, { runInput: start });
    const { events, run } = await write(runId, { eventType: 'run_started', eventData: start });

    expect(typesOf(events)).toStrictEqual(['run_created', 'run_started']);
    expect(run).toMatchObject({ status: 'running', input: bytes('["late"]') });
    // The start's own event, come late after all: the run is there already.
    await expect(
      write(runId, { eventType: 'run_created', eventData: start }),
    ).rejects.toMatchObject({ name: 'EntityConflictError' });
  });

  it('is not made by a turn nobody queued, nor by any other event, and nothing is kept of either', async () => {
    const deployment = await deployed();
    const runId = nextRunId();

    await expect(
      write(runId, { eventType: 'run_started', eventData: startOf(deployment.id) }),
    ).rejects.toMatchObject({ name: 'WorkflowRunNotFoundError', runId });
    await expect(makeStep(runId, 'step_1')).rejects.toMatchObject({
      name: 'WorkflowRunNotFoundError',
    });
    await expect(world.runs.get(runId)).rejects.toMatchObject({
      name: 'WorkflowRunNotFoundError',
    });
    await expect(tablesOf(runId)).resolves.toStrictEqual([]);
  });

  it('is refused an id that is not the SDK’s, or none at all', async () => {
    const deployment = await deployed();
    const event = { eventType: 'run_created', eventData: startOf(deployment.id) };

    await expect(write('run/1', event)).rejects.toMatchObject({ status: 400 });
    await expect(world.events.create(null, event as never)).rejects.toMatchObject({ status: 400 });
  });
});

describe('a step of a run', () => {
  it('goes from made to done, each event answered with the step as it stands', async () => {
    const runId = await startedRun();
    await makeStep(runId, 'step_1');
    const { step: started } = await write(runId, {
      eventType: 'step_started',
      correlationId: 'step_1',
    });

    expect(started).toMatchObject({
      attempt: 1,
      input: bytes('["step_1"]'),
      status: 'running',
      stepName: 'add',
    });

    const { step: completed } = await write(runId, {
      eventType: 'step_completed',
      correlationId: 'step_1',
      eventData: { result: bytes('3') },
    });

    expect(completed).toMatchObject({ status: 'completed', output: bytes('3') });
    await expect(world.steps.get(runId, 'step_1')).resolves.toMatchObject({
      input: bytes('["step_1"]'),
      output: bytes('3'),
      status: 'completed',
    });
    await expect(
      write(runId, { eventType: 'step_started', correlationId: 'step_1' }),
    ).rejects.toMatchObject({ name: 'EntityConflictError' });
  });

  it('is tried again no sooner than it asked for, and told what it failed of', async () => {
    const runId = await startedRun();
    await makeStep(runId, 'step_1');
    await write(runId, { eventType: 'step_started', correlationId: 'step_1' });
    const inAnHour = dateOf(Date.now() + HOUR_MS);
    await write(runId, {
      eventType: 'step_retrying',
      correlationId: 'step_1',
      eventData: { error: bytes('"busy"'), retryAfter: inAnHour },
    });

    await expect(
      write(runId, { eventType: 'step_started', correlationId: 'step_1' }),
    ).rejects.toMatchObject({ name: 'TooEarlyError', retryAfter: 3600 });

    await write(runId, {
      eventType: 'step_retrying',
      correlationId: 'step_1',
      eventData: { error: bytes('"busy"'), retryAfter: dateOf(0) },
    });
    const { step } = await write(runId, { eventType: 'step_started', correlationId: 'step_1' });

    expect(step).toMatchObject({ attempt: 2, error: bytes('"busy"'), status: 'running' });
  });

  it('is made by the event that starts it where that brings its input, for one caller alone', async () => {
    const runId = await startedRun();
    const start = {
      eventType: 'step_started',
      correlationId: 'step_1',
      eventData: { stepName: 'add', input: bytes('[1]') },
    };
    const first = await write(runId, start);

    expect(first).toMatchObject({
      stepCreated: true,
      step: { attempt: 1, input: bytes('[1]'), status: 'running' },
    });
    await expect(write(runId, start)).rejects.toMatchObject({ name: 'EntityConflictError' });

    const { data } = await world.events.list({ runId });

    expect(typesOf(data)).toStrictEqual([
      'run_created',
      'run_started',
      'step_created',
      'step_started',
    ]);
    expect(data[3]).not.toHaveProperty('eventData.input');
  });

  it('is refused where it was never made', async () => {
    const runId = await startedRun();

    await expect(
      write(runId, { eventType: 'step_started', correlationId: 'step_1' }),
    ).rejects.toMatchObject({ name: 'WorkflowWorldError', status: 404 });
    await expect(world.steps.get(runId, 'step_1')).rejects.toMatchObject({ status: 404 });
  });

  it('is listed among the run’s, a page at a time', async () => {
    const runId = await startedRun();
    await makeStep(runId, 'step_1');
    await makeStep(runId, 'step_2');
    await makeStep(runId, 'step_3');
    const newest = await world.steps.list({ runId, pagination: { limit: 2 } });

    expect(newest.data.map((step) => step.stepId)).toStrictEqual(['step_3', 'step_2']);
    expect(newest.hasMore).toBe(true);

    const rest = await world.steps.list({
      runId,
      pagination: { limit: 2, cursor: newest.cursor ?? '' },
    });

    expect(rest.data.map((step) => step.stepId)).toStrictEqual(['step_1']);
    expect(rest.hasMore).toBe(false);
  });
});

describe('a wait of a run', () => {
  it('is made once and is over once', async () => {
    const runId = await startedRun();
    const resumeAt = dateOf(Date.now() + MINUTE_MS);
    const created = {
      eventType: 'wait_created',
      correlationId: 'wait_1',
      eventData: { resumeAt },
    };
    const { wait } = await write(runId, created);

    expect(wait).toMatchObject({ status: 'waiting', resumeAt });
    await expect(write(runId, created)).rejects.toMatchObject({ name: 'EntityConflictError' });

    const completed = { eventType: 'wait_completed', correlationId: 'wait_1' };
    await write(runId, completed);

    await expect(write(runId, completed)).rejects.toMatchObject({ name: 'EntityConflictError' });
    await expect(
      write(runId, { eventType: 'wait_completed', correlationId: 'wait_2' }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('a run that has ended', () => {
  it('keeps what it answered', async () => {
    const runId = await endedRun();
    const run = await world.runs.get(runId);

    expect(run).toMatchObject({ status: 'completed', output: bytes('42') });
    expect(run.completedAt).toBeInstanceOf(Date);
  });

  it('is not started again, nor ended twice, and takes nothing new', async () => {
    const runId = await endedRun();

    await expect(write(runId, { eventType: 'run_started' })).rejects.toMatchObject({
      name: 'RunExpiredError',
      runId,
    });
    await expect(write(runId, { eventType: 'run_cancelled' })).rejects.toMatchObject({
      name: 'EntityConflictError',
    });
    await expect(makeStep(runId, 'step_3')).rejects.toMatchObject({ name: 'EntityConflictError' });
    await expect(
      write(runId, { eventType: 'attr_set', eventData: { changes: [{ key: 'a', value: 'b' }] } }),
    ).rejects.toMatchObject({ name: 'EntityConflictError' });
  });

  it('lets a step that was running report its end, and starts or retries none', async () => {
    const runId = await endedRun();

    await expect(
      write(runId, { eventType: 'step_started', correlationId: 'step_2' }),
    ).rejects.toMatchObject({ name: 'RunExpiredError' });
    await expect(
      write(runId, {
        eventType: 'step_retrying',
        correlationId: 'step_1',
        eventData: { error: bytes('"busy"') },
      }),
    ).rejects.toMatchObject({ name: 'EntityConflictError' });
    await expect(
      write(runId, {
        eventType: 'step_completed',
        correlationId: 'step_1',
        eventData: { result: bytes('1') },
      }),
    ).resolves.toMatchObject({ step: { status: 'completed' } });
  });

  it('answers a second cancellation as the first', async () => {
    const runId = await startedRun();
    await write(runId, { eventType: 'run_cancelled' });

    await expect(write(runId, { eventType: 'run_cancelled' })).resolves.toMatchObject({
      run: { status: 'cancelled' },
    });
  });

  it('is waited for by a caller that asks, for as long as it says', async () => {
    const runId = await startedRun();

    await expect(
      world.runs.waitForTerminalStatus?.(runId, { timeoutMs: 20 }),
    ).resolves.toMatchObject({ status: 'running' });

    const waiting = world.runs.waitForTerminalStatus?.(runId, { timeoutMs: 20_000 });
    await write(runId, { eventType: 'run_completed', eventData: { output: bytes('42') } });

    await expect(waiting).resolves.toMatchObject({ status: 'completed', output: bytes('42') });
  });

  it('keeps nothing of its data where it was started to keep none', async () => {
    const deployment = await deployed();
    const runId = nextRunId();
    await write(runId, {
      eventType: 'run_created',
      eventData: {
        ...startOf(deployment.id, bytes('["secret"]')),
        attributes: { $retention: '0' },
        allowReservedAttributes: true,
      },
    });
    await write(runId, { eventType: 'run_started' });
    await makeStep(runId, 'step_1');
    await world.streams.write(runId, 'out', 'secret');
    await write(runId, { eventType: 'run_completed', eventData: { output: bytes('"secret"') } });
    const run = await world.runs.get(runId);

    expect(run).toMatchObject({ status: 'completed' });
    expect(run.input).toBeUndefined();
    expect(run.output).toBeUndefined();
    expect(run.expiredAt).toBeInstanceOf(Date);

    const { data } = await world.events.list({ runId });

    expect(typesOf(data)).toStrictEqual([
      'run_created',
      'run_started',
      'step_created',
      'run_completed',
    ]);
    expect(JSON.stringify(data)).not.toContain('secret');
    await expect(world.streams.getInfo(runId, 'out')).resolves.toStrictEqual({
      tailIndex: -1,
      done: true,
    });
  });
});

describe('a run’s attributes', () => {
  it('are set and taken back', async () => {
    const runId = await startedRun();
    const writer = { type: 'step', stepId: 'step_1', attempt: 1 };
    await write(
      runId,
      attributesSet(undefined, writer, [
        { key: 'team', value: 'payments' },
        { key: 'tier', value: 'gold' },
      ]),
    );
    const { run } = await write(
      runId,
      attributesSet(undefined, writer, [{ key: 'tier', value: null }]),
    );

    expect(run?.attributes).toStrictEqual({ team: 'payments' });
  });

  it('are set once from one place in the workflow, however often its replay comes by', async () => {
    const runId = await startedRun();
    const event = attributesSet('attr_1', { type: 'workflow' }, [{ key: 'phase', value: 'one' }]);
    await write(runId, event);
    await write(
      runId,
      attributesSet('attr_2', { type: 'workflow' }, [{ key: 'phase', value: 'two' }]),
    );

    await expect(write(runId, event)).rejects.toMatchObject({ name: 'EntityConflictError' });
    await expect(world.runs.get(runId)).resolves.toMatchObject({ attributes: { phase: 'two' } });
  });

  it('are refused under a name the SDK keeps for itself', async () => {
    const runId = await startedRun();

    await expect(
      write(
        runId,
        attributesSet('attr_1', { type: 'workflow' }, [{ key: '$retention', value: '0' }]),
      ),
    ).rejects.toMatchObject({ status: 400 });
  });
});
