import {
  pagesDataPathnameUnder,
  type Prerender,
  queryDependent,
  routeBodyUsesBuildHeaders,
  sharedShellPathname,
  terminalShellPathname,
} from '@stayingupwind/core/bundle';
import {
  appPathFor,
  deriveEntry,
  IMPLICIT_TAG_PREFIX,
  implicitTagsFor,
  normalizeRoutePathname,
  type RouteEntryDescriptor,
  sharedShellTagOf,
} from '@stayingupwind/core/cache';
import { withDeadline } from '@stayingupwind/core/util';

import { forgetDynamic } from '../dynamic-misses.ts';
import { nodeHandlerOf } from '../entries.ts';
import { descriptorFor, usesLiveGet } from '../generation-source.ts';
import { escapedNameOf } from '../name-spellings.ts';
import { elsewhere } from '../placement.ts';
import { staticRenderParameters } from '../route-parameters.ts';
import {
  completedShell,
  entrypointKindOf,
  findShell,
  getStore,
  queryCompletedShell,
  type Store,
} from '../store.ts';
import { nowMs } from './clock.ts';
import { requestContext } from './context.ts';
import { currentGeneration } from './current.ts';
import { generationClassShell, liveGetTagOf } from './generation-tags.ts';
import { invalidateNow } from './handlers.ts';
import { publishingKeyOf } from './publishing.ts';
import { regenerate } from './regenerate.ts';
import type { CacheRuntime } from './runtime.ts';

/**
 * What a Pages Router `res.revalidate(urlPath)` does here: the page at that path is regenerated
 * now, as a manual attempt, and the call returns once the new generation is published. Next.js
 * reaches this through the router server methods it expects a server to provide; without a cache
 * the call is answered and nothing happens, as it would be with none.
 *
 * Anything but a published generation throws — a render with nothing to publish, an attempt
 * already holding the lease, a refusal. The caller is a webhook or a route that answers its own
 * caller once this resolves, and what it would be saying is that the page has been revalidated.
 *
 * Except for a page another app Function holds, in a build split across several: that one is
 * invalidated rather than rendered here, and is rendered by its own Function when next asked for.
 * An unbuilt Route Handler with no public origin on Node also waits for its next live GET.
 * A page a reusable terminal shell stands for is regenerated as that shell, which its class shares;
 * an entry of the page's own, where it has one, is then invalidated by the page's tags.
 */

interface RevalidateInput {
  readonly urlPath: string;
  readonly opts?: { readonly unstable_onlyGenerated?: boolean };
}

/** The API accepts both app-relative and public paths. The build records the public name. */
function publicPath(basePath: string, urlPath: string): string {
  const path = urlPath.split('?', 1)[0] ?? urlPath;
  if (basePath === '' || path === basePath || path.startsWith(`${basePath}/`)) return path;
  return path === '/' ? basePath : basePath + path;
}

/**
 * The tags a page at `pathname` is cached under as itself, as `revalidatePath` names them — and, in
 * an application that keeps its pages at a trailing slash (`trailingSlash`), as an entry rendered
 * for a request at that spelling is tagged: a regeneration names its entry by the pathname the edge
 * asked for, slash and all (`generationTagValues`).
 */
function pathTags(store: Store, pathname: string): string[] {
  const tags = [`${IMPLICIT_TAG_PREFIX}${pathname}`];
  if (pathname === '/') {
    tags.push(`${IMPLICIT_TAG_PREFIX}/index`);
  } else if (store.manifest.config.trailingSlash) {
    tags.push(`${IMPLICIT_TAG_PREFIX}${pathname}/`);
  }
  return tags;
}

/** The precedence of a route segment in Next.js's route tree (`sorted-routes.ts`). */
const OPTIONAL_CATCH_ALL_RANK = 3;

/** A literal segment sorts before a parameter, a catch-all and an optional catch-all. */
function segmentKind(segment: string): number {
  if (!segment.startsWith('[') || !segment.endsWith(']')) return 0;
  if (segment.startsWith('[[...') && segment.endsWith(']]')) return OPTIONAL_CATCH_ALL_RANK;
  return segment.startsWith('[...') ? 2 : 1;
}

/**
 * Next.js walks literal children before dynamic, catch-all and optional catch-all children, at
 * each level. Counting literals over the whole route would put `/[id]/edit` before `/blog/[...all]`,
 * though `/blog/edit` belongs to the latter. A route itself precedes any of its children.
 */
