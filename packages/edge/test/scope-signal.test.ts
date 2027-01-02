import {
  type DecodedGenerationPack,
  kvGenerationKey,
  MAX_TAG_LENGTH,
} from '@stayingupwind/core/cache';
import { parseScopeRevision, SCOPE_REVISION_HEADER } from '@stayingupwind/core/paas';
import {
  MAX_RECENT_INVALIDATIONS,
  type ScopeSignals,
  type TagDeltaEntry,
} from '@stayingupwind/host/cache';
import { env } from 'cloudflare:workers';
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  condemnationOf,
  takeInvalidation,
  takeWindowedInvalidation,
} from '../src/cache/condemned.ts';
import { decideGeneration } from '../src/cache/decision.ts';
import { lookAtScope, withScopeRevision } from '../src/cache/scope-signal.ts';
import type { EdgeHost, ScopeSignalSource } from '../src/edge-host.ts';
import type { EdgeRuntime } from '../src/edge-runtime.ts';
import { createEdgeMemory } from '../src/memory/caches.ts';
import { standaloneHost } from '../src/standalone/host.ts';

/**
 * Where a scope stands, as every isolate of the edge comes to know it (`cache/scope-signal.ts`): the
 * authority's answer taken in and kept as the data center's copy, which another isolate takes in
 * without asking; a copy gone — purged — asked again, and one nothing purges once it is a moment
 * old, behind the request, which waits for neither, by one isolate of the data center at a time.
 * What a window allows goes to the Function rather than being served, and the Functions are told
 * where the scope stands.
 *
 * Run inside workerd, since the Cache API is what is under test. Each test keeps its copies in a
 * cache of its own, and a runtime made afresh stands for another isolate of the data center.
 *
 * Time stands still but where a test moves it. A look waits 50 ms for the Cache API, and an isolate
 * keeps an answer that came within a second: on a busy machine both went by before the Cache API had
 * answered, and the isolate had learned nothing ("expected undefined to be 5").
 */

const SECOND = 1000;
const NOW = 1_790_000_000_000;
/**
 * How many scopes, each with every tag invalidated, fill what an isolate holds of invalidations (a
 * MiB, at 64 bytes a scope): one more forgets the oldest.
 */
const SCOPES_FILLING_MEMORY = 16_384;

function scopeOfItsOwn(): string {
  return `dpl_${crypto.randomUUID().replaceAll('-', '')}`;
}

function now(): number {
  return Date.now();
}

function runtimeOf(): EdgeRuntime {
  return {
    fetchImpl: (request) => fetch(request),
    now,
    memory: createEdgeMemory(now),
    dispatchApp: undefined,
    transformImage: undefined,
    blobWorker: undefined,
  };
}

function hostOf(signalCache: string, source: ScopeSignalSource | undefined): EdgeHost {
  return {
    names: {
      cacheKeyHost: 'cache.test.invalid',
      assetCache: 'assets',
      imageCache: 'images',
      imageKeyOrigin: 'https://images.test.invalid',
      recordCache: 'records',
      signalCache,
    },
    sharedDomain: 'invalid',
    ownDomains: [],
    credentials: { cookies: [], headers: [] },
    functionGone: () => false,
    observer: { metric: vi.fn(), recordServed: vi.fn(), imageTransformed: vi.fn() },
    ...(source !== undefined && { scopeSignals: source }),
  };
}

function tagged(value: string, revision: number, hardExpireAt: number | null): TagDeltaEntry {
  return {
    tagId: `tag-${value}`,
    kind: 'next-explicit',
    value,
    revision,
    staleAt: Date.now() - SECOND,
    hardExpireAt,
    meaning: hardExpireAt === null ? 'swr' : 'immediate',
  };
}

interface Authority {
  readonly source: ScopeSignalSource;
  readonly asked: () => number;
  /**
   * Settles once it has been asked so many times. `vi.waitFor` would move the time that stands still,
   * by 50 ms for each time it looks.
   */
  readonly askedTimes: (times: number) => Promise<void>;
}

/** The authority, answering `signals` for every question, each held until `gate` resolves. */
function authority(
  signals: () => ScopeSignals,
  gate: Promise<unknown> = Promise.resolve(),
): Authority {
  let asked = 0;
  const waiting: { readonly times: number; readonly resolve: () => void }[] = [];
  return {
    asked: () => asked,
    askedTimes: (times) => {
      return new Promise((resolve) => {
        if (asked >= times) resolve();
        else waiting.push({ times, resolve });
      });
    },
    source: {
      scopeSignals: async () => {
        asked += 1;
        for (const { times, resolve } of waiting) if (asked >= times) resolve();
        await gate;
        return signals();
      },
      cacheTagOf: (scopeId) => `test-signal-${scopeId}`,
    },
  };
}

/**
 * The purge of a scope's signal tag: what carries it goes — the data center's copy, and the claim
 * of the question that brought it.
 */
async function purge(cache: string, scopeId: string): Promise<void> {
  const copies = await caches.open(cache);
  const key = `https://cache.test.invalid/scope-signals/${scopeId}`;
  await Promise.all([copies.delete(key), copies.delete(`${key}/claim`)]);
}

/** A look at the scope, and whatever it left behind once that has settled. */
async function look(
  runtime: EdgeRuntime,
  host: EdgeHost,
  scopeId: string,
  behind: Promise<unknown>[] = [],
): Promise<void> {
  const waitUntil = (work: Promise<unknown>): void => {
    behind.push(work);
  };
  await lookAtScope({ runtime, host, waitUntil }, scopeId);
}

/** A record of the scope carrying `tag`, written at `revision`, as far as a judgement reads it. */
function recordOf(scopeId: string, tag: string, revision: number): DecodedGenerationPack {
  return {
    header: {
      scopeId,
      entryId: `entry-${tag}`,
      revision,
      status: 200,
      tags: [{ kind: 'next-explicit', value: tag }],
      policy: {
        revalidateAfter: { kind: 'never' },
        expireAfter: { kind: 'never' },
        clientStale: { kind: 'unknown' },
        source: 'build-output',
      },
      cacheTimestamp: Date.now() - 10 * SECOND,
    },
  } as unknown as DecodedGenerationPack;
}

/** Where a scope stands that nothing was invalidated in. */
const UNMOVED: ScopeSignals = {
  revision: 1,
  invalidatedAt: null,
  tags: [],
  truncated: false,
  announced: true,
};

/** A record as a read of it loads. */
function loaded(pack: DecodedGenerationPack) {
  return { kind: 'generation', pack, source: 'kv', readBytes: 1, lookupMs: 0 } as const;
}

function holdTime(): void {
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
}

function restore(): void {
  vi.useRealTimers();
  vi.restoreAllMocks();
}

