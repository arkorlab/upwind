/**
 * The versions of Node.js and Next.js upwind runs on and builds, and whether a version or a range
 * found in a project is among them, as semver reads one.
 */

const NODE_MAJOR = 24;
const NODE_MINOR = 10;
const NEXT_MAJOR = 16;
const NEXT_MINOR = 2;
/** The Node.js upwind runs on, as its `engines` says: 24.10 and later. */
export const MIN_NODE = [NODE_MAJOR, NODE_MINOR] as const;
/** The Next.js upwind builds, as its peer range says: 16.2 and later, before 17. */
export const MIN_NEXT = [NEXT_MAJOR, NEXT_MINOR] as const;
export const MAX_NEXT_MAJOR = NEXT_MAJOR;

/** `major.minor.patch` of a version or a range's lower bound; nothing where it says none. */
export function versionNumbers(text: string): readonly [number, number, number] | undefined {
  const match = /\d{1,9}(?:\.\d{1,9}){0,2}/u.exec(text);
  if (match === null) {
    return undefined;
  }
  const [major = 0, minor = 0, patch = 0] = match[0].split('.').map(Number);
  return [major, minor, patch];
}

export function atLeast(version: readonly number[], minimum: readonly number[]): boolean {
  for (const [index, part] of minimum.entries()) {
    const at = version[index] ?? 0;
    if (at !== part) {
      return at > part;
    }
  }
  return true;
}

/** A comparator's operator, where it has one. */
const OPERATOR = /^(?:[<>]=?|[=~^])/u;
const DIGITS = /^\d{1,9}$/u;
/** Major, minor and patch. */
const VERSION_PARTS = 3;
/** An operator written apart from its version: `>= 20`. */
const OPERATOR_ALONE = /^(?:[<>]=?|[=~^])$/u;

/** A part of a version as a comparator writes it: a number, or nothing for one left out or `x`. */
function partOf(text: string | undefined): number | undefined {
  return text !== undefined && DIGITS.test(text) ? Number(text) : undefined;
}

/**
 * A comparator's operator and version, the version's prerelease apart: `<=24.10.0-rc.1` is `<=`, 24,
 * 10 and 0, and a prerelease. Build metadata, `+…`, counts for nothing, as in semver.
 */
function comparatorParts(comparator: string): {
  readonly operator: string;
  readonly major: number | undefined;
  readonly minor: number | undefined;
  readonly patch: number | undefined;
  readonly prerelease: boolean;
} {
  const operator = OPERATOR.exec(comparator)?.[0] ?? '';
  const written = comparator.slice(operator.length).replace(/^v/iu, '');
  const [version = ''] = written.split('+', 1);
  const dash = version.indexOf('-');
  const core = dash === -1 ? version : version.slice(0, dash);
  const [majorText, minorText, patchText] = core.split('.', VERSION_PARTS);
  return {
    operator,
    major: partOf(majorText),
    minor: partOf(minorText),
    patch: partOf(patchText),
    prerelease: dash !== -1,
  };
}

/**
 * The first version a comparator lets nothing at or past through: `<24` is 24.0.0, `^20.1` 21.0.0,
 * `~24.9` 24.10.0, `20` 21.0.0, and `<=24.10.0-rc.1` 24.10.0, as a prerelease comes before its release.
 * Nothing for one with no upper bound — `>=18`, `*`, `lts/*` — or one this does not read.
 */
function upperBound(comparator: string): readonly number[] | undefined {
  const { operator, major, minor, patch, prerelease } = comparatorParts(comparator);
  if (major === undefined || operator.startsWith('>')) {
    return undefined;
  }
  if (operator === '<') {
    return [major, minor ?? 0, patch ?? 0];
  }
  // `^24`, `24`, and a tilde with no minor — `~24`, `~24.x` — let all of a major through.
  if (operator === '^' || minor === undefined) {
    return [major + 1, 0, 0];
  }
  if (operator === '~' || patch === undefined) {
    return [major, minor + 1, 0];
  }
  // `<=24.9.3`, `=24.9.3` or `24.9.3`: everything up to and with it, which is everything before the
  // patch after it — and for a prerelease, everything before its release.
  return [major, minor, prerelease ? patch : patch + 1];
}

/** The comparators of one alternative of a range: `18 - 22` is `>=18 <=22`, `>= 20` is `>=20`. */
function comparatorsOf(alternative: string): string[] {
  const tokens = alternative.trim().split(/\s+/u).filter(Boolean);
  const comparators: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? '';
    if (tokens[index + 1] === '-') {
      comparators.push(`>=${token}`, `<=${tokens[index + 2] ?? ''}`);
      index += 2;
    } else if (OPERATOR_ALONE.test(token)) {
      comparators.push(`${token}${tokens[index + 1] ?? ''}`);
      index += 1;
    } else {
      comparators.push(token);
    }
  }
  return comparators;
}

