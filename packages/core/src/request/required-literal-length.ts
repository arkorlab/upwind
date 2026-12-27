import { afterCharacterClass, afterGroup, literalAt, quantifierAt } from './pattern-syntax.ts';
import { nestingDepth } from './pattern-tree.ts';
import { requiresLiteral } from './required-literal.ts';

const MAX_SOURCE_LENGTH = 4096;
const MAX_NESTING = 32;
const MAX_LITERAL_LENGTH = 64;
const MIN_LITERAL_LENGTH = 2;
const ASCII_START = 0x20;
const ASCII_END = 0x7f;

interface Unit {
  readonly end: number;
  readonly char?: string;
}

function unitAt(source: string, index: number): Unit {
  const literal = literalAt(source, index);
  if (literal !== undefined) {
    const quantified = quantifierAt(source, literal.end);
    const code = literal.char.codePointAt(0) ?? ASCII_END;
    return quantified === undefined && code >= ASCII_START && code < ASCII_END
      ? literal
      : { end: quantified?.end ?? literal.end };
  }
  if (source[index] === '(' || source[index] === '[') {
    const end =
      source[index] === '(' ? afterGroup(source, index) : afterCharacterClass(source, index);
    return { end: quantifierAt(source, end)?.end ?? end };
  }
  return { end: index + (source[index] === '\\' ? 2 : 1) };
}

/**
 * A bounded ASCII run outside groups, chosen only as a candidate. Its spelling alone is not a
 * proof: an alternative, for example, need not pass through this run at all.
 */
function candidate(source: string): string {
  let longest = '';
  let run = '';
  let index = 0;
  while (index < source.length) {
    const unit = unitAt(source, index);
    if (unit.char === undefined) {
      run = '';
    } else {
      run = (run + unit.char).slice(0, MAX_LITERAL_LENGTH);
      if (run.length > longest.length) longest = run;
    }
    index = unit.end;
  }
  return longest;
}

/**
 * An ASCII literal every match must contain, in the pattern's own case: the longest of its runs,
 * where it is proved necessary. Unknown syntax or a candidate not proved so supplies none.
 */
export function requiredLiteral(source: string): string | undefined {
  if (source.length > MAX_SOURCE_LENGTH || nestingDepth(source) > MAX_NESTING) return undefined;
  const literal = candidate(source);
  return literal.length >= MIN_LITERAL_LENGTH && requiresLiteral(source, literal)
    ? literal
    : undefined;
}

/**
 * A lower bound on a match's UTF-16 length, proved from such a literal (`requiredLiteral`). Read
 * only with the routing flags `''` and `'i'`: neither can make an ASCII literal consume fewer code
 * units.
 */
export function requiredLiteralLength(source: string): number | undefined {
  return requiredLiteral(source)?.length;
}

interface BudgetContext {
  readonly current?: () => { remaining: number } | undefined;
}

/**
 * Install only where a host enables pattern bounds. Its source-only proofs live no longer than
 * their manifest-owned patterns; no visitor value is held. The context stays live so a later host
 * getter replaces the request store without rebuilding this cache.
 */
export function createShortPatternCheck(
  budget: BudgetContext,
  analyzed: { has(pattern: RegExp): boolean },
): (pattern: RegExp, value: string) => boolean {
  const requiredLengths = new WeakMap<RegExp, number | null>();
  return (pattern, value) => {
    if (analyzed.has(pattern)) return false;
    const current = budget.current?.();
    // Without the request store, leave the existing per-test accounting exactly as it is.
    if (current === undefined || current.remaining < 1) return false;
    let length = requiredLengths.get(pattern);
    if (length === undefined) {
      const flags = pattern.flags;
      length =
        flags === '' || flags === 'i' ? (requiredLiteralLength(pattern.source) ?? null) : null;
      requiredLengths.set(pattern, length);
    }
    if (length === null || value.length >= length) return false;
    // This is a constant-cost length comparison, not a search or case-fold of the visitor's text.
    // Charge the attempt before returning without running the pattern or its cost analysis.
    current.remaining -= 1;
    return true;
  };
}
