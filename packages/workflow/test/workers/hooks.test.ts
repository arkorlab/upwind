import { afterEach, describe, expect, it, vi } from 'vitest';

import { WorkflowHookToken } from '../../src/hooks/token-object.ts';
import { MINUTE_MS } from '../../src/time.ts';
import {
  bytes,
  createRun,
  deployed,
  eventually,
  passTime,
  stopClock,
  tokenObject,
  unique,
  world,
  write,
} from './helpers.ts';

function hookCreated(
  hookId: string,
  token: string,
  fields: Readonly<Record<string, unknown>> = {},
) {
  return { eventType: 'hook_created', correlationId: hookId, eventData: { token, ...fields } };
}

function hookReceived(hookId: string, payload: string) {
  return {
    eventType: 'hook_received',
    correlationId: hookId,
    eventData: { payload: bytes(payload) },
  };
}

async function startedRun(): Promise<string> {
  const runId = await createRun(await deployed());
  await write(runId, { eventType: 'run_started' });
  return runId;
}

async function eventTypesOf(runId: string): Promise<string[]> {
  const { data } = await world.events.list({ runId });
  return data.map((event) => event.eventType);
}

describe('a hook’s token', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('finds the hook, wherever the caller is', async () => {
    const runId = await startedRun();
    const token = unique('order');
    const { hook } = await write(
      runId,
      hookCreated('hook_1', token, { metadata: bytes('{"a":1}'), isWebhook: true }),
    );

    expect(hook).toMatchObject({ hookId: 'hook_1', runId, token, isWebhook: true });
    await expect(world.hooks.getByToken(token)).resolves.toMatchObject({
      hookId: 'hook_1',
      runId,
      metadata: bytes('{"a":1}'),
    });
  });

  it('finds none where nobody holds it, and says which', async () => {
    const token = unique('nobody');

    await expect(world.hooks.getByToken(token)).rejects.toMatchObject({
      name: 'HookNotFoundError',
      token,
    });
    await expect(world.hooks.getByToken('t'.repeat(300))).rejects.toMatchObject({
      name: 'HookNotFoundError',
    });
  });

  it('is one hook’s at a time, and the workflow that asked second sees whose', async () => {
    const holder = await startedRun();
    const second = await startedRun();
    const token = unique('order');
    await write(holder, hookCreated('hook_1', token));
    const { event, hook } = await write(second, hookCreated('hook_1', token));

    expect(hook).toBeUndefined();
    expect(event).toMatchObject({
      eventType: 'hook_conflict',
      correlationId: 'hook_1',
      eventData: { token, conflictingRunId: holder },
    });
    await expect(world.hooks.getByToken(token)).resolves.toMatchObject({ runId: holder });
  });

  it('is another’s as soon as the hook is disposed of', async () => {
    const first = await startedRun();
    const second = await startedRun();
    const token = unique('order');
    await write(first, hookCreated('hook_1', token));
    await write(first, { eventType: 'hook_disposed', correlationId: 'hook_1' });

    await expect(world.hooks.getByToken(token)).rejects.toMatchObject({
      name: 'HookNotFoundError',
    });

    const { hook } = await write(second, hookCreated('hook_1', token));

    expect(hook).toMatchObject({ runId: second });
    await expect(world.hooks.getByToken(token)).resolves.toMatchObject({ runId: second });
  });

  it('goes to the next hook of the same run, made once the last was disposed of', async () => {
    const runId = await startedRun();
    const token = unique('order');
    await write(runId, hookCreated('hook_1', token));
    await write(runId, { eventType: 'hook_disposed', correlationId: 'hook_1' });
    await write(runId, hookCreated('hook_2', token));

    await expect(world.hooks.getByToken(token)).resolves.toMatchObject({ hookId: 'hook_2' });
  });

  it('goes back as the run that held it ends, and leaves nothing behind', async () => {
    const runId = await startedRun();
    const token = unique('order');
    await write(runId, hookCreated('hook_1', token));
    await write(runId, { eventType: 'run_cancelled' });

    await eventually(async () => {
      await expect(tokenObject(token).owner()).resolves.toBeUndefined();
    });

    await expect(world.hooks.getByToken(token)).rejects.toMatchObject({
      name: 'HookNotFoundError',
    });
  });

  it('stays with its hook when two calls make it at once, and one is refused', async () => {
    const runId = await startedRun();
    const token = unique('order');
    const made = await Promise.allSettled([
      write(runId, hookCreated('hook_1', token)),
      write(runId, hookCreated('hook_1', token)),
    ]);

    expect(made.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    await expect(world.hooks.getByToken(token)).resolves.toMatchObject({ runId });
    await expect(eventTypesOf(runId)).resolves.toStrictEqual([
      'run_created',
      'run_started',
      'hook_created',
    ]);
  });

  it('is not taken for a hook that is not made after all', async () => {
    const runId = await startedRun();
    const token = unique('order');
    await write(runId, hookCreated('hook_1', token));
    await write(runId, { eventType: 'hook_disposed', correlationId: 'hook_1' });
    const other = unique('order');

    // A hook that is gone is not made again under its id, whichever token it asks for.
    await expect(write(runId, hookCreated('hook_1', other))).rejects.toMatchObject({
      name: 'EntityConflictError',
    });
    await expect(tokenObject(other).owner()).resolves.toBeUndefined();
  });

  it('is taken from a claim that no hook came of, once one would have come', async () => {
    stopClock();
    const lost = await startedRun();
    const runId = await startedRun();
    const token = unique('order');
    // What a run whose object died between the two leaves: its claim, and no hook.
    await tokenObject(token).claim({ runId: lost, hookId: 'hook_1' });
    const early = await write(runId, hookCreated('hook_1', token));

    expect(early.event).toMatchObject({ eventType: 'hook_conflict' });

    passTime(MINUTE_MS);
    const late = await write(runId, hookCreated('hook_2', token));

    expect(late.hook).toMatchObject({ hookId: 'hook_2', runId });
  });

  it('is not held twice, where the word that it was given is so late that another has it', async () => {
    stopClock();
    const late = await startedRun();
    const other = await startedRun();
    const token = unique('order');
    vi.spyOn(WorkflowHookToken.prototype, 'claim').mockImplementationOnce(async function claimLate(
      this: WorkflowHookToken,
      claimant,
    ) {
      const claimed = await this.claim(claimant);
      passTime(MINUTE_MS);
      await write(other, hookCreated('hook_1', token));
      return claimed;
    });
    const { event } = await write(late, hookCreated('hook_1', token));

    expect(event).toMatchObject({
      eventType: 'hook_conflict',
      eventData: { conflictingRunId: other },
    });
    await expect(world.hooks.getByToken(token)).resolves.toMatchObject({ runId: other });
  });
});