function compareRoutes(left: readonly string[], right: readonly string[]): number {
  // eslint-disable-next-line unicorn/prefer-iterator-zip -- Iterator.zip is not in this runtime's ES2024 library.
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const a = left[index] ?? '';
    const b = right[index] ?? '';
    const kind = segmentKind(a) - segmentKind(b);
    if (kind !== 0) return kind;
    if (a !== b && segmentKind(a) === 0) return a < b ? -1 : 1;
  }
  return left.length - right.length;
}

/**
 * The manifest's shells are concrete prerenders first, then templates, not route precedence.
 * Prepare that precedence only for the first manual revalidation of an immutable deployment;
 * ordinary renders pay nothing for it and later calls reuse it.
 */
const routesByStore = new WeakMap<Store, readonly string[]>();

/** The deployment's source routes in precedence order, reused by later manual revalidations. */
function orderedRoutes(store: Store): readonly string[] {
  let routes = routesByStore.get(store);
  if (routes === undefined) {
    routes = [...store.shellsByRoute.keys()]
      .map((route) => ({ route, segments: route.split('/') }))
      .toSorted((a, b) => compareRoutes(a.segments, b.segments))
      .map(({ route }) => route);
    routesByStore.set(store, routes);
  }
  return routes;
}

/**
 * The class a page's manual revalidation regenerates in its place, where its members share the
 * class's entry: a built, resumable class, which leaves the visitor's dynamic tail unresolved
 * during regeneration (`sharedShellPathname`), or a terminal shell keyed by the parameters it
 * leaves open, whose entry answers every member as it is (`terminalShellPathname`). `next start`
 * regenerates that shell's entry for a member's `res.revalidate` too: "explicit revalidation skips
 * that path, so it must write the source key here" (`build/templates/app-page-runtime.ts`).
 * Regenerated as the member instead, it was published under a pathname no request reads, and the
 * call said the page had been revalidated.
 */
function sharedPathname(store: Store, shell: Prerender): string | undefined {
  return store.manifest.config.cacheComponents === true &&
    entrypointKindOf(store, shell.route) === 'app-page'
    ? (sharedShellPathname(shell) ?? terminalShellPathname(shell))
    : undefined;
}

function manualPathname(store: Store, shell: Prerender, pathname: string): string {
  return (
    sharedPathname(store, shell) ??
    queryCompletedShell(shell, pathname) ??
    completedShell(shell, pathname)
  );
}

/** The build output for a manual revalidation, in the same precedence as an incoming request. */
function routeOf(store: Store, pathname: string): Prerender | undefined {
  const named = store.prerendersByPathname.get(pathname);
  // The router resolves a closed route's concrete page by name before its dynamic routes. Open
  // fallback seeds are not in pathnames: one of those must still yield to a more specific route.
  if (named !== undefined && store.pathnames.includes(pathname)) {
    const shell = findShell(store, named.route, pathname);
    if (shell?.id === named.id) {
      return shell;
    }
  }
  for (const route of orderedRoutes(store)) {
    const shell = findShell(store, route, pathname);
    if (shell !== undefined) {
      return shell;
    }
  }
  return undefined;
}

/**
 * `pathname` as a request's URL carries it, escaped where URLs escape (`/caf%C3%A9`, `/a%20b`): the
 * spelling an entry rendered for that request is named by (`targetOf`, in `generations.ts`).
 */
function urlSpelling(pathname: string): string {
  if (!pathname.startsWith('/')) return pathname;
  try {
    return new URL(`https://spelling.invalid${pathname}`).pathname;
  } catch {
    return pathname;
  }
}

/**
 * A page a shared shell stands for may also hold an entry of its own, rendered for its parameters
 * where a host asked for one (`CACHE_UPGRADE_HEADER`), which publishing the shared shell does not
 * replace. Once it is published, that entry is invalidated by the page's own tags, as for a page in
 * another Function — never by the shared identity, whose new generation is in place. At each of its
 * `spellings`: the one asked and the one its request's URL carries, which an entry of its own was
 * made under — an escaped one, of a value that reads as the shell's placeholder, among them — and
 * the name the build gives it. Never by a
 * tag the shell carries itself: a page spelled as one of its route's layouts (`/blog/layout`, of
 * `/blog/[slug]`) is tagged as that layout is, and invalidated by it, would take the shell just
 * published, and every page under the layout, with it; such a page's own entry keeps its lifetime.
 */
