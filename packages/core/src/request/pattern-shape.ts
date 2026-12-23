import { longestAffordable, patternCost } from './pattern-cost.ts';
import { delimitedRepetition } from './pattern-repetition.ts';
import { afterCharacterClass, afterGroup, isLookaround, quantifierAt } from './pattern-syntax.ts';

/**
 * Whether a routing or image pattern is one the edge may run against a value a visitor chose,
 * kept free of upload schema definitions so request-time callers can verify rewritten patterns
 * without pulling upload schemas into the edge bundle.
 */

/**
 * Longer than any condition the edge runs that Next.js emits, and than any an application has cause
 * to write. The one Next.js emits that can be longer, an application's `htmlLimitedBots`, the edge
 * does not run as a condition (`bypassConditionIssues`).
 */
const MAX_PATTERN_LENGTH = 1000;
/**
 * Longer than any route source a build of this repository's apps compiles (the longest is about
 * 250 characters), with room for a long list of locales, and still short enough to read in full.
 */
export const MAX_SOURCE_LENGTH = 4096;

interface Scan {
  /** Where each still-open group started, so its contents can be judged when it closes. */
  readonly open: number[];
  reason: string | undefined;
}

function scanCharacter(pattern: string, index: number, scan: Scan): number {
  const character = pattern[index];
  if (character === '\\') {
    // An escape takes the next character with it, whatever that character means unescaped.
    return index + 2;
  }
  if (character === '[') {
    // A class is a single unit: nothing inside it quantifies anything else.
    return afterCharacterClass(pattern, index);
  }
  if (character === '(') {
    scan.open.push(index);
    return index + 1;
  }
  if (character === ')') {
    const start = scan.open.pop();
    if (start !== undefined && quantifierAt(pattern, index + 1)?.repeats === true) {
      scan.reason ??= repeatedGroupReason(pattern.slice(start, index));
    }
    return index + 1;
  }
  return index + 1;
}

/** Repetition can revisit both inner repetitions and alternative ways to partition the input. */
function repeatedGroupReason(fragment: string): string | undefined {
  const reason = shapeReason(fragment);
  return reason === undefined || delimitedRepetition(fragment) ? undefined : reason;
}

const QUANTIFIED = 'a quantifier inside a quantified group can backtrack catastrophically';
const ALTERNATED = 'alternation inside a repeated group can backtrack catastrophically';
const OPTIONAL = 'an optional expression inside a repeated group can backtrack catastrophically';

/**
 * Where the scan goes on from, past a unit that says nothing about repetition — an escape, a set,
 * a lookaround, a group's introducer — or `undefined` for a character that may.
 */
function skippedTo(fragment: string, index: number): number | undefined {
  const character = fragment[index];
  if (character === '\\') {
    return index + 2;
  }
  if (character === '[') {
    return afterCharacterClass(fragment, index);
  }
  if (character !== '(') {
    return undefined;
  }
  // What a lookaround tests is not repeated with the group: it consumes nothing, and the engine
  // never backtracks into it. A repetition inside one is judged when its own group closes.
  if (index > 0 && isLookaround(fragment, index)) {
    return afterGroup(fragment, index);
  }
  // Consume the group introducer here: a question mark after an escaped opening parenthesis
  // still quantifies that literal. Quantifier tokens consume their own lazy suffix below.
  return fragment[index + 1] === '?' ? index + 2 : undefined;
}

function shapeReason(fragment: string): string | undefined {
  let index = 0;
  let alternatives = false;
  let optional = false;
  while (index < fragment.length) {
    const skipped = skippedTo(fragment, index);
    if (skipped !== undefined) {
      index = skipped;
      continue;
    }
    const quantifier = quantifierAt(fragment, index);
    if (quantifier?.repeats === true) {
      return QUANTIFIED;
    }
    optional ||= quantifier?.optional === true;
    alternatives ||= fragment[index] === '|';
    index = quantifier?.end ?? index + 1;
  }
  if (alternatives) {
    return ALTERNATED;
  }
  return optional ? OPTIONAL : undefined;
}

function compiles(pattern: string): boolean {
  try {
    // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp
    return new RegExp(pattern) instanceof RegExp;
  } catch {
    return false;
  }
}

function scanReason(expression: string): string | undefined {
  const scan: Scan = { open: [], reason: undefined };
  let index = 0;
  while (index < expression.length && scan.reason === undefined) {
    index = scanCharacter(expression, index, scan);
  }
  return scan.reason;
}

/**
 * Why the edge could test a pattern against no value at all: a shape whose cost `patternCost` does
 * not read — a backreference, a modifier, a lookaround repeated — or one that costs more than a test
 * is allowed whatever the value (`longestAffordable`) — under any of the flags it runs with. Admitted,
 * every request it is asked of would go to the application's Function, a shipped file among them,
 * which the Function does not carry.
 */
function unboundedReason(expression: string, flags: readonly string[] = ['']): string | undefined {
  const unbounded = flags.some(
    (flag) => longestAffordable(patternCost(expression, flag, false)) < 0,
  );
  return unbounded
    ? 'its cost against a value cannot be bounded within what a test is allowed'
    : undefined;
}

/**
 * The flags a route's source is run with: as it is for a dynamic route, and without regard to case
 * for a middleware's matcher, a rule ahead of the routes and a header rule (`compiledRules`), under
 * which alternatives one spelling tells apart may not be.
 */
export const SOURCE_FLAGS = ['', 'i'] as const;
/** The flags an image's pattern is run with: as it is, and only so (`images/params.ts`). */
export const IMAGE_FLAGS = [''] as const;

/** `undefined` when the pattern may be run; otherwise why it may not. */
export function unsafeRoutePatternReason(
  pattern: string,
  maxLength = MAX_PATTERN_LENGTH,
): string | undefined {
  if (pattern.length > maxLength) {
    return `longer than ${maxLength} characters`;
  }
  // Conditions are anchored with this wrapper by conditionMatches. An unbalanced value can
  // become a valid expression inside it, so inspect exactly what the edge will compile and run.
  const expression = `^(?:${pattern})$`;
  if (!compiles(expression)) {
    // Not a pattern at all: the edge falls back to comparing it as a literal, which is safe.
    return undefined;
  }
  // And as it is, which the edge tries anywhere in the value where the whole of it does not match.
  return (
    scanReason(expression) ??
    unboundedReason(expression) ??
    (compiles(pattern) ? unboundedReason(pattern) : undefined)
  );
}

/**
 * The same judgement for an expression the edge compiles as it is: a route's source, a middleware
 * matcher, an image pattern — under the flags it is run with (`SOURCE_FLAGS`, `IMAGE_FLAGS`). One
 * that does not compile is left to the check that says so.
 */
export function unsafeSourcePatternReason(
  source: string,
  flags: readonly string[] = SOURCE_FLAGS,
): string | undefined {
  if (source.length > MAX_SOURCE_LENGTH) {
    return `longer than ${MAX_SOURCE_LENGTH} characters`;
  }
  return compiles(source) ? (scanReason(source) ?? unboundedReason(source, flags)) : undefined;
}
