import { packPrerenders, type Prerender } from '@stayingupwind/core/bundle';
import { deriveEntry, policyFromCacheControl } from '@stayingupwind/core/cache';
import { vi } from 'vitest';

import type { CurrentSummary } from '../src/cache/host.ts';
import type { CacheRuntime } from '../src/cache/runtime.ts';
import type { FakeAuthority } from './authority.ts';
import { manifestOf, NOW, SCOPE } from './pages-isr-fixtures.ts';

export const DAILY = '/daily/[id]';
export const LOCALIZED = '/fr/daily/[id]';
export const FEED = '/feed';
export const LIVE = '/live/[id]';
export const VARY = '/filtered/[id]';
export const CATALOG = '/catalog/[id]';
export const routes = [DAILY, LOCALIZED, FEED, LIVE, VARY, CATALOG];

// Next.js classifies the built body, but emits a bodyless, unclassified output for the
// generateStaticParams fallback. A dynamic handler without that output must stay dynamic.
export function routeHandlerManifest(): Buffer<ArrayBuffer> {
  const prerenders: Prerender[] = [
    {
      id: FEED,
      pathname: FEED,
      route: FEED,
      parentOutputId: FEED,
      groupId: 1,
      routeType: 'route',
      compute: 'static',
      response: 'complete',
      initialRevalidate: 3600,
      body: { sha256: 'a'.repeat(64), byteLength: 4, contentType: 'application/json' },
    },
    {
      id: DAILY,
      pathname: DAILY,
      route: DAILY,
      parentOutputId: DAILY,
      groupId: 2,
      allowQuery: ['nxtPid'],
      allowHeader: [
        'Host',
        'x-matched-path',
        'x-prerender-revalidate',
        'x-prerender-revalidate-if-generated',
        'x-next-revalidated-tags',
        'x-next-revalidate-tag-token',
      ],
      bypassFor: [{ type: 'header', key: 'x-preview' }],
    },
    {
      id: LOCALIZED,
      pathname: LOCALIZED,
      route: DAILY,
      parentOutputId: DAILY,
      groupId: 2,
      allowQuery: ['nxtPid'],
    },
    {
      id: VARY,
      pathname: VARY,
      route: VARY,
      parentOutputId: VARY,
      groupId: 3,
      allowQuery: ['nxtPid', 'language'],
    },
    {
      id: CATALOG,
      pathname: CATALOG,
      route: CATALOG,
      parentOutputId: CATALOG,
      groupId: 4,
      allowQuery: ['nxtPid'],
      allowHeader: ['Host', 'X-Catalog-Language'],
    },
    {
      id: '/catalog/built',
      pathname: '/catalog/built',
      route: CATALOG,
      parentOutputId: CATALOG,
      groupId: 4,
      routeType: 'route',
      compute: 'static',
      response: 'complete',
      body: { sha256: 'b'.repeat(64), byteLength: 4, contentType: 'application/json' },
      allowHeader: ['x-catalog-language'],
    },
  ];
  const entrypoints = routes.map((id) => ({ id, pathname: id, kind: 'app-route' }));
  const manifest = {
    ...manifestOf(),
    bypassToken: 'draft-token',
    config: { ...manifestOf().config, i18n: { locales: ['en', 'fr'], defaultLocale: 'en' } },
    entrypoints,
    prerenders: packPrerenders(prerenders),
  };
  return Buffer.from(JSON.stringify(manifest));
}

/** KV still says absent for a path that another isolate has already published. */
export async function publishedElsewhere(
  authority: FakeAuthority,
  cache: CacheRuntime,
): Promise<{
  record: Uint8Array;
  body: { path: string; count: number };
  current: CurrentSummary;
}> {
  const descriptor = { kind: 'app-route', route: DAILY, pathname: '/daily/new' } as const;
  const { entryId } = await deriveEntry(SCOPE, descriptor);
  const body = { path: descriptor.pathname, count: 99 };
  const current = {
    generationId: 'generation-1',
    seq: 1,
    policy: policyFromCacheControl({ revalidate: 3600 }),
    cacheTimestamp: NOW,
    condemned: null,
    status: 200,
  };
  await authority.record(
    descriptor,
    { ...current, headers: { 'content-type': 'application/json' }, tags: [] },
    new TextEncoder().encode(JSON.stringify(body)),
    'runtime',
  );
  const record = await cache.host.readRecord(entryId);
  if (record === undefined) throw new Error('missing published GET');
  vi.spyOn(cache.host, 'readRecord').mockResolvedValue(undefined);
  return { record, body, current };
}