describe('where a scope stands, as the edge comes to know it', () => {
  beforeEach(holdTime);

  afterEach(restore);

  it.each([false, true])(
    'reads an empty scope from headers and keeps its refresh schedule (announced=%s)',
    async (announced) => {
      const scopeId = scopeOfItsOwn();
      const cache = `signals-${crypto.randomUUID()}`;
      const empty = { ...UNMOVED, revision: 0, announced };
      const answered = authority(() => empty);
      const host = hostOf(cache, answered.source);
      const behind: Promise<unknown>[] = [];
      await look(runtimeOf(), host, scopeId, behind);
      await Promise.all(behind);

      const copies = await caches.open(cache);
      const key = `https://cache.test.invalid/scope-signals/${scopeId}`;
      const saved = await copies.match(key);
      assert(saved !== undefined, 'the first isolate must keep its answer');
      await expect(saved.json()).resolves.toStrictEqual(empty);

      await vi.advanceTimersByTimeAsync(2 * SECOND);
      const copy = await copies.match(key);
      assert(copy !== undefined && copy.body !== null, 'older isolates still need the JSON');
      const read = vi.spyOn(copy.body, 'getReader');
      vi.spyOn(caches, 'open').mockResolvedValueOnce(copies);
      vi.spyOn(copies, 'match').mockResolvedValueOnce(copy);
      const other = runtimeOf();
      await look(other, host, scopeId, behind);
      await Promise.all(behind);
      expect(read).not.toHaveBeenCalled();
      expect(other.memory.scopes.get(scopeId)).toStrictEqual({
        revision: 0,
        invalidatedAt: null,
        checkedAt: NOW + 2 * SECOND,
      });
      expect(answered.asked()).toBe(announced ? 1 : 2);
    },
  );

  it('reads the invalidations from a later revision even with a leftover empty marker', async () => {
    const scopeId = scopeOfItsOwn();
    const cache = `signals-${crypto.randomUUID()}`;
    const copies = await caches.open(cache);
    const signals = { ...UNMOVED, revision: 7, invalidatedAt: NOW, tags: [tagged('news', 7, NOW)] };
    await copies.put(
      `https://cache.test.invalid/scope-signals/${scopeId}`,
      Response.json(signals, {
        headers: {
          'cache-control': 'max-age=3600',
          'x-arkor-kept-at': String(NOW),
          'x-arkor-revision': '7',
          'x-upwind-empty-signals': 'announced',
        },
      }),
    );
    const runtime = runtimeOf();
    const answered = authority(() => UNMOVED);
    await look(runtime, hostOf(cache, answered.source), scopeId);
    expect(answered.asked()).toBe(0);
    expect(runtime.memory.invalidations.of(scopeId)?.tags.get('news')).toBe(7);
  });

  it.each([0, 1])(
    'refreshes a busy scope at revision %i once when the hold ends',
    async (revision) => {
      const scopeId = scopeOfItsOwn();
      const cache = `signals-${crypto.randomUUID()}`;
      const answered = authority(() => {
        return {
          revision: 2,
          invalidatedAt: Date.now(),
          tags: [],
          truncated: false,
          announced: true,
        };
      });
      const runtime = runtimeOf();
      const host = hostOf(cache, answered.source);
      const behind: Promise<void>[] = [];
      const request = {
        runtime,
        host,
        waitUntil: (work: Promise<void>) => {
          behind.push(work);
        },
      };
      runtime.memory.scopes.set(scopeId, {
        revision,
        invalidatedAt: revision === 0 ? null : NOW,
        checkedAt: NOW,
      });
      const ready = await caches.open(cache);
      const gate = Promise.withResolvers<Cache>();
      const opened = vi.spyOn(caches, 'open').mockReturnValueOnce(gate.promise);
      await vi.advanceTimersByTimeAsync(100);
      const scheduled = lookAtScope(request, scopeId, 'passthrough');
      await lookAtScope(request, scopeId, 'passthrough');
      await vi.advanceTimersByTimeAsync(149);
      expect(opened).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      // The first request after the hold and the timer both need this same copy.
      const expired = lookAtScope(request, scopeId);
      const reads = opened.mock.calls.length;
      gate.resolve(ready);
      await Promise.all([scheduled, expired]);
      expect(reads).toBe(1);
      await Promise.all(behind);
      expect(answered.asked()).toBe(1);
      expect(runtime.memory.scopes.get(scopeId)?.revision).toBe(2);
      await lookAtScope(request, scopeId);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('checks an expired scope even if a scheduled refresh has not run', async () => {
    const scopeId = scopeOfItsOwn();
    const runtime = runtimeOf();
    const answered = authority(() => {
      return {
        revision: 2,
        invalidatedAt: Date.now(),
        tags: [],
        truncated: false,
        announced: true,
      };
    });
    const host = hostOf(`signals-${crypto.randomUUID()}`, answered.source);
    const behind: Promise<void>[] = [];
    const request = {
      runtime,
      host,
      waitUntil: (work: Promise<void>) => {
        behind.push(work);
      },
    };
    runtime.memory.scopes.set(scopeId, { revision: 0, invalidatedAt: null, checkedAt: NOW });
    const scheduled = lookAtScope(request, scopeId, 'passthrough');
    vi.setSystemTime(NOW + 250);
    await lookAtScope(request, scopeId);
    await Promise.all(behind);
    expect(runtime.memory.scopes.get(scopeId)?.revision).toBe(2);
    const opened = vi.spyOn(caches, 'open');
    await vi.advanceTimersByTimeAsync(250);
    await scheduled;
    expect(opened).not.toHaveBeenCalled();
  });

  it('is asked of the authority, taken in, and kept for the data center’s other isolates', async () => {
    const scopeId = scopeOfItsOwn();
    const cache = `signals-${crypto.randomUUID()}`;
    const answered = authority(() => {
      return {
        revision: 5,
        invalidatedAt: Date.now(),
        tags: [tagged('posts', 5, Date.now() - SECOND)],
        truncated: false,
        announced: true,
      };
    });
    const first = runtimeOf();
    const other = runtimeOf();
    const behind: Promise<unknown>[] = [];

    await look(first, hostOf(cache, answered.source), scopeId, behind);
    await Promise.all(behind);
    await look(other, hostOf(cache, answered.source), scopeId);

    expect(answered.asked()).toBe(1);

    for (const isolate of [first, other]) {
      expect(isolate.memory.invalidations.of(scopeId)?.tags.get('posts')).toBe(5);
      expect(isolate.memory.scopes.get(scopeId)?.revision).toBe(5);
    }
  });

  it.each([
    { name: 'interior newlines', scopeId: 'scope\r\nwith-lines' },
    { name: 'delimiters', scopeId: 'scope, with delimiters' },
    { name: 'well-formed Unicode', scopeId: '日本' },
    { name: 'lone high surrogate', scopeId: '\u{D800}' },
    { name: 'lone low surrogate', scopeId: '\u{DC00}' },
  ])('shares a standalone signal copy for $name', async ({ scopeId }) => {
    const answered = authority(() => ({ ...UNMOVED, revision: 5 }));
    const site = { ...env, CACHE_SIGNALS: answered.source };
    const host = standaloneHost(site);
    const isolated = {
      ...host,
      names: { ...host.names, signalCache: `signals-${crypto.randomUUID()}` },
    };
    const behind: Promise<unknown>[] = [];
    const first = runtimeOf();
    const other = runtimeOf();

    await look(first, isolated, scopeId, behind);
    await Promise.all(behind);
    await look(other, isolated, scopeId);

    expect(answered.asked()).toBe(1);
    expect(first.memory.scopes.get(scopeId)?.revision).toBe(5);
    expect(other.memory.scopes.get(scopeId)?.revision).toBe(5);
  });

  it.each([
    { name: 'dot and claim', askingScope: '.', keptScope: 'claim' },
    { name: 'dot and prefixed dot', askingScope: '.', keptScope: '1:.' },
    { name: 'parent dot and prefixed dot', askingScope: '..', keptScope: '2:..' },
    { name: 'dot and encoded dot', askingScope: '.', keptScope: '%2E' },
    { name: 'parent dot and encoded dot', askingScope: '..', keptScope: '%2E%2E' },
    { name: 'slash and encoded slash', askingScope: 'a/b', keptScope: 'a%2Fb' },
    { name: 'Unicode and encoded Unicode', askingScope: '日本', keptScope: '%E6%97%A5%E6%9C%AC' },
    { name: 'ordinary and claim suffix', askingScope: 'ordinary', keptScope: 'ordinary/claim' },
    { name: 'high and low surrogate', askingScope: '\u{D800}', keptScope: '\u{DC00}' },
    { name: 'surrogate and escaped text', askingScope: '\u{D800}', keptScope: String.raw`\ud800` },
    { name: 'surrogate and tilde text', askingScope: '\u{D800}', keptScope: String.raw`~\ud800` },
  ])('keeps separate claim and copy keys for $name', async ({ askingScope, keptScope }) => {
    const cache = `signals-${crypto.randomUUID()}`;
    const kept = authority(() => ({ ...UNMOVED, revision: 9 }));
    const keptHost = hostOf(cache, kept.source);
    const seeded: Promise<unknown>[] = [];
    await look(runtimeOf(), keptHost, keptScope, seeded);
    await Promise.all(seeded);

    const gate = Promise.withResolvers<true>();
    const asking = authority(() => ({ ...UNMOVED, revision: 5 }), gate.promise);
    const askingHost = hostOf(cache, asking.source);
    const pending: Promise<unknown>[] = [];
    try {
      await look(runtimeOf(), askingHost, askingScope, pending);
      await asking.askedTimes(1);

      expect(asking.asked()).toBe(1);

      const cold = runtimeOf();
      const behind: Promise<unknown>[] = [];
      await look(cold, keptHost, keptScope, behind);
      await Promise.all(behind);

      expect(cold.memory.scopes.get(keptScope)?.revision).toBe(9);
      expect(kept.asked()).toBe(1);
    } finally {
      gate.resolve(true);
      await Promise.all(pending);
    }

    const next = runtimeOf();
    await look(next, askingHost, askingScope);

    expect(next.memory.scopes.get(askingScope)?.revision).toBe(5);
    expect(asking.asked()).toBe(1);
  });

  it('retains an ordinary scope copy written with its existing key', async () => {
    const scopeId = 'ordinary:scope/%2E';
    const cache = `signals-${crypto.randomUUID()}`;
    const copies = await caches.open(cache);
    const keptAt = String(Date.now());
    await copies.put(
      `https://cache.test.invalid/scope-signals/${encodeURIComponent(scopeId)}`,
      Response.json(
        { ...UNMOVED, revision: 9 },
        {
          headers: {
            'cache-control': 'max-age=3600',
            'x-arkor-kept-at': keptAt,
          },
        },
      ),
    );
    const answered = authority(() => ({ ...UNMOVED, revision: 5 }));
    const cold = runtimeOf();

    await look(cold, hostOf(cache, answered.source), scopeId);

    expect(cold.memory.scopes.get(scopeId)?.revision).toBe(9);
    expect(answered.asked()).toBe(0);
  });

  it('is asked again where the copy the data center had is gone', async () => {
    const scopeId = scopeOfItsOwn();
    const cache = `signals-${crypto.randomUUID()}`;
    let revision = 5;
    const answered = authority(() => {
      return {
        revision,
        invalidatedAt: Date.now(),
        tags: [tagged('posts', revision, Date.now() - SECOND)],
        truncated: false,
        announced: true,
      };
    });
    const behind: Promise<unknown>[] = [];
    await look(runtimeOf(), hostOf(cache, answered.source), scopeId, behind);
    await Promise.all(behind);

    revision = 9;
    await purge(cache, scopeId);
    const next = runtimeOf();
    const asked: Promise<unknown>[] = [];
    await look(next, hostOf(cache, answered.source), scopeId, asked);
    await Promise.all(asked);

    expect(answered.asked()).toBe(2);
    expect(next.memory.invalidations.of(scopeId)?.tags.get('posts')).toBe(9);
  });

  /**
   * As many invalidations as the authority tells of, of tags as long as a tag may be in the
   * characters JSON writes longest: well past 64 KiB as the data center keeps it, and taken in from
   * that copy by an isolate that does not ask, as any other answer is.
   */
  it('is taken in from the copy however long an answer of the authority’s is', async () => {
    const scopeId = scopeOfItsOwn();
    const cache = `signals-${crypto.randomUUID()}`;
    const tags = Array.from({ length: MAX_RECENT_INVALIDATIONS }, (_, index) => {
      const name = String(index).padStart(3, '0');
      const value = `${name}${'\0'.repeat(MAX_TAG_LENGTH - name.length)}`;
      return { ...tagged(value, index + 1, Date.now() - SECOND), tagId: `tag_${name}` };
    });
    const signals: ScopeSignals = {
      revision: MAX_RECENT_INVALIDATIONS,
      invalidatedAt: Date.now(),
      tags,
      truncated: false,
      announced: true,
    };
    const answered = authority(() => signals);
    const behind: Promise<unknown>[] = [];
    await look(runtimeOf(), hostOf(cache, answered.source), scopeId, behind);
    await Promise.all(behind);
    const other = runtimeOf();
    await look(other, hostOf(cache, answered.source), scopeId);

    expect(new TextEncoder().encode(JSON.stringify(signals)).byteLength).toBeGreaterThan(65_536);
    expect(other.memory.scopes.get(scopeId)?.revision).toBe(MAX_RECENT_INVALIDATIONS);
    expect(answered.asked()).toBe(1);
  });

  /** A copy that cannot be read is none, as one that is gone is. */
  it('is asked where the copy the data center has cannot be read', async () => {
    const scopeId = scopeOfItsOwn();
    const cache = `signals-${crypto.randomUUID()}`;
    const copies = await caches.open(cache);
    const keptAt = String(Date.now());
    const unreadable = new Response('not the signals', {
      headers: { 'cache-control': 'max-age=3600', 'x-arkor-kept-at': keptAt },
    });
    await copies.put(`https://cache.test.invalid/scope-signals/${scopeId}`, unreadable);
    const answered = authority(() => ({ ...UNMOVED, revision: 5 }));
    const runtime = runtimeOf();
    const behind: Promise<unknown>[] = [];

    await look(runtime, hostOf(cache, answered.source), scopeId, behind);
    await Promise.all(behind);

    expect(answered.asked()).toBe(1);
    expect(runtime.memory.scopes.get(scopeId)?.revision).toBe(5);
  });

  /**
   * A purge takes the claim of the question with the copy (`claimQuestion`): an isolate that left
   * the question to another's claim asks itself once the copy is gone, rather than once the claim
   * it saw would have lapsed.
   */
  it('is asked at once once a purge took the claim it left the question to', async () => {
    const scopeId = scopeOfItsOwn();
    const cache = `signals-${crypto.randomUUID()}`;
    const never = Promise.withResolvers<true>();
    const answered = authority(() => ({ ...UNMOVED, revision: 5 }), never.promise);
    const host = hostOf(cache, answered.source);
    const firstBehind: Promise<unknown>[] = [];
    await look(runtimeOf(), host, scopeId, firstBehind);
    await answered.askedTimes(1);
    const other = runtimeOf();
    const leftBehind: Promise<unknown>[] = [];
    await look(other, host, scopeId, leftBehind);
    await Promise.all(leftBehind);

    await purge(cache, scopeId);
    const askedBehind: Promise<unknown>[] = [];
    await look(other, host, scopeId, askedBehind);

    await answered.askedTimes(2);

    expect(answered.asked()).toBe(2);

    never.resolve(true);
    await Promise.all(firstBehind);
    await Promise.all(askedBehind);
  });

  it('is not waited for by the request that asks', async () => {
    const scopeId = scopeOfItsOwn();
    const gate = Promise.withResolvers<true>();
    const answered = authority(() => {
      return {
        revision: 5,
        invalidatedAt: Date.now(),
        tags: [],
        truncated: false,
        announced: true,
      };
    }, gate.promise);
    const runtime = runtimeOf();
    const behind: Promise<unknown>[] = [];

    await look(runtime, hostOf(`signals-${crypto.randomUUID()}`, answered.source), scopeId, behind);
    const before = runtime.memory.scopes.get(scopeId);
    gate.resolve(true);
    await Promise.all(behind);

    expect(before).toBeUndefined();
    expect(runtime.memory.scopes.get(scopeId)?.revision).toBe(5);
  });

  it('is asked again behind the request once a copy nothing purges is a moment old', async () => {
    const scopeId = scopeOfItsOwn();
    const cache = `signals-${crypto.randomUUID()}`;
    const answered = authority(() => {
      return {
        revision: 5,
        invalidatedAt: Date.now(),
        tags: [],
        truncated: false,
        announced: false,
      };
    });
    const behind: Promise<unknown>[] = [];
    await look(runtimeOf(), hostOf(cache, answered.source), scopeId, behind);
    await Promise.all(behind);

    vi.setSystemTime(NOW + 2 * SECOND);
    const later: Promise<unknown>[] = [];
    await look(runtimeOf(), hostOf(cache, answered.source), scopeId, later);
    await Promise.all(later);

    expect(answered.asked()).toBe(2);
  });

  /**
   * A purge that did not get through, or a host that has stopped purging, whose copies still say it
   * does, is made up for within the minute rather than the copy's hour.
   */
  it('is asked again behind the request once a copy the host purges is a minute old', async () => {
    const scopeId = scopeOfItsOwn();
    const cache = `signals-${crypto.randomUUID()}`;
    const answered = authority(() => UNMOVED);
    const behind: Promise<unknown>[] = [];
    await look(runtimeOf(), hostOf(cache, answered.source), scopeId, behind);
    await Promise.all(behind);

    vi.setSystemTime(NOW + 59 * SECOND);
    const early: Promise<unknown>[] = [];
    await look(runtimeOf(), hostOf(cache, answered.source), scopeId, early);
    await Promise.all(early);
    const beforeTheMinute = answered.asked();
    vi.setSystemTime(NOW + 60 * SECOND);
    const late: Promise<unknown>[] = [];
    await look(runtimeOf(), hostOf(cache, answered.source), scopeId, late);
    await Promise.all(late);

    expect(beforeTheMinute).toBe(1);
    expect(answered.asked()).toBe(2);
  });

  it('is not waited for past a moment where the Cache API does not answer', async () => {
    const stalled = {
      match: () => {
        return new Promise<never>(() => {
          // The lookup never answers.
        });
      },
      put: () => Promise.resolve(),
    };
    vi.spyOn(caches, 'open').mockResolvedValue(stalled as unknown as Cache);
    // The question never answers either: nothing it would keep outlives the test.
    const never = new Promise<never>(() => {
      // The authority never answers.
    });
    const answered = authority(() => UNMOVED, never);
    const host = hostOf(`signals-${crypto.randomUUID()}`, answered.source);
    const timedOut = Symbol('timed out');

    const looked = Promise.race([
      look(runtimeOf(), host, scopeOfItsOwn()),
      new Promise<typeof timedOut>((resolve) => {
        setTimeout(() => {
          resolve(timedOut);
        }, SECOND);
      }),
    ]);
    await vi.advanceTimersByTimeAsync(SECOND);

    await expect(looked).resolves.toBeUndefined();
  });

  it('takes away again a copy whose write ended too late for the second purge to reach it', async () => {
    const deleted: string[] = [];
    const slow = {
      match: () => Promise.resolve(undefined),
      put: async () => {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 1600);
        });
      },
      delete: (key: string) => {
        deleted.push(key);
        return Promise.resolve(true);
      },
    };
    vi.spyOn(caches, 'open').mockResolvedValue(slow);
    const scopeId = scopeOfItsOwn();
    const answered = authority(() => UNMOVED);
    const host = hostOf(`signals-${crypto.randomUUID()}`, answered.source);
    const behind: Promise<unknown>[] = [];

    await look(runtimeOf(), host, scopeId, behind);
    await vi.advanceTimersByTimeAsync(2 * SECOND);
    await Promise.all(behind);

    expect(deleted).toStrictEqual([`https://cache.test.invalid/scope-signals/${scopeId}`]);
  });

  it('is not written once the question’s claim lapsed while the copy there was looked at', async () => {
    const puts: string[] = [];
    // Whatever the key holds says nothing of the scope, and takes past the claim to come back.
    const slowLook = {
      match: async () => {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 1100);
        });
        return new Response('says nothing');
      },
      put: (key: string) => {
        puts.push(key);
        return Promise.resolve();
      },
      delete: () => Promise.resolve(true),
    };
    vi.spyOn(caches, 'open').mockResolvedValue(slowLook);
    const scopeId = scopeOfItsOwn();
    const answered = authority(() => UNMOVED);
    const host = hostOf(`signals-${crypto.randomUUID()}`, answered.source);
    const behind: Promise<unknown>[] = [];

    const looking = look(runtimeOf(), host, scopeId, behind);
    await vi.advanceTimersByTimeAsync(2 * SECOND);
    await looking;
    await Promise.all(behind);

    expect(answered.asked()).toBe(1);
    expect(puts).not.toContain(`https://cache.test.invalid/scope-signals/${scopeId}`);
  });

  it('is not taken back by an answer that comes back after a later one was kept', async () => {
    const scopeId = scopeOfItsOwn();
    const cache = `signals-${crypto.randomUUID()}`;
    const late = Promise.withResolvers<true>();
    const slow = authority(() => ({ ...UNMOVED, revision: 5 }), late.promise);
    const fast = authority(() => ({ ...UNMOVED, revision: 9 }));
    const lateBehind: Promise<unknown>[] = [];
    const fastBehind: Promise<unknown>[] = [];

    // One isolate's question is out past its claim; another's is answered, and kept, meanwhile.
    await look(runtimeOf(), hostOf(cache, slow.source), scopeId, lateBehind);
    await slow.askedTimes(1);
    vi.setSystemTime(NOW + 2 * SECOND);
    await look(runtimeOf(), hostOf(cache, fast.source), scopeId, fastBehind);
    await Promise.all(fastBehind);
    late.resolve(true);
    await Promise.all(lateBehind);
    const another = runtimeOf();
    await look(another, hostOf(cache, fast.source), scopeId);

    expect(another.memory.scopes.get(scopeId)?.revision).toBe(9);
  });

  it('is asked by one isolate of a data center at a time, the others leaving the question to it', async () => {
    const scopeId = scopeOfItsOwn();
    const cache = `signals-${crypto.randomUUID()}`;
    const gate = Promise.withResolvers<true>();
    const answered = authority(() => ({ ...UNMOVED, revision: 5 }), gate.promise);
    const firstBehind: Promise<unknown>[] = [];
    await look(runtimeOf(), hostOf(cache, answered.source), scopeId, firstBehind);
    await answered.askedTimes(1);

    // The question is out: the data center's other isolates find no copy, and the claim.
    const othersBehind: Promise<unknown>[] = [];
    for (const other of [runtimeOf(), runtimeOf()]) {
      await look(other, hostOf(cache, answered.source), scopeId, othersBehind);
    }
    gate.resolve(true);
    await Promise.all(firstBehind);
    await Promise.all(othersBehind);
    const later = runtimeOf();
    await look(later, hostOf(cache, answered.source), scopeId);

    expect(answered.asked()).toBe(1);
    expect(later.memory.scopes.get(scopeId)?.revision).toBe(5);
  });

  it('shares a question across request runtimes that serve the same isolate memory', async () => {
    // The Cache API has no compare-and-set: every concurrent claim may find nothing. The
    // isolate's own single flight must hold even where the data center's claim cannot help.
    const copies = {
      match: () => Promise.resolve(),
      put: () => Promise.resolve(),
    };
    vi.spyOn(caches, 'open').mockResolvedValue(copies as unknown as Cache);
    const scopeId = scopeOfItsOwn();
    const gate = Promise.withResolvers<true>();
    const answered = authority(() => ({ ...UNMOVED, revision: 5 }), gate.promise);
    const host = hostOf(`signals-${crypto.randomUUID()}`, answered.source);
    const isolate = runtimeOf();
    const behind: Promise<unknown>[] = [];

    try {
      await Promise.all(
        Array.from({ length: 8 }, () => look({ ...isolate }, host, scopeId, behind)),
      );
      await answered.askedTimes(1);

      // Every request returned while the authority still had no answer, whose I/O remains
      // owned by the request that asked and is kept alive by that request's waitUntil.
      expect(answered.asked()).toBe(1);
      expect(isolate.memory.scopes.get(scopeId)).toBeUndefined();
      expect(behind).toHaveLength(1);
    } finally {
      gate.resolve(true);
      await Promise.all(behind);
    }

    expect(isolate.memory.scopes.get(scopeId)?.revision).toBe(5);
  });

  it('keeps questions for different scopes or authorities separate in shared memory', async () => {
    const copies = {
      match: () => Promise.resolve(),
      put: () => Promise.resolve(),
    };
    vi.spyOn(caches, 'open').mockResolvedValue(copies as unknown as Cache);
    const scopeId = scopeOfItsOwn();
    const gate = Promise.withResolvers<true>();
    const first = authority(() => UNMOVED, gate.promise);
    const other = authority(() => UNMOVED, gate.promise);
    const isolate = runtimeOf();
    const cache = `signals-${crypto.randomUUID()}`;
    const behind: Promise<unknown>[] = [];

    try {
      await Promise.all([
        look({ ...isolate }, hostOf(cache, first.source), scopeId, behind),
        look({ ...isolate }, hostOf(cache, first.source), scopeOfItsOwn(), behind),
        look({ ...isolate }, hostOf(cache, other.source), scopeId, behind),
      ]);
      await Promise.all([first.askedTimes(2), other.askedTimes(1)]);
    } finally {
      gate.resolve(true);
      await Promise.all(behind);
    }

    expect(first.asked()).toBe(2);
    expect(other.asked()).toBe(1);
  });

  it('retries a failed question from the next request runtime sharing its memory', async () => {
    const scopeId = scopeOfItsOwn();
    const cache = `signals-${crypto.randomUUID()}`;
    const read = vi
      .fn<ScopeSignalSource['scopeSignals']>()
      .mockRejectedValueOnce(new Error('authority unavailable'))
      .mockResolvedValue({ ...UNMOVED, revision: 5 });
    const source: ScopeSignalSource = {
      scopeSignals: read,
      cacheTagOf: (id) => `test-signal-${id}`,
    };
    const host = hostOf(cache, source);
    const isolate = runtimeOf();
    const failed: Promise<unknown>[] = [];

    await look({ ...isolate }, host, scopeId, failed);
    await Promise.all(failed);
    await purge(cache, scopeId);
    const retried: Promise<unknown>[] = [];
    await look({ ...isolate }, host, scopeId, retried);
    await Promise.all(retried);

    expect(read).toHaveBeenCalledTimes(2);
    expect(isolate.memory.scopes.get(scopeId)?.revision).toBe(5);
  });

  it('is asked again once a question claimed has gone unanswered past its claim', async () => {
    const scopeId = scopeOfItsOwn();
    const cache = `signals-${crypto.randomUUID()}`;
    const never = Promise.withResolvers<true>();
    const answered = authority(() => UNMOVED, never.promise);
    await look(runtimeOf(), hostOf(cache, answered.source), scopeId);
    await answered.askedTimes(1);

    vi.setSystemTime(NOW + 2 * SECOND);
    await look(runtimeOf(), hostOf(cache, answered.source), scopeId);
    await answered.askedTimes(2);

    expect(answered.asked()).toBe(2);
  });

  it('is asked of nobody where the host keeps no signals', async () => {
    const runtime = runtimeOf();

    await look(runtime, hostOf(`signals-${crypto.randomUUID()}`, undefined), scopeOfItsOwn());

    expect(runtime.memory.scopes.size).toBe(0);
  });
});

