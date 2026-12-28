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
 * the way its router evaluates them: a condition names a header, cookie, query key or host, and
 * optionally a pattern its value must match. Keep these semantics aligned with @next/routing:
 * empty headers and query values are absent, duplicate cookies use their last value, and a
 * pattern tries a whole-value match before falling back to a substring match. A query key a request
 * repeats is read by its first value for a rule (`conditionsHold`), and by every one of its values,
 * as a repeated cookie is, for a middleware's matcher (`matcherConditionsHold`), whose `missing`
 * conditions are held to the whole value. A value that is the pattern's own text the router takes
 * for a match, which a rule's condition does not (`ruleConditionHolds`).
 */

/**
 * The longest value the *substring* attempt is made against where tests are not bounded
 * (`budgetPatterns`); past it only the whole-value one is.
 *
 * `unsafeRoutePatternReason` refuses the patterns that backtrack exponentially, but it is a shape
 * check and says so: a pattern of the `a+b` shape is admitted. Anchored, such a pattern is tried
 * from one position and costs a run linear in the value. Unanchored, it is tried from every
 * position and costs one quadratic in it — and the value is a header, a cookie or a query
 * parameter, whose length a visitor chooses.
 *
 * So the expensive half is the half that is bounded, and the cheap half always runs. Measured on
 * `a+b`, which the shape check admits: anchored against 200,000 characters, 0.33 ms; unanchored
 * against the same, 17.8 seconds; unanchored at this bound, 7.5 ms. What the bound gives up is a
 * pattern that matches only *within* a value longer than it, which then reads as
 * the non-match it reads as in `@next/routing` when the whole-value attempt fails and nothing
 * else matches. Nothing a routing rule is written about — a locale, a flag, a bearer token — is
 * near this length, and a rule written `^admin$`, `Bearer .*` or `multipart/form-data;.*` is
 * answered exactly as Next.js answers it however long the value is.
 *
 * Bounding the whole condition instead was the first shape of this, and it was worse: an answer of
 * "cannot tell" has no reading that is safe for every caller at once — a middleware matcher has to
 * run the middleware, a redirect has to not fire — and a visitor could pick which by the length of
 * a header.
 *
 * Neither is the non-match safe for every caller, so the edge does not take it. A redirect that
 * waits for a header to be missing is one it finds then, and the application's Function, whose
 * router tries a value of any length, does not: the gated page behind the redirect went out with no
 * gate asked, for a header made long enough. Where tests are bounded, what a test may cost bounds
 * this one as well, and one past it hands the request on rather than being read as either.
 */
const MAX_SUBSTRING_MATCH_LENGTH = 4096;

/**
 * How a pattern begins that the adapter closed at both ends (`closedConditions`), as it closes each
 * one a rule carries: a cookie's perhaps behind what has it not hold for an empty one.
 */
