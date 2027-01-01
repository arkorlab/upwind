import { MAX_ENTRY_SUFFIXES, type StartAttemptResponse } from '@stayingupwind/host/cache';
import { describe, expect, it } from 'vitest';

import { ScopePresence } from '../src/function/scope-presence.ts';

const miss = {
  reason: 'miss',
  replaces: null,
  entry: { kind: 'app-route', route: '/daily/[id]', pathname: '/daily/monday' },
} as const;
function grant(entryId: string, entrySuffixes?: string[]): StartAttemptResponse {
  return {
    kind: 'leased',
    entryId,
    attemptId: 'attempt',
    fencingToken: 1,
    leaseExpiresAt: Date.now() + 5000,
    dependencyRevision: 0,
    current: null,
    ...(entrySuffixes !== undefined && { entrySuffixes }),
  };
}

describe('recent scope entries on GET misses', () => {
  it('only asks for a first GET, and does not trust a partial or missing answer', () => {
    for (const answer of [grant('first'), grant('first', ['old'])]) {
      const presence = new ScopePresence();
      expect(presence.ask({ ...miss, reason: 'manual' })).toBeUndefined();
      expect(presence.ask({ ...miss, replaces: 'original' })).toBeUndefined();
      const requested = presence.ask(miss);
      expect(requested).toBeDefined();
      expect(presence.ask(miss)).toBeUndefined();
      presence.note(answer, requested);
      expect(presence.absent('unseen', 5000)).toBe(false);
    }
  });

  it('retains concurrent grants and treats collisions as possible hits', () => {
    const presence = new ScopePresence();
    const requested = presence.ask(miss);
    expect(presence.absent('unseen', 5000)).toBe(false);
    presence.note(grant('second'), undefined);
    presence.note(grant('first', ['rst', 'old']), requested);
    presence.note(grant('third'), undefined);
    for (const id of ['first', 'second', 'third', 'not-that-old', 'other-ond']) {
      expect(presence.absent(id, 5000)).toBe(false);
    }
    expect(presence.absent('unseen', 0)).toBe(false);
    expect(presence.absent('unseen', 5000)).toBe(true);
    expect(presence.absent('unseen', 5000)).toBe(false);
  });

  it('falls back to normal reads once the scope fills the budget', () => {
    const presence = new ScopePresence();
    const requested = presence.ask(miss);
    const suffixes = Array.from({ length: MAX_ENTRY_SUFFIXES }, (_, n) =>
      String(n).padStart(3, '0'),
    );
    presence.note(grant('first000', suffixes), requested);
    expect(presence.absent('unseen', 5000)).toBe(false);
  });
});
