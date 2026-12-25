import type { Route as RoutingRoute } from '@next/routing';
import type { Route } from '@stayingupwind/core/bundle';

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

function compiled(pattern: string): RegExp | undefined {
  try {
    // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp -- as the router compiles it
    return new RegExp(pattern);
  } catch {
    return undefined;
  }
}

/** The pattern of a condition, which the router compiles as its text and finds no value equal to. */
class Pattern extends String {}

/**
 * A condition's pattern as the router is handed it. The router also takes a value for a match where
 * it is the pattern's own text (`matchesCondition`), which Next.js's server does not (`matchHas`): a
 * cookie of `^admin$` met a rule for `admin`, whose pattern the adapter writes so. One that does not
 * compile stays its text, which is all the router has to compare a value with.
 */
function routingPattern(pattern: string): string {
  // The router types a condition's value as a string.
  return compiled(pattern) === undefined ? pattern : (new Pattern(pattern) as unknown as string);
}

function routingHas(
  has: NonNullable<Route['has']>[number],
): NonNullable<RoutingRoute['has']>[number] {
  if (has.type === 'host') {
    return { type: 'host', value: routingPattern(has.value ?? '') };
  }
  return {
    type: has.type,
    key: has.key ?? '',
    ...(has.value !== undefined && { value: routingPattern(has.value) }),
  };
}
