import { captureGroupsOf } from './rewrite-captures.ts';

/**
 * A parameter a request may leave out, captured together with the slash before it.
 *
 * The slash before `:path*` is the parameter's own, and a destination has it only with the
 * parameter: `/news/:path*` is `/news` for a request that has none. An adapter writes the rule so,
 * with a group around the parameter's own that holds the slash too, and the destination made of
 * that group (`withOptionalSlashes`, in the adapter). A reader of the build that asks where a
 * destination may lead reads the rule as `next build` wrote it instead (`slashesApart`), and each
 * path it comes to with a parameter left out (`pathsOf`).
 */

/** What such a group is named by, a letter after it: `(?<withSlasha>/(…))?`. */
export const SLASHED_GROUP = 'withSlash';
/**
 * The group of a slash captured where a request leaves out every parameter of a path that has
 * nothing else in it, ahead of the others in the pattern and in the path.
 */
export const ROOT_GROUP = `${SLASHED_GROUP}Root`;

const OPENING = /\(\?<withSlash(?:Root|[a-z])>/gu;
const REFERENCE = /\$(?:(?<name>withSlash(?:Root|[a-z]))|\d+)/gu;
const FILLED_SEGMENT = /\/\$\d+/gu;
/** The most parameters left out of one path in every combination. A rule has one, seldom two. */
const MAX_COMBINED = 6;

/** A rewrite as `next build` writes it, and what of its destination a request may leave out. */
export interface Apart {
  readonly destination: string;
  readonly sourceRegex: string;
  /** Each reference left out with the slash before it, as the destination writes the two. */
  readonly optional: readonly string[];
}

/** A rule's destination and pattern with each slash beside its parameter's group, not within one. */
export function slashesApart(destination: string, sourceRegex: string): Apart {
  if (!sourceRegex.includes(`(?<${SLASHED_GROUP}`)) {
    return { destination, sourceRegex, optional: [] };
  }
  const names = captureGroupsOf(sourceRegex).map((group) => group.name);
  const isSlashed = (name: string | undefined): boolean => name?.startsWith(SLASHED_GROUP) === true;
  const optional = new Set<string>();
  const written = destination.replaceAll(REFERENCE, (reference, name: string | undefined) => {
    if (name === ROOT_GROUP) {
      return '';
    }
    // The parameter's own group is the one after the group that holds its slash.
    const at = name === undefined ? Number(reference.slice(1)) - 1 : names.indexOf(name) + 1;
    if (at < 0 || at >= names.length) {
      return reference;
    }
    const own = `$${String(at + 1 - names.slice(0, at).filter((each) => isSlashed(each)).length)}`;
    if (name === undefined) {
      return own;
    }
    optional.add(`/${own}`);
    return `/${own}`;
  });
  return {
    destination: written,
    sourceRegex: sourceRegex.replaceAll(OPENING, '(?:'),
    optional: [...optional],
  };
}

function without(path: string, reference: string): string {
  return path.replaceAll(FILLED_SEGMENT, (found) => (found === reference ? '' : found));
}

/** Each path a rule writes: `path`, and it with any of what a request may leave out left out. */
export function pathsOf(path: string, optional: readonly string[]): string[] {
  let paths = [path];
  for (const reference of optional.slice(0, MAX_COMBINED)) {
    paths = paths.flatMap((each) => [each, without(each, reference)]);
  }
  return [...new Set(paths.map((each) => (each === '' ? '/' : each)))];
}
