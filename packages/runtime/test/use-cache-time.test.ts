import { AsyncLocalStorage } from 'node:async_hooks';
import { setImmediate } from 'node:timers/promises';

import { TtlCache } from '@stayingupwind/core/util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  installResourcePrimaryReadStorage,
  withPrimaryResourceReads,
} from '../../core/src/paas/resource-read-context.ts';
import { asRegeneration, requestContextFor } from '../src/cache/context.ts';
import { configureCacheHandlers, useCacheHandler } from '../src/cache/handlers.ts';
import type { CacheHost, DataRead } from '../src/cache/host.ts';
import type { CacheRuntime } from '../src/cache/runtime.ts';
import { TagState } from '../src/cache/tags.ts';

const NOW = 1_800_000_000_000;
const SECOND = 1000;
const HOLD_MS = 5000;
const ENTRIES = 64;
const KEY = 'time-stale';
const FRESH_KEY = 'unrelated-fresh';
const background: Promise<unknown>[] = [];

/** How far past `NOW` the isolate's memories are, for a test that outlives their hold. */
const past = { ms: 0 };

function frozen(): number {
  return NOW + past.ms;
}

function unasked(): Promise<never> {
  return Promise.reject(new Error('not asked by a time-based use cache read'));
}

function value(body: string, revision: number, timestamp = NOW, kind = 'default'): DataRead {
  return {
    entryId: 'entry',
    generationId: `generation-${String(revision)}`,
    dependencyRevision: revision,
    entry: {
      kind: 'data:use-cache',
      handler: kind,
      tags: [],
      stale: 0,
      timestamp,
      revalidate: 1,
      expire: 60,
    },
    value: { kind: 'inline', base64: btoa(body) },
  };
}

function scenario(
  newer: CacheHost['getNewerData'],
  kind = 'default',
  ageMs = 2 * SECOND,
  nextVersion?: string,
) {
  const requests: ReturnType<typeof requestContextFor>[] = [];
  const getData = vi.fn<CacheHost['getData']>((request) => {
    return Promise.resolve(
      request.key === FRESH_KEY ? value('fresh', 1, NOW, kind) : value('A', 1, NOW - ageMs, kind),
    );
  });
  const setData = vi.fn<CacheHost['setData']>().mockResolvedValue({
    entryId: 'entry',
    generationId: 'generation-3',
    revision: 3,
  });
  const readArtifact = vi.fn<CacheHost['readArtifact']>(unasked);
  const host: CacheHost = {
    startAttempt: unasked,
    uploadArtifact: unasked,
    heartbeat: unasked,
    commit: unasked,
    fail: unasked,
    readRecord: unasked,
    readArtifact,
    getData,
    ...(newer !== undefined && { getNewerData: newer }),
    setData,
    getTags: unasked,
    tagsDelta: unasked,
    invalidate: unasked,
  };
  const runtime: CacheRuntime = {
    scopeId: 'use-cache-time',
    host,
    nextVersion,
    tags: new TagState({ holdMs: HOLD_MS }),
    holdMs: HOLD_MS,
    clockOf: frozen,
    dataMemo: new TtlCache(HOLD_MS, ENTRIES, frozen),
    dataStates: new TtlCache(Infinity, ENTRIES, frozen),
    dataWrites: new Map(),
    entryIds: new TtlCache(Infinity, ENTRIES, frozen),
    recordMemo: new TtlCache(HOLD_MS, ENTRIES, frozen),
    recordReads: new Map(),
    regenerationMemo: new TtlCache(HOLD_MS, ENTRIES, frozen),
    publishing: new TtlCache(HOLD_MS, ENTRIES, frozen),
    letGo: new WeakSet(),
    givenBack: new TtlCache(HOLD_MS, ENTRIES, frozen),
    artifactMemo: new TtlCache(Infinity, ENTRIES, frozen),
    log: vi.fn(),
  };
  const request = (clock: number | 'wall' = NOW) => {
    const context = requestContextFor({
      tables: { app: { entries: {} }, edge: { entries: {} } },
      runtime,
      request: new Request('https://example.test/'),
      startedAt: NOW,
      waitUntil: (work) => {
        background.push(work);
      },
      clock: clock === 'wall' ? undefined : clock,
    });
    requests.push(context);
    return context;
  };
  configureCacheHandlers(runtime);
  const handler = useCacheHandler(kind);
  const read = (key = KEY) => {
    return request().run(async () => {
      const entry = await handler.get(key, []);
      return entry === undefined ? undefined : new Response(entry.value).text();
    });
  };
  const endResponses = async () => {
    await Promise.all(requests.splice(0).map((context) => context.writes.landed(0)));
    await vi.advanceTimersByTimeAsync(0);
  };
  return { handler, read, request, getData, setData, readArtifact, endResponses };
}

