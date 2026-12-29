import type { Route } from '@stayingupwind/core/bundle';

import { isParameter, type ParseSource } from './rule-source.ts';

/**
 * What the conversion of a rewrite adds to the query of its destination.
 *
 * Where the destination's path takes none of a rule's parameters, its query is given each of them:
 * `/blog/:path*` to `/page` goes to `/page?path=$1`. Filled in, that text says less than Next.js's own
 * server does with the same rule (`prepareDestination`): it hands a page the values of a parameter
 * that repeats as a list, and says nothing of one the request left out.
 */

/** A rewrite as `routes-manifest.json` keeps it, as much of it as is read here. */
interface WrittenRewrite {
  readonly source: string;
  readonly destination?: string;
}

/** A pair whose value is read off the request's own path, by its place in the rule's pattern. */
const TAKES_A_PARAMETER = /^[^=]+=\$\d+$/u;

/** The pairs of a destination's query, as it spells them. */
function pairsOf(destination: string): readonly string[] {
  const [beforeHash = ''] = destination.split('#', 1);
  const at = beforeHash.indexOf('?');
  return at === -1 ? [] : beforeHash.slice(at + 1).split('&');
}

/** A rewrite without the pairs of its destination's query that `leftOut` names. */
export function withoutPairs(route: Route, leftOut: (pair: string) => boolean): Route {
  const { destination } = route;
  if (destination === undefined) {
    return route;
  }
  const pairs = pairsOf(destination);
  const kept = pairs.filter((pair) => !leftOut(pair));
  if (kept.length === pairs.length) {
    return route;
  }
  const [target = ''] = destination.split('?', 1);
  const hash = destination.indexOf('#');
  const settled = kept.length === 0 ? target : `${target}?${kept.join('&')}`;
  return { ...route, destination: hash === -1 ? settled : settled + destination.slice(hash) };
}

/**
 * Whether a pair gives a key what the request's own query has under it: what a condition on that key
 * found there. Next.js's server has every value of it (`matchHas`), and the pair the first alone.
 */
export function isOwnQuery(pair: string, has: Route['has'] = []): boolean {
  return has.some(
    ({ key, type, value }) => type === 'query' && value === undefined && pair === `${key}=$${key}`,
  );
}

/**
 * A rewrite that says which of its query's keys the conversion added for a parameter a request may
 * repeat or leave out, each with what stands between two of its values (`Route.added`). One the rule
 * itself gives a value has that value, as text (`/page?path=:path*`).
 */
export function withAddedNamed(route: Route, rule: WrittenRewrite, parse: ParseSource): Route {
  const pairs = pairsOf(route.destination ?? '').filter((pair) => TAKES_A_PARAMETER.test(pair));
  if (pairs.length === 0) {
    return route;
  }
  const written = new URLSearchParams(pairsOf(rule.destination ?? '').join('&'));
  const parameters = parse(rule.source).filter((token) => isParameter(token));
  const added = parameters.flatMap(({ modifier, name, prefix, suffix }, place) => {
    const key = String(name);
    return modifier === '' || written.has(key) || !pairs.includes(`${key}=$${String(place + 1)}`)
      ? []
      : [[key, modifier === '?' ? '' : `${prefix}${suffix}`] as const];
  });
  return added.length === 0 ? route : { ...route, added: Object.fromEntries(added) };
}
