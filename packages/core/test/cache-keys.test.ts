import { describe, expect, it } from 'vitest';

import {
  appPathFor,
  cacheKeyDigestOf,
  canonicalEntryMaterial,
  deriveEntry,
  entryIdFor,
  implicitTagsFor,
  kvDataKey,
  kvGenerationKey,
  kvScopeKey,
  parseCacheTagsHeader,
  r2BlobKey,
  r2EventPayloadKey,
  r2RecordKey,
  r2RecordPrefix,
  tagKindOf,
} from '../src/cache/keys.ts';
import { entryDescriptorSchema } from '../src/cache/schema.ts';
import { compareCodeUnits } from '../src/util/bytes.ts';
import { isId } from '../src/util/id.ts';

const SCOPE = 'dpl_4Fixture2Minima1AppXy';
const OTHER_SCOPE = 'dpl_3Qk9mWpZ2rT7bX1vN8sLd';
const SHA = 'a'.repeat(64);
const SEVEN = 7;
const TEN = 10;
const HUNDRED = 100;

describe('entry keys', () => {
  it('are taken over versioned material with the pathname as Next.js keys it', () => {
    expect(
      canonicalEntryMaterial({ kind: 'app-page', route: '/blog/[slug]', pathname: '/blog/first/' }),
    ).toBe(
      '{"keySchemaVersion":1,"kind":"app-page","pathname":"/blog/first","route":"/blog/[slug]"}',
    );
    expect(canonicalEntryMaterial({ kind: 'app-page', route: '/', pathname: '/' })).toContain(
      '"pathname":"/"',
    );
  });

  it('separates unbuilt Route Handler keys by render origin without changing the build key', async () => {
    const entry = { kind: 'app-route' as const, route: '/daily/[id]', pathname: '/daily/a' };
    const first = await deriveEntry(SCOPE, { ...entry, fallbackOrigin: 'https://a.test' });
    const second = await deriveEntry(SCOPE, { ...entry, fallbackOrigin: 'https://b.test' });
    const build = await deriveEntry(SCOPE, entry);
    expect(new Set([build.entryId, first.entryId, second.entryId]).size).toBe(3);
    expect(first.keyDescriptor).toStrictEqual(entry);
    expect(
      entryDescriptorSchema.parse({ ...entry, fallbackOrigin: 'https://a.test' }),
    ).toStrictEqual(entry);
    expect(canonicalEntryMaterial(entry)).toBe(
      '{"keySchemaVersion":1,"kind":"app-route","pathname":"/daily/a","route":"/daily/[id]"}',
    );
  });

  it('give the same digest to the same descriptor and different ones to different material', async () => {
    const first = await cacheKeyDigestOf({
      kind: 'app-page',
      route: '/blog/[slug]',
      pathname: '/blog/first',
    });
    const again = await cacheKeyDigestOf({
      kind: 'app-page',
      pathname: '/blog/first',
      route: '/blog/[slug]',
    });
    const other = await cacheKeyDigestOf({
      kind: 'app-page',
      route: '/blog/[slug]',
      pathname: '/blog/second',
    });
    const route = await cacheKeyDigestOf({
      kind: 'app-route',
      route: '/blog/[slug]',
      pathname: '/blog/first',
    });

    expect(again).toBe(first);
    expect(other).not.toBe(first);
    expect(route).not.toBe(first);
  });

  it('never cross a scope, even for the same digest', async () => {
    const digest = await cacheKeyDigestOf({ kind: 'app-page', route: '/', pathname: '/' });
    const mine = await entryIdFor(SCOPE, 'app-page', digest);
    const theirs = await entryIdFor(OTHER_SCOPE, 'app-page', digest);

    expect(isId('ent', mine)).toBe(true);
    expect(theirs).not.toBe(mine);
    await expect(entryIdFor(SCOPE, 'app-page', digest)).resolves.toBe(mine);
  });

  it('describe a route entry without header or query values', async () => {
    const derived = await deriveEntry(
      SCOPE,
      { kind: 'pages', route: '/legacy/[slug]', pathname: '/legacy/one' },
      ['slug'],
    );

    expect(derived.keyDescriptor).toStrictEqual({
      kind: 'pages',
      route: '/legacy/[slug]',
      pathname: '/legacy/one',
      allowQuery: ['slug'],
    });
    expect(derived.cacheKeyDigest).toMatch(/^[0-9a-f]{64}$/u);
  });

  it('describe a data entry by kind and handler, never by its key', async () => {
    const key = 'https://api.example.test/secret?token=hunter2';
    const derived = await deriveEntry(SCOPE, { kind: 'data:use-cache', handler: 'remote', key });
    const digest = await cacheKeyDigestOf({ kind: 'data:use-cache', handler: 'remote', key });

    expect(derived.keyDescriptor).toStrictEqual({ kind: 'data:use-cache', handler: 'remote' });
    expect(JSON.stringify(derived)).not.toContain('hunter2');
    expect(derived.cacheKeyDigest).toBe(digest);
  });
});

