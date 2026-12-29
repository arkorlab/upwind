import type { RouteHas } from '../bundle/carried.ts';
import { ROUTER_REQUEST_HEADERS } from './constants.ts';
import {
  assertAffordable,
  execWithin,
  PatternBudgetExceededError,
  testsBounded,
} from './pattern-budget.ts';

/**
 * The `has` / `missing` conditions Next.js attaches to a route or a middleware matcher, evaluated
 * the way its own server evaluates them (`matchHas`): a condition names a header, cookie, query key
 * or host, and optionally a pattern, which the whole of its value must match. An empty value is an
 * absent one, and a cookie's is read decoded, as its parser reads the header.
 *
 * Not the way `@next/routing` evaluates the same condition, which takes a part of a value where the
 * whole does not match: `example.com` held for `www.example.com` too, so the redirect from the one to
 * the other never ended. The Function hands its router each pattern written so that both read it
 * alike (`routingRoutes`). One an earlier adapter built hands it each as it is written, and is read
 * as it reads them (`ConditionReading`).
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
 * (`matchHas`), or as `@next/routing` does with the pattern as an earlier adapter wrote it, which
 * takes a part of a value and an empty cookie as well, and more in some releases than in others
 * (`earlierRuleHolds`).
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

/** Every value the request gives a condition's cookie as it was sent, in order, the empty ones included. */
function rawCookies({ key }: RouteHas, headers: Headers): readonly string[] {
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

/** Decode once, leaving a malformed value intact as Next.js's cookie parser does. */
function decodedCookie(value: string): string {
  if (!value.includes('%')) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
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
      const raw = rawCookies(condition, headers).at(-1);
      return raw === undefined ? undefined : decodedCookie(raw);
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

function compiledOrUndefined(source: string, indices: boolean): RegExp | undefined {
  try {
    // Compiled by Next.js for its own router, which runs them without the unicode flag.
    // eslint-disable-next-line security/detect-non-literal-regexp
    return new RegExp(source, indices ? 'd' : '');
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
    // Where in a cookie each group matched is asked for as well (`encodedCookieMatch`).
    patterns[closing] = compiledOrUndefined(closed(pattern, closing), condition.type === 'cookie');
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

/**
 * Whether a condition holds for `value` as the router reads it: where it is the pattern's own text, or
 * the pattern matches the whole of it, or a part.
 */
function valueMatches(condition: RouteHas, value: string | undefined): boolean {
  if (value === undefined) {
    return false;
  }
  if (condition.value === undefined) {
    return true;
  }
  // The value as written matches whatever the pattern makes of it, and asks no test to say so.
  return value === condition.value || patternMatches(condition, condition.value, value);
}

/** Whether a condition's pattern matches `value` as the router tries it: the whole of it, or a part. */
function patternMatches(condition: RouteHas, pattern: string, value: string): boolean {
  const whole = patternOf(condition, pattern, 'whole');
  if (whole === undefined) {
    return false;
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
  const part = patternOf(condition, pattern, 'part');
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

/**
 * How a pattern begins that an adapter closed at both ends, as each from 0.10.0 on closed every one a
 * rule carries: a cookie's perhaps behind what has it not hold for an empty one.
 */
const CLOSED = /^(?:\(\?!\^\$\)\(\?:)?\^/u;

/**
 * Whether a rule's condition holds for `value` in a deployment an earlier adapter built; `undefined`
 * where that depends on which one did. The router takes a value for a match where it is the pattern's
 * own text. From 0.10.0 on the Function keeps it from that, and the adapter closes each pattern
 * (`CLOSED`): but the application may have closed one itself before.
 */
function earlierValueHolds(condition: RouteHas, value: string | undefined): boolean | undefined {
  const { value: pattern } = condition;
  if (value === undefined || pattern === undefined) {
    return value !== undefined;
  }
  const isText = value === pattern;
  // The router compiles a pattern both ways before it tries either, and reads one that fails to by
  // its text alone.
  const isPattern =
    patternOf(condition, pattern, 'whole') !== undefined &&
    patternOf(condition, pattern, 'part') !== undefined;
  if (!isPattern || (isText && !CLOSED.test(pattern))) {
    return isText;
  }
  return patternMatches(condition, pattern, value) || (isText ? undefined : false);
}

/** A cookie's value as a deployment's Functions may read it: decoded, and as it was sent before that. */
function readingsOfCookie(raw: string, reading: ConditionReading): readonly string[] {
  const decoded = decodedCookie(raw);
  return reading === 'next' || decoded === raw ? [decoded] : [raw, decoded];
}

/**
 * Whether a rule's condition holds in a deployment an earlier adapter built. Which one did, its
 * manifest does not say, and their Functions differ in two things: a value that is the pattern's own
 * text (`earlierValueHolds`), and a cookie sent escaped, which 0.10.0 and those before it match as it
 * was sent. Where they differ for this request and tests are bounded, it is the Function's to route, as
 * one whose test costs more than it may is. Taken here for a redirect which the Function then does not
 * follow, a request for a gated page would be answered with no gate asked.
 */
function earlierRuleHolds(condition: RouteHas, url: URL, headers: Headers): boolean {
  const raw = condition.type === 'cookie' ? rawCookies(condition, headers).at(-1) : undefined;
  const values =
    raw === undefined ? [conditionValue(condition, url, headers)] : readingsOfCookie(raw, 'router');
  const read = values.map((value) => earlierValueHolds(condition, value));
  const holds = read.at(-1);
  if (testsBounded() && read.some((other) => other === undefined || other !== holds)) {
    const { value: source = '' } = condition;
    throw new PatternBudgetExceededError({ source, valueLength: values.join('').length });
  }
  return holds ?? false;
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
  reading: ConditionReading,
): readonly (string | undefined)[] {
  switch (condition.type) {
    case 'query': {
      return queryValues(condition, url).map((value) => nonemptyValue(value));
    }
    case 'cookie': {
      return rawCookies(condition, headers).flatMap((raw) => readingsOfCookie(raw, reading));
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
  return valuesOf(condition, url, headers, reading).some((value) =>
    reading === 'next' ? ruleValueMatches(condition, value) : valueMatches(condition, value),
  );
}

/**
 * A matcher's `missing` condition: what it names is found only where every value the request gives
 * meets it, and a value meets it only as a whole.
 */
function everyValueMatches(
  condition: RouteHas,
  url: URL,
  headers: Headers,
  reading: ConditionReading,
): boolean {
  const values = valuesOf(condition, url, headers, reading);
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
  const holds = (condition: RouteHas): boolean => {
    return reading === 'next'
      ? ruleValueMatches(condition, conditionValue(condition, url, headers))
      : earlierRuleHolds(condition, url, headers);
  };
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
 * the Function reads one ahead of its router (`withCookiesRead`). One sent escaped is read decoded,
 * and in a deployment an earlier adapter built, whose Function may read either, as it was sent too.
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
    (condition) => !everyValueMatches(condition, url, headers, reading),
  );
  return has && missing;
}

/**
 * Whether the router reads a cookie of the request otherwise than a matcher's condition is to: one the
 * request repeats, of which it reads the last value alone, or one sent escaped, which it does not decode.
 */
function isReadHere(condition: RouteHas, headers: Headers): boolean {
  const sent = condition.type === 'cookie' ? rawCookies(condition, headers) : NO_VALUES;
  return sent.length > 1 || sent.some((value) => value.includes('%'));
}

/** Only a cookie is asked for by `isReadHere`, which no URL says anything of. */
const NO_URL = new URL('https://request.invalid');

/**
 * A middleware's matchers for a router that reads one value of a cookie, as it was sent: a condition
 * on a cookie the request repeats or sends escaped is read here, by every value of it
 * (`matcherConditionsHold`), and left out of the matcher it holds for; a matcher it fails is left out
 * whole. The list itself where the request sends no such cookie a condition names.
 */
export function withCookiesRead<Matcher extends Conditioned>(
  matchers: readonly Matcher[],
  headers: Headers,
): readonly Matcher[] {
  const here = (condition: RouteHas): boolean => isReadHere(condition, headers);
  const asked = matchers.some(
    ({ has = [], missing = [] }) =>
      has.some((condition) => here(condition)) || missing.some((condition) => here(condition)),
  );
  if (!asked) {
    return matchers;
  }
  return matchers.flatMap((matcher) => {
    const { has = [], missing = [] } = matcher;
    const read = {
      has: has.filter((condition) => here(condition)),
      missing: missing.filter((condition) => here(condition)),
    };
    if (!matcherConditionsHold(read, NO_URL, headers, 'next')) {
      return [];
    }
    return [
      {
        ...matcher,
        ...(matcher.has !== undefined && { has: has.filter((condition) => !here(condition)) }),
        ...(matcher.missing !== undefined && {
          missing: missing.filter((condition) => !here(condition)),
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

type Span = readonly [start: number, end: number];

/** What a condition's pattern matched of a cookie sent escaped, by its places in the value as sent. */
interface CookieMatch {
  readonly raw: string;
  readonly whole: Span;
  readonly groups: ReadonlyMap<string, Span>;
}

/**
 * Map UTF-16 capture boundaries back to the cookie as sent. Header references keep the cookie's
 * wire spelling, and a destination already decodes that spelling once. No decoded delimiter or
 * non-ASCII character is written into a Cookie request header.
 */
function rawPositions(raw: string, decoded: string): number[] {
  const positions = [0];
  let offset = 0;
  for (const point of decoded) {
    const start = offset;
    if (raw[offset] === '%') {
      // Each escaped UTF-8 byte occupies three characters, even for an escaped ASCII letter.
      offset += Math.max('%00'.length, encodeURIComponent(point).length);
    } else {
      offset += point.length;
    }
    if (point.length > 1) positions.push(start);
    positions.push(offset);
  }
  return positions;
}

/**
 * What a condition matches of a cookie the request sends escaped: `null` where its pattern does not
 * match the value decoded, and `undefined` where the cookie is not sent, or not escaped.
 */
export function encodedCookieMatch(
  condition: RouteHas,
  headers: Headers,
  reading: ConditionReading = 'router',
): CookieMatch | null | undefined {
  const raw = rawCookies(condition, headers).at(-1);
  if (raw === undefined) return undefined;
  const decoded = decodedCookie(raw);
  if (decoded === raw) return undefined;
  const groups = new Map<string, Span>();
  const all: CookieMatch = { raw, whole: [0, raw.length], groups };
  if (condition.value === undefined || condition.value === '') return all;
  const match = matchIn(condition, decoded, reading);
  if (match?.indices === undefined) {
    return decoded === condition.value ? all : null;
  }
  const { groups: spans } = match.indices;
  const end = match.index + match[0].length;
  if (spans === undefined && match.index === 0 && end === decoded.length) {
    return all;
  }
  const positions = rawPositions(raw, decoded);
  const wire = ([from, to]: Span): Span => [positions[from] ?? 0, positions[to] ?? raw.length];
  // Unmatched optional groups are absent even when the RegExp typings say otherwise.
  const named: Record<string, Span | undefined> = spans ?? {};
  for (const [name, span] of Object.entries(named)) {
    if (span !== undefined && span[0] !== span[1]) groups.set(name, wire(span));
  }
  return { raw, whole: wire([match.index, end]), groups };
}

/** What a condition of a rule that holds matched, by the names a reference spells. */
function capturesOf(
  condition: RouteHas,
  url: URL,
  headers: Headers,
  reading: ConditionReading,
): [string, string][] {
  const { key = '', type } = condition;
  const name = key.replaceAll(NOT_A_LETTER, '');
  const cookie = type === 'cookie' ? encodedCookieMatch(condition, headers, reading) : undefined;
  if (cookie !== undefined && cookie !== null) {
    const { groups, raw, whole } = cookie;
    const named = [...groups].map(([group, span]): [string, string] => [group, raw.slice(...span)]);
    return [...named, [name, raw.slice(...whole)]];
  }
  const held = conditionValue(condition, url, headers) ?? '';
  const match = matchIn(condition, held, reading);
  const groups = namedGroups(match);
  const whole = match?.[0] ?? held;
  return type === 'host' ? (groups ?? [[type, whole]]) : [...(groups ?? []), [name, whole]];
}

/**
 * What the `has` conditions of a rule that holds matched, for the headers it sets to be filled in
 * with (`interpolateHeader`), by the names the Function's router knows each by (`checkHasConditions`,
 * in `@next/routing`): each group a condition's pattern names, the value of a header, a cookie or a
 * query key by the letters of its name, and the host as `host` where its pattern names no group. A
 * cookie sent escaped is matched decoded, and what it matched is given as it was sent
 * (`encodedCookieMatch`).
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
    (rule.has ?? []).flatMap((condition) => capturesOf(condition, url, headers, reading)),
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