describe('what a hook receives', () => {
  it('goes in the log, in the order it came', async () => {
    const runId = await startedRun();
    await write(runId, hookCreated('hook_1', unique('order')));
    await write(runId, hookReceived('hook_1', '"one"'));
    await write(runId, hookReceived('hook_1', '"two"'));
    const { data } = await world.events.listByCorrelationId({ correlationId: 'hook_1', runId });

    expect(data.slice(1)).toMatchObject([
      { eventType: 'hook_received', eventData: { payload: bytes('"one"') } },
      { eventType: 'hook_received', eventData: { payload: bytes('"two"') } },
    ]);
  });

  it('is refused for a hook that is gone, or never was', async () => {
    const runId = await startedRun();
    await write(runId, hookCreated('hook_1', unique('order')));
    await write(runId, { eventType: 'hook_disposed', correlationId: 'hook_1' });

    await expect(write(runId, hookReceived('hook_1', '1'))).rejects.toMatchObject({
      name: 'HookNotFoundError',
    });
    await expect(write(runId, hookReceived('hook_2', '1'))).rejects.toMatchObject({
      name: 'HookNotFoundError',
    });
  });

  it('is written once under the id it is sent with, however often it is sent', async () => {
    const runId = await startedRun();
    await write(runId, hookCreated('hook_1', unique('order')));
    const resume = { resumeId: 'resume_1', resumePayloadDigest: 'sha256:1' };
    const first = await write(runId, hookReceived('hook_1', '1'), resume);
    const again = await write(runId, hookReceived('hook_1', '1'), resume);

    expect(first.event).toMatchObject({ resumeId: 'resume_1' });
    expect(again.event?.eventId).toBe(first.event?.eventId);

    // A repeat that comes after the hook was disposed of must not learn that it is gone.
    await write(runId, { eventType: 'hook_disposed', correlationId: 'hook_1' });
    const late = await write(runId, hookReceived('hook_1', '1'), resume);

    expect(late.event?.eventId).toBe(first.event?.eventId);
    await expect(eventTypesOf(runId)).resolves.toStrictEqual([
      'run_created',
      'run_started',
      'hook_created',
      'hook_received',
      'hook_disposed',
    ]);
  });

  it('is refused under an id that was sent with something else', async () => {
    const runId = await startedRun();
    await write(runId, hookCreated('hook_1', unique('order')));
    await write(runId, hookCreated('hook_2', unique('order')));
    const resume = { resumeId: 'resume_1', resumePayloadDigest: 'sha256:1' };
    await write(runId, hookReceived('hook_1', '1'), resume);

    await expect(
      write(runId, hookReceived('hook_1', '2'), { ...resume, resumePayloadDigest: 'sha256:2' }),
    ).rejects.toMatchObject({ name: 'EntityConflictError' });
    await expect(write(runId, hookReceived('hook_2', '1'), resume)).rejects.toMatchObject({
      name: 'EntityConflictError',
    });
  });
});

