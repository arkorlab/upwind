import type { RouteHas } from '../bundle/carried.ts';
import { ROUTER_REQUEST_HEADERS } from './constants.ts';
import { assertAffordable, execWithin, testsBounded } from './pattern-budget.ts';

/**
 * The `has` / `missing` conditions Next.js attaches to a route or a middleware matcher, evaluated
 * the way its own server evaluates them (`matchHas`): a condition names a header, cookie, query key
 * or host, and optionally a pattern, which the whole of its value must match. An empty value is an
 * absent one. Not the way `@next/routing` evaluates the same condition, which takes a part of a
 * value where the whole does not match: `example.com` held for `www.example.com` too, so the
 * redirect from the one to the other never ended. The Function hands its router each pattern
 * written so that both read it alike (`routingRoutes`). One an earlier adapter built hands it each as
 * it is written, and is read as it reads them (`ConditionReading`).
 *
 * A request may repeat a cookie or a query key, and here the router is followed: the last value of a
 * cookie, and the first of a query key for a rule (`conditionsHold`), where a middleware's matcher
 * reads every one of them (`matcherConditionsHold`).
 *
 * A prerender's `bypassFor` is no rule, and is read as the router reads a condition whatever built it
 * (`anyConditionHolds`): Next.js writes the crawlers it names there to be found within a user agent.
 */

/**
 * How the Functions of a deployment read a condition of a rule: as Next.js's own server does
 * (`matchHas`), or as `@next/routing` does with the pattern as it is written, which takes a part of a
 * value, the pattern's own text, and an empty cookie as well.
 */
export type ConditionReading = 'next' | 'router';

/**
 * As Next.js for a build that says its Functions route as it does (`routesAsWritten`, of its bundle or
 * its manifest), and as the router alone for one an earlier adapter built.
 *
 * What reads such a deployment has to read it as they do. Of one that redirects `/plan` unless a
 * header says `pro`, the edge would take a request that says `not-pro` for the redirect's, which the
 * Function it is handed on to does not follow: a page behind a gate went out with no gate asked.
 */
export function conditionReadingOf(deployment: {
  readonly routesAsWritten?: true | 1 | undefined;
}): ConditionReading {
  return deployment.routesAsWritten === undefined ? 'router' : 'next';
}

/**
 * The longest value the *substring* attempt of the router's reading is made against where tests are
 * not bounded (`budgetPatterns`); past it only the whole-value one is.
 *
 * `unsafeRoutePatternReason` refuses the patterns that backtrack exponentially, but it is a shape
 * check and says so: a pattern of the `a+b` shape is admitted. Anchored, such a pattern is tried
 * from one position and costs a run linear in the value. Unanchored, it is tried from every
 * position and costs one quadratic in it — and the value is a header, a cookie or a query
 * parameter, whose length a visitor chooses, on a Function every project shares.
 *
 * So the expensive half is the half that is bounded, and the cheap half always runs. Measured on
 * `a+b`, which the shape check admits: anchored against 200,000 characters, 0.33 ms; unanchored
 * against the same, 17.8 seconds; unanchored at this bound, 7.5 ms. What the bound gives up is a
 * pattern that matches only *within* a value longer than it, which then reads as
 * the non-match it reads as in `@next/routing` when the whole-value attempt fails and nothing
 * else matches. Nothing such a list names — a crawler, a content type — is near this length, and
 * one written `^admin$`, `Bearer .*` or `multipart/form-data;.*` is answered exactly as Next.js
 * answers it however long the value is.
 *
 * The edge does not take that non-match. A redirect that waits for a header to be missing is one it
 * finds then, and the Function of a build from before, whose router tries a value of any length, does
 * not: the gated page behind the redirect went out with no gate asked, for a header made long enough.
 * Where tests are bounded, what a test may cost bounds this one as well, and one past it hands the
 * request on rather than being read as either.
 */
const MAX_SUBSTRING_MATCH_LENGTH = 4096;

const NO_VALUES: readonly string[] = [];

/** Every value the request gives a condition's cookie, in order, the empty ones included. */
function cookieValues({ key }: RouteHas, headers: Headers): readonly string[] {
  const header = headers.get('cookie');
  if (header === null || header === '') {
    return NO_VALUES;
  }
  const found: string[] = [];
  const parts = header.split(';');
  for (const part of parts) {
    const [name, ...value] = part.trim().split('=');
    if (name !== '' && name === key) {
      found.push(value.join('='));
    }
  }
  return found;
}

