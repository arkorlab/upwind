import { segmentHeads } from '../paas/payload-matcher.ts';
import type { PatternFlags } from '../request/compiled-patterns.ts';
import { BUDGET, patternCost, type PatternCost, stepsAt } from '../request/pattern-cost.ts';
import { requiredLiteral } from '../request/required-literal-length.ts';
import { BUILD_PATTERN_BUDGET, BuildPatternBudgetExceededError } from './pattern-budget.ts';

/**
 * Where each of a build's dynamic routes sends a path: what the checks its gates are held to follow
 * every pathname it prerendered through (`dynamicLandings`, in `gate-routes.ts`).
 *
 * The patterns and the pathnames are both the bundle's, and a host reads bundles it did not build.
 * The upload refuses a pattern that backtracks exponentially and admits one that does polynomially,
 * so a few hundred bytes of the two, run as they are, can hold the host that checks them for hours.
 * Each run is bounded before it is made (`patternCost`) and paid for (`GateAllowance`), and a build
 * whose runs come to more than it may is refused.
 *
 * An ordinary build is nowhere near that. A path that does not hold what every match of a route's
 * pattern spells, `/blog/` say, is not run against it at all (`requiredLiteral`). And where a
 * pattern would be bounded far above what the engine takes for it, it is run on a path taken apart:
 * Next.js ends the pattern of a page and its data in a group for the data's suffix, one of which is
 * a segment's (`.segments/….segment.rsc`), that may begin wherever a parameter may stop. Bounded as
 * it is written, that is quadratic, and a few hundred members of a route would use up any allowance.
 * With one character in place of the segment, in the pattern and in the path, it is linear for every
 * route Next.js writes: so it is run on the path with each place a segment may begin marked so, and
 * then on the path as it is.
 *
 * Next.js repeats nothing ahead of that group but lazily (`[^/]+?`, `.+?`): the router's own match
 * is the one whose parameters stop the soonest, and so the first of those that holds. A pattern that
 * repeats something greedily there, or looks around, is run as it is written.
 */

/** A dynamic route of the build, as far as where it lands a request and what it asks of one. */
export interface Landing {
  readonly sourceRegex: string;
  readonly destination?: string | undefined;
  readonly has?: readonly unknown[] | undefined;
  readonly missing?: readonly unknown[] | undefined;
}

/** What bounding a pattern and compiling it come to for each of its characters, as measured. */
const READING_STEPS = 1024;
/** And what reading a literal off it that every match holds does. */
const LITERAL_STEPS = 128;
/** What each character put into a text comes to: which bounds how much text there is, as well. */
const WRITING_STEPS = 64;

/**
 * What the checks of a build's gates may come to, in the steps a pattern's cost is bounded in: what
 * any one operation on a build may (`BUILD_PATTERN_BUDGET`), and what the edge allows a request it
 * routes for each pathname there is to follow — so that a build is refused for what its patterns
 * cost, and not for how many pages it has.
 */
export class GateAllowance {
  #steps: number;

  constructor(pathnames: number) {
    this.#steps = BUILD_PATTERN_BUDGET + pathnames * BUDGET;
  }

  /** Pays for `steps` ahead of them; throws `BuildPatternBudgetExceededError` where it cannot. */
  take(steps: number): void {
    this.#steps -= steps;
    if (this.#steps < 0) {
      throw new BuildPatternBudgetExceededError();
    }
  }

  /** Pays for a text of `length` characters. */
  write(length: number): void {
    this.take(length * WRITING_STEPS);
  }
}

