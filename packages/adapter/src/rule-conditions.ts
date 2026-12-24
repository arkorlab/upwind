import type { Route } from '@stayingupwind/core/bundle';

/**
 * The `has` and `missing` conditions of `next.config`'s rules, written for `@next/routing` as Next.js's
 * own server reads them.
 *
 * That server tests a condition's pattern against the whole of a value: `new RegExp(`^${value}$`)`, in
 * `matchHas`. The router Next.js gives a host tries the whole first and then any part (`fallbackRegex`,
 * in `matchesCondition`), so a rule for the `internal` audience held for `x-audience: not-internal`, and
 * the rewrite of an intercepting route, written for a server that closes it at both ends
 * (`generateInterceptionRoutesRewrites`), for a page whose path only contains the one it is for.
 *
 * Closed here, in what the build carries, rather than where a request is judged: the deployment's
 * router and the edge ahead of it read the same pattern, so that neither has a rule hold where the
 * other does not, and a deployment built without this is read by both as it was.
 */

type Condition = NonNullable<Route['has']>[number];

/** `pattern` as Next.js compiles it; `undefined` for one that is no pattern. */
function compiled(pattern: string): RegExp | undefined {
  try {
    // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp -- the application's own, compiled as Next.js compiles it
    return new RegExp(pattern);
  } catch {
    return undefined;
  }
}

/**
 * The pattern of a cookie's condition, which an empty cookie does not meet: Next.js reads one as a
 * cookie that is not there, and the router as one that is. An application that signs a visitor out by
 * setting an empty cookie had them taken for signed in.
 */
function closedForCookie(whole: string): string {
  return compiled(whole)?.test('') === true ? `(?!^$)(?:${whole})` : whole;
}

/**
 * `condition` with its pattern closed at both ends, and no group around it, as Next.js closes one: a
 * choice written without a group is read as it is there. An empty pattern asks only that there be a
 * value, which the router captures nothing of, so it is left out. One that is no pattern, for which
 * Next.js's server answers every request that carries the key with a 500, stays the text it is.
 */
function closed(condition: Condition): Condition {
  const { type, value = '' } = condition;
  if (value === '') {
    return { ...condition, value: type === 'cookie' ? '^.+$' : undefined };
  }
  const whole = `^${value}$`;
  if (compiled(whole) === undefined) {
    return condition;
  }
  return { ...condition, value: type === 'cookie' ? closedForCookie(whole) : whole };
}

/** The rules of one routing table, each with its conditions closed (above). */
export function closedConditions(rules: readonly Route[]): Route[] {
  return rules.map((rule) => {
    return {
      ...rule,
      ...(rule.has !== undefined && { has: rule.has.map((condition) => closed(condition)) }),
      ...(rule.missing !== undefined && {
        missing: rule.missing.map((condition) => closed(condition)),
      }),
    };
  });
}
