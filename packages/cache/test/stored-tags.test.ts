import { kvTagKey, MAX_TAG_LENGTH } from '@stayingupwind/core/cache';
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CONTROL_FENCE_LIFETIME_MS, readControlFenceFloor } from '../src/scope/control-fences.ts';
import { queueControlTagProjection } from '../src/scope/tags.ts';
import { type FullScope, fullScope } from './support/full-scope.ts';

/** As many code points as a tag may have UTF-16 units, and so twice as many units. */
const LONGER = '😀'.repeat(MAX_TAG_LENGTH);
const NOW = 1_800_000_000_000;

/**
 * An invalidation of `posts` by a host's own tools (`CacheControl`), whether an entry has it or not:
 * what has it may be served for a minute more, and so keeps a record that says so.
 */
async function invalidatePosts(scope: FullScope, now: number): Promise<void> {
  await scope.stub.invalidate(
    { tags: [{ value: 'posts' }], expire: 60, cause: { source: 'control' } },
    now,
    'control',
  );
}

/** The entries whose records the scope has yet to write as they stand. */
function unwritten(scope: FullScope): Promise<Record<string, SqlStorageValue>[]> {
  return scope.sql((sql) =>
    sql.exec('SELECT kind FROM entries WHERE kv_revision < revision').toArray(),
  );
}

describe('a store that holds a tag longer than a request may name', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes the records of the entries that have it, and regenerates them', async () => {
    const scope = await fullScope({});
    await scope.render('/', 'home', { tag: 'posts' });
    await scope.write('posts', 'value', { tag: 'posts' });
    await scope.sql((sql) => {
      const tags = [{ kind: 'next-explicit', value: LONGER }];
      sql.exec('UPDATE generations SET tags = ?', JSON.stringify(tags));
    });

    await invalidatePosts(scope, Date.now());
    await scope.tick();

    await expect(unwritten(scope)).resolves.toStrictEqual([]);
    await expect(scope.render('/', 'home again', { tag: 'posts' })).resolves.toBe('published');
    await expect(scope.served('/')).resolves.toBe('home again');
  });

  it('writes the mark of an invalidation that named it', async () => {
    const scope = await fullScope({});
    const ref = { tagId: 'tag_longer', kind: 'next-explicit', value: LONGER } as const;
    const said = { revision: 1, staleAt: NOW, hardExpireAt: null, meaning: 'immediate' } as const;
    await scope.sql((sql) => {
      queueControlTagProjection(sql, { ref, ...said });
    });

    await scope.tick(NOW);

    const record = await env.CACHE_STATE.get(kvTagKey(scope.scopeId, ref.tagId), 'json');

    expect(record).toStrictEqual({ ...ref, ...said });
  });

  it('sweeps its fence once it is old', async () => {
    const scope = await fullScope({});
    await invalidatePosts(scope, NOW);
    await scope.sql((sql) => {
      return sql.exec(
        `UPDATE meta SET value = replace(value, 'posts', ?) WHERE key GLOB 'control_tag_fence:*'`,
        LONGER,
      );
    });

    await scope.tick(NOW + 2 * CONTROL_FENCE_LIFETIME_MS);

    await expect(scope.sql(readControlFenceFloor)).resolves.toMatchObject({ timestamp: NOW });
  });
});