describe('what the authority says moved in a scope', () => {
  beforeEach(holdTime);

  afterEach(restore);

  it('condemns a record an invalidation reached at once, and leaves one with a window to the Function', async () => {
    const scopeId = scopeOfItsOwn();
    const answered = authority(() => {
      return {
        revision: 7,
        invalidatedAt: Date.now(),
        tags: [tagged('posts', 6, Date.now() - SECOND), tagged('feed', 7, null)],
        truncated: false,
        announced: true,
      };
    });
    const runtime = runtimeOf();
    const behind: Promise<unknown>[] = [];
    await look(runtime, hostOf(`signals-${crypto.randomUUID()}`, answered.source), scopeId, behind);
    await Promise.all(behind);
    const condemned = (pack: DecodedGenerationPack): ReturnType<typeof condemnationOf> =>
      condemnationOf(runtime.memory, pack);
    const windowed = recordOf(scopeId, 'feed', 5);
    const decision = decideGeneration(loaded(windowed), Date.now(), condemned);

    expect(condemned(recordOf(scopeId, 'posts', 5))).toBe('expired');
    expect(condemned(windowed)).toBe('stale');
    expect(condemned(recordOf(scopeId, 'feed', 7))).toBeUndefined();
    expect(decision).toMatchObject({ kind: 'passthrough', reason: 'invalidated' });
  });

  it('condemns a record from before an at-once invalidation of a tag a windowed one followed', async () => {
    const scopeId = scopeOfItsOwn();
    const answered = authority(() => {
      return {
        revision: 7,
        invalidatedAt: Date.now(),
        tags: [tagged('posts', 5, Date.now() - SECOND), tagged('posts', 7, null)],
        truncated: false,
        announced: true,
      };
    });
    const runtime = runtimeOf();
    const behind: Promise<unknown>[] = [];
    await look(runtime, hostOf(`signals-${crypto.randomUUID()}`, answered.source), scopeId, behind);
    await Promise.all(behind);
    const condemned = (pack: DecodedGenerationPack): ReturnType<typeof condemnationOf> =>
      condemnationOf(runtime.memory, pack);

    expect(condemned(recordOf(scopeId, 'posts', 4))).toBe('expired');
    expect(condemned(recordOf(scopeId, 'posts', 6))).toBe('stale');
    expect(condemned(recordOf(scopeId, 'posts', 7))).toBeUndefined();
  });

  /** Memory keeps a window's revision, not its end, and nothing new comes to say it ended. */
  it('condemns at once, from its end, what a window it was told of before reached', async () => {
    const scopeId = scopeOfItsOwn();
    const cache = `signals-${crypto.randomUUID()}`;
    const ends = Date.now() + 10 * SECOND;
    const answered = authority(() => {
      return {
        revision: 7,
        invalidatedAt: Date.now(),
        tags: [tagged('feed', 7, ends)],
        truncated: false,
        announced: true,
      };
    });
    const runtime = runtimeOf();
    const behind: Promise<unknown>[] = [];
    await look(runtime, hostOf(cache, answered.source), scopeId, behind);
    await Promise.all(behind);
    const during = condemnationOf(runtime.memory, recordOf(scopeId, 'feed', 5));

    vi.setSystemTime(ends + SECOND);
    await look(runtime, hostOf(cache, answered.source), scopeId);

    expect(during).toBe('stale');
    expect(condemnationOf(runtime.memory, recordOf(scopeId, 'feed', 5))).toBe('expired');
    expect(answered.asked()).toBe(1);
  });

  /**
   * An isolate short of room forgets the oldest scope's invalidations, a window's among them
   * (`InvalidationMemory`), and with them where the scope stands: the authority's next answer, the
   * same as the one it forgot, is taken in whole, and what the window reached is not served again.
   * Still short of room, the isolate folds what it took in into a floor, which condemns it at once.
   */
  it('condemns again what a window an isolate short of room forgot reached', async () => {
    const scopeId = scopeOfItsOwn();
    const cache = `signals-${crypto.randomUUID()}`;
    const answered = authority(() => {
      return {
        revision: 7,
        invalidatedAt: Date.now(),
        tags: [tagged('feed', 7, null)],
        truncated: false,
        announced: true,
      };
    });
    const runtime = runtimeOf();
    const behind: Promise<unknown>[] = [];
    await look(runtime, hostOf(cache, answered.source), scopeId, behind);
    await Promise.all(behind);
    for (let other = 0; other < SCOPES_FILLING_MEMORY; other += 1) {
      runtime.memory.invalidations.take(`dpl_other${String(other)}`, undefined, 1);
    }
    const forgotten = runtime.memory.invalidations.of(scopeId);

    vi.setSystemTime(NOW + SECOND);
    await look(runtime, hostOf(cache, answered.source), scopeId);

    expect(forgotten).toBeUndefined();
    expect(condemnationOf(runtime.memory, recordOf(scopeId, 'feed', 5))).toBe('expired');
    expect(condemnationOf(runtime.memory, recordOf(scopeId, 'feed', 7))).toBeUndefined();
  });

  it('lets go of a record held that a window reached, so it is read again rather than held', async () => {
    const scopeId = scopeOfItsOwn();
    const answered = authority(() => {
      return {
        revision: 7,
        invalidatedAt: Date.now(),
        tags: [tagged('feed', 7, null)],
        truncated: false,
        announced: true,
      };
    });
    const runtime = runtimeOf();
    const windowed = recordOf(scopeId, 'feed', 5);
    const untouched = recordOf(scopeId, 'posts', 5);
    for (const pack of [windowed, untouched]) {
      const key = kvGenerationKey(scopeId, pack.header.entryId);
      runtime.memory.generations.set(key, { pack, readAt: Date.now(), bytes: 1 }, 1);
    }
    const behind: Promise<unknown>[] = [];

    await look(runtime, hostOf(`signals-${crypto.randomUUID()}`, answered.source), scopeId, behind);
    await Promise.all(behind);

    expect(runtime.memory.generations.get(kvGenerationKey(scopeId, 'entry-feed'))).toBeUndefined();
    expect(runtime.memory.generations.get(kvGenerationKey(scopeId, 'entry-posts'))?.pack).toBe(
      untouched,
    );
  });

  it('tells the Functions where the scope stands, once the isolate knows', async () => {
    const scopeId = scopeOfItsOwn();
    const at = Date.now();
    const answered = authority(() => {
      return {
        revision: 7,
        invalidatedAt: at,
        tags: [],
        truncated: false,
        announced: true,
      };
    });
    const runtime = runtimeOf();
    const untold = withScopeRevision(runtime, scopeId, new Request('https://app.test/'));
    const behind: Promise<unknown>[] = [];
    await look(runtime, hostOf(`signals-${crypto.randomUUID()}`, answered.source), scopeId, behind);
    await Promise.all(behind);

    const upstream = new Request('https://app.test/');
    const told = withScopeRevision(runtime, scopeId, upstream);

    expect(told).toBe(upstream);
    expect(untold.headers.has(SCOPE_REVISION_HEADER)).toBe(false);
    expect(parseScopeRevision(told.headers.get(SCOPE_REVISION_HEADER))).toStrictEqual({
      revision: 7,
      invalidatedAt: at,
    });
  });

  it('takes the complete authority view at the same revision as an Action response', async () => {
    const scopeId = scopeOfItsOwn();
    const runtime = runtimeOf();
    takeInvalidation(runtime.memory, scopeId, { value: 'posts', bound: '7' });
    const receipt = runtime.memory.invalidations.responseRevisionOf(scopeId);

    expect(runtime.memory.scopes.get(scopeId)).toBeUndefined();

    const at = Date.now();
    const answered = authority(() => {
      return {
        revision: 7,
        invalidatedAt: at,
        tags: [tagged('products', 6, at), tagged('feed', 7, null)],
        truncated: false,
        announced: true,
      };
    });
    const behind: Promise<unknown>[] = [];

    await look(runtime, hostOf(`signals-${crypto.randomUUID()}`, answered.source), scopeId, behind);
    await Promise.all(behind);

    expect(runtime.memory.invalidations.of(scopeId)?.tags.get('products')).toBe(6);
    expect(runtime.memory.invalidations.of(scopeId)?.stale.get('feed')).toBe(7);
    expect(runtime.memory.invalidations.responseRevisionOf(scopeId)).toStrictEqual(receipt);
    expect(runtime.memory.scopes.get(scopeId)?.revision).toBe(7);
  });

  it('does not lower an Action response bound when an older authority answer arrives', async () => {
    const scopeId = scopeOfItsOwn();
    const runtime = runtimeOf();
    takeInvalidation(runtime.memory, scopeId, { value: 'posts', bound: '7' });
    const receipt = runtime.memory.invalidations.responseRevisionOf(scopeId);
    const answered = authority(() => {
      return {
        // The authority has not yet seen the Action's revision.
        revision: 0,
        invalidatedAt: null,
        tags: [],
        truncated: false,
        announced: true,
      };
    });
    const behind: Promise<unknown>[] = [];

    await look(runtime, hostOf(`signals-${crypto.randomUUID()}`, answered.source), scopeId, behind);
    await Promise.all(behind);
    const told = withScopeRevision(runtime, scopeId, new Request('https://app.test/'));

    expect(parseScopeRevision(told.headers.get(SCOPE_REVISION_HEADER))).toStrictEqual({
      revision: 7,
      invalidatedAt: receipt?.observedAt,
    });
    expect(runtime.memory.scopes.get(scopeId)?.revision).toBe(0);
  });

  it('tells of a later window beside an at-once response, which is told without the authority', () => {
    const scopeId = scopeOfItsOwn();
    const runtime = runtimeOf();
    takeInvalidation(runtime.memory, scopeId, { value: 'posts', bound: '5' });
    takeWindowedInvalidation(runtime.memory, scopeId, { value: 'feed', bound: '9' });
    const window = runtime.memory.invalidations.windowRevisionOf(scopeId);

    const told = withScopeRevision(runtime, scopeId, new Request('https://app.test/'));

    expect(parseScopeRevision(told.headers.get(SCOPE_REVISION_HEADER))).toStrictEqual({
      revision: 9,
      invalidatedAt: window?.observedAt,
    });
    expect(runtime.memory.scopes.get(scopeId)).toBeUndefined();
  });

  it('keeps a higher authority revision recent when a lower response confirms an invalidation', () => {
    const scopeId = scopeOfItsOwn();
    const runtime = runtimeOf();
    runtime.memory.scopes.set(scopeId, { revision: 9, invalidatedAt: null, checkedAt: Date.now() });
    takeInvalidation(runtime.memory, scopeId, { value: 'posts', bound: '7' });
    const receipt = runtime.memory.invalidations.responseRevisionOf(scopeId);

    const told = withScopeRevision(runtime, scopeId, new Request('https://app.test/'));

    expect(parseScopeRevision(told.headers.get(SCOPE_REVISION_HEADER))).toStrictEqual({
      revision: 9,
      invalidatedAt: receipt?.observedAt,
    });
    expect(runtime.memory.scopes.get(scopeId)?.invalidatedAt).toBeNull();
  });

  it('leaves an unhinted request alone once its response receipt is past the catch-up window', () => {
    let clock = 1_800_000_000_000;
    const scopeId = scopeOfItsOwn();
    const runtime = { ...runtimeOf(), memory: createEdgeMemory(() => clock) };
    takeInvalidation(runtime.memory, scopeId, { value: 'posts', bound: '7' });
    clock += 10 * 60_000 + 1;
    const request = new Request('https://app.test/');

    expect(withScopeRevision(runtime, scopeId, request)).toBe(request);
    expect(request.headers.has(SCOPE_REVISION_HEADER)).toBe(false);
  });
});