async function invalidateOwnEntry(
  runtime: CacheRuntime,
  store: Store,
  spellings: readonly string[],
  shell: RouteEntryDescriptor,
): Promise<void> {
  const carried = new Set(implicitTagsFor(appPathFor(shell.kind, shell.route)));
  const own = new Set(
    spellings
      .filter((spelling) => spelling !== shell.pathname)
      .flatMap((spelling) => pathTags(store, spelling))
      .filter((tag) => !carried.has(tag)),
  );
  if (own.size > 0) {
    await invalidateNow(runtime, [...own]);
  }
}

function requestedPath(store: Store, asked: string): string {
  const name = escapedNameOf(store, asked) ?? asked;
  // Use the same built name and trailing-slash normalization as routing and the entry's key.
  // This is the concrete request path, distinct from the class a blocking shell completes to.
  return normalizeRoutePathname(
    name.length > 1 && name.endsWith('/') ? (store.slashSpellings.get(name) ?? name) : name,
  );
}

/** A fallback pattern alone says nothing about whether this member has been visited. */
async function alreadyGenerated(
  runtime: CacheRuntime,
  waitUntil: (promise: Promise<unknown>) => void,
  descriptor: RouteEntryDescriptor,
  shell: Prerender,
): Promise<boolean> {
  if (shell.body !== undefined && shell.pathname === descriptor.pathname) return true;
  const found = await currentGeneration(runtime, descriptor, nowMs(), waitUntil);
  // An existing generation counts even when stale. An unavailable record is no proof of absence.
  if (found.kind === 'unavailable' || (found.kind === 'none' && found.newerUnavailable === true)) {
    throw new Error(`revalidate: could not verify the generation of ${descriptor.pathname}`);
  }
  return found.kind === 'generation';
}

interface ManualEntry {
  readonly shell: Prerender;
  readonly descriptor: RouteEntryDescriptor;
}

function manualEntry(
  store: Store,
  pathname: string,
  onlyGenerated: boolean,
  input: { readonly request: Request; readonly cache: CacheRuntime },
): ManualEntry | undefined {
  const shell = routeOf(store, pathname);
  if (shell !== undefined) {
    const descriptor = descriptorFor(store, shell.route, pathname, input);
    if (descriptor.kind !== 'app-route') {
      return {
        shell,
        descriptor: { ...descriptor, pathname: manualPathname(store, shell, pathname) },
      };
    }
    // A request for a handler can only read a generation keyed by its full pathname.
    if (routeBodyUsesBuildHeaders(shell) && !queryDependent(shell, shell.route, pathname))
      return { shell, descriptor };
  }
  // Next.js accepts a 404 from the internal request with this option (NextServer.revalidate).
  if (onlyGenerated) return undefined;
  throw new Error(`revalidate: no page answers ${pathname}`);
}

// A read hold can be zero while the first write is still publishing.
// Bound that wait separately so a refresh cannot silently skip a pending GET.
const FIRST_GET_PUBLISH_MS = 5000;

/**
 * A manual refresh can follow the first GET's last byte while the same
 * isolate is still publishing it. Order the refresh after that write, before
 * testing onlyGenerated or asking for the lease. The old render never answers
 * the refresh. Bound the wait in case the first request was cancelled.
 */
async function afterFirstGet(
  runtime: CacheRuntime,
  descriptor: RouteEntryDescriptor,
): Promise<void> {
  if (descriptor.kind !== 'app-route' || runtime.publishing.size === 0) return;
  const key = await publishingKeyOf(runtime, descriptor);
  const first = key === undefined ? undefined : runtime.publishing.get(key);
  if (first?.needsCurrentPull === true)
    await withDeadline(first.published, FIRST_GET_PUBLISH_MS, 'first GET publication');
}

/** A generated-only request can skip a path. A live origin can only invalidate it. */
async function needsManualRender(
  runtime: CacheRuntime,
  waitUntil: (promise: Promise<unknown>) => void,
  { descriptor, shell }: ManualEntry,
  onlyGenerated: boolean,
): Promise<boolean> {
  await afterFirstGet(runtime, descriptor);
  if (onlyGenerated && !(await alreadyGenerated(runtime, waitUntil, descriptor, shell)))
    return false;
  if (!usesLiveGet(descriptor)) return true;
  // An API request does not establish a public origin for a different
  // route. Retire the GET now. Its next live request supplies its own URL.
  const { entryId } = await deriveEntry(runtime.scopeId, descriptor);
  await invalidateNow(runtime, [liveGetTagOf(entryId)]);
  forgetDynamic(runtime, descriptor);
  return false;
}