function nonemptyValue(value: string | null): string | undefined {
  return value === null || value === '' ? undefined : value;
}

function conditionValue(condition: RouteHas, url: URL, headers: Headers): string | undefined {
  switch (condition.type) {
    case 'header': {
      return nonemptyValue(headers.get(condition.key ?? ''));
    }
    case 'cookie': {
      return cookieValues(condition, headers).at(-1);
    }
    case 'query': {
      return nonemptyValue(url.searchParams.get(condition.key ?? ''));
    }
    case 'host': {
      return url.hostname;
    }
  }
}

/**
 * How a condition's pattern is held to a value: as Next.js closes it for a rule
 * (`ruleValuePattern`), against the whole value (`wholeValuePattern`), or anywhere in it.
 */
type Closing = 'rule' | 'whole' | 'part';

/**
 * Compiled once per condition rather than on every request that reads it, as a rule's own pattern
 * is (`compiledRules`): a partially prerendered page's `bypassFor` carries the application's whole
 * list of crawlers as one of these, and it is read for every document of the page. `undefined` for
 * a pattern that does not compile closed so.
 */
const conditionPatterns = new WeakMap<RouteHas, Partial<Record<Closing, RegExp | undefined>>>();

function compiledOrUndefined(source: string): RegExp | undefined {
  try {
    // Compiled by Next.js for its own router, which runs them without the unicode flag.
    // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp
    return new RegExp(source);
  } catch {
    return undefined;
  }
}

/** A condition's pattern as one only a whole value matches. */
export function wholeValuePattern(pattern: string): string {
  return `^(?:${pattern})$`;
}

/**
 * A rule's pattern as Next.js's own server closes it (`matchHas`): with no group about it, so that
 * each end holds the alternative next to it alone. `a|b` is met by what begins with `a` and by what
 * ends with `b`, there and here.
 */
export function ruleValuePattern(pattern: string): string {
  return `^${pattern}$`;
}

function closed(pattern: string, closing: Closing): string {
  switch (closing) {
    case 'rule': {
      return ruleValuePattern(pattern);
    }
    case 'whole': {
      return wholeValuePattern(pattern);
    }
    case 'part': {
      return pattern;
    }
  }
}

function patternOf(condition: RouteHas, pattern: string, closing: Closing): RegExp | undefined {
  let patterns = conditionPatterns.get(condition);
  if (patterns === undefined) {
    patterns = {};
    conditionPatterns.set(condition, patterns);
  }
  if (!Object.hasOwn(patterns, closing)) {
    patterns[closing] = compiledOrUndefined(closed(pattern, closing));
  }
  return patterns[closing];
}

/**
 * Whether a rule's condition holds for `value`, as Next.js's own server judges it (`matchHas`). A
 * pattern that does not compile is compared as it is written, as the router compares it.
 */
function ruleValueMatches(condition: RouteHas, value: string | undefined): boolean {
  if (value === undefined || value === '') {
    return false;
  }
  // An empty pattern asks for none: that the value is there is enough.
  if (condition.value === undefined || condition.value === '') {
    return true;
  }
  const rule = patternOf(condition, condition.value, 'rule');
  if (rule === undefined) {
    return value === condition.value;
  }
  // Within what a test is allowed (`assertAffordable`), and asked outside the `try` that makes one
  // (`patternHolds`): where tests are bounded (`budgetPatterns`), one this value is too long to
  // afford throws and the request goes to the Function — not read as the non-match it may not be.
  assertAffordable(rule, value);
  return patternHolds(rule, value);
}

