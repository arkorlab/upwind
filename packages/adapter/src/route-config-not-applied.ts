import { type BuildContext, entryIdOf, RSC_SUFFIX } from './collect.ts';
import type { RouteOutput } from './go-route-output.ts';
import type { RuntimeTarget } from './native/target.ts';

/** Enough to find the file that sets it: a root layout sets it for every page of the application. */
const NAMED_ROUTES = 5;

/** What a route finds on each target in the place of what it asked for. */
const INSTEAD = {
  maxDuration: {
    cloudflare:
      'on Cloudflare a request may last as long as its client waits, and its CPU time is what is limited',
    node: 'the server lets a request last as long as it takes, as `next start` does',
  },
  preferredRegion: {
    cloudflare: 'on Cloudflare a Function runs near each visitor',
    node: 'the server runs where you start it',
  },
} as const satisfies Record<string, Readonly<Record<RuntimeTarget, string>>>;

type Setting = keyof typeof INSTEAD;

/** What `preferredRegion` may say without preferring any region. */
const ANY_REGION: ReadonlySet<string> = new Set(['auto', 'global']);

function asks(setting: Setting, { config }: RouteOutput): boolean {
  if (setting === 'maxDuration') return config.maxDuration !== undefined;
  return [config.preferredRegion ?? []].flat().some((region) => !ANY_REGION.has(region));
}

/**
 * The routes that ask for it, each once and under the URL it answers. Next.js hands a page over
 * again for its RSC payload, its data and each of its locales, all from the same source page.
 */
function routesAsking(setting: Setting, outputs: readonly RouteOutput[]): readonly string[] {
  const routes = new Map<string, string>();
  for (const output of outputs) {
    const source = `${output.type} ${output.sourcePage}`;
    if (routes.has(source) || output.pathname.endsWith(RSC_SUFFIX)) continue;
    if (asks(setting, output)) routes.set(source, entryIdOf(output));
  }
  return [...routes.values()];
}

/**
 * The route segment config Next.js leaves to the platform and neither target applies, said rather
 * than dropped: a route that counted on being stopped, or on running beside its database, is
 * otherwise found out in production. Neither has a counterpart to set in its place. Cloudflare
 * limits a request's CPU time and not how long it lasts, and places a whole Worker, not a route.
 */
export function warnOfRouteConfigNotApplied(
  { appPages, appRoutes, pages, pagesApi }: BuildContext['outputs'],
  target: RuntimeTarget,
): void {
  const outputs: readonly RouteOutput[] = [...appPages, ...appRoutes, ...pages, ...pagesApi];
  for (const setting of ['maxDuration', 'preferredRegion'] as const) {
    const routes = routesAsking(setting, outputs);
    if (routes.length === 0) continue;
    const named = routes.slice(0, NAMED_ROUTES).join(', ');
    const unnamed = routes.length - NAMED_ROUTES;
    const all = unnamed > 0 ? `${named} and ${String(unnamed)} more` : named;
    console.warn(
      `@stayingupwind/adapter: \`${setting}\` is not applied: ${INSTEAD[setting][target]}. Set for ${all}.`,
    );
  }
}