export async function platformRevalidate(input: RevalidateInput): Promise<void> {
  const context = requestContext();
  if (context?.runtime === undefined) {
    return;
  }
  const { runtime } = context;
  const store = getStore();
  const asked = publicPath(store.manifest.config.basePath, input.urlPath);
  const pathname = requestedPath(store, asked);
  const onlyGenerated = input.opts?.unstable_onlyGenerated === true;
  const selected = manualEntry(store, pathname, onlyGenerated, {
    request: context.request,
    cache: runtime,
  });
  if (
    selected === undefined ||
    !(await needsManualRender(runtime, context.waitUntil, selected, onlyGenerated))
  )
    return;
  const { shell, descriptor } = selected;
  // A page on the edge runtime has no generation to make: nothing here captures its render.
  const handler = await nodeHandlerOf(context.tables, descriptor.route);
  const shared = sharedPathname(store, shell) === descriptor.pathname;
  const tags = async (): Promise<string[]> => {
    const values = pathTags(store, pathname);
    if (shared) {
      const { entryId } = await deriveEntry(runtime.scopeId, descriptor);
      values.push(sharedShellTagOf(entryId));
    }
    return values;
  };
  if (handler === undefined) {
    // A page in another app Function, where a build split its routes across several: an App
    // Router page a Pages Router handler asks for, since the Pages Router travels whole
    // (`split.ts`). This Function cannot render it, nor ask the one that holds it to; it is
    // invalidated instead, as `revalidatePath` invalidates a page, and rendered anew by its own
    // Function for the next request that asks for it.
    // A route on the edge runtime has no generation to invalidate, here or there.
    const entry = store.manifest.entrypoints.find((one) => one.id === descriptor.route);
    if (entry?.runtime === 'edge' || elsewhere(store, descriptor.route) === undefined) {
      throw new Error(`revalidate: no Node.js entrypoint for ${descriptor.route}`);
    }
    await invalidateNow(context.runtime, await tags());
    return;
  }
  // The previous generation stays servable if this local attempt fails. Other isolates learn a
  // successful publication through their normal record refresh, as for any manual regeneration.
  const parameters = staticRenderParameters(store, descriptor.route, descriptor.pathname);
  const targetShell = findShell(store, descriptor.route, descriptor.pathname);
  const outcome = await regenerate({
    runtime: context.runtime,
    request: context.request,
    handler,
    target: {
      descriptor,
      isClass: generationClassShell(descriptor, targetShell),
      reason: 'manual',
      retirementTags: tags,
      allowHeader: targetShell?.allowHeader,
      dataPathname:
        descriptor.kind === 'pages'
          ? pagesDataPathnameUnder(store.manifest.buildId, store.manifest.config.basePath, pathname)
          : undefined,
      ...parameters,
    },
    staticPagesManifest: store.manifest,
    previewToken: store.manifest.bypassToken,
    waitUntil: context.waitUntil,
    run: context.run,
  });
  // A private GET waited for the former shared answer to be retired under the lease.
  if (outcome.kind === 'skipped' && outcome.privateRoute === true) return;
  // A regeneration answers once its render is made; this caller is the one that waits for the
  // commit behind it, since what it answers its own caller is that the page has been published.
  const published = outcome.kind === 'accepted' ? await outcome.published : outcome;
  if (published.kind !== 'published') {
    throw new Error(`revalidate: ${pathname} was not regenerated (${published.kind})`);
  }
  forgetDynamic(runtime, descriptor);
  if (descriptor.kind === 'app-route' && published.record !== undefined) {
    // A successful API response can be followed immediately by a GET that the edge answers
    // itself. Retire only records older than the publication, without invalidating it at the host.
    context.invalidated.retireBefore(published.record);
  }
  if (shared) {
    const spellings = [
      normalizeRoutePathname(asked),
      normalizeRoutePathname(urlSpelling(asked)),
      pathname,
    ];
    await invalidateOwnEntry(context.runtime, store, spellings, descriptor);
  }
}