/** Whether a condition holds for `value` as the router reads it: for the whole of it, or a part. */
function valueMatches(condition: RouteHas, value: string | undefined): boolean {
  if (value === undefined) {
    return false;
  }
  if (condition.value === undefined) {
    return true;
  }
  const whole = patternOf(condition, condition.value, 'whole');
  // The value as written matches whatever the pattern makes of it, and asks no test to say so.
  if (whole === undefined || value === condition.value) {
    return value === condition.value;
  }
  // Each attempt within what a test is allowed (`assertAffordable`), asked before it is made and
  // outside the `try`: a test the edge does not run is no failure to compare as a literal.
  assertAffordable(whole, value);
  if (patternHolds(whole, value)) {
    return true;
  }
  if (value.length > MAX_SUBSTRING_MATCH_LENGTH && !testsBounded()) {
    return false;
  }
  const part = patternOf(condition, condition.value, 'part');
  if (part !== undefined) {
    // Where tests are bounded (`budgetPatterns`), a test this value is too long to afford is not
    // made: it throws, and the request goes to the Function — not read as the non-match it may not
    // be, an answer the Function's unbounded test need not share, chosen by the length of a header.
    // Where they are not, as in an application's own Function, the cap above is all that holds.
    assertAffordable(part, value);
    return patternHolds(part, value);
  }
  return false;
}

/** A test of a condition's pattern. One that throws is read as no match. */
function patternHolds(pattern: RegExp, value: string): boolean {
  try {
    return pattern.test(value);
  } catch {
    return false;
  }
}

function conditionMatches(condition: RouteHas, url: URL, headers: Headers): boolean {
  return valueMatches(condition, conditionValue(condition, url, headers));
}

/** Whether a rule's condition holds for `value`, as the deployment's Functions read it. */
function valueHolds(
  condition: RouteHas,
  value: string | undefined,
  reading: ConditionReading,
): boolean {
  return reading === 'next' ? ruleValueMatches(condition, value) : valueMatches(condition, value);
}

/** Every value the request gives a condition's query key, in order, the empty ones included. */
function queryValues(condition: RouteHas, url: URL): readonly string[] {
  return url.search === '' ? NO_VALUES : url.searchParams.getAll(condition.key ?? '');
}

/**
 * Every value the request gives what a matcher's condition names, in order: of a query key and of a
 * cookie, which a request may repeat, and the one it has of anything else.
 */
function valuesOf(
  condition: RouteHas,
  url: URL,
  headers: Headers,
): readonly (string | undefined)[] {
  switch (condition.type) {
    case 'query': {
      return queryValues(condition, url).map((value) => nonemptyValue(value));
    }
    case 'cookie': {
      return cookieValues(condition, headers);
    }
    case 'header':
    case 'host': {
      return [conditionValue(condition, url, headers)];
    }
  }
}

/** Whether a condition's pattern, closed in a group, matches the whole of `value`. */
function wholeValueMatches(condition: RouteHas, value: string | undefined): boolean {
  if (value === undefined || value === '') {
    return false;
  }
  // An empty pattern asks for none, as Next.js reads one (`matchHas`): that the value is there is enough.
  if (condition.value === undefined || condition.value === '') {
    return true;
  }
  const whole = patternOf(condition, condition.value, 'whole');
  // A pattern that compiles only inside the group this closes it in (`public)|(?:private`) is none.
  if (whole === undefined || patternOf(condition, condition.value, 'part') === undefined) {
    return false;
  }
  assertAffordable(whole, value);
  return patternHolds(whole, value);
}

/** A matcher's `has` condition: one any of the values the request gives meets. */
function anyValueMatches(
  condition: RouteHas,
  url: URL,
  headers: Headers,
  reading: ConditionReading,
): boolean {
  return valuesOf(condition, url, headers).some((value) => valueHolds(condition, value, reading));
}

/**
 * A matcher's `missing` condition: what it names is found only where every value the request gives
 * meets it, and a value meets it only as a whole.
 */
function everyValueMatches(condition: RouteHas, url: URL, headers: Headers): boolean {
  const values = valuesOf(condition, url, headers);
  return values.length > 0 && values.every((value) => wholeValueMatches(condition, value));
}

export interface Conditioned {
  readonly has?: readonly RouteHas[] | undefined;
  readonly missing?: readonly RouteHas[] | undefined;
}

/**
 * Any one of the conditions holds. This is how Next.js reads a prerender's `bypassFor`: a list of
 * reasons to skip the cache (a Server Action header, a multipart body, a bot's user agent), any
 * one of which is enough — not a rule whose conditions must all hold. A bot is named to be found
 * within the user agent, so a part of a value meets one of these, as in `@next/routing`.
 */
