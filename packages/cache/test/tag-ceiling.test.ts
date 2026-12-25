import {
  decodeGenerationPack,
  deriveEntry,
  evaluateFreshness,
  kvGenerationKey,
  kvTagKey,
  policyFromCacheControl,
} from '@stayingupwind/core/cache';
import {
  commitRequestSchema,
  type InvalidateRequest,
  type InvalidateResponse,
  RECENT_INVALIDATIONS_MS,
} from '@stayingupwind/host/cache';
import { evictDurableObject, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as vars from '../src/env.ts';
import { readTagRecords } from '../src/gateway/read-tags.ts';
import { NO_HISTORY } from '../src/scope/history.ts';
import { planInvalidate } from '../src/scope/invalidations.ts';
import { isRefusal, readRevision } from '../src/scope/state.ts';
import { fullScope, type FullScope } from './support/full-scope.ts';

const FULL = 'quota_exceeded';
const RECORDED = 'recorded';
const ONE_HOUR = 3600;
const HOUR_MS = 3_600_000;
const KV_LISTS_AGAIN_MS = 61_000;

/** The first tag each scope here is told to invalidate, and the page whose render carries it. */
const FIRST = 'post-1';
const PAGE = { kind: 'app-page', route: '/post', pathname: '/post' } as const;

function posts(from: number, count: number): string[] {
  return Array.from({ length: count }, (_unused, index) => `post-${String(from + index)}`);
}

function requestFor(values: readonly string[], expire?: number): InvalidateRequest {
  return {
    tags: values.map((value) => ({ value })),
    cause: { source: 'app-worker', api: 'revalidateTag' },
    ...(expire !== undefined && { expire }),
  };
}

interface Asked {
  /** The seconds the tags' entries may still be served for: none, where it is left out. */
  readonly expire?: number;
  readonly mode?: 'control';
}

/** One call that invalidates all of `values`, recorded. */
async function invalidate(
  scope: FullScope,
  values: readonly string[],
  { expire, mode }: Asked = {},
): Promise<InvalidateResponse> {
  const outcome = await scope.stub.invalidate(requestFor(values, expire), Date.now(), mode);
  if (isRefusal(outcome)) throw new Error(outcome.code);
  return outcome;
}

/** Each of `values` invalidated by a call of its own. */
async function invalidateEach(scope: FullScope, values: readonly string[]): Promise<void> {
  for (const value of values) {
    await invalidate(scope, [value]);
  }
}

/** How an edge would find the page, by the record KV has of it. */
async function found(scope: FullScope): Promise<string> {
  const { entryId } = await deriveEntry(scope.scopeId, PAGE);
  const record = await env.CACHE_STATE.get(kvGenerationKey(scope.scopeId, entryId), 'arrayBuffer');
  if (record === null) return 'no record';
  const decoded = decodeGenerationPack(new Uint8Array(record));
  return decoded.kind === 'ok'
    ? evaluateFreshness({ ...decoded.pack.header, now: Date.now() }).validity
    : decoded.kind;
}

/** What KV says of the first tag, as a Function asks for it. */
async function firstRecord(scope: FullScope) {
  const { tags } = await readTagRecords(env.CACHE_STATE, scope.scopeId, [FIRST]);
  return tags[0];
}

/** The invalidation that condemned the current value of a fetch cache's key, if one did. */
async function condemnedValue(scope: FullScope, key: string) {
  const { entryId } = await deriveEntry(scope.scopeId, { kind: 'data:fetch', key });
  return (await scope.stub.resolve(entryId)).current?.condemned;
}

/** The tags the scope has a row of, the one invalidated the longest ago first, and its count of them. */
function table(scope: FullScope) {
  return scope.sql((sql) => {
    const rows = sql.exec<{ value: string }>(`SELECT value FROM tags ORDER BY revision, value`);
    const tags = [...rows].map((row) => row.value);
    const count = sql.exec<{ value: string }>(`SELECT value FROM meta WHERE key = 'tag_count'`);
    return { tags, counted: Number(count.one().value) };
  });
}

/** How much the scope keeps of the tags, in each place it keeps some. */
function kept(scope: FullScope) {
  return scope.sql((sql) => {
    return sql
      .exec<Record<string, number>>(
        `SELECT (SELECT COUNT(*) FROM tags) AS tags,
           (SELECT COUNT(*) FROM folded_invalidations) AS folds,
           (SELECT COUNT(*) FROM invalidations) AS ledger,
           (SELECT COUNT(*) FROM meta WHERE key LIKE 'tag_history:%') AS histories`,
      )
      .one();
  });
}

/**
 * A render of the page, begun: its commit says what its view of the tags held of the first, or says
 * nothing, and the revision that view was brought up to, which is as far where it is left out.
 */
async function beginRender(scope: FullScope) {
  const made = Date.now();
  const lease = await scope.stub.startAttempt({ entry: PAGE, reason: 'stale' }, made);
  if (isRefusal(lease) || lease.kind !== 'leased') throw new Error('the render must hold a lease');
  const { attemptId, fencingToken, dependencyRevision } = lease;
  return async (heldAt?: number, observedAt = heldAt ?? dependencyRevision): Promise<string> => {
    const committed = await scope.stub.commit(
      attemptId,
      commitRequestSchema.parse({
        fencingToken,
        observedTagRevision: observedAt,
        ...(heldAt !== undefined && { heldTagRevisions: { [FIRST]: heldAt } }),
        generation: {
          cacheTimestamp: made,
          producedAt: made,
          policy: policyFromCacheControl({ revalidate: 60, expire: ONE_HOUR }),
          status: 200,
          headers: {},
          tags: [{ kind: 'next-explicit', value: FIRST }],
          outputs: [
            {
              representationKey: 'html',
              pathname: PAGE.pathname,
              status: 200,
              headers: {},
              compute: 'static',
              response: 'complete',
              htmlSize: 0,
              artifacts: [],
            },
          ],
          dependencies: [],
          dependencyCoverage: 'complete',
        },
      }),
      Date.now(),
    );
    return isRefusal(committed) ? committed.code : committed.kind;
  };
}

/** What each invalidation comes to, as its transaction leaves the scope: none of them is settled. */
function invalidateUnsettled(scope: FullScope, values: readonly string[]): Promise<string[]> {
  return runInDurableObject(scope.stub, async (_instance, { storage }) => {
    const answers: string[] = [];
    for (const value of values) {
      const input = {
        sql: storage.sql,
        scopeId: scope.scopeId,
        limits: vars.limitsOf(vars.parseVars({})),
        now: Date.now(),
        revision: readRevision(storage.sql) + 1,
        history: NO_HISTORY,
      };
      const outcome = storage.transactionSync(await planInvalidate(input, requestFor([value])));
      answers.push(isRefusal(outcome) ? outcome.code : RECORDED);
    }
    return answers;
  });
}

describe('a scope that keeps a row of as many tags as it may', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('expires what carries a tag it was never told to invalidate before', async () => {
    const scope = await fullScope({ tagsPerScope: 3 });
    await scope.render(PAGE.pathname, 'the post, since deleted', { tag: 'post-4' });
    await invalidateEach(scope, posts(1, 3));

    await expect(found(scope)).resolves.toBe('fresh');

    await invalidateEach(scope, ['post-4']);

    await expect(found(scope)).resolves.toBe('expired');
  });

  it('gives a new tag the place of the one invalidated the longest ago', async () => {
    const scope = await fullScope({ tagsPerScope: 3 });
    await invalidateEach(scope, posts(1, 5));

    await expect(table(scope)).resolves.toStrictEqual({
      tags: ['post-3', 'post-4', 'post-5'],
      counted: 3,
    });

    // Invalidated again, the oldest is the latest, and takes no place but its own.
    await invalidateEach(scope, ['post-3', 'post-6']);

    await expect(table(scope)).resolves.toStrictEqual({
      tags: ['post-5', 'post-3', 'post-6'],
      counted: 3,
    });
  });

  it('lets go of no tag for another of the same call, though it names more than it may keep', async () => {
    const scope = await fullScope({ tagsPerScope: 3 });
    await invalidateEach(scope, posts(1, 3));
    await invalidate(scope, [FIRST, 'post-4']);

    await expect(table(scope)).resolves.toStrictEqual({
      tags: ['post-3', FIRST, 'post-4'],
      counted: 3,
    });

    await invalidate(scope, posts(4, 5));

    await expect(table(scope)).resolves.toStrictEqual({ tags: posts(4, 5), counted: 5 });

    await invalidateEach(scope, ['post-9']);

    await expect(table(scope)).resolves.toMatchObject({ counted: 3 });
  });

  it('comes back to a ceiling lowered under it, some hundred tags with each invalidation', async () => {
    const scope = await fullScope({ tagsPerScope: 1000 });
    for (const from of [0, 100, 200, 300]) {
      await invalidate(scope, posts(from, 100));
    }
    const limits = vars.limitsOf(vars.parseVars({}));
    vi.mocked(vars.limitsOf).mockReturnValue({ ...limits, tagsPerScope: 10 });
    await evictDurableObject(scope.stub);
    await invalidateEach(scope, ['one']);

    await expect(table(scope)).resolves.toMatchObject({ counted: 401 - 256 });

    await invalidateEach(scope, ['another']);

    await expect(table(scope)).resolves.toMatchObject({ counted: 10 });
  });

  describe('of a tag it has let go of', () => {
    it('leaves the record a Function judges what it reads by', async () => {
      const scope = await fullScope({ tagsPerScope: 3 });
      const { revision } = await invalidate(scope, [FIRST]);
      await invalidateEach(scope, posts(2, 3));

      await expect(firstRecord(scope)).resolves.toMatchObject({
        value: FIRST,
        revision,
        meaning: 'immediate',
      });
    });

    it('refuses a render begun before its invalidation, as if it had it still', async () => {
      const scope = await fullScope({ tagsPerScope: 3 });
      const commit = await beginRender(scope);
      await invalidateEach(scope, posts(1, 4));

      await expect(commit()).resolves.toBe('stale-dependencies');
      await expect(found(scope)).resolves.toBe('no record');
    });

    it.each([
      { tagsPerScope: 4, comesTo: 'published' },
      { tagsPerScope: 3, comesTo: 'stale-dependencies' },
    ])(
      'takes no view of the tags for one that was told of it: $tagsPerScope tags, $comesTo',
      async ({ tagsPerScope, comesTo }) => {
        const scope = await fullScope({ tagsPerScope });
        const commit = await beginRender(scope);
        await invalidateEach(scope, posts(1, 4));
        // The view was brought up after them all, by a delta that names what the scope has a row of.
        const heldAt = await scope.sql((sql) => readRevision(sql));

        await expect(commit(heldAt)).resolves.toBe(comesTo);
      },
    );

    /**
     * The render is begun after the invalidation, against a view brought up past it, which was told
     * of it by neither the delta nor the tag's record: the runtime says how far it knew of the tag.
     */
    it('refuses a render that says its reads knew of nothing as late as its invalidation', async () => {
      const scope = await fullScope({ tagsPerScope: 3 });
      const first = await invalidate(scope, [FIRST]);
      const again = await invalidate(scope, [FIRST]);
      await invalidateEach(scope, posts(2, 3));
      const observedAt = await scope.sql((sql) => readRevision(sql));

      expect(observedAt).toBeGreaterThan(again.revision);

      const comesTo: string[] = [];
      for (const heldAt of [0, first.revision, again.revision]) {
        const commit = await beginRender(scope);
        comesTo.push(await commit(heldAt, observedAt));
      }

      expect(comesTo).toStrictEqual(['stale-dependencies', 'stale-dependencies', 'published']);
      await expect(found(scope)).resolves.toBe('fresh');
    });

    it('publishes such a render stale where the invalidation left a window', async () => {
      const scope = await fullScope({ tagsPerScope: 3 });
      await invalidate(scope, [FIRST], { expire: ONE_HOUR });
      await invalidateEach(scope, posts(2, 3));
      const commit = await beginRender(scope);
      const observedAt = await scope.sql((sql) => readRevision(sql));

      await expect(commit(0, observedAt)).resolves.toBe('published');
      await expect(found(scope)).resolves.toBe('stale');
    });

    /** A record KV never took would have every render of the page refused. */
    it('takes one of longer ago than a record may be behind for one its reads knew of', async () => {
      const scope = await fullScope({ tagsPerScope: 3 });
      await invalidateEach(scope, posts(1, 4));
      await scope.sql((sql) => {
        sql.exec(
          `UPDATE invalidations SET recorded_at = recorded_at - ? WHERE target_value = ?`,
          RECENT_INVALIDATIONS_MS + 1,
          FIRST,
        );
      });
      const commit = await beginRender(scope);
      const observedAt = await scope.sql((sql) => readRevision(sql));

      await expect(commit(0, observedAt)).resolves.toBe('published');
    });

    it('condemns a value of the data cache made before its invalidation, and none after', async () => {
      const scope = await fullScope({ tagsPerScope: 3 });
      const before = Date.now();
      const { revision } = await invalidate(scope, [FIRST]);
      await invalidateEach(scope, posts(2, 3));
      await scope.write('before', 'made before', { tag: FIRST, made: before });
      await scope.write('after', 'made after', { tag: FIRST, made: Date.now() + 1 });

      await expect(condemnedValue(scope, 'before')).resolves.toMatchObject({ revision });
      await expect(condemnedValue(scope, 'after')).resolves.toBeNull();
    });

    it('gives it the deadline it had, where it is invalidated again with a window', async () => {
      const scope = await fullScope({ tagsPerScope: 3 });
      const first = await invalidate(scope, [FIRST]);
      await invalidateEach(scope, posts(2, 3));
      const again = await invalidate(scope, [FIRST], { expire: ONE_HOUR });
      const history = [
        expect.objectContaining({ revision: first.revision }),
        expect.objectContaining({ revision: again.revision }),
      ];

      expect(again.invalidations[0]).toMatchObject({ meaning: 'swr', history });
      await expect(firstRecord(scope)).resolves.toMatchObject({ meaning: 'swr', history });
    });

    it('gives it a row again where the host invalidates it, though nothing carries it', async () => {
      const scope = await fullScope({ tagsPerScope: 3 });
      const { revision } = await invalidate(scope, [FIRST]);
      await invalidateEach(scope, posts(2, 3));
      await invalidate(scope, [FIRST, 'never-held'], { expire: ONE_HOUR, mode: 'control' });

      await expect(table(scope)).resolves.toStrictEqual({
        tags: ['post-3', 'post-4', FIRST],
        counted: 3,
      });
      await expect(firstRecord(scope)).resolves.toMatchObject({
        meaning: 'swr',
        history: [expect.objectContaining({ revision }), expect.anything()],
      });
    });

    it('tells a reader behind it that the delta is not all it missed', async () => {
      const scope = await fullScope({ tagsPerScope: 3 });
      const { revision } = await invalidate(scope, [FIRST]);
      await invalidateEach(scope, posts(2, 2));

      await expect(scope.stub.tagsDelta(0, 500)).resolves.toMatchObject({
        floor: 0,
        tags: [{ value: FIRST }, { value: 'post-2' }, { value: 'post-3' }],
      });

      await invalidateEach(scope, ['post-4']);

      await expect(scope.stub.tagsDelta(0, 500)).resolves.toMatchObject({
        floor: revision,
        tags: [{ value: 'post-2' }, { value: 'post-3' }, { value: 'post-4' }],
      });
    });

    it('tells an edge of its invalidation for as long as of any', async () => {
      const scope = await fullScope({ tagsPerScope: 3 });
      await invalidateEach(scope, ['_N_T_/post', ...posts(2, 3)]);
      const now = Date.now();
      const recent = now - RECENT_INVALIDATIONS_MS;

      await expect(scope.stub.tagsDelta(0, 64, recent)).resolves.toMatchObject({
        truncated: false,
        tags: [
          { value: '_N_T_/post', kind: 'next-implicit', meaning: 'immediate' },
          { value: 'post-2', kind: 'next-explicit' },
          { value: 'post-3' },
          { value: 'post-4' },
        ],
      });
      await expect(scope.stub.tagsDelta(0, 64, now + 1)).resolves.toMatchObject({ tags: [] });

      // Hundreds recorded after it, at moments an edge asks nothing of: read through the moments.
      await scope.sql((sql) => {
        sql.exec(`UPDATE invalidations SET stale_at = 1 WHERE target_value <> '_N_T_/post'`);
        sql.exec(
          `WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < 300)
           INSERT INTO invalidations SELECT invalidation_id || n, revision + n, target_kind,
             target_id, target_value, stale_at, hard_expire_at, meaning, expire_seconds, cause,
             recorded_at
           FROM invalidations, numbers WHERE target_value = 'post-4'`,
        );
      });

      await expect(scope.stub.tagsDelta(0, 64, recent)).resolves.toMatchObject({
        truncated: false,
        tags: [{ value: '_N_T_/post', kind: 'next-implicit' }],
      });
    });

    it('takes its record out of KV once it is retired', async () => {
      const scope = await fullScope({ tagsPerScope: 3 });
      await invalidateEach(scope, posts(1, 5));
      const prefix = kvTagKey(scope.scopeId, '');
      const written = await env.CACHE_STATE.list({ prefix });

      expect(written.keys).toHaveLength(5);

      const now = Date.now();
      await scope.stub.retire('test', now);
      await scope.tick(now + KV_LISTS_AGAIN_MS);

      await expect(env.CACHE_STATE.list({ prefix })).resolves.toMatchObject({ keys: [] });
    });

    it('keeps nothing past the history window', async () => {
      const scope = await fullScope({ tagsPerScope: 3, retainHistoryMs: HOUR_MS });
      await invalidateEach(scope, posts(1, 3));
      const now = Date.now();
      await scope.tick(now + 2 * HOUR_MS);
      const folded = { tags: 3, folds: 3, ledger: 0, histories: 3 };

      await expect(kept(scope)).resolves.toStrictEqual(folded);

      await invalidateEach(scope, posts(4, 5));

      await expect(kept(scope)).resolves.toStrictEqual({ ...folded, folds: 0, ledger: 5 });

      await scope.tick(now + 4 * HOUR_MS);

      await expect(kept(scope)).resolves.toStrictEqual(folded);
    });

    it.each([
      { how: 'folded before the tag was let go of', before: 3, after: 1, folds: 2 },
      { how: 'left in the ledger as the tag was let go of', before: 4, after: 0, folds: 3 },
    ])(
      'refuses, past the history window, a render begun before an invalidation $how',
      async ({ before, after, folds }) => {
        const scope = await fullScope({ tagsPerScope: 3, retainHistoryMs: HOUR_MS });
        const commit = await beginRender(scope);
        await invalidateEach(scope, posts(1, before));
        await scope.sql((sql) => sql.exec(`UPDATE attempts SET lease_expires_at = 9e15`).toArray());
        await scope.tick(Date.now() + 2 * HOUR_MS);
        await invalidateEach(scope, posts(5, after));

        await expect(kept(scope)).resolves.toMatchObject({ tags: 3, folds, ledger: after });
        await expect(commit()).resolves.toBe('stale-dependencies');
      },
    );
  });

  it('keeps each until its record is in KV, and as many again as it may at the most', async () => {
    const scope = await fullScope({ tagsPerScope: 3 });

    await expect(invalidateUnsettled(scope, posts(1, 7))).resolves.toStrictEqual([
      ...Array.from({ length: 6 }, () => RECORDED),
      FULL,
    ]);
    // A tag it has a row of takes no other.
    await expect(invalidateUnsettled(scope, [FIRST])).resolves.toStrictEqual([RECORDED]);
    await expect(table(scope)).resolves.toMatchObject({ counted: 6 });

    await scope.tick();
    await invalidateEach(scope, ['post-7']);

    await expect(table(scope)).resolves.toStrictEqual({
      tags: ['post-6', FIRST, 'post-7'],
      counted: 3,
    });
  });
});
