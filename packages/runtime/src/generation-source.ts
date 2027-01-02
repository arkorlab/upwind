import { normalizeRoutePathname, type RouteEntryDescriptor } from '@stayingupwind/core/cache';

import type { Want } from './answers.ts';
import type { RoutedInput } from './serve.ts';
import { entrypointKindOf, type Store } from './store.ts';

const LIVE_ORIGIN_PREFIX = 'live:';

export function usesLiveGet(descriptor: RouteEntryDescriptor): boolean {
  return (
    Object.hasOwn(descriptor, 'fallbackOrigin') &&
    descriptor.fallbackOrigin?.startsWith(LIVE_ORIGIN_PREFIX) === true
  );
}

/** The kind of entry a route makes, from the entrypoint the build recorded for it. */
export function descriptorFor(
  store: Store,
  route: string,
  pathname: string,
  input?: Pick<RoutedInput, 'cache' | 'request'>,
): RouteEntryDescriptor {
  const kind = entrypointKindOf(store, route);
  if (kind !== 'app-route') return { kind: kind === 'pages' ? kind : 'app-page', route, pathname };
  // Built GETs share a seed. For a native fallback, separate the configured
  // public origin from each live origin, even across restarts with a new
  // configuration. A live partition is a cache key only, never a render URL.
  if (
    input?.cache?.fallbackOrigin === undefined ||
    store.prerendersByPathname.get(pathname)?.body !== undefined
  )
    return { kind, route, pathname };
  const fallbackOrigin =
    input.cache.fallbackOrigin ?? LIVE_ORIGIN_PREFIX + new URL(input.request.url).origin;
  return { kind, route, pathname, fallbackOrigin };
}

export interface GenerationSource extends Want {
  readonly route: string;
  /** The entry's pathname: as the seed keyed it, or the member asked for when the build made none. */
  readonly pathname: string;
  /** A page's data route, which the build's generation of the data is read under. */
  readonly dataPathname?: string | undefined;
  /** A version3 Pages loading shell answers a cold HTML visit before its member is generated. */
  readonly pagesFallback?: boolean | undefined;
  /**
   * Without a record: the build's own output answers (`build`), or the entry is rendered now and
   * kept (`render`) — a member of a route the build left to the first request for it — or the
   * build's output answers and the entry is rendered behind it, for the requests after (`behind`):
   * a prefetch of such a member, which a deployment of Next.js answers from the class's own output
   * while it renders the member's, and which is not kept waiting on a render it may never use.
   */
  readonly onMiss: 'build' | 'render' | 'behind';
  /**
   * Told when the entry's record did not come in time and the entry would have been rendered at a
   * miss (`onMiss: 'render'`): the answer is left to the caller, whose render for the request it
   * then is, and a render at a miss says so (`answeredAtMiss`).
   */
  readonly onRenderLeft?: (() => void) | undefined;
  /**
   * Told where the entry's generation, kept past its expiry as its regeneration failed
   * (`keptAnswer`), leads to no output of its own — a build's, whose payload and data the bundle
   * holds — and the caller answers from the build instead: that answer is the kept
   * generation's, and goes out marked so (`keptFromBuild`).
   */
  readonly onKeptFromBuild?: (() => void) | undefined;
}

/** What a request wants of the entry `source` names. */
export function wantOf(source: GenerationSource): Want {
  return {
    representation: source.representation,
    url: source.url,
    prefetch: source.prefetch,
    withheld: source.withheld,
  };
}

/**
 * The same entry, as the cache keys it (`keyDescriptorFor`): a pathname with a trailing slash names
 * the entry without one. The foreground regenerates the entry by the pathname the edge asked for,
 * which keeps the slash in an application that keeps its pages there (`trailingSlash`); the usual
 * path routes it without.
 */
export function sameEntry(a: RouteEntryDescriptor | undefined, b: RouteEntryDescriptor): boolean {
  return (
    a?.kind === b.kind &&
    a.route === b.route &&
    a.fallbackOrigin === b.fallbackOrigin &&
    normalizeRoutePathname(a.pathname) === normalizeRoutePathname(b.pathname)
  );
}

/** Mirror the origin partition in the local entry id memo. */
export function entryMemoKey(descriptor: RouteEntryDescriptor): string {
  const { kind, route, pathname, fallbackOrigin } = descriptor;
  return JSON.stringify(
    fallbackOrigin === undefined
      ? [kind, route, pathname]
      : [kind, route, pathname, fallbackOrigin],
  );
}
