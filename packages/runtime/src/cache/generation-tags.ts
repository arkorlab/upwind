import { type Prerender, standsForClass } from '@stayingupwind/core/bundle';
import {
  appPathFor,
  type GenerationTag,
  IMPLICIT_TAG_PREFIX,
  implicitTagsFor,
  parseCacheTagsHeader,
  type RouteEntryDescriptor,
  sharedShellTagOf,
  tagKindOf,
} from '@stayingupwind/core/cache';

import { usesLiveGet } from '../generation-source.ts';
import { isClassShell } from '../store.ts';
import type { CapturedRender } from './capture.ts';
import { nowMs } from './clock.ts';
import type { CurrentGeneration } from './current.ts';
import { hostTagsOf } from './host-tags.ts';
import { RegenerationError } from './lease.ts';
import type { CacheRuntime } from './runtime.ts';
import { refusedTags } from './tag-bounds.ts';
import { recordValidity } from './tags.ts';

/** A manual refresh at one live origin must leave other origins' entries alone. */
export function liveGetTagOf(entryId: string): string {
  return `${IMPLICIT_TAG_PREFIX}upwind:live-get:${entryId}`;
}

/**
 * A deferred manual refresh must renew persisted fetch data too. Check both
 * the immediate local mark and the record returned after a restart. A normal
 * expiry keeps the data cache's independent lifetime.
 */
export function needsRouteDataRefresh(
  runtime: CacheRuntime,
  descriptor: RouteEntryDescriptor,
  current: CurrentGeneration,
): boolean {
  if (!usesLiveGet(descriptor)) return false;
  const { header } = current.pack;
  const marked = recordValidity(runtime.tags, {
    tags: [liveGetTagOf(current.entryId)],
    timestamp: header.cacheTimestamp ?? header.producedAt ?? 0,
    invalidation: header.invalidation,
    now: nowMs(),
  });
  return marked === 'expired';
}

/** Use the selected build's classification only when it describes this exact entry. */
export function generationClassShell(
  descriptor: RouteEntryDescriptor,
  shell: Prerender | undefined,
): boolean {
  return shell?.route === descriptor.route && shell.pathname === descriptor.pathname
    ? standsForClass(shell)
    : isClassShell(descriptor.pathname, descriptor.route);
}

/**
 * The render's tags and the implicit identities under which its entry can be invalidated, as the
 * host keeps them (`hostTagsOf`).
 */
export function generationTagValues(
  descriptor: RouteEntryDescriptor,
  render: CapturedRender,
  entryId: string,
  isClass = descriptor.kind !== 'pages' && isClassShell(descriptor.pathname, descriptor.route),
): Set<string> {
  const recorded = parseCacheTagsHeader(render.headers['x-next-cache-tags']);
  const concrete = isClass ? undefined : descriptor.pathname;
  const implicit =
    descriptor.kind === 'pages'
      ? []
      : implicitTagsFor(appPathFor(descriptor.kind, descriptor.route, recorded), concrete);
  const values = new Set(recorded);
  for (const value of implicit) {
    values.add(value);
  }
  // This identity survives a new render becoming complete: the immutable build still selects
  // the shared entry for later manual revalidation, even when that generation needs no resume.
  if (isClass && descriptor.kind === 'app-page') {
    values.add(sharedShellTagOf(entryId));
  }
  if (usesLiveGet(descriptor)) values.add(liveGetTagOf(entryId));
  return new Set(hostTagsOf([...values]));
}

/** Refuse the render's tags before uploading, keeping the pathname and refusal code on its attempt. */
export function generationTags(
  descriptor: RouteEntryDescriptor,
  render: CapturedRender,
  entryId: string,
  isClass: boolean | undefined,
): GenerationTag[] {
  const values = [...generationTagValues(descriptor, render, entryId, isClass)];
  const refused = refusedTags(values);
  if (refused !== undefined) {
    throw new RegenerationError(`the render of ${descriptor.pathname} ${refused.message}`, {
      code: refused.code,
    });
  }
  return values.map((value) => ({ kind: tagKindOf(value), value }));
}
