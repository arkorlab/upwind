import { localeRedirectOf } from '../request/locale-redirect.ts';
import { pathIsReserved, type ReservedRules } from './reserved.ts';
import type { ProjectManifest } from './schema.ts';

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
 */

interface Ordered {
  /** The redirects ahead of the middleware; `undefined` for a manifest that says it of none. */
  readonly ahead: ReservedRules | undefined;
  /** The manifest without them. */
  readonly after: ProjectManifest;
}

const orderedOf = new WeakMap<ProjectManifest, Ordered>();

function ordered(manifest: ProjectManifest): Ordered {
  let known = orderedOf.get(manifest);
  if (known === undefined) {
    const { localeRouting, reservedRoutes = [], routesAsWritten } = manifest;
    const ahead = reservedRoutes.filter((rule) => rule.beforeMiddleware === true);
    const after = reservedRoutes.filter((rule) => rule.beforeMiddleware !== true);
    known =
      ahead.length === 0 && localeRouting?.detectsLocale !== true
        ? { ahead: undefined, after: manifest }
        : {
            ahead: { localeRouting, reservedRoutes: ahead, routesAsWritten },
            after: { ...manifest, reservedRoutes: after },
          };
    orderedOf.set(manifest, known);
  }
  return known;
}

/**
 * Whether the manifest says which of its rules are judged ahead of the middleware: that a request
 * its middleware is run for was asked them all, and is theirs no more once it ran. Not of one from
 * before a manifest said so, nor of one with no such rule.
 */
export function judgesRedirectsAhead(manifest: ProjectManifest): boolean {
  return ordered(manifest).ahead !== undefined;
}

/**
 * Whether a redirect claims a request ahead of the middleware, which Next.js then runs nothing for:
 * asked of the request as the client sent it. `false` for a manifest that does not say which of its
 * rules those are.
 */
export function redirectedAhead(manifest: ProjectManifest, url: URL, headers: Headers): boolean {
  const { ahead } = ordered(manifest);
  if (ahead === undefined) {
    return false;
  }
  const { localeRouting } = ahead;
  return (
    (localeRouting !== undefined && localeRedirectOf(localeRouting, url, headers) !== undefined) ||
    pathIsReserved(ahead, url, headers, true)
  );
}

/**
 * The manifest as a request is judged by once the middleware let it on, whether or not it changed
 * it: without the rules ahead of the middleware, which the request was asked before
 * (`redirectedAhead`). The manifest itself where it does not say which those are.
 */
export function manifestAfterMiddleware(manifest: ProjectManifest): ProjectManifest {
  return ordered(manifest).after;
}
