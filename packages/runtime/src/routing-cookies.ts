import {
  resolveRoutes,
  type ResolveRoutesParams,
  type ResolveRoutesResult,
  type Route,
  type RouteHas,
} from '@next/routing';
import { encodedCookieMatch } from '@stayingupwind/core/request';

/**
 * @next/routing reads cookie conditions directly from the Cookie field, while Next.js matches the
 * decoded value. Keep the field unchanged for the middleware, header conditions, and the handler.
 * Ask the router to capture the matched spans of that original field. Only lengths and group names
 * from the rule enter a pattern, never request text.
 */
function cookiePattern(condition: RouteHas, headers: Headers): string {
  const match = encodedCookieMatch(condition, headers);
  if (match === undefined) return condition.value ?? '';
  if (match === null) return '(?!)';
  const [start, end] = match.whole;
  if (start === 0 && end === match.raw.length && match.groups.size === 0) return '^.*$';
  let prefix = '^';
  for (const [name, [from, to]] of match.groups) {
    prefix += `(?=.{${String(from)}}(?<${name}>.{${String(to - from)}}))`;
  }
  // A partial match may start after a prefix. Keep that prefix out of the match by looking back.
  return `(?<=${prefix}.{${String(start)}}).{${String(end - start)}}`;
}

function forCookies(condition: RouteHas, headers: Headers): RouteHas {
  if (condition.type !== 'cookie' || condition.value === undefined) return condition;
  // Leave even the decoded match until the router has matched the rule's path.
  return {
    ...condition,
    get value() {
      return cookiePattern(condition, headers);
    },
  };
}

function asksCookie(condition: RouteHas): boolean {
  return condition.type === 'cookie' && condition.value !== undefined;
}

function usesCookies(route: Route): boolean {
  return (
    route.has?.some((condition) => asksCookie(condition)) === true ||
    route.missing?.some((condition) => asksCookie(condition)) === true
  );
}

function bound(route: Route, headers: Headers): Route {
  const { has, missing } = route;
  if (!usesCookies(route)) return route;
  return {
    ...route,
    ...(has !== undefined && { has: has.map((condition) => forCookies(condition, headers)) }),
    ...(missing !== undefined && {
      missing: missing.map((condition) => forCookies(condition, headers)),
    }),
  };
}

const conditioned = new WeakMap<Route[], boolean>();

/** Preserve lazy locale selection of dynamic routes, which can change after each rewrite. */
function table(routes: Route[], headers: Headers): Route[] {
  if (Array.isArray(routes)) {
    const needed = conditioned.get(routes) ?? routes.some((route) => usesCookies(route));
    conditioned.set(routes, needed);
    return needed ? routes.map((rule) => bound(rule, headers)) : routes;
  }
  return {
    *[Symbol.iterator]() {
      for (const rule of routes as Route[]) yield bound(rule, headers);
    },
  } as unknown as Route[];
}

function encoded(headers: Headers): boolean {
  return headers.get('cookie')?.includes('%') === true;
}

type Tables = ResolveRoutesParams['routes'];

function afterMiddleware(routes: Tables, headers: Headers): Partial<Tables> {
  const escaped = encoded(headers);
  const later = (rules: Route[]): Route[] => (escaped ? table(rules, headers) : rules);
  return {
    beforeFiles: later(routes.beforeFiles),
    afterFiles: later(routes.afterFiles),
    dynamicRoutes: later(routes.dynamicRoutes),
    onMatch: later(routes.onMatch),
    fallback: later(routes.fallback),
  };
}

/** Bind condition matching to this request only, including any new Cookie set by middleware. */
export function resolveWithCookies(params: ResolveRoutesParams): Promise<ResolveRoutesResult> {
  const { headers, routes, invokeMiddleware } = params;
  const escaped = encoded(headers);
  if (!escaped && routes.middlewareMatchers?.length === 0) return resolveRoutes(params);
  const own = {
    ...routes,
    ...(escaped && {
      beforeMiddleware: table(routes.beforeMiddleware, headers),
      ...afterMiddleware(routes, headers),
    }),
  };
  return resolveRoutes({
    ...params,
    routes: own,
    invokeMiddleware: async (context) => {
      const result = await invokeMiddleware(context);
      if (result.requestHeaders !== undefined) {
        Object.assign(own, afterMiddleware(routes, result.requestHeaders));
      }
      return result;
    },
  });
}

const SET_COOKIE = 'set-cookie';
const COOKIE_PREFIX = 'x-arkor-rule-cookie-';
const COOKIE_MARK = /^x-arkor-rule-cookie-(?<phase>\d+)-(?<rule>\d+)-(?<field>\d+)$/u;

/**
 * @next/routing sets one field per name. Carry each configured Set-Cookie under a distinct
 * platform name through matching and interpolation, much as we carry rewrite destinations.
 */
export function markedCookies(routes: Route[], phase: number): Route[] {
  return routes.map((route, rule) => {
    const { headers } = route;
    if (
      headers === undefined ||
      Object.keys(headers).every((name) => name.toLowerCase() !== SET_COOKIE)
    ) {
      return route;
    }
    const fields = Object.entries(headers).map(([name, value], field): [string, string] => {
      const mark = `${COOKIE_PREFIX}${String(phase)}-${String(rule)}-${String(field)}`;
      return [name.toLowerCase() === SET_COOKIE ? mark : name, value];
    });
    return { ...route, headers: Object.fromEntries(fields) };
  });
}

/** Restore routing order, with middleware cookies between the phases, before forwarding. */
export function settleCookies(headers: Headers | undefined): void {
  if (headers === undefined) return;
  const fields: { name: string; value: string; phase: number; rule: number; field: number }[] = [];
  for (const [name, value] of headers) {
    if (!name.startsWith(COOKIE_PREFIX)) continue;
    const mark = COOKIE_MARK.exec(name)?.groups;
    if (mark !== undefined) {
      fields.push({
        name,
        value,
        phase: Number(mark['phase']),
        rule: Number(mark['rule']),
        field: Number(mark['field']),
      });
    }
  }
  if (fields.length === 0) return;
  const own = headers.getSetCookie();
  headers.delete(SET_COOKIE);
  const ordered = fields.toSorted(
    (a, b) => a.phase - b.phase || a.rule - b.rule || a.field - b.field,
  );
  for (const { name, value, phase } of ordered) {
    headers.delete(name);
    if (phase === 0) headers.append(SET_COOKIE, value);
  }
  for (const value of own) headers.append(SET_COOKIE, value);
  for (const { phase, value } of ordered) {
    if (phase !== 0) headers.append(SET_COOKIE, value);
  }
}
