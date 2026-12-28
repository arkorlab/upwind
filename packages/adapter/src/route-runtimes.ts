import path from 'node:path';

import { compareCodeUnits } from '@stayingupwind/core/util';

import type { NativeAddonEntryTrace } from './native-addons.ts';

/**
 * The runtimes of Next.js that render a route: it ships them compiled, a file for each kind of route,
 * and the route's own code is loaded into one.
 *
 * They are most of what is in the Function of a small application, a megabyte that is the same in
 * every Function of every build, and were parsed and minified again for each. So they are compiled
 * apart from the bundle, as the build's own files are (`compiled-files.ts`), and kept for the build
 * after.
 */
export const ROUTE_RUNTIME =
  /[/\\]next-server[/\\](?<kind>app-page|app-route|pages|pages-api)(?:-turbo)?(?:-experimental)?\.runtime\.prod\.js$/u;

/** The ones that the traces of a Function's routes name: what is loaded, and what may be. */
export function tracedRuntimes(traces: readonly NativeAddonEntryTrace[]): string[] {
  const runtimes = new Set<string>();
  for (const { assets } of traces) {
    for (const file of Object.values(assets)) if (ROUTE_RUNTIME.test(file)) runtimes.add(file);
  }
  return [...runtimes].toSorted(compareCodeUnits);
}

/** The kind of route a file of the build holds, as Next.js names the runtime of it. */
function kindOf(name: string): string | undefined {
  if (name.startsWith('server/app/')) return name.endsWith('/route.js') ? 'app-route' : 'app-page';
  if (name.startsWith('server/pages/api/')) return 'pages-api';
  return name.startsWith('server/pages/') ? 'pages' : undefined;
}

/**
 * Of the runtimes, those the routes at `entries` are rendered by. Every one of those loads its own,
 * so they can be compiled before anything has asked for them.
 */
export function runtimesOf(
  entries: readonly string[],
  distDir: string,
  runtimes: readonly string[],
): string[] {
  const kinds = new Set(
    entries.map((file) => kindOf(path.relative(distDir, file).split(path.sep).join('/'))),
  );
  return runtimes.filter((file) => kinds.has(ROUTE_RUNTIME.exec(file)?.groups?.['kind']));
}