describe('production use cache lifetime', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(async () => {
    past.ms = 0;
    configureCacheHandlers(undefined);
    await vi.runAllTimersAsync();
    await Promise.allSettled(background.splice(0));
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it.each(['default', 'remote'])(
    'misses an age-stale %s entry during regeneration while retaining unrelated fresh data',
    async (kind) => {
      const newer = vi.fn<NonNullable<CacheHost['getNewerData']>>().mockResolvedValue(undefined);
      const { handler, request, read, getData } = scenario(newer, kind);

      await expect(read(FRESH_KEY)).resolves.toBe('fresh');
      await expect(
        request().run(() => asRegeneration(() => handler.get(KEY, []))),
      ).resolves.toBeUndefined();
      await expect(read(FRESH_KEY)).resolves.toBe('fresh');
      expect(getData).toHaveBeenCalledTimes(2);
      expect(newer).not.toHaveBeenCalled();
      expect(background).toHaveLength(0);
    },
  );

  it.each([
    { ageMs: 0, expected: 'A' },
    { ageMs: SECOND, expected: 'A' },
    { ageMs: SECOND + 1, expected: undefined },
  ])(
    'uses the strict revalidate boundary during regeneration at age $ageMs',
    async ({ ageMs, expected }) => {
      const { handler, request } = scenario(undefined, 'default', ageMs);
      const entry = await request().run(() => asRegeneration(() => handler.get(KEY, [])));
      const body = entry === undefined ? undefined : await new Response(entry.value).text();

      expect(body).toBe(expected);
      expect(background).toHaveLength(0);
    },
  );

  it('misses during regeneration when the read itself passes the revalidate deadline', async () => {
    const base = performance.now();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(base);
    const timestamp = Math.round(performance.timeOrigin + base) - SECOND + 1;
    const newer = vi.fn<NonNullable<CacheHost['getNewerData']>>().mockResolvedValue(undefined);
    const { handler, request, getData } = scenario(newer);
    getData.mockImplementationOnce(() => {
      clock.mockReturnValue(base + 2);
      return Promise.resolve(value('A', 1, timestamp));
    });

    await expect(
      request('wall').run(() => asRegeneration(() => handler.get(KEY, []))),
    ).resolves.toBeUndefined();
    expect(newer).not.toHaveBeenCalled();
    expect(background).toHaveLength(0);
  });

  it.each(['default', 'remote'])(
    'retains the fresh %s value written by a regeneration instead of reusing the old entry',
    async (kind) => {
      const newer = vi.fn<NonNullable<CacheHost['getNewerData']>>().mockResolvedValue(undefined);
      const { handler, request, read, getData, setData } = scenario(newer, kind);
      const result = await request().run(() => {
        return asRegeneration(async () => {
          const before = await handler.get(KEY, []);
          await before?.value.cancel();
          const entry = value('B', 3, NOW, kind).entry;
          await handler.set(
            KEY,
            Promise.resolve({
              ...entry,
              tags: [...entry.tags],
              value: new Blob(['B']).stream(),
            }),
          );
          const after = await handler.get(KEY, []);
          return {
            missed: before === undefined,
            body: after === undefined ? undefined : await new Response(after.value).text(),
          };
        });
      });

      expect(result).toStrictEqual({ missed: true, body: 'B' });
      await expect(read()).resolves.toBe('B');
      expect(getData).toHaveBeenCalledTimes(1);
      expect(setData).toHaveBeenCalledTimes(1);
      expect(newer).not.toHaveBeenCalled();
      expect(background).toHaveLength(0);
    },
  );

  it.each(['default'])(
    'misses an ordinary age-stale %s read without starting a refresh or discarding unrelated fresh data',
    async (kind) => {
      const newer = vi
        .fn<NonNullable<CacheHost['getNewerData']>>()
        .mockResolvedValue(value('B', 2));
      const { read, getData, endResponses } = scenario(newer, kind);

      await expect(read(FRESH_KEY)).resolves.toBe('fresh');
      await expect(read()).resolves.toBeUndefined();
      await expect(read(FRESH_KEY)).resolves.toBe('fresh');

      await endResponses();

      expect(getData).toHaveBeenCalledTimes(2);
      expect(newer).not.toHaveBeenCalled();
      expect(background).toHaveLength(0);
    },
  );

  it.each([
    { kind: 'default', ageMs: 0, expected: 'A', held: false },
    { kind: 'default', ageMs: SECOND, expected: 'A', held: false },
    { kind: 'default', ageMs: SECOND + 1, expected: undefined, held: false },
    { kind: 'remote', ageMs: 0, expected: 'A', held: false },
    { kind: 'remote', ageMs: SECOND, expected: 'A', held: false },
    // Stale from here: served, and the request kept for the revalidation behind it.
    { kind: 'remote', ageMs: SECOND + 1, expected: 'A', held: true },
    { kind: 'remote', ageMs: 60 * SECOND, expected: 'A', held: true },
    { kind: 'remote', ageMs: 60 * SECOND + 1, expected: undefined, held: false },
  ])(
    'uses the $kind revalidate and expire boundaries for ordinary reads at age $ageMs',
    async ({ kind, ageMs, expected, held }) => {
      const { read } = scenario(undefined, kind, ageMs);

      await expect(read()).resolves.toBe(expected);
      expect(background.length > 0).toBe(held);
    },
  );

  it.each(['default'])(
    'misses an ordinary %s read that crosses its revalidate deadline',
    async (kind) => {
      const base = performance.now();
      const clock = vi.spyOn(performance, 'now').mockReturnValue(base);
      const timestamp = Math.round(performance.timeOrigin + base) - SECOND + 1;
      const newer = vi.fn<NonNullable<CacheHost['getNewerData']>>().mockResolvedValue(undefined);
      const { handler, request, getData } = scenario(newer, kind);
      getData.mockImplementationOnce(() => {
        clock.mockReturnValue(base + 2);
        return Promise.resolve(value('A', 1, timestamp, kind));
      });

      await expect(request('wall').run(() => handler.get(KEY, []))).resolves.toBeUndefined();
      expect(newer).not.toHaveBeenCalled();
      expect(background).toHaveLength(0);
    },
  );

  it.each(['default', 'remote'])(
    'keeps a tag-stale %s response alive until its background revalidation lands',
    async (kind) => {
      const newer = vi.fn<NonNullable<CacheHost['getNewerData']>>().mockResolvedValue(undefined);
      const { handler, request, read, getData, endResponses } = scenario(newer, kind);
      getData.mockResolvedValueOnce({
        ...value('A', 1, NOW - SECOND / 2, kind),
        invalidation: { revision: 1, staleAt: NOW - 1 },
      });
      const context = request();
      const entry = await context.run(() => handler.get(KEY, []));

      expect(entry?.revalidate).toBe(-1);
      await expect(new Response(entry?.value).text()).resolves.toBe('A');
      expect(background.length).toBeGreaterThan(0);

      const held = (async () => {
        await Promise.all(background);
        return true;
      })();

      await expect(Promise.race([held, setImmediate(false)])).resolves.toBe(false);

      const fresh = value('B', 3, NOW, kind).entry;
      await context.run(() => {
        return handler.set(
          KEY,
          Promise.resolve({ ...fresh, tags: [...fresh.tags], value: new Blob(['B']).stream() }),
        );
      });
      await endResponses();

      await expect(held).resolves.toBe(true);
      await expect(read()).resolves.toBe('B');
    },
  );

  it.each(['default'])('retains fresh %s data written after an ordinary TTL miss', async (kind) => {
    const newer = vi.fn<NonNullable<CacheHost['getNewerData']>>().mockResolvedValue(undefined);
    const { handler, request, read, getData, setData, endResponses } = scenario(newer, kind);

    await expect(read(FRESH_KEY)).resolves.toBe('fresh');
    await expect(read()).resolves.toBeUndefined();

    const entry = value('B', 3, NOW, kind).entry;
    await request().run(() => {
      return handler.set(
        KEY,
        Promise.resolve({ ...entry, tags: [...entry.tags], value: new Blob(['B']).stream() }),
      );
    });
    await endResponses();
    await Promise.all(background);

    await expect(read()).resolves.toBe('B');
    await expect(read(FRESH_KEY)).resolves.toBe('fresh');
    expect(getData).toHaveBeenCalledTimes(2);
    expect(setData).toHaveBeenCalledTimes(1);
    expect(newer).not.toHaveBeenCalled();
  });

  it('serves an age-stale remote entry within its expire, marked to be computed again behind it', async () => {
    const newer = vi.fn<NonNullable<CacheHost['getNewerData']>>().mockResolvedValue(undefined);
    const { handler, request, getData, setData, endResponses } = scenario(newer, 'remote');
    const context = request();
    const entry = await context.run(() => handler.get(KEY, []));

    // What Next.js's wrapper takes for stale: it serves the value and revalidates it behind.
    expect(entry?.revalidate).toBe(-1);
    expect(entry?.timestamp).toBe(NOW - 2 * SECOND);
    await expect(new Response(entry?.value).text()).resolves.toBe('A');
    // Read once, and a later one asked of the data center alone; nothing written in front of it.
    expect([getData.mock.calls.length, setData.mock.calls.length]).toStrictEqual([1, 0]);
    expect(newer.mock.calls).toStrictEqual([
      [{ key: KEY, kind: 'data:use-cache', handler: 'remote' }, 1, 'data-center'],
    ]);

    const held = (async () => {
      await Promise.all(background);
      return true;
    })();

    // The request is kept for the revalidation Next.js begins behind the stale answer.
    await expect(Promise.race([held, setImmediate(false)])).resolves.toBe(false);

    const fresh = value('B', 3, NOW, 'remote').entry;
    await context.run(() => {
      return handler.set(
        KEY,
        Promise.resolve({ ...fresh, tags: [...fresh.tags], value: new Blob(['B']).stream() }),
      );
    });
    await endResponses();

    await expect(held).resolves.toBe(true);
    expect(setData).toHaveBeenCalledTimes(1);
  });

  it('serves what another isolate of the data center computed since, in place of an age-stale remote entry', async () => {
    const newer = vi
      .fn<NonNullable<CacheHost['getNewerData']>>()
      .mockResolvedValue(value('B', 2, NOW, 'remote'));
    const { handler, request, read, getData } = scenario(newer, 'remote');
    const entry = await request().run(() => handler.get(KEY, []));

    // Fresh as it was written: Next.js computes nothing again, and no request is held for it.
    expect(entry?.revalidate).toBe(1);
    await expect(new Response(entry?.value).text()).resolves.toBe('B');
    expect(background).toHaveLength(0);

    // And remembered for the reads after it.
    await expect(read()).resolves.toBe('B');
    expect(getData).toHaveBeenCalledTimes(1);
    expect(newer).toHaveBeenCalledTimes(1);
  });

  it('serves a later remote entry that is past its revalidate too as a stale one, asking once', async () => {
    const newer = vi
      .fn<NonNullable<CacheHost['getNewerData']>>()
      .mockResolvedValue(value('B', 2, NOW - 2 * SECOND, 'remote'));
    const { handler, request } = scenario(newer, 'remote', 10 * SECOND);
    const entry = await request().run(() => handler.get(KEY, []));

    expect(entry?.revalidate).toBe(-1);
    await expect(new Response(entry?.value).text()).resolves.toBe('B');
    expect(newer).toHaveBeenCalledTimes(1);
  });

  it.each([
    { found: 'none', answer: undefined },
    { found: 'one no later', answer: value('B', 1, NOW, 'remote') },
    { found: 'one past its expire', answer: value('B', 2, NOW - 61 * SECOND, 'remote') },
    { found: 'a failure', answer: new Error('the copies cannot be read') },
  ])(
    'serves the age-stale remote entry read where the data center holds $found',
    async ({ answer }) => {
      const newer = vi.fn<NonNullable<CacheHost['getNewerData']>>(() =>
        answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer),
      );
      const { handler, request } = scenario(newer, 'remote');
      const entry = await request().run(() => handler.get(KEY, []));

      expect(entry?.revalidate).toBe(-1);
      await expect(new Response(entry?.value).text()).resolves.toBe('A');
      expect(newer).toHaveBeenCalledTimes(1);
    },
  );

  it('goes on serving the age-stale remote entry where the later one cannot be read whole', async () => {
    // Kept apart from the entry, where `readArtifact` fails.
    const newer = vi.fn<NonNullable<CacheHost['getNewerData']>>().mockResolvedValue({
      ...value('B', 2, NOW, 'remote'),
      value: { kind: 'ref', artifactId: 'gone' },
    });
    const { read, getData, readArtifact } = scenario(newer, 'remote');

    await expect(read()).resolves.toBe('A');

    // Read of the host again: what it answers is no miss for a later value nobody could take.
    past.ms = HOLD_MS + 1;

    await expect(read()).resolves.toBe('A');
    expect(getData).toHaveBeenCalledTimes(2);
    // Its bytes asked no further than the value was, by each read.
    expect(readArtifact.mock.calls).toStrictEqual([
      ['gone', 'data-center'],
      ['gone', 'data-center'],
    ]);
  });

  it('waits 50 ms at most for the data center’s later entry, and remembers one that comes after', async () => {
    const answered = Promise.withResolvers<DataRead | undefined>();
    const newer = vi.fn<NonNullable<CacheHost['getNewerData']>>(() => answered.promise);
    const { handler, request, read } = scenario(newer, 'remote');
    let entry: Awaited<ReturnType<typeof handler.get>> | 'waiting' = 'waiting';
    const reading = request().run(async () => {
      entry = await handler.get(KEY, []);
    });

    await vi.advanceTimersByTimeAsync(49);

    expect(entry).toBe('waiting');

    await vi.advanceTimersByTimeAsync(1);
    await reading;

    expect(entry).toMatchObject({ revalidate: -1, timestamp: NOW - 2 * SECOND });

    answered.resolve(value('B', 2, NOW, 'remote'));
    await vi.advanceTimersByTimeAsync(0);

    await expect(read()).resolves.toBe('B');
    expect(newer).toHaveBeenCalledTimes(1);
  });

  /**
   * The host goes on answering with the value a later one replaced for longer than the isolate
   * remembers the later one. What it answers then is from before the key's floor, and was taken for a
   * miss: each render computed the value again, in front of its answer, until the host caught up.
   */
  it.each([
    { made: 'its age', invalidation: undefined, timestamp: NOW - 2 * SECOND },
    { made: 'a tag', invalidation: { revision: 1, staleAt: NOW - 1 }, timestamp: NOW - SECOND },
  ])(
    'finds the later entry taken past one $made made stale again, once the isolate has forgotten it',
    async ({ invalidation, timestamp }) => {
      const written = value('B', 2, NOW, 'remote');
      // Fresh for longer than the isolate remembers it.
      const later = { ...written, entry: { ...written.entry, revalidate: 20 } };
      const newer = vi
        .fn<NonNullable<CacheHost['getNewerData']>>()
        .mockImplementation((_request, than) => Promise.resolve(than < 2 ? later : undefined));
      const { handler, request, getData } = scenario(newer, 'remote');
      getData.mockResolvedValue({
        ...value('A', 1, timestamp, 'remote'),
        ...(invalidation !== undefined && { invalidation }),
      });
      const body = async (): Promise<string | undefined> => {
        const entry = await request(NOW + past.ms).run(() => handler.get(KEY, []));
        return entry === undefined ? undefined : new Response(entry.value).text();
      };

      await expect(body()).resolves.toBe('B');

      past.ms = HOLD_MS + 1;

      await expect(body()).resolves.toBe('B');
      // Read of the host again, and found in the data center, with nothing further off asked.
      expect(getData).toHaveBeenCalledTimes(2);
      expect(newer.mock.calls.at(-1)?.slice(1)).toStrictEqual([1, 'data-center']);
    },
  );

  it('keeps the floor it had where the later entry found past it cannot be read whole', async () => {
    const written = value('B', 2, NOW, 'remote');
    const later = { ...written, entry: { ...written.entry, revalidate: 20 } };
    // Kept apart from the entry, where `readArtifact` fails.
    const unread: DataRead = {
      ...value('C', 3, NOW, 'remote'),
      value: { kind: 'ref', artifactId: 'gone' },
    };
    const newer = vi
      .fn<NonNullable<CacheHost['getNewerData']>>()
      .mockResolvedValueOnce(later)
      .mockResolvedValue(unread);
    const { handler, request, getData, readArtifact } = scenario(newer, 'remote');
    const body = async (): Promise<string | undefined> => {
      const entry = await request(NOW + past.ms).run(() => handler.get(KEY, []));
      return entry === undefined ? undefined : new Response(entry.value).text();
    };

    await expect(body()).resolves.toBe('B');

    past.ms = HOLD_MS + 1;

    // From before the floor, with nothing later to take: the miss it was.
    await expect(body()).resolves.toBeUndefined();

    // The host has caught up with the value taken. One nobody could read is no reason to refuse it.
    getData.mockResolvedValue(later);

    await expect(body()).resolves.toBe('B');
    expect(newer).toHaveBeenCalledTimes(2);
    expect(readArtifact.mock.calls).toStrictEqual([['gone', 'data-center']]);
  });

  it('asks past the data center for a remote entry a tag made stale, as before', async () => {
    const newer = vi.fn<NonNullable<CacheHost['getNewerData']>>().mockResolvedValue(undefined);
    const { handler, request, getData } = scenario(newer, 'remote');
    getData.mockResolvedValueOnce({
      ...value('A', 1, NOW - 2 * SECOND, 'remote'),
      invalidation: { revision: 1, staleAt: NOW - 1 },
    });
    const entry = await request().run(() => handler.get(KEY, []));

    await expect(new Response(entry?.value).text()).resolves.toBe('A');
    expect(newer.mock.calls.map((asked) => asked[2])).toStrictEqual([undefined]);
  });

  it('serves concurrent remote reads stale, and lets every one go with the one revalidation', async () => {
    const { handler, request, setData, endResponses } = scenario(undefined, 'remote');
    const first = request();
    const second = request();
    const [one, two] = await Promise.all([
      first.run(() => handler.get(KEY, [])),
      second.run(() => handler.get(KEY, [])),
    ]);

    expect([one?.revalidate, two?.revalidate]).toStrictEqual([-1, -1]);

    await Promise.all([one?.value.cancel(), two?.value.cancel()]);

    const held = (async () => {
      await Promise.all(background);
      return true;
    })();

    await expect(Promise.race([held, setImmediate(false)])).resolves.toBe(false);

    // Next.js begins one revalidation of a key in an isolate (`backgroundRevalidations`): its
    // write, made in the first request, is what both requests are held for.
    const fresh = value('B', 3, NOW, 'remote').entry;
    await first.run(() => {
      return handler.set(
        KEY,
        Promise.resolve({ ...fresh, tags: [...fresh.tags], value: new Blob(['B']).stream() }),
      );
    });
    await endResponses();

    await expect(held).resolves.toBe(true);
    expect(setData).toHaveBeenCalledTimes(1);
  });

  it('answers an age-stale remote entry with what was written once a revalidation has landed', async () => {
    const { handler, request, read, endResponses } = scenario(undefined, 'remote');
    const context = request();
    const stale = await context.run(async () => {
      const entry = await handler.get(KEY, []);
      return entry === undefined ? undefined : new Response(entry.value).text();
    });

    expect(stale).toBe('A');

    // The revalidation Next.js begins behind the stale answer, in the request that was answered.
    const fresh = value('B', 3, NOW, 'remote').entry;
    await context.run(() => {
      return handler.set(
        KEY,
        Promise.resolve({ ...fresh, tags: [...fresh.tags], value: new Blob(['B']).stream() }),
      );
    });
    await endResponses();
    await Promise.all(background);

    await expect(read()).resolves.toBe('B');
  });

  it('misses an age-stale remote entry for a read of the primary resource', async () => {
    installResourcePrimaryReadStorage(new AsyncLocalStorage<true>());
    const { handler, request } = scenario(undefined, 'remote');

    await expect(
      request().run(() => withPrimaryResourceReads(() => handler.get(KEY, []))),
    ).resolves.toBeUndefined();
    expect(background).toHaveLength(0);
  });

  it.each([
    { nextVersion: '16.2.0', expected: undefined, held: false },
    { nextVersion: '16.3.6', expected: undefined, held: false },
    { nextVersion: '16.4.0', expected: 'A', held: true },
    { nextVersion: '16.5.1', expected: 'A', held: true },
  ])(
    'keeps an age-stale remote entry until its expire only on a Next.js that revalidates it behind ($nextVersion)',
    async ({ nextVersion, expected, held }) => {
      const { read } = scenario(undefined, 'remote', 2 * SECOND, nextVersion);

      await expect(read()).resolves.toBe(expected);
      expect(background.length > 0).toBe(held);
    },
  );

  it('misses an age-stale remote entry whose tag deadline passes while it is read', async () => {
    const base = performance.now();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(base);
    const wall = Math.round(performance.timeOrigin + base);
    const { handler, request, getData } = scenario(undefined, 'remote');
    getData.mockImplementationOnce(() => {
      // The invalidation's hard deadline passes while the read is out.
      clock.mockReturnValue(base + 10);
      return Promise.resolve({
        ...value('A', 1, wall - 2 * SECOND, 'remote'),
        invalidation: { revision: 1, staleAt: wall - 1, hardExpireAt: wall + 5 },
      });
    });

    await expect(request('wall').run(() => handler.get(KEY, []))).resolves.toBeUndefined();
    expect(background).toHaveLength(0);
  });
});