describe('tags', () => {
  it('derives the tags Next.js does for a page', () => {
    expect(implicitTagsFor('/blog/[slug]/page', '/blog/first')).toStrictEqual([
      '_N_T_/layout',
      '_N_T_/blog/layout',
      '_N_T_/blog/[slug]/layout',
      '_N_T_/blog/[slug]/page',
      '_N_T_/blog/first',
    ]);
    // The root gets its `/index` twin, and a class shell (unresolved params) gets no pathname tag.
    expect(implicitTagsFor('/page', '/')).toStrictEqual([
      '_N_T_/layout',
      '_N_T_/page',
      '_N_T_/',
      '_N_T_/index',
    ]);
    expect(implicitTagsFor('/blog/[slug]/page')).not.toContain('_N_T_/blog/[slug]');
  });

  it('starts from the app path Next.js keeps for a route, which a Pages route does not have', () => {
    expect(appPathFor('app-page', '/blog/[slug]')).toBe('/blog/[slug]/page');
    expect(appPathFor('app-page', '/')).toBe('/page');
    expect(appPathFor('app-route', '/api/feed')).toBe('/api/feed/route');
    expect(appPathFor('pages', '/legacy/[slug]')).toBe('/legacy/[slug]');
    expect(implicitTagsFor(appPathFor('app-page', '/'), '/')).toContain('_N_T_/index');
  });

  it('uses grouped source tags only for their matching route and leaf', () => {
    const tags = [
      '_N_T_/(other)/info/page',
      '_N_T_/(api)/blog/[slug]/route',
      '_N_T_/blog/(public)/(posts)/[slug]/page',
    ];
    expect(appPathFor('app-page', '/blog/[slug]', tags)).toBe('/blog/(public)/(posts)/[slug]/page');
    expect(appPathFor('app-route', '/blog/[slug]', tags)).toBe('/(api)/blog/[slug]/route');
    expect(appPathFor('app-page', '/blog', tags)).toBe('/blog/page');
    expect(appPathFor('app-page', '/', ['_N_T_/(shop)/page'])).toBe('/(shop)/page');
  });

  it('omits parallel slots for matching while keeping an intercepted page distinct', () => {
    const modal = '/(gallery)/feed/@modal/(.)photo/[id]/page';
    const tags = [`_N_T_${modal}`, '_N_T_/@stats/feed/page'];
    expect(appPathFor('app-page', '/feed', tags)).toBe('/@stats/feed/page');
    expect(appPathFor('app-page', '/feed/(.)photo/[id]', tags)).toBe(modal);
    expect(appPathFor('app-page', '/feed/photo/[id]', tags)).toBe('/feed/photo/[id]/page');
  });

  it('reads a cache tags header in order, once each', () => {
    expect(parseCacheTagsHeader('posts, _N_T_/layout,,posts , post:1')).toStrictEqual([
      'posts',
      '_N_T_/layout',
      'post:1',
    ]);
    expect(parseCacheTagsHeader(undefined)).toStrictEqual([]);
  });

  it('tells an explicit tag from one Next.js derived', () => {
    expect(tagKindOf('posts')).toBe('next-explicit');
    expect(tagKindOf('_N_T_/blog/layout')).toBe('next-implicit');
  });
});

describe('storage keys', () => {
  it('name what the edge, the gateway and the index each read', () => {
    expect(kvGenerationKey(SCOPE, 'ent_1')).toBe(`gen:${SCOPE}:ent_1`);
    expect(kvDataKey(SCOPE, SHA)).toBe(`data:${SCOPE}:${SHA}`);
    expect(kvScopeKey(SCOPE)).toBe(`scope:${SCOPE}`);
    expect(r2BlobKey(SCOPE, SHA)).toBe(`cache/${SCOPE}/blobs/${SHA}`);
    expect(r2RecordPrefix(SCOPE)).toBe(`cache/${SCOPE}/records/`);
    expect(r2RecordKey(SCOPE, SEVEN)).toBe(`cache/${SCOPE}/records/000000000007.json`);
    expect(r2EventPayloadKey(SCOPE, 'evt_1')).toBe(`cache/${SCOPE}/events/evt_1.json`);
  });

  it('orders records by revision when listed by name', () => {
    const listed = [1, TEN, 2, HUNDRED]
      .map((revision) => r2RecordKey(SCOPE, revision))
      .toSorted(compareCodeUnits);

    expect(listed).toStrictEqual(
      [1, 2, TEN, HUNDRED].map((revision) => r2RecordKey(SCOPE, revision)),
    );
  });
});
