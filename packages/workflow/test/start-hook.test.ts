import {
  START_HOOK_CANDIDATE_MAX_AGE_MS,
  startHookId as startHookIdOfSdk,
  ulidToDate,
} from '@workflow/world';
import { describe, expect, it } from 'vitest';

import { START_MAX_AGE_MS } from '../src/limits.ts';
import { idMadeAt, runOfStartHook, startHookId } from '../src/start-hook.ts';

/**
 * What the World works out of a run's id for the hook the run starts with (`src/start-hook.ts`), held
 * to what the SDK's own package does.
 */

const ULIDS = [
  '01ARZ3NDEKTSV4RRFFQ69G5FAV',
  '01KDFMW0G0ABCDEFGHJKMNPQRS',
  '7ZZZZZZZZZTVWXYZ0123456789',
];

describe('the id of a run', () => {
  it.each(ULIDS)('says which hook it starts with, and when it was made: %s', (ulid) => {
    const runId = `wrun_${ulid}`;

    expect(startHookId(runId)).toBe(startHookIdOfSdk(runId));
    expect(runOfStartHook(startHookId(runId))).toBe(runId);
    expect(idMadeAt(runId)).toBe(ulidToDate(ulid)?.getTime());
  });

  it('is too old to start with a hook where it says no moment', () => {
    expect(idMadeAt('wrun_1')).toBe(1);
    expect(idMadeAt('wrun_not-one-of-the-kind')).toBeNaN();
  });

  it('may start with one for as long as the SDK has it', () => {
    expect(START_MAX_AGE_MS).toBe(START_HOOK_CANDIDATE_MAX_AGE_MS);
  });
});
