import type { Route as RoutingRoute } from '@next/routing';

/**
 * The values a rule captured of a request, as its destination refers to them: `next build` writes a
 * reference as `$1` for what the rule's pattern captured, and as `$name` for what one of its
 * conditions did, and `@next/routing` fills each in with the value (`replaceDestination`).
 */

/** What a value was read off: the path the rule's pattern matched, or what its condition asks of. */
export type ReadOff = 'path' | NonNullable<RoutingRoute['has']>[number]['type'];

/** One value a rule may capture, by the name a destination refers to it by. */
export interface Capture {
  readonly name: string;
  readonly from: ReadOff;
}

/** A group that begins with the slash of a path, which a request may leave out (`SLASHED_GROUP`). */
const WITH_ITS_SLASH = /^withSlash(?:Root|[a-z])$/u;
const PLACE = /^\d+$/u;
const STARTS_WITH_A_DIGIT = /^\d/u;
const NOT_A_LETTER = /[^A-Za-z]/gu;

/** Whether what a capture holds begins with the slash of the path it goes in, where it holds any. */
export function holdsItsSlash({ name }: Capture): boolean {
  return WITH_ITS_SLASH.test(name);
}

/** The groups a pattern captures, by place and by name; none of a pattern that does not compile. */
function groupsOf(pattern: string): { readonly places: number; readonly names: string[] } {
  try {
    // With an empty alternative after it the pattern matches the empty string, and its match lists
    // every group, each unset. Compiled as `@next/routing` compiles it, without `u`.
    // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp -- a rule's own pattern, run against nothing
    const match = new RegExp(`(?:${pattern})|`).exec('');
    return { places: (match?.length ?? 1) - 1, names: Object.keys(match?.groups ?? {}) };
  } catch {
    return { places: 0, names: [] };
  }
}

/**
 * The values a rule may capture, by the names `@next/routing` fills its destination in by
 * (`replaceDestination`), longest first as it tries them: each group of the rule's pattern by its
 * place and by its name, and of each of its conditions but a host's, the key with all but its letters
 * taken out, and the named groups of its value (`checkHasConditions`). A later condition's value
 * stands over an earlier one's of the same name, and the pattern's own over any condition's.
 */
export function capturesOf(route: RoutingRoute): readonly Capture[] {
  const read = new Map<string, ReadOff>();
  const { has = [] } = route;
  for (const condition of has) {
    if (condition.value !== undefined) {
      for (const name of groupsOf(condition.value).names) {
        read.set(name, condition.type);
      }
    }
    if (condition.type !== 'host') {
      read.set(condition.key.replaceAll(NOT_A_LETTER, ''), condition.type);
    }
  }
  const own = groupsOf(route.sourceRegex);
  for (const name of own.names) {
    read.set(name, 'path');
  }
  for (let place = 1; place <= own.places; place += 1) {
    read.set(String(place), 'path');
  }
  return [...read]
    .filter(([name]) => name !== '')
    .map(([name, from]) => ({ name, from }))
    .toSorted((one, other) => other.name.length - one.name.length);
}

/**
 * `text` cut at each reference it makes to one of `captures`, the reference's capture in its place:
 * found where `@next/routing` finds them, at each `$` the longest name the text goes on with, and a
 * place only where no digit follows it. A `$` before anything else is text, which it leaves as it is.
 */
export function piecesOf(
  text: string,
  captures: readonly Capture[],
): readonly (string | Capture)[] {
  const pieces: (string | Capture)[] = [];
  let from = 0;
  let dollar = text.indexOf('$');
  while (dollar !== -1) {
    const rest = text.slice(dollar + 1);
    const found = captures.find(({ name }) => {
      return (
        rest.startsWith(name) &&
        !(PLACE.test(name) && STARTS_WITH_A_DIGIT.test(rest.slice(name.length)))
      );
    });
    if (found === undefined) {
      dollar = text.indexOf('$', dollar + 1);
    } else {
      pieces.push(text.slice(from, dollar), found);
      from = dollar + 1 + found.name.length;
      dollar = text.indexOf('$', from);
    }
  }
  pieces.push(text.slice(from));
  return pieces;
}