export function anyConditionHolds(
  conditions: readonly RouteHas[],
  url: URL,
  headers: Headers,
): boolean {
  return conditions.some((condition) => conditionMatches(condition, url, headers));
}

/**
 * Every `has` condition holds and every `missing` condition fails, as Next.js requires of both.
 *
 * For a rule of the application's routing: a redirect, a rewrite, a header rule, a dynamic route. A
 * query key the request repeats is read by its first value, as `@next/routing` reads it for the same
 * rule in the application's Function (`checkHasConditions`), so that the two take the request the
 * same way: each value as that Function reads it (`reading`, `conditionReadingOf`). Not for a
 * middleware's matcher (`matcherConditionsHold`).
 */
export function conditionsHold(
  rule: Conditioned,
  url: URL,
  headers: Headers,
  reading: ConditionReading,
): boolean {
  const holds = (condition: RouteHas): boolean =>
    valueHolds(condition, conditionValue(condition, url, headers), reading);
  return (
    (rule.has ?? []).every((condition) => holds(condition)) &&
    (rule.missing ?? []).every((condition) => !holds(condition))
  );
}

/**
 * `conditionsHold` for a middleware's matcher, which reads every value of a query key the request
 * repeats, as Next.js does from 16.5.2 (GHSA-v3w4-h9c5-whmh): a `has` condition holds where any of
 * them meets it, and a `missing` one finds the key only where all of them do. An empty value is an
 * absent one, and meets neither.
 *
 * The code a middleware guards may read the first value, the last or all of them, so the middleware
 * runs wherever any of them asks for it and is passed over only where every one of them allows it.
 * Read so whichever Next.js the application is built with: an earlier release tests one value, and
 * which one differs between its own server and `@next/routing`. So does which value of a cookie a
 * request repeats is read, the first there and the last here: a cookie is read as a query key is, and
 * the Function reads one ahead of its router (`withCookiesRead`).
 *
 * For the same reason a `missing` condition's pattern is closed in a group: `public|open` is met by
 * `public` and by `open`, and not by `public-draft`, which Next.js's own server passes the
 * middleware over for (`ruleValuePattern`). The Function hands its router the pattern closed so too
 * (`matcherRoutes`). A `has` condition is read as a rule's is, for no request fewer than Next.js.
 */
export function matcherConditionsHold(
  rule: Conditioned,
  url: URL,
  headers: Headers,
  reading: ConditionReading,
): boolean {
  const has = (rule.has ?? []).every((condition) =>
    anyValueMatches(condition, url, headers, reading),
  );
  const missing = (rule.missing ?? []).every(
    (condition) => !everyValueMatches(condition, url, headers),
  );
  return has && missing;
}

/** Whether a request's `Cookie` names one cookie twice, so that which value is read matters. */
function repeatsCookie(condition: RouteHas, headers: Headers): boolean {
  return condition.type === 'cookie' && cookieValues(condition, headers).length > 1;
}

/** Only a cookie is asked for by `repeatsCookie`, which no URL says anything of. */
const NO_URL = new URL('https://request.invalid');

/**
 * A middleware's matchers for a router that reads one value of a cookie, for a request that repeats
 * one: a condition on a cookie the request repeats is read here, by every value of it
 * (`matcherConditionsHold`), and left out of the matcher it holds for; a matcher it fails is left out
 * whole. The list itself where the request repeats no cookie a condition names, which is every
 * request a browser sends.
 */
export function withCookiesRead<Matcher extends Conditioned>(
  matchers: readonly Matcher[],
  headers: Headers,
): readonly Matcher[] {
  const repeated = (condition: RouteHas): boolean => repeatsCookie(condition, headers);
  const asked = matchers.some(({ has = [], missing = [] }) => {
    return (
      has.some((condition) => repeated(condition)) ||
      missing.some((condition) => repeated(condition))
    );
  });
  if (!asked) {
    return matchers;
  }
  return matchers.flatMap((matcher) => {
    const { has = [], missing = [] } = matcher;
    const read = {
      has: has.filter((condition) => repeated(condition)),
      missing: missing.filter((condition) => repeated(condition)),
    };
    if (!matcherConditionsHold(read, NO_URL, headers, 'next')) {
      return [];
    }
    return [
      {
        ...matcher,
        ...(matcher.has !== undefined && { has: has.filter((condition) => !repeated(condition)) }),
        ...(matcher.missing !== undefined && {
          missing: missing.filter((condition) => !repeated(condition)),
        }),
      },
    ];
  });
}