/** Stands for a segment, in a pattern and in a path. */
const SEGMENT_MARK = '\u{E000}';
const SEGMENT = String.raw`\.segments/.+\.segment\.rsc`;
const SEGMENT_END = '.segment.rsc';
/** How a pattern ends that takes a page's data: its payload, a segment of it, or the page as well. */
const DATA_END = /\((?:\?<\w+>)?\\\.rsc\|\\\.segments\/\.\+\\\.segment\\\.rsc\|?\)\(\?:\/\)\?\$$/u;
const ESCAPED = /\\./gu;
/** A repetition that is not lazy, or a lookaround, in a pattern without what it escapes. */
const RUN_WHOLE = /[*+}](?!\?)|\(\?<?[!=]/u;
const UPPER_CASE = /[A-Z]/gu;

/** A pattern that takes a page's data, a segment marked in it (above); `undefined` for any other. */
function markedPatternOf(sourceRegex: string): string | undefined {
  const end = DATA_END.exec(sourceRegex);
  if (end === null || sourceRegex.includes(SEGMENT_MARK)) {
    return undefined;
  }
  const ahead = sourceRegex.slice(0, end.index);
  return RUN_WHOLE.test(ahead.replaceAll(ESCAPED, ''))
    ? undefined
    : `${ahead}${end[0].replace(SEGMENT, () => SEGMENT_MARK)}`;
}

/** A path with a place a segment of a page's data may begin marked, and what is there. */
interface MarkedPath {
  readonly path: string;
  readonly segment: string;
}

/** A path to follow, as each route is asked of it. */
export interface FollowedPath {
  readonly pathname: string;
  /**
   * The path as its routes' flags compare it: as `i` folds it without `u`, its ASCII letters, and
   * only those, in lower case; and as it is written, where the routes are matched so.
   */
  readonly folded: string;
  /**
   * The path with each segment it may end in marked, the longest first; none for one that ends in
   * none. `undefined` for a path with more places one may begin than any page's data has, or that
   * holds the mark itself, which every pattern is run on as it is written.
   */
  readonly marked: readonly MarkedPath[] | undefined;
}

function markedPathsOf(pathname: string, folded: string): readonly MarkedPath[] | undefined {
  if (pathname.includes(SEGMENT_MARK)) {
    return undefined;
  }
  const end = folded.endsWith('/') ? folded.length - 1 : folded.length;
  return folded.endsWith(SEGMENT_END, end)
    ? segmentHeads(pathname, folded, end)?.map((head) => {
        const segment = pathname.slice(head.length, end);
        return { path: `${head}${SEGMENT_MARK}${pathname.slice(end)}`, segment };
      })
    : [];
}

/** `text` as patterns run with `flags` compare it: `FollowedPath.folded`. */
function foldedBy(flags: PatternFlags, text: string): string {
  return flags === 'i' ? text.replaceAll(UPPER_CASE, (letter) => letter.toLowerCase()) : text;
}

/** `pathname` as routes matched with `flags` are asked of it, read once for all of them. */
export function followedPath(
  pathname: string,
  flags: PatternFlags,
  allowance: GateAllowance,
): FollowedPath {
  allowance.write(pathname.length);
  const folded = foldedBy(flags, pathname);
  return { pathname, folded, marked: markedPathsOf(pathname, folded) };
}

/** A destination's reference to what a pattern captured, by its place or its name. */
const CAPTURE_REFERENCE = /\$(?<reference>\d+|[A-Za-z_]\w*)/gu;
const CAPTURE_PLACE = /^\d+$/u;

/** What `match` captured under a reference's place or name: none for one it captured nothing at. */
function capturedOf(match: RegExpExecArray, reference: string): string | undefined {
  if (CAPTURE_PLACE.test(reference)) {
    const place = Number(reference);
    return place < match.length ? (match[place] ?? '') : undefined;
  }
  const { groups } = match;
  return groups !== undefined && Object.hasOwn(groups, reference)
    ? (groups[reference] ?? '')
    : undefined;
}

/** What a pattern matched, and the segment marked in it, of a path that was marked. */
interface Matched {
  readonly match: RegExpExecArray;
  readonly segment: string | undefined;
}

/**
 * The path a dynamic route's destination names for a match, with what the pattern captured put in
 * (`replaceDestination`, in `@next/routing`): a reference to nothing the pattern captured is left
 * as it is written. The request's own path where the route names no destination.
 */
function destinationOf(rule: Landing, matched: Matched, allowance: GateAllowance): string {
  const { match, segment } = matched;
  const unmarked = (text: string): string =>
    segment === undefined ? text : text.replace(SEGMENT_MARK, () => segment);
  const destination = rule.destination?.split('?', 1)[0];
  if (destination === undefined) {
    return unmarked(match.input);
  }
  allowance.write(destination.length);
  return destination.replaceAll(CAPTURE_REFERENCE, (written: string, reference: string) => {
    const captured = unmarked(capturedOf(match, reference) ?? written);
    allowance.write(captured.length);
    return captured;
  });
}

/** A pattern, and what a run of it may cost: `undefined` for one whose cost is not bounded. */
interface Bounded {
  readonly pattern: RegExp;
  readonly cost: PatternCost | undefined;
}

/** `source` as the runtime matches a dynamic route's (`routeFlagsOf`); `null` for none. */
function boundedOf(source: string, flags: PatternFlags): Bounded | null {
  try {
    // eslint-disable-next-line security/detect-non-literal-regexp -- as the runtime compiles it
    return { pattern: new RegExp(source, flags), cost: patternCost(source, flags, false) };
  } catch {
    return null;
  }
}

/** A dynamic route of a build, its pattern read the first time a path is followed that far. */
export class FollowedRoute {
  readonly #flags: PatternFlags;
  readonly #marked: string | undefined;
  /** What every path the route matches holds, folded as it is; empty where nothing is known to be. */
  #literal: string | undefined;
  readonly #bounded = new Map<string, Bounded | null>();
  readonly rule: Landing;

  constructor(rule: Landing, flags: PatternFlags) {
    this.rule = rule;
    this.#flags = flags;
    this.#marked = markedPatternOf(rule.sourceRegex);
  }

  #mayMatch(path: FollowedPath, allowance: GateAllowance): boolean {
    if (this.#literal === undefined) {
      const { sourceRegex } = this.rule;
      allowance.take(sourceRegex.length * LITERAL_STEPS);
      this.#literal = foldedBy(this.#flags, requiredLiteral(sourceRegex) ?? '');
    }
    allowance.take(1 + path.folded.length);
    return path.folded.includes(this.#literal);
  }

  /** What `source` makes of a path: none where it does not match, nor compile. */
  #run(source: string, path: string, allowance: GateAllowance): RegExpExecArray | null {
    let bounded = this.#bounded.get(source);
    if (bounded === undefined) {
      allowance.take(source.length * READING_STEPS);
      bounded = boundedOf(source, this.#flags);
      this.#bounded.set(source, bounded);
    }
    if (bounded === null) {
      return null;
    }
    const { pattern, cost } = bounded;
    allowance.take(1 + (cost === undefined ? Infinity : stepsAt(cost, path.length)));
    return pattern.exec(path);
  }

  #matched(path: FollowedPath, allowance: GateAllowance): Matched | undefined {
    const { pathname, marked } = path;
    const pattern = marked === undefined ? undefined : this.#marked;
    if (marked !== undefined && pattern !== undefined) {
      for (const { path: read, segment } of marked) {
        const match = this.#run(pattern, read, allowance);
        // The suffix's group is the pattern's last. Where it holds anything else, no segment is there.
        if (match?.at(-1) === SEGMENT_MARK) {
          return { match, segment };
        }
      }
    }
    const match = this.#run(pattern ?? this.rule.sourceRegex, pathname, allowance);
    return match === null ? undefined : { match, segment: undefined };
  }

  /** Where the route sends a path: `undefined` where its pattern does not match it. */
  destinationFor(path: FollowedPath, allowance: GateAllowance): string | undefined {
    const matched = this.#mayMatch(path, allowance) ? this.#matched(path, allowance) : undefined;
    return matched === undefined ? undefined : destinationOf(this.rule, matched, allowance);
  }
}

const followedLists: Readonly<
  Record<PatternFlags, WeakMap<readonly Landing[], readonly FollowedRoute[]>>
> = { '': new WeakMap(), i: new WeakMap() };

/** Each of a build's dynamic routes, its pattern read once however often the list is followed. */
export function followedRoutes(
  rules: readonly Landing[],
  flags: PatternFlags,
): readonly FollowedRoute[] {
  const lists = followedLists[flags];
  let routes = lists.get(rules);
  if (routes === undefined) {
    routes = rules.map((rule) => new FollowedRoute(rule, flags));
    lists.set(rules, routes);
  }
  return routes;
}
