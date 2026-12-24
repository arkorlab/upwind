import type { Route as RoutingRoute } from '@next/routing';
import type { Route } from '@stayingupwind/core/bundle';
import { wholeValuePattern } from '@stayingupwind/core/request';

/** Another origin, as the router tells one in a destination (`isExternalDestination`). */
export const EXTERNAL = /^https?:\/\//u;
/**
 * What a destination names ahead of its path: a scheme, perhaps, and then the authority after two
 * slashes, either of which a browser reads a backslash as.
 */
export const AUTHORITY = /^(?:[a-z][\d+.a-z-]*:)?[/\\]{2}(?<authority>[^/?#\\]*)/iu;

const REDIRECTION = 300;
const CLIENT_ERROR = 400;
/** What makes the router read a rule with a redirect's status as a redirect, not a rewrite. */
const REDIRECT_HEADERS: ReadonlySet<string> = new Set(['location', 'refresh']);

/** What of a rule tells a redirect from a rewrite. */
interface Redirecting {
  readonly status?: number | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
}

/** A rule the router follows as a redirect: a redirect's status, and where to send the client. */
export function redirects(route: Redirecting): boolean {
  return (
    route.status !== undefined &&
    route.status >= REDIRECTION &&
    route.status < CLIENT_ERROR &&
    Object.keys(route.headers ?? {}).some((name) => REDIRECT_HEADERS.has(name.toLowerCase()))
  );
}

/** The bundle's routes carry optional fields as `undefined`; the router wants them absent. */
export function routingRoutes(routes: readonly Route[]): RoutingRoute[] {
  return routes.map((route) => {
    const out: RoutingRoute = { sourceRegex: route.sourceRegex };
    if (route.destination !== undefined) out.destination = route.destination;
    if (route.headers !== undefined) out.headers = route.headers;
    if (route.has !== undefined) out.has = route.has.map((has) => routingHas(has));
    if (route.missing !== undefined) out.missing = route.missing.map((has) => routingHas(has));
    if (route.status !== undefined) out.status = route.status;
    return out;
  });
}

/**
 * A condition's pattern as the router meets it with a whole value alone. The router tries a part of a
 * value as well, and then the pattern's own text against it (`matchesCondition`): closed at both ends
 * and no more, `public` would still be met by a request that carries `^(?:public)$` itself. So the text
 * ends in a lone surrogate, which no header, cookie or query value decodes to, inside a look-ahead
 * that holds at the end of any value.
 */
export function wholeValueOnly(pattern: string): string {
  return `${wholeValuePattern(pattern)}(?!\u{D800})`;
}

function routingHas(
  has: NonNullable<Route['has']>[number],
): NonNullable<RoutingRoute['has']>[number] {
  if (has.type === 'host') {
    return { type: 'host', value: has.value ?? '' };
  }
  return {
    type: has.type,
    key: has.key ?? '',
    ...(has.value !== undefined && { value: has.value }),
  };
}