/** What the conditions of a rule matched, by the names its text refers to each by. */
export type ConditionCaptures = ReadonlyMap<string, string>;

/** What Next.js leaves out of a condition's key to name its value by (`getSafeParamName`). */
const NOT_A_LETTER = /[^a-z]/giu;

/** The groups a condition's pattern names in the value it holds for, those that took nothing aside. */
function namedGroups(match: RegExpExecArray | null): [string, string][] | undefined {
  // Optional named groups can be undefined even though RegExpExecArray types them as strings.
  const groups: Record<string, string | undefined> | undefined = match?.groups;
  return groups === undefined
    ? undefined
    : Object.entries(groups).filter((group): group is [string, string] => Boolean(group[1]));
}

/** How a pattern is tried against a value to see what of it is matched, in turn. */
const TRIED: Readonly<Record<ConditionReading, readonly Closing[]>> = {
  next: ['rule'],
  router: ['whole', 'part'],
};

/** What of `held`, the value a condition holds for, its pattern matched. */
function matchIn(
  condition: RouteHas,
  held: string,
  reading: ConditionReading,
): RegExpExecArray | null {
  const { value: pattern = '' } = condition;
  if (pattern === '') {
    return null;
  }
  const closings = TRIED[reading];
  for (const closing of closings) {
    const compiled = patternOf(condition, pattern, closing);
    const match = compiled === undefined ? null : execWithin(compiled, held);
    if (match !== null) {
      return match;
    }
  }
  return null;
}

/** What one of them matched in `held`, the value it holds for. */
function capturesOf(
  condition: RouteHas,
  held: string,
  reading: ConditionReading,
): [string, string][] {
  const { key = '', type } = condition;
  const match = matchIn(condition, held, reading);
  const groups = namedGroups(match);
  const whole = match?.[0] ?? held;
  if (type === 'host') {
    return groups ?? [[type, whole]];
  }
  return [...(groups ?? []), [key.replaceAll(NOT_A_LETTER, ''), whole]];
}

/**
 * What the `has` conditions of a rule that holds matched, for the headers it sets to be filled in
 * with (`interpolateHeader`), by the names the Function's router knows each by (`checkHasConditions`,
 * in `@next/routing`): each group a condition's pattern names, the value of a header, a cookie or a
 * query key by the letters of its name, and the host as `host` where its pattern names no group.
 *
 * Tests the patterns again, so asked only of a rule whose headers refer to something (`refersToNames`,
 * in `manifest/header-references.ts`).
 */
export function conditionCaptures(
  rule: Conditioned,
  url: URL,
  headers: Headers,
  reading: ConditionReading,
): ConditionCaptures {
  return new Map(
    (rule.has ?? []).flatMap((condition) =>
      capturesOf(condition, conditionValue(condition, url, headers) ?? '', reading),
    ),
  );
}

/** A condition only a request carrying one of the client router's own headers meets. */
function requiresRouterHeader(condition: RouteHas): boolean {
  return (
    condition.type === 'header' &&
    condition.key !== undefined &&
    // A header's name is compared as `Headers` compares it: whatever case the rule spells it in.
    ROUTER_REQUEST_HEADERS.includes(condition.key.toLowerCase())
  );
}

/**
 * Whether these conditions can hold for a request the edge answers with a document at all.
 *
 * Not where one of them requires a header only a client's router sends (`ROUTER_REQUEST_HEADERS`):
 * a request carrying one is never answered with a document (`classifyRequest`), so a rule it
 * guards never applies to one, and a page it covers is not a page the rule can change. Next.js
 * writes one such rule into every build that has a deployment id — the id on each RSC response,
 * over every path, for a request whose `rsc` is `1` — and read as a condition the build cannot
 * settle, it took every page of an application whose rules are settled at build time off the edge.
 *
 * Only `has` is read so. A `missing` of the same headers holds for every document, which is a
 * rule that does apply: it is left as the condition it is, for whoever judges conditions to judge.
 */
export function mayHoldForDocument(rule: Conditioned): boolean {
  return (rule.has ?? []).every((condition) => !requiresRouterHeader(condition));
}