/** Have `runtime` hold `pack`, as a record a request of its read; the key it is held under. */
function hold(runtime: EdgeRuntime, pack: DecodedGenerationPack): string {
  const key = kvGenerationKey(pack.header.scopeId, pack.header.entryId);
  runtime.memory.generations.set(key, { pack, readAt: Date.now(), bytes: 1 }, 1);
  return key;
}

/**
 * A route handler's `revalidateTag(tag, 'max')` answers through one isolate of the edge, which held
 * the page as the fresh record it read. Until the authority's answer reached it — a copy nothing
 * purges is asked about again only once it is a couple of seconds old — it served that record on,
 * and no regeneration began. The answer says what it invalidated with a window, and the isolate
 * takes it in as it takes in what the authority says: the same bound, the same record let go of,
 * the same word to the Functions, a look sooner.
 */
describe('what a response says its request invalidated with a window', () => {
  beforeEach(holdTime);

  afterEach(restore);

  it('leaves a record from before it to the Function, as a window the authority tells of does', async () => {
    const scopeId = scopeOfItsOwn();
    const told = runtimeOf();
    const polled = runtimeOf();
    const answered = authority(() => {
      return {
        revision: 7,
        invalidatedAt: Date.now(),
        tags: [tagged('feed', 7, null)],
        truncated: false,
        announced: true,
      };
    });
    const behind: Promise<unknown>[] = [];
    await look(polled, hostOf(`signals-${crypto.randomUUID()}`, answered.source), scopeId, behind);
    await Promise.all(behind);

    takeWindowedInvalidation(told.memory, scopeId, { value: 'feed', bound: '7' });

    const condemned = (pack: DecodedGenerationPack): ReturnType<typeof condemnationOf> =>
      condemnationOf(told.memory, pack);
    const before = recordOf(scopeId, 'feed', 5);

    expect(told.memory.invalidations.of(scopeId)).toStrictEqual(
      polled.memory.invalidations.of(scopeId),
    );
    // Stale, and the Function's to serve so: never the expiry that is rendered in the foreground.
    expect(condemned(before)).toBe('stale');
    expect(decideGeneration(loaded(before), Date.now(), condemned)).toMatchObject({
      kind: 'passthrough',
      reason: 'invalidated',
    });
    // The authority's own rewrite of it, at the revision, and what was regenerated since.
    expect(condemned(recordOf(scopeId, 'feed', 7))).toBeUndefined();
    expect(condemned(recordOf(scopeId, 'posts', 5))).toBeUndefined();
  });

  it('lets go of the record held that it reached, at once, and of no other', () => {
    const scopeId = scopeOfItsOwn();
    const runtime = runtimeOf();
    const reached = hold(runtime, recordOf(scopeId, 'feed', 5));
    const untouched = hold(runtime, recordOf(scopeId, 'posts', 5));
    const elsewhere = hold(runtime, recordOf(scopeOfItsOwn(), 'feed', 5));

    takeWindowedInvalidation(runtime.memory, scopeId, { value: 'feed', bound: '7' });

    expect(runtime.memory.generations.get(reached)).toBeUndefined();
    expect(runtime.memory.generations.get(untouched)).toBeDefined();
    expect(runtime.memory.generations.get(elsewhere)).toBeDefined();
  });

  it('keeps a record written at its revision or after: the rewrite that says it is stale', () => {
    const scopeId = scopeOfItsOwn();
    const runtime = runtimeOf();
    const rewritten = hold(runtime, recordOf(scopeId, 'feed', 7));

    takeWindowedInvalidation(runtime.memory, scopeId, { value: 'feed', bound: '7' });

    expect(runtime.memory.generations.get(rewritten)).toBeDefined();
  });

  it.each([
    { said: 'every tag, more than its header carries', value: '*' },
    { said: 'tags that cannot be read', value: 'feed,%E0%A4%A' },
  ])('binds nothing where it says $said, and lets go of what it may have reached', ({ value }) => {
    const scopeId = scopeOfItsOwn();
    const runtime = runtimeOf();
    const before = hold(runtime, recordOf(scopeId, 'feed', 5));
    const other = hold(runtime, recordOf(scopeId, 'posts', 6));
    const after = hold(runtime, recordOf(scopeId, 'authors', 7));

    takeWindowedInvalidation(runtime.memory, scopeId, { value, bound: '7' });

    expect(runtime.memory.generations.get(before)).toBeUndefined();
    expect(runtime.memory.generations.get(other)).toBeUndefined();
    expect(runtime.memory.generations.get(after)).toBeDefined();
    // Nothing a record read next is judged by: no window on a tag, and no floor, which condemns.
    expect(runtime.memory.invalidations.of(scopeId)).toStrictEqual({
      tags: new Map(),
      every: undefined,
      stale: new Map(),
    });
    expect(condemnationOf(runtime.memory, recordOf(scopeId, 'feed', 5))).toBeUndefined();
  });

  it.each([
    { said: 'no revision', bound: null },
    { said: 'a revision that does not read', bound: '7; drop' },
  ])('binds nothing where it says $said, and lets go of what carries its tags', ({ bound }) => {
    const scopeId = scopeOfItsOwn();
    const runtime = runtimeOf();
    const carried = hold(runtime, recordOf(scopeId, 'feed', 5));
    const untouched = hold(runtime, recordOf(scopeId, 'posts', 5));

    takeWindowedInvalidation(runtime.memory, scopeId, { value: 'feed', bound });

    expect(runtime.memory.generations.get(carried)).toBeUndefined();
    expect(runtime.memory.generations.get(untouched)).toBeDefined();
    expect(runtime.memory.invalidations.of(scopeId)).toStrictEqual({
      tags: new Map(),
      every: undefined,
      stale: new Map(),
    });
    expect(runtime.memory.invalidations.responseRevisionOf(scopeId)).toBeUndefined();
  });

  it('binds none of more tags than a scope lists, which a floor would condemn at once', () => {
    const scopeId = scopeOfItsOwn();
    const runtime = runtimeOf();
    const many = Array.from({ length: 200 }, (_, index) => `tag-${String(index)}`);
    const reached = hold(runtime, recordOf(scopeId, 'tag-199', 5));

    takeWindowedInvalidation(runtime.memory, scopeId, { value: many.join(','), bound: '7' });

    expect(runtime.memory.generations.get(reached)).toBeUndefined();
    expect(runtime.memory.invalidations.of(scopeId)?.every).toBeUndefined();
    expect(condemnationOf(runtime.memory, recordOf(scopeId, 'tag-199', 5))).toBeUndefined();
  });

  it('tells the Functions of its revision beside the authority’s, and never takes it for that', async () => {
    const scopeId = scopeOfItsOwn();
    const runtime = runtimeOf();
    takeWindowedInvalidation(runtime.memory, scopeId, { value: 'feed', bound: '7' });
    const receipt = runtime.memory.invalidations.windowRevisionOf(scopeId);

    // By itself it is not told: a Function told a revision does not ask its host, which may know of
    // an invalidation since, and an at-once one among them.
    const request = new Request('https://app.test/');

    expect(receipt?.revision).toBe(7);
    expect(withScopeRevision(runtime, scopeId, request)).toBe(request);

    // Beside what the authority said, the later of the two is, as of when it was heard of.
    const checkedAt = Date.now();
    runtime.memory.scopes.set(scopeId, { revision: 5, invalidatedAt: null, checkedAt });
    const told = withScopeRevision(runtime, scopeId, new Request('https://app.test/'));

    expect(parseScopeRevision(told.headers.get(SCOPE_REVISION_HEADER))).toStrictEqual({
      revision: 7,
      invalidatedAt: receipt?.observedAt,
    });

    runtime.memory.scopes.delete(scopeId);

    // The authority's answer at that revision is taken in whole all the same: what else it says
    // moved, which the response of one request did not.
    const at = Date.now();
    const answered = authority(() => {
      return {
        revision: 7,
        invalidatedAt: at,
        tags: [tagged('products', 6, at), tagged('feed', 7, null)],
        truncated: false,
        announced: true,
      };
    });
    const behind: Promise<unknown>[] = [];
    await look(runtime, hostOf(`signals-${crypto.randomUUID()}`, answered.source), scopeId, behind);
    await Promise.all(behind);

    expect(runtime.memory.invalidations.of(scopeId)?.tags.get('products')).toBe(6);
    expect(runtime.memory.invalidations.of(scopeId)?.stale.get('feed')).toBe(7);
    expect(runtime.memory.invalidations.windowRevisionOf(scopeId)).toStrictEqual(receipt);
    expect(runtime.memory.scopes.get(scopeId)?.revision).toBe(7);
  });

  /** Memory keeps a window's revision, not its end: the authority says when it has ended. */
  it('condemns what it reached once the authority says the window has ended', async () => {
    const scopeId = scopeOfItsOwn();
    const cache = `signals-${crypto.randomUUID()}`;
    const ends = Date.now() + 10 * SECOND;
    const answered = authority(() => {
      return {
        revision: 7,
        invalidatedAt: Date.now(),
        tags: [tagged('feed', 7, ends)],
        truncated: false,
        announced: true,
      };
    });
    const runtime = runtimeOf();
    takeWindowedInvalidation(runtime.memory, scopeId, { value: 'feed', bound: '7' });
    const behind: Promise<unknown>[] = [];
    await look(runtime, hostOf(cache, answered.source), scopeId, behind);
    await Promise.all(behind);
    const during = condemnationOf(runtime.memory, recordOf(scopeId, 'feed', 5));

    vi.setSystemTime(ends + SECOND);
    await look(runtime, hostOf(cache, answered.source), scopeId);

    expect(during).toBe('stale');
    expect(condemnationOf(runtime.memory, recordOf(scopeId, 'feed', 5))).toBe('expired');
  });
});
