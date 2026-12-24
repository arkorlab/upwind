import { DEPLOYMENT_ID_PREFIX } from '@stayingupwind/core/bundle';
import {
  IMPLICIT_TAG_PREFIX,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_ENTRY,
  MAX_TAGS_PER_FETCH,
} from '@stayingupwind/core/cache';
import { createId, toBase64 } from '@stayingupwind/core/util';
import type { CacheHost } from '@stayingupwind/runtime/cache-host';
import { exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { cacheHostFor } from '../src/function/cache-host.ts';

/**
 * Tags as long as Next.js makes them of what an application writes past ASCII, through the client a
 * Function is given, the gateway, the scope's object and KV: kept with what carries them, read back,
 * and invalidated beside the ones named with them.
 */

const NAMING = { copyCache: 'long-tags', copyKeyOrigin: 'https://copies.invalid' };
/** A tag at the 256 characters Next.js takes, as it encodes them. */
const LONGEST_NAMED = encodeURIComponent('記'.repeat(256));
/** The layout of a path at the 1,024 characters `revalidatePath` takes: as long as a tag may be. */
const LONGEST_PATH = `${IMPLICIT_TAG_PREFIX}${encodeURIComponent('記'.repeat(1024))}/layout`;

/** The cache a deployment's Function reaches, of a scope made for it. */
async function functionCache(): Promise<{ readonly host: CacheHost; readonly scopeId: string }> {
  const scopeId = createId(DEPLOYMENT_ID_PREFIX);
  const seeded = await exports.CacheControl.seedScope({
    scope: {
      scopeId,
      organizationId: 'org_site',
      projectId: 'site',
      environmentId: 'production',
      deploymentId: scopeId,
      keySchemaVersion: 1,
      buildId: 'build-site',
    },
  });
  const binding = cacheHostFor(NAMING)({
    env: {
      ARKOR_CACHE_GATEWAY_URL: 'https://cache.invalid',
      ARKOR_CACHE_TOKEN: seeded.kind === 'conflict' ? '' : seeded.token,
      NEXT_DEPLOYMENT_ID: scopeId,
    },
    fetchImpl: (request) => exports.default.fetch(request),
  });
  if (binding === undefined) throw new Error('no cache for the Function');
  return { host: binding.host, scopeId };
}

function written(key: string, tags: readonly string[]) {
  return {
    key,
    entry: {
      kind: 'data:fetch' as const,
      tags: [...tags],
      stale: 0,
      timestamp: Date.now() - 1000,
      expire: 600,
      revalidate: 60,
    },
    valueBase64: toBase64(new TextEncoder().encode(key)),
  };
}

describe('tags as long as Next.js makes them', () => {
  it('are kept with a value, every one of a call, and read back', async () => {
    const { host } = await functionCache();
    const tags = Array.from(
      { length: MAX_TAGS_PER_FETCH },
      (_, index) => `${String(index).padStart(3, '0')}${LONGEST_NAMED.slice(3)}`,
    );

    await host.setData(written('value', tags));
    const read = await host.getNewerData?.({ key: 'value', kind: 'data:fetch' }, 0);

    expect(read?.entry.tags).toStrictEqual(tags);
  });

  it('are invalidated beside the tags named with them, and told of where the scope stands', async () => {
    const { host, scopeId } = await functionCache();
    await host.setData(written('listed', ['posts']));
    await host.setData(written('titled', [LONGEST_NAMED]));

    const outcome = await host.invalidate({
      tags: ['posts', LONGEST_NAMED, LONGEST_PATH],
      api: 'revalidateTag',
    });
    const told = await exports.CacheSignals.scopeSignals(scopeId, null);
    const read = await host.getTags(['posts', LONGEST_NAMED, LONGEST_PATH]);

    expect(LONGEST_PATH).toHaveLength(MAX_TAG_LENGTH);
    expect(outcome.invalidations.map(({ value }) => value)).toStrictEqual([
      'posts',
      LONGEST_NAMED,
      LONGEST_PATH,
    ]);
    expect(told.truncated).toBe(false);
    expect(told.tags.map(({ value }) => value)).toContain(LONGEST_NAMED);
    expect(
      read.tags.map(({ value }) => value).toSorted((a, b) => a.length - b.length),
    ).toStrictEqual(['posts', LONGEST_NAMED, LONGEST_PATH]);
  });

  it('are invalidated in as many requests as their characters take, each recorded', async () => {
    const { host } = await functionCache();
    const tags = Array.from(
      { length: 8 },
      (_, index) => `${IMPLICIT_TAG_PREFIX}/${String(index)}${LONGEST_PATH.slice(7)}`,
    );

    const outcome = await host.invalidate({ tags, api: 'revalidateTag' });

    expect(outcome.invalidations.map(({ value }) => value)).toStrictEqual(tags);
    expect(outcome.revision).toBeGreaterThan(2);
  });

  it('are refused with a value whose tags come to more than its row holds', async () => {
    const { host } = await functionCache();
    const tags = Array.from(
      { length: MAX_TAGS_PER_ENTRY },
      (_, index) => `${String(index).padStart(4, '0')}${LONGEST_NAMED.slice(4)}`,
    );
    const value = written('wide', tags);
    const entry = { ...value.entry, kind: 'data:use-cache' as const, handler: 'default' };

    await expect(host.setData({ ...value, entry })).rejects.toThrow('does not match the schema');
  });
});
