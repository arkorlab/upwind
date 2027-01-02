import { MAX_ENTRY_SUFFIXES, type StartAttemptResponse } from '@stayingupwind/host/cache';
import { describe, expect, it, vi } from 'vitest';

import { entryFilter } from '../src/entry-filter.ts';
import { ScopePresence } from '../src/function/scope-presence.ts';

const miss = {
  reason: 'miss',
  replaces: null,
  entry: { kind: 'app-route', route: '/daily/[id]', pathname: '/daily/monday' },
} as const;
function grant(
  entryId: string,
  entrySuffixes?: string[],
): Extract<StartAttemptResponse, { kind: 'leased' }> {
  return {
    kind: 'leased',
    entryId,
    attemptId: 'attempt',
    fencingToken: 1,
    leaseExpiresAt: Date.now() + 5000,
    dependencyRevision: 0,
    current: null,
    ...(entrySuffixes !== undefined && { packedEntrySuffixes: entrySuffixes.join('') }),
  };
}

describe('recent scope entries on GET misses', () => {
  it('refreshes during the hold without extending it or forgetting concurrent grants', () => {
    const time = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const presence = new ScopePresence();
      presence.note(grant('first', ['rst']), presence.ask(miss));
      time.mockReturnValue(4200);
      const next = presence.ask(miss);
      expect(next).toBeDefined();
      expect(presence.absent('unseen', 5000)).toBe(true);
      presence.note(grant('another'), undefined);
      expect(presence.absent('another', 5000)).toBe(false);
      time.mockReturnValue(5000);
      expect(presence.absent('new', 5000)).toBe(false);
      presence.note(grant('second', ['ond', 'rst']), next);
      expect(presence.absent('unseen', 5000)).toBe(false);
      expect(presence.absent('another', 5000)).toBe(false);
      expect(presence.absent('new', 5000)).toBe(true);
      time.mockReturnValue(9200);
      expect(presence.absent('late', 5000)).toBe(false);
    } finally {
      time.mockRestore();
    }
  });

  it('remembers a late grant without letting its older list replace the new one', () => {
    const time = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const presence = new ScopePresence();
      const older = presence.ask(miss);
      time.mockReturnValue(31_000);
      presence.note(grant('second', ['ond', 'new']), presence.ask(miss));
      presence.note(grant('first', ['rst']), older);
      expect(presence.absent('first', 5000)).toBe(false);
      expect(presence.absent('new', 5000)).toBe(false);
      expect(presence.absent('other', 5000)).toBe(true);
    } finally {
      time.mockRestore();
    }
  });

  it('carries over a consumed suffix consulted again while renewing the list', () => {
    const time = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const presence = new ScopePresence();
      presence.note(grant('first', ['rst']), presence.ask(miss));
      expect(presence.absent('seen', 5000)).toBe(true);
      time.mockReturnValue(4100);
      const renewal = presence.ask(miss);
      expect(presence.absent('seen', 5000)).toBe(false);
      presence.note(grant('second', ['ond', 'rst']), renewal);
      expect(presence.absent('seen', 5000)).toBe(false);
      expect(presence.absent('other', 5000)).toBe(true);
    } finally {
      time.mockRestore();
    }
  });

  it('lets a slow survey finish even when another miss could ask again', () => {
    const time = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const presence = new ScopePresence();
      const first = presence.ask(miss);
      time.mockReturnValue(4100);
      expect(presence.ask(miss)).toBeUndefined();
      presence.note(grant('first', ['rst']), first);
      expect(presence.absent('unseen', 5000)).toBe(true);
      const next = presence.ask(miss);
      expect(next).toBeDefined();
      time.mockReturnValue(8200);
      expect(presence.ask(miss)).toBeUndefined();
      presence.note(grant('second', ['ond', 'rst']), next);
      expect(presence.absent('fresh', 5000)).toBe(true);
    } finally {
      time.mockRestore();
    }
  });

  it('allows another survey after a failed request without extending the old hold', () => {
    const time = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const presence = new ScopePresence();
      presence.note(grant('first', ['rst']), presence.ask(miss));
      time.mockReturnValue(4100);
      const pending = presence.ask(miss);
      expect(pending).toBeDefined();
      presence.note(undefined, pending);
      expect(presence.absent('unseen', 5000)).toBe(true);
      time.mockReturnValue(8200);
      expect(presence.absent('new', 5000)).toBe(false);
      expect(presence.ask(miss)).toBeDefined();
    } finally {
      time.mockRestore();
    }
  });

  it('only asks for a first GET, and does not trust a partial or missing answer', () => {
    for (const answer of [
      grant('first'),
      grant('first', ['old']),
      grant('first', ['for', 'sta']),
      grant('first', ['rst', 'x']),
    ]) {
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

  it('retains a larger scope on the same lease reply without increasing its byte budget', () => {
    const presence = new ScopePresence();
    const suffixes = Array.from({ length: 400 }, (_, n) => String(n).padStart(3, '0'));
    const answer = grant('first000', suffixes);
    const encoded = new TextEncoder().encode(JSON.stringify(answer));
    expect(encoded.byteLength).toBeLessThan(1536);
    presence.note(answer, presence.ask(miss));
    expect(presence.absent('last399', 5000)).toBe(false);
    expect(presence.absent('unseen', 5000)).toBe(true);
  });

  it('retains grants made while a complete filter is in flight, until its original deadline', () => {
    const time = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const presence = new ScopePresence();
      const requested = presence.ask(miss);
      const suffixes = Array.from({ length: 900 }, (_, i) => String(i).padStart(3, '0'));
      const packed = entryFilter(suffixes.join(''));
      expect(packed).toHaveLength(1536);
      presence.note(grant('other'), undefined);
      time.mockReturnValue(1000);
      presence.note({ ...grant('first000'), entryFilter: packed }, requested);
      expect(suffixes.some((id) => presence.absent(`existing-${id}`, 5000))).toBe(false);
      expect(presence.absent('other', 5000)).toBe(false);
      expect(presence.absent('fresh', 5000)).toBe(true);
      expect(presence.absent('fresh', 5000)).toBe(false);
      time.mockReturnValue(5000);
      expect(presence.absent('late', 5000)).toBe(false);
    } finally {
      time.mockRestore();
    }
  });

  it('rejects a partial, ambiguous or unconfirmed filter', () => {
    const filter = entryFilter('rst');
    for (const answer of [
      { ...grant('first'), entryFilter: filter.slice(1) },
      { ...grant('first'), entryFilter: '?'.repeat(filter.length) },
      { ...grant('first'), entryFilter: entryFilter('old') },
      { ...grant('first', ['rst']), entryFilter: filter },
    ]) {
      const presence = new ScopePresence();
      presence.note(answer, presence.ask(miss));
      expect(presence.absent('fresh', 5000)).toBe(false);
    }
  });

  it('stops trusting a filter when too many local requests have consumed absences', () => {
    const presence = new ScopePresence();
    presence.note({ ...grant('first'), entryFilter: entryFilter('rst') }, presence.ask(miss));
    for (let i = 0; i < MAX_ENTRY_SUFFIXES; i += 1)
      presence.absent(String(i).padStart(3, '0'), 5000);
    expect(presence.absent('fresh', 5000)).toBe(false);
  });

  it('rejects a raw index that reaches its sentinel', () => {
    const presence = new ScopePresence();
    const requested = presence.ask(miss);
    const suffixes = Array.from({ length: MAX_ENTRY_SUFFIXES }, (_, n) =>
      String(n).padStart(3, '0'),
    );
    presence.note(grant('first000', suffixes), requested);
    expect(presence.absent('unseen', 5000)).toBe(false);
  });
});