/**
 * The lowest version a comparator lets through: `>=18` is 18.0.0, `^16.2` 16.2.0, `16.5.3` itself, and
 * `>` the release after it, as semver has it — `>24.10.0` is 24.10.1, `>24.10` 24.11.0, `>24` 25.0.0.
 * Nothing for one with no lower bound — `<24`, `*` — or one this does not read.
 */
function lowerBound(comparator: string): readonly number[] | undefined {
  const { operator, major, minor, patch, prerelease } = comparatorParts(comparator);
  if (major === undefined || operator.startsWith('<')) {
    return undefined;
  }
  if (operator !== '>' || (prerelease && minor !== undefined && patch !== undefined)) {
    return [major, minor ?? 0, patch ?? 0];
  }
  if (minor === undefined) {
    return [major + 1, 0, 0];
  }
  return patch === undefined ? [major, minor + 1, 0] : [major, minor, patch + 1];
}

/** Whether a range lets any version from `minimum` and, where there is one, before `ceiling` through. */
function admitsWithin(
  range: string,
  minimum: readonly number[],
  ceiling: readonly number[] | undefined,
): boolean {
  return range.split('||').some((alternative) => {
    let from: readonly number[] = minimum;
    let to = ceiling;
    for (const comparator of comparatorsOf(alternative)) {
      const lower = lowerBound(comparator);
      const upper = upperBound(comparator);
      if (lower !== undefined && atLeast(lower, from)) {
        from = lower;
      }
      if (upper !== undefined && (to === undefined || !atLeast(upper, to))) {
        to = upper;
      }
    }
    return to === undefined || !atLeast(from, to);
  });
}

/**
 * Whether a range of Node.js versions lets any version upwind runs on through: whether any of its
 * alternatives has no upper bound at or before upwind's lowest. A range this cannot read is given
 * the benefit of the doubt, as `next` would be.
 */
export function admitsSupportedNode(range: string): boolean {
  return admitsWithin(range, MIN_NODE, undefined);
}

/** One version and no range: `16.5.3`, `=16.6.0-canary.21`. */
const EXACT = /^=?\s*v?(\d{1,9}(?:\.\d{1,9}){2}(?:-[\w.-]{1,100})?)$/u;

/**
 * Whether a range of Next.js versions lets any version upwind builds through: 16.2 and later, before
 * 17. A canary named by itself counts by its numbers, as it does once it is installed.
 */
export function admitsSupportedNext(range: string): boolean {
  const exact = versionNumbers(EXACT.exec(range.trim())?.[1] ?? '');
  if (exact !== undefined) {
    return atLeast(exact, MIN_NEXT) && exact[0] <= MAX_NEXT_MAJOR;
  }
  return admitsWithin(range, MIN_NEXT, [MAX_NEXT_MAJOR + 1, 0, 0]);
}

/** Whether a range lets this version through. */
export function admitsVersion(range: string, version: string): boolean {
  // A prerelease is let through by its own name, whatever its numbers come to.
  if (range.split('||').some((alternative) => EXACT.exec(alternative.trim())?.[1] === version)) {
    return true;
  }
  const numbers = versionNumbers(version);
  if (numbers === undefined) {
    return false;
  }
  const [major, minor, patch] = numbers;
  return admitsWithin(range, numbers, [major, minor, patch + 1]);
}

/** One version of a comparator: a number, or `x` or `*` for any, for each part it names. */
const WRITTEN_VERSION =
  /^v?(?:\d{1,9}|[xX*])(?:\.(?:\d{1,9}|[xX*])){0,2}(?:-[\w.-]{1,100})?(?:\+[\w.-]{1,100})?$/u;

/**
 * Whether a text is a range that names a version: `^16.2.0`, `>=16 <17`, `16.x || 17`. Not `latest`
 * or any other tag, not `catalog:next16` or another protocol's, whatever number is in it, and not
 * `*`, which says nothing of what is installed.
 */
export function namesVersions(range: string): boolean {
  const comparators = range.split('||').flatMap((alternative) => comparatorsOf(alternative));
  return (
    comparators.some((comparator) => /\d/u.test(comparator)) &&
    comparators.every((comparator) => WRITTEN_VERSION.test(comparator.replace(OPERATOR, '')))
  );
}
