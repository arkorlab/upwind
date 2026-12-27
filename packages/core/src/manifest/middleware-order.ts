import { localeRedirectOf } from '../request/locale-redirect.ts';
import { pathIsReserved, type ReservedRules } from './reserved.ts';
import type { HeaderRule, ProjectManifest, ReservedRoute } from './schema.ts';

/**
 * Which rules of `next.config` a request is asked before the application's middleware runs for it,
 * and which once it ran.
 *
 * Next.js's router answers a redirect before it runs the middleware at all, judged on the request as
 * the client sent it, and asks none of what the middleware made of the request
 * (`proxy.mdx#execution-order`, `resolve-routes.ts`). Asked of both, an application that redirects
 * `/en/:path*` to `/:path*` and has its middleware rewrite `/about` to `/en/about` sent a visitor of
 * `/about` to `/about` for ever; and one with `trailingSlash` answered a rewrite to `/docs/about` with
 * the redirect that gives a visitor's own path its slash.
 *
 * With `i18n`, the redirect of the root to the locale a visitor prefers (`localeRedirectOf`) is one of
 * them, which no rule of the manifest stands for.
 *
 * The Functions of an earlier adapter (`routesAsWritten`) answer a redirect ahead of the middleware as
 * well, for a request they are handed whole. Told the middleware ran, they ask the redirects of what
 * it left, whatever the edge asked before. So a request one claims is handed on before the middleware
 * is run for it there too, and only once it ran does the edge go on asking what they ask.
 */

interface Ordered {
  /** The redirects ahead of the middleware; `undefined` for a manifest that has none. */
  readonly ahead: ReservedRules | undefined;
  /** The manifest without them, where its Functions ask no redirect once the middleware ran. */
  readonly after: ProjectManifest;
}

const orderedOf = new WeakMap<ProjectManifest, Ordered>();

/**
 * The redirects of a manifest that marks none of its rules as one (`beforeMiddleware`): it carries
 * each as the rule that sets its `Location` besides, ahead of the middleware by its phase, or by none
 * where it says none of any rule. A rule of `headers()` that sets one reads the same, and the
 * Function, handed the request whole, runs the middleware for it itself.
 */
function unmarkedRedirects({ headerRules = [] }: ProjectManifest): HeaderRule[] {
  return headerRules.filter(({ headers, phase = 'beforeMiddleware' }) => {
    return (
      phase === 'beforeMiddleware' &&
      Object.keys(headers).some((name) => name.toLowerCase() === 'location')
    );
  });
}

function ordered(manifest: ProjectManifest): Ordered {
  let known = orderedOf.get(manifest);
  if (known === undefined) {
    const { localeRouting, reservedRoutes = [], routesAsWritten } = manifest;
    const marked = routesAsWritten === true;
    const redirects: ReservedRoute[] = marked
      ? reservedRoutes.filter((rule) => rule.beforeMiddleware === true)
      : unmarkedRedirects(manifest);
    if (redirects.length === 0 && localeRouting?.detectsLocale !== true) {
      known = { ahead: undefined, after: manifest };
    } else {
      const rest = reservedRoutes.filter((rule) => rule.beforeMiddleware !== true);
      known = {
        ahead: { localeRouting, reservedRoutes: redirects, routesAsWritten },
        after: marked ? { ...manifest, reservedRoutes: rest } : manifest,
      };
    }
    orderedOf.set(manifest, known);
  }
  return known;
}

/**
 * Whether a request the middleware ran for is no redirect's any more: it was asked them all before
 * that, and the deployment's Functions ask none of what the middleware left where they are told so
 * (`REDIRECTS_JUDGED_HEADER`). Not of an earlier adapter's, which ask them again, nor of a manifest
 * with no redirect.
 */
export function judgesRedirectsAhead(manifest: ProjectManifest): boolean {
  return manifest.routesAsWritten === true && ordered(manifest).ahead !== undefined;
}

/**
 * Whether a redirect claims a request ahead of the middleware, which Next.js then runs nothing for:
 * asked of the request as the client sent it.
 */
export function redirectedAhead(manifest: ProjectManifest, url: URL, headers: Headers): boolean {
  const { ahead } = ordered(manifest);
  if (ahead === undefined) {
    return false;
  }
  const { localeRouting } = ahead;
  return (
    (localeRouting !== undefined && localeRedirectOf(localeRouting, url, headers) !== undefined) ||
    pathIsReserved(ahead, url, headers, false)
  );
}

/**
 * The manifest as a request is judged by once the middleware let it on, whether or not it changed
 * it: without the rules ahead of the middleware, which the request was asked before
 * (`redirectedAhead`). The manifest itself where its Functions ask them again
 * (`judgesRedirectsAhead`).
 */
export function manifestAfterMiddleware(manifest: ProjectManifest): ProjectManifest {
  return ordered(manifest).after;
}