const CLOSED = /^(?:\(\?!\^\$\)\(\?:)?\^/u;

const NO_VALUES: readonly string[] = [];

/** Every value the request gives a condition's cookie, in order, the empty ones included. */
function rawCookies(condition: RouteHas, headers: Headers): readonly string[] {
  const header = headers.get('cookie');
  if (header === null || header === '') {
    return NO_VALUES;
  }
  const found: string[] = [];
  const parts = header.split(';');
  for (const part of parts) {
    const [name, ...value] = part.trim().split('=');
    if (name !== '' && name === condition.key) {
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

function cookieValues(condition: RouteHas, headers: Headers): readonly string[] {
  return rawCookies(condition, headers).map((value) => decodedCookie(value));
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
 * A condition's pattern, compiled both ways it is tried: against the whole value, and anywhere in
 * it. `undefined` for a form that does not compile — the whole-value one read as the literal
 * comparison it always was, the other as no match.
 */
interface ConditionPatterns {
  readonly whole: RegExp | undefined;
  readonly part: RegExp | undefined;
}

/**
 * Compiled once per condition rather than on every request that reads it, as a rule's own pattern
 * is (`compiledRules`): a partially prerendered page's `bypassFor` carries the application's whole
 * list of crawlers as one of these, and it is read for every document of the page.
 */
const conditionPatterns = new WeakMap<RouteHas, ConditionPatterns>();

function compiledOrUndefined(source: string, indices: boolean): RegExp | undefined {
  try {
    // Compiled by Next.js for its own router, which runs them without the unicode flag.
    // eslint-disable-next-line security/detect-non-literal-regexp
    return new RegExp(source, indices ? 'd' : '');
  } catch {
    return undefined;
  }
}

function patternsOf(condition: RouteHas, pattern: string): ConditionPatterns {
  let patterns = conditionPatterns.get(condition);
  if (patterns === undefined) {
    patterns = {
      whole: compiledOrUndefined(`^(?:${pattern})$`, condition.type === 'cookie'),
      part: compiledOrUndefined(pattern, condition.type === 'cookie'),
    };
    conditionPatterns.set(condition, patterns);
  }
  return patterns;
}

/** Whether a condition holds for `value`, which is what the request carries where it names. */
function valueMatches(condition: RouteHas, value: string | undefined): boolean {
  if (value === undefined) {
    return false;
  }
  if (condition.value === undefined) {
    return true;
  }
  // The value as written matches whatever the pattern makes of it, and asks no test to say so.
  return value === condition.value || patternMatches(patternsOf(condition, condition.value), value);
}

/** Whether a condition's pattern matches `value`: the whole of it, or a part. */
function patternMatches({ whole, part }: ConditionPatterns, value: string): boolean {
  if (whole === undefined) {
    return false;
  }
  // Each attempt within what a test is allowed (`assertAffordable`), asked before it is made and
  // outside the `try`: a test the edge does not run is no failure to compare as a literal.
  assertAffordable(whole, value);
  if (patternHolds(whole, value)) {
    return true;
  }
  if (part !== undefined && (testsBounded() || value.length <= MAX_SUBSTRING_MATCH_LENGTH)) {
    // Where tests are bounded (`budgetPatterns`), a test this value is too long to afford is not
    // made: it throws, and the request goes to the Function — not read as the non-match it may not
    // be, an answer the Function's unbounded test need not share, chosen by the length of a header.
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
 * Whether a condition of a rule holds. For the pattern's own text it does only where the pattern
 * matches that, as Next.js's own server has it (`matchHas`), and as the application's Function does,
 * which keeps the router from comparing the two (`routing-routes.ts`).
 *
 * The Function of a build from before the adapter closed a rule's patterns (`CLOSED`) does compare
 * them, and may carry a pattern the application closed itself: which build a closed one is of, a
 * manifest does not say. So where tests are bounded, the request is the Function's to route, as one
 * whose test costs more than it may is. Taken here for a redirect which the Function then does not
 * follow, a request for a gated page would be answered with no gate asked.
 */
function ruleConditionHolds(condition: RouteHas, url: URL, headers: Headers): boolean {
  const value = conditionValue(condition, url, headers);
  if (value === undefined || condition.value === undefined) {
    return value !== undefined;
  }
  const patterns = patternsOf(condition, condition.value);
  const verbatim = value === condition.value;
  // The router compiles a pattern both ways before it tries either, and reads one that fails to by
  // its text alone.
  const readAsText = patterns.whole === undefined || patterns.part === undefined;
  if (readAsText || (verbatim && !CLOSED.test(value))) {
    return verbatim;
  }
  if (patternMatches(patterns, value)) {
    return true;
  }
  if (verbatim && testsBounded()) {
    throw new PatternBudgetExceededError({ source: value, valueLength: value.length });
  }
  return false;
}

/**
 * What a condition's pattern matched of a value it holds for. Nothing where it has no pattern, or one
 * that does not compile, which is compared as text (`ruleConditionHolds`): the value is what it took.
 */
function matchIn(condition: RouteHas, value: string): RegExpExecArray | undefined {
  const { whole, part }: Partial<ConditionPatterns> =
    condition.value === undefined ? {} : patternsOf(condition, condition.value);
  return whole === undefined || part === undefined
    ? undefined
    : (execWithin(whole, value) ?? execWithin(part, value) ?? undefined);
}

type Span = readonly [start: number, end: number];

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

/** An encoded cookie's match in the original header. No change needed for an unescaped value. */
export function encodedCookieMatch(
  condition: RouteHas,
  headers: Headers,
): CookieMatch | null | undefined {
  const raw = rawCookies(condition, headers).at(-1);
  if (raw === undefined) return undefined;
  const decoded = decodedCookie(raw);
  if (decoded === raw) return undefined;
  const groups = new Map<string, Span>();
  if (condition.value === undefined) return { raw, whole: [0, raw.length], groups };
  const match = matchIn(condition, decoded);
  if (match?.indices === undefined) {
    return decoded === condition.value ? { raw, whole: [0, raw.length], groups } : null;
  }
  const indices = match.indices;
  const end = match.index + match[0].length;
  if (indices.groups === undefined && match.index === 0 && end === decoded.length) {
    return { raw, whole: [0, raw.length], groups };
  }
  const positions = rawPositions(raw, decoded);
  const wire = ([start, finish]: Span): Span => [
    positions[start] ?? 0,
    positions[finish] ?? raw.length,
  ];
  // Unmatched optional groups are absent even when the RegExp typings say otherwise.
  const named: Record<string, Span | undefined> = indices.groups ?? {};
  for (const [name, span] of Object.entries(named)) {
    if (span !== undefined && span[0] !== span[1]) groups.set(name, wire(span));
  }
  return { raw, whole: wire([match.index, end]), groups };
}

function captureCookie(captures: Map<string, string>, key: string, wire: CookieMatch): void {
  for (const [name, span] of wire.groups) captures.set(name, wire.raw.slice(...span));
  if (key !== '') captures.set(key, wire.raw.slice(...wire.whole));
}

/** What `next build` leaves of a condition's key in a reference to it (`collectHasSegments`). */
const NOT_A_LETTER = /[^A-Za-z]/gu;

/**
 * What the `has` conditions of a rule that holds took of the request, by the name a reference spells,
 * as `@next/routing` has it (`checkHasConditions`): what each group a pattern names matched, where it
 * matched anything, and what the pattern itself did, by the letters of the condition's key — a host
 * has none. Of two of one name, the later stands.
 */
export function conditionCaptures(
  has: readonly RouteHas[],
  url: URL,
  headers: Headers,
): ReadonlyMap<string, string> {
  const captures = new Map<string, string>();
  for (const condition of has) {
    const key = condition.key?.replaceAll(NOT_A_LETTER, '') ?? '';
    const wire = condition.type === 'cookie' ? encodedCookieMatch(condition, headers) : undefined;
    if (wire !== undefined && wire !== null) {
      captureCookie(captures, key, wire);
      continue;
    }
    const value = conditionValue(condition, url, headers) ?? '';
    const match = matchIn(condition, value);
    // Optional named groups can be undefined even though RegExpExecArray types them as strings.
    const groups: Record<string, string | undefined> = match?.groups ?? {};
    for (const [name, captured = ''] of Object.entries(groups)) {
      if (captured !== '') {
        captures.set(name, captured);
      }
    }
    if (key !== '' && condition.type !== 'host') {
      captures.set(key, match?.[0] ?? value);
    }
  }
  return captures;
}

/** Every value the request gives a condition's query key, in order, the empty ones included. */
function queryValues(condition: RouteHas, url: URL): readonly string[] {
  return url.search === '' ? NO_VALUES : url.searchParams.getAll(condition.key ?? '');
}

/** A matcher's `has` condition: of a query key or a cookie, one any of its values meets. */
function anyValueMatches(condition: RouteHas, url: URL, headers: Headers): boolean {
  switch (condition.type) {
    case 'query': {
      return queryValues(condition, url).some((value) =>
        valueMatches(condition, nonemptyValue(value)),
      );
    }
    case 'cookie': {
      return cookieValues(condition, headers).some((value) => valueMatches(condition, value));
    }
    case 'header':
    case 'host': {
      return conditionMatches(condition, url, headers);
    }
  }
}

/** Whether a condition's pattern matches the whole of `value`, and not only a part of it. */
function wholeValueMatches(condition: RouteHas, value: string | undefined): boolean {
  if (value === undefined) {
    return false;
  }
  // An empty pattern asks for none, as Next.js reads one (`matchHas`): that the value is there is enough.
  if (condition.value === undefined || condition.value === '') {
    return true;
  }
  const { whole, part } = patternsOf(condition, condition.value);
  // A pattern that compiles only inside the group this closes it in (`public)|(?:private`) is none.
  if (whole === undefined || part === undefined) {
    return false;
  }
  assertAffordable(whole, value);
  return patternHolds(whole, value);
}

/**
 * A matcher's `missing` condition: a query key or a cookie is found only where every value of it
 * meets it, and a value meets it only as a whole.
 */
function everyValueMatches(condition: RouteHas, url: URL, headers: Headers): boolean {
  if (condition.type !== 'query' && condition.type !== 'cookie') {
    return wholeValueMatches(condition, conditionValue(condition, url, headers));
  }
  const values =
    condition.type === 'query' ? queryValues(condition, url) : cookieValues(condition, headers);
  return (
    values.length > 0 && values.every((value) => wholeValueMatches(condition, nonemptyValue(value)))
  );
}

export interface Conditioned {
  readonly has?: readonly RouteHas[] | undefined;
  readonly missing?: readonly RouteHas[] | undefined;
}

/**
 * Any one of the conditions holds. This is how Next.js reads a prerender's `bypassFor`: a list of
 * reasons to skip the cache (a Server Action header, a multipart body, a bot's user agent), any
 * one of which is enough — not a rule whose conditions must all hold.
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
 * same way. Not for a middleware's matcher (`matcherConditionsHold`).
 */
export function conditionsHold(rule: Conditioned, url: URL, headers: Headers): boolean {
  const has = (rule.has ?? []).every((condition) => ruleConditionHolds(condition, url, headers));
  const missing = (rule.missing ?? []).every(
    (condition) => !ruleConditionHolds(condition, url, headers),
  );
  return has && missing;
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
 * which one differs between its own server and `@next/routing`. So does which value of a repeated
 * cookie is read, the first there and the last here, and whether an empty one is there at all: a
 * cookie is read as a query key is.
 *
 * For the same reason a `missing` condition's pattern has to match the whole of a value, as Next.js's
 * own server has it (`matchHas`): `@next/routing` takes a part of one too, so that
 * `missing: { value: 'public' }` would pass the middleware over for `?resource=public-draft`. A
 * `has` condition keeps the router's reading, which runs the middleware for more requests and never
 * for fewer.
 */
export function matcherConditionsHold(rule: Conditioned, url: URL, headers: Headers): boolean {
  const has = (rule.has ?? []).every((condition) => anyValueMatches(condition, url, headers));
  const missing = (rule.missing ?? []).every(
    (condition) => !everyValueMatches(condition, url, headers),
  );
  return has && missing;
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
