import type { Entrypoint } from '@stayingupwind/core/bundle';

import { isRouteParameterKey } from './incoming.ts';

/** `value` as it is once it has been decoded one time more. */
function percentEscaped(value: string): string {
  return value.replaceAll('%', '%25');
}

/**
 * `query`, each of the route's parameters in it (`nxtP…`, `nxtI…`) spelled as the route's handler
 * reads it out of its URL. On the Node.js runtime Next.js decodes one once more than the query it is
 * in (`normalizeQueryParams`, by `decodeQueryPathParameter`), so a `%` of the value's own is escaped
 * for that: the value of `/users/%252561` is `%2561`, and came to the page as `a`. On the edge
 * runtime it takes one as the query holds it (`server/web/adapter.ts`).
 */
export function handlerQuery<Value extends string | string[]>(
  query: Readonly<Record<string, Value>>,
  runtime: Entrypoint['runtime'],
): Record<string, string | string[]> {
  if (runtime === 'edge') {
    return { ...query };
  }
  return Object.fromEntries(
    Object.entries<string | string[]>(query).map(([key, value]) => {
      if (!isRouteParameterKey(key)) {
        return [key, value];
      }
      return [
        key,
        Array.isArray(value) ? value.map((item) => percentEscaped(item)) : percentEscaped(value),
      ];
    }),
  );
}

/**
 * The query asked for, with the route's parameters as routing ended on (`nxtP…`, `nxtI…`) after
 * it, the query itself left as it was spelled. Next.js consumes these keys for params and leaves
 * their unprefixed names out of searchParams (`RouteModule.prepare`). An escaped catch-all uses
 * separate params/query metadata instead (`renderQuery`), because URL query cannot carry its
 * single-element array. A client's prefixed keys have already been removed before routing.
 */
export function withRouteParameters(
  search: string,
  query: Record<string, string | string[]>,
): string {
  const parameters = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    const items = Array.isArray(value) ? value : [value];
    if (isRouteParameterKey(key)) {
      for (const item of items) {
        parameters.append(key, item);
      }
    }
  }
  const added = parameters.toString();
  if (added === '') {
    return search;
  }
  return search === '' ? `?${added}` : `${search}&${added}`;
}

/**
 * The final search query for an escaped catch-all render. Next.js applies configured rewrites
 * again, but its prefixed query protocol cannot preserve a one-element catch-all array. Give it
 * the already-resolved query beside params instead. Only prefixed keys are internal route fields;
 * ordinary keys, including explicit rewrite query values named after params, retain their values.
 */
export function renderQuery(
  target: Readonly<Record<string, unknown>>,
): Record<string, string | string[]> {
  const query = new Map<string, string | string[]>();
  for (const [key, field] of Object.entries(target)) {
    let value: string | string[] | undefined;
    if (typeof field === 'string') {
      value = field;
    } else if (Array.isArray(field)) {
      // A router parser can seed repeated prototype-like keys with an inherited function.
      const strings = field.filter((part: unknown): part is string => typeof part === 'string');
      value = strings.length === field.length || strings.length > 1 ? strings : strings[0];
    }
    if (value !== undefined && !isRouteParameterKey(key)) {
      query.set(key, value);
    }
  }
  return Object.fromEntries(query);
}

/** A query as text, each pair escaped as Next.js writes the query a page was rendered with. */
export function queryPairs(query: Readonly<Record<string, string | string[]>>): string {
  return Object.entries(query)
    .flatMap(([key, value]) => {
      return (Array.isArray(value) ? value : [value]).map(
        (item) => `${encodeURIComponent(key)}=${encodeURIComponent(item)}`,
      );
    })
    .join('&');
}

/** Whether `asked` holds what `query` does: the same values of the same keys, in whatever order. */
export function sameQuery(
  asked: URLSearchParams,
  query: Readonly<Record<string, string | string[]>>,
): boolean {
  const keys = new Set(asked.keys());
  const entries = Object.entries(query);
  return (
    keys.size === entries.length &&
    entries.every(([key, value]) => {
      const values = Array.isArray(value) ? value : [value];
      const held = asked.getAll(key);
      return held.length === values.length && held.every((item, at) => item === values[at]);
    })
  );
}