describe('the hooks of a run', () => {
  it('are listed a page at a time, those that are gone left out', async () => {
    const runId = await startedRun();
    await write(runId, hookCreated('hook_1', unique('order')));
    await write(runId, hookCreated('hook_2', unique('order')));
    await write(runId, hookCreated('hook_3', unique('order')));
    await write(runId, { eventType: 'hook_disposed', correlationId: 'hook_2' });
    const page = await world.hooks.list({ runId, pagination: { limit: 1, sortOrder: 'asc' } });

    expect(page.data.map((hook) => hook.hookId)).toStrictEqual(['hook_1']);
    expect(page.hasMore).toBe(true);

    const rest = await world.hooks.list({
      runId,
      pagination: { cursor: page.cursor ?? '', sortOrder: 'asc' },
    });

    expect(rest.data.map((hook) => hook.hookId)).toStrictEqual(['hook_3']);
    expect(rest.hasMore).toBe(false);
  });

  it('are asked for by their run alone', async () => {
    await expect(world.hooks.list({})).rejects.toMatchObject({ status: 400 });
    await expect(world.hooks.get('hook_1')).rejects.toMatchObject({ status: 400 });
  });

  it('are not kept past their hook where they ask to be, and say so', async () => {
    const runId = await startedRun();

    const kept = hookCreated('hook_1', unique('order'), {
      tokenRetentionUntil: '2027-01-01T00:00:00Z',
    });

    await expect(write(runId, kept)).rejects.toMatchObject({ code: 'RETENTION_UNSUPPORTED' });
  });

  it('give all of their tokens back, more than are given back at once', async () => {
    const runId = await startedRun();
    const tokens = Array.from({ length: 40 }, () => unique('order'));
    for (const [index, token] of tokens.entries()) {
      await write(runId, hookCreated(`hook_${String(index)}`, token));
    }
    await write(runId, { eventType: 'run_completed', eventData: { output: bytes('1') } });

    await eventually(async () => {
      const owners = await Promise.all(tokens.map((token) => tokenObject(token).owner()));

      expect(owners.filter((owner) => owner !== undefined)).toStrictEqual([]);
    });
  });
});
