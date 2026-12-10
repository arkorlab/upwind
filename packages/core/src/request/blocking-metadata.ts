import type { ProjectManifest, RouteEntry } from '../manifest/index.ts';
import { anyConditionHolds } from './conditions.ts';
import { isHtmlLimitedBotUserAgent, NEXT_PRELUDE_METADATA_HEADER } from './constants.ts';
import { longestAffordable, patternCost } from './pattern-cost.ts';
import {
  afterCharacterClass,
  afterGroup,
  atomAt,
  groupContents,
  quantifierAt,
} from './pattern-syntax.ts';

/**
 * Who Next.js sends blocking metadata to, asked where a shell would be served.
 *
 * A partially prerendered page streams its metadata after the shell. For a visitor Next.js sends
 * blocking metadata to, it renders the page whole instead (`shouldForceDynamicPPRRender`, in the
 * page's handler): the shell was made for streamed metadata, and a render that completed it would
 * be made for the other tree. Who that is Next.js reads off the application's `htmlLimitedBots`,
 * tested case-insensitively anywhere in the user agent (`shouldServeStreamingMetadata`), or off its
 * own list when the application names none. Not off its list of crawlers: Googlebot, which runs a
 * browser, is streamed to and served the shell as any browser is.
 */

/**
 * The longest user agent an application's pattern is run against here. A longer one is taken to
 * be named by it, which leaves the request to the Function: that runs the pattern as Next.js does,
 * on the application's own time, and answers the page either way. A browser's user agent, or a
 * crawler's, runs to a couple of hundred characters.
 */
export const MAX_TESTED_USER_AGENT_LENGTH = 512;

/**
 * The longest pattern run here. Its alternatives without a repetition cost at most their own
 * length at each position of the user agent, so this bounds them all together: well past Next.js's
 * list (about 300 characters) with an application's own names added to it.
 *
 * What these limits bound is a test once the engine has compiled the pattern. The first tests cost
 * more: the engine compiles the pattern when it is first run and again when it tiers it up. A
 * 4096-character alternation of sets, against a 512-character agent, has measured from 2 to
 * 12.5 ms on its first test, against well under 1 ms once tiered up. That is paid once for each
 * manifest an isolate judges by (`judgements`), not once for each request. A navigation to a
 * partially prerendered route asks the judge twice, though — once in the classification and once
 * for the route's `bypassFor` (`bypassForHolds`) — so it pays a test's cost twice.
 */
const MAX_RUN_PATTERN_LENGTH = 4096;

/**
 * How many repetitions a pattern run here may hold that the engine backtracks over: one with more
 * of its alternative after it, as the `+` of `[\w-]+-Google` has, or one with a counted bound. Tried
 * from every position of the user agent, each costs the square of its length — 0.7 ms at 512
 * characters of word characters, measured — whatever the rest of the pattern is. Next.js's list
 * holds one; an application that extends it may add another.
 */
const MAX_BACKTRACKING_REPETITIONS = 2;

/**
 * Next.js's own list, as the source it tests (`HTML_LIMITED_BOT_UA_RE_STRING`, `is-bot.js`) from
 * 16.2 to 16.4; 16.5 spells it otherwise (`NEXT_16_5_HTML_LIMITED_BOTS`).
 * Loading the config puts it in `htmlLimitedBots` when an application names no list, so it is the
 * pattern nearly every build records. It is the list `isHtmlLimitedBotUserAgent` reads without
 * backtracking, so it is read that way, at any length, rather than compiled. Compiled, its leading
 * `[\w-]+-Google` backtracks from every position of an agent it does not name, at a cost that grows
 * with the square of the agent's length: four seconds at 50 KB, measured. Read without, it costs
 * a millisecond at 128 KB, and no agent is too long to be judged.
 */
export const NEXT_HTML_LIMITED_BOTS = String.raw`[\w-]+-Google|Google-[\w-]+|Chrome-Lighthouse|Slurp|DuckDuckBot|baiduspider|yandex|sogou|bitlybot|tumblr|vkShare|quora link preview|redditbot|ia_archiver|Bingbot|BingPreview|applebot|facebookexternalhit|facebookcatalog|Twitterbot|LinkedInBot|Slackbot|Discordbot|WhatsApp|SkypeUriPreview|Yeti|googleweblight`;

/**
 * Next.js's own list as 16.5 spells it (`HTML_LIMITED_BOT_UA_RE`, `html-bots.js`): its two Google
 * patterns without their `+`. Tested anywhere in the agent, as every list is, `[\w-]+-Google` holds
 * exactly where `[\w-]-Google` does — at the last character of the repetition — and
 * `Google-[\w-]+` where `Google-[\w-]` does, so the two spellings name the same agents, the ones
 * `isHtmlLimitedBotUserAgent` names. A build records whichever its Next.js spells, and either is
 * read that way (`isNextOwnList`). Compiled instead, this one would pass on every agent longer
 * than `MAX_TESTED_USER_AGENT_LENGTH`, where Next.js streams to most of them.
 */
const NEXT_16_5_HTML_LIMITED_BOTS = String.raw`[\w-]-Google|Google-[\w-]|Chrome-Lighthouse|Slurp|DuckDuckBot|baiduspider|yandex|sogou|bitlybot|tumblr|vkShare|quora link preview|redditbot|ia_archiver|Bingbot|BingPreview|applebot|facebookexternalhit|facebookcatalog|Twitterbot|LinkedInBot|Slackbot|Discordbot|WhatsApp|SkypeUriPreview|Yeti|googleweblight`;

/** Whether a pattern is Next.js's own list, as any version this adapter supports spells it. */
export function isNextOwnList(pattern: string): boolean {
  return pattern === NEXT_HTML_LIMITED_BOTS || pattern === NEXT_16_5_HTML_LIMITED_BOTS;
}

type BlockingJudge = (userAgent: string) => boolean;

/** Whether the alternative a quantifier ends at `index` goes on past it. */
function continuesAfter(pattern: string, index: number): boolean {
  return index < pattern.length && pattern[index] !== '|';
}

/**
 * Whether the edge may run the pattern: alternatives of single atoms — characters, escapes, sets,
 * anchors — each with one quantifier at most, no more than `MAX_BACKTRACKING_REPETITIONS` of those
 * repetitions the engine backtracks over, and nothing else. No group, so no lookaround and no
 * backreference.
 *
 * Tried from every position of the user agent, as Next.js tries it, such a pattern costs the square
 * of the agent's length for each repetition it backtracks over, and the length of the rest of the
 * pattern for each position. Any richer shape is not bounded by the agent's length alone: two
 * repetitions side by side — `\w+\w+!`, `.*.*` — are cubic, three quartic, and the degree is the
 * application's to choose. Refusing only what backtracks exponentially, as the check a route's
 * pattern is held to does, admits those. Next.js's list, `MyBot|OtherBot` and `.*` are all of this
 * shape.
 */
function runsBounded(pattern: string): boolean {
  if (pattern.length > MAX_RUN_PATTERN_LENGTH) {
    return false;
  }
  let backtracking = 0;
  let quantified = false;
  let index = 0;
  while (index < pattern.length) {
    if (pattern[index] === '|') {
      quantified = false;
      index += 1;
      continue;
    }
    // A group, a stray quantifier or a backreference is no atom: the pattern is not of the shape.
    const atom = atomAt(pattern, index);
    if (atom === undefined) {
      return false;
    }
    const quantifier = quantifierAt(pattern, atom.end);
    if (quantifier === undefined) {
      index = atom.end;
      continue;
    }
    if (quantified) {
      return false;
    }
    quantified = true;
    const counted = pattern[atom.end] === '{';
    if (quantifier.repeats && (counted || continuesAfter(pattern, quantifier.end))) {
      backtracking += 1;
    }
    index = quantifier.end;
  }
  return backtracking <= MAX_BACKTRACKING_REPETITIONS;
}

/**
 * The longest pattern read here to be simplified (`simplifiedPattern`), four times the longest run.
 * Reading costs its length, a few times over for the groups it opens, once for each manifest an
 * isolate judges by; no pattern is run that is longer than `MAX_RUN_PATTERN_LENGTH` once simplified.
 */
const MAX_READ_PATTERN_LENGTH = 16_384;

/** How many groups inside one another are opened to simplify what they hold. */
const MAX_OPENED_GROUPS = 8;

/** A `.`, alone or repeated: the fewest characters it takes, and whether it takes any number. */
interface AnyRun {
  readonly fewest: number;
  readonly endless: boolean;
}

/**
 * One piece of an alternative: an anchor, a `.` with its repetition, a group, or any other atom
 * with its quantifier. A group that is not repeated keeps where its alternatives begin, if it is
 * one whose contents are only its alternatives.
 */
interface Piece {
  readonly start: number;
  readonly end: number;
  readonly anchor?: '^' | '$' | undefined;
  readonly any?: AnyRun | undefined;
  readonly contents?: number | undefined;
}

/**
 * The repetition a quantifier spelled from `from` to `to` allows, lazy or not: of a `.`, the run of
 * anything it makes.
 */
function anyRunOf(pattern: string, from: number, to: number): AnyRun {
  const spelled = pattern.slice(from, to - (to - from > 1 && pattern[to - 1] === '?' ? 1 : 0));
  switch (spelled) {
    case '': {
      return { fewest: 1, endless: false };
    }
    case '*': {
      return { fewest: 0, endless: true };
    }
    case '+': {
      return { fewest: 1, endless: true };
    }
    case '?': {
      return { fewest: 0, endless: false };
    }
    default: {
      // `quantifierAt` reads no other spelling of a brace.
      const counts = /^\{(\d+)(?:,(\d*))?\}$/u.exec(spelled);
      return { fewest: Number(counts?.[1] ?? 1), endless: counts?.[2] === '' };
    }
  }
}

/** The pieces of one alternative, or `undefined` where one is not read here. */
function piecesOf(alternative: string): Piece[] | undefined {
  const pieces: Piece[] = [];
  let index = 0;
  while (index < alternative.length) {
    const character = alternative[index];
    if (character === '^' || character === '$') {
      pieces.push({ start: index, end: index + 1, anchor: character });
      index += 1;
      continue;
    }
    const group = character === '(';
    const atomEnd = group ? afterGroup(alternative, index) : atomAt(alternative, index)?.end;
    if (atomEnd === undefined) {
      return undefined;
    }
    const end = quantifierAt(alternative, atomEnd)?.end ?? atomEnd;
    pieces.push({
      start: index,
      end,
      ...(character === '.' && { any: anyRunOf(alternative, atomEnd, end) }),
      ...(group && end === atomEnd && { contents: groupContents(alternative, index) }),
    });
    index = end;
  }
  return pieces;
}

/** The alternatives of a pattern at its own level: `|` inside a group or a set divides nothing. */
function alternativesOf(pattern: string): string[] {
  const alternatives: string[] = [];
  let start = 0;
  let index = 0;
  while (index < pattern.length) {
    switch (pattern[index] ?? '') {
      case '\\': {
        index += 2;
        break;
      }
      case '[': {
        index = afterCharacterClass(pattern, index);
        break;
      }
      case '(': {
        index = afterGroup(pattern, index);
        break;
      }
      case '|': {
        alternatives.push(pattern.slice(start, index));
        index += 1;
        start = index;
        break;
      }
      default: {
        index += 1;
      }
    }
  }
  alternatives.push(pattern.slice(start));
  return alternatives;
}

/** `n` characters of anything, spelled as the fewest `.`s mean. */
function anyOf(fewest: number): string {
  if (fewest === 0) {
    return '';
  }
  return fewest === 1 ? '.' : `.{${String(fewest)}}`;
}

/**
 * How the pieces from `from` run on, taken as runs of anything: the fewest characters between
 * them, whether they take any number, and where the run stops. `step` is 1 forwards, -1 back.
 */
function anyRunFrom(
  pieces: readonly Piece[],
  from: number,
  step: 1 | -1,
  stop: number,
): { readonly fewest: number; readonly endless: boolean; readonly next: number } {
  let fewest = 0;
  let endless = false;
  let next = from;
  while (next !== stop) {
    const run = pieces[next]?.any;
    if (run === undefined) {
      break;
    }
    fewest += run.fewest;
    endless ||= run.endless;
    next += step;
  }
  return { fewest, endless, next };
}

/**
 * Where an alternative's pieces go on past a run of anything that begins it, and the run as it is
 * spelled simplified: after `^`, only a run that takes any number is one.
 */
function leadingRun(pieces: readonly Piece[]): { readonly first: number; readonly head: string } {
  const begun = pieces[0]?.anchor === '^' ? 1 : 0;
  const run = anyRunFrom(pieces, begun, 1, pieces.length);
  return run.next !== begun && (begun === 0 || run.endless)
    ? { first: run.next, head: anyOf(run.fewest) }
    : { first: 0, head: '' };
}

/**
 * Where an alternative's pieces stop before a run of anything that ends it, after `first`, and the
 * run as it is spelled simplified: before `$`, only a run that takes any number is one.
 */
function trailingRun(
  pieces: readonly Piece[],
  first: number,
): { readonly last: number; readonly tail: string } {
  const ended =
    pieces.length > first && pieces.at(-1)?.anchor === '$' ? pieces.length - 1 : pieces.length;
  const run = anyRunFrom(pieces, ended - 1, -1, first - 1);
  return run.next !== ended - 1 && (ended === pieces.length || run.endless)
    ? { last: run.next + 1, tail: anyOf(run.fewest) }
    : { last: pieces.length, tail: '' };
}

/**
 * One alternative simplified to what Next.js's test finds it by: the same agents named, at a cost
 * its shape may bound where the alternative as written was not. Possibly several alternatives, for
 * a group opened.
 *
 * Next.js tests the pattern anywhere in the agent, and a user agent holds no line terminator — a
 * header value cannot — so `.` takes any character of it. An alternative that matches somewhere
 * after `n` characters of anything, at least, matches somewhere after exactly `n`; and one that
 * matches somewhere, then takes `n` characters of anything, matches somewhere with exactly `n`
 * after it. So a run of `.`s that begins the alternative — or begins it after `^`, where the run
 * takes any number — is `.{n}` for the fewest it takes; and one that ends it, or ends it before
 * `$`, the same. `.*bot.*` is `bot`, `^.*bot` is `bot` too, and `.*.*.*.*!` is `!`. A group that
 * is then the whole alternative, repeated no more than once, is its own alternatives, each between
 * the runs that surrounded it — where no backreference can be told apart by the group's number
 * (`opens`).
 */
function simplifiedAlternative(alternative: string, depth: number, opens: boolean): string[] {
  const pieces = piecesOf(alternative);
  if (pieces === undefined) {
    return [alternative];
  }
  const { first, head } = leadingRun(pieces);
  const { last, tail } = trailingRun(pieces, first);
  const middle = pieces.slice(first, last);
  const group = middle.length === 1 ? middle[0] : undefined;
  if (opens && depth < MAX_OPENED_GROUPS && group?.contents !== undefined) {
    const inner = alternative.slice(group.contents, group.end - 1);
    return alternativesOf(inner).flatMap((each) =>
      simplifiedAlternative(`${head}${each}${tail}`, depth + 1, opens),
    );
  }
  const body = alternative.slice(middle[0]?.start ?? 0, middle.at(-1)?.end ?? 0);
  return [`${head}${body}${tail}`];
}

/**
 * The pattern with each of its alternatives simplified (`simplifiedAlternative`): the same agents
 * named, and — for the shapes applications write, `.*bot.*` or `.*(bot|crawler).*` — a pattern the
 * edge runs where the one written is not. An alternative left empty matches every agent, and so
 * does the pattern: it is `''`.
 */
function simplifiedPattern(pattern: string): string {
  // A backreference counts groups; opening one would renumber them. `\1` in a set is no
  // backreference, but a pattern with it is not simplified by opening groups either.
  const opens = !/\\[1-9k]/u.test(pattern);
  const alternatives = alternativesOf(pattern).flatMap((alternative) =>
    simplifiedAlternative(alternative, 0, opens),
  );
  return alternatives.includes('') ? '' : alternatives.join('|');
}

/** The pattern compiled as Next.js compiles it — case-insensitive, without the unicode flag. */
function compiled(pattern: string): RegExp | undefined {
  try {
    // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp
    return new RegExp(pattern, 'i');
  } catch {
    return undefined;
  }
}

/**
 * The simplified form of `pattern` compiled for bounded User-Agent testing, or `undefined` when
 * `pattern` does not compile or its simplified shape is not bounded by `runsBounded`.
 */
export function compiledBoundedHtmlLimitedBots(pattern: string): RegExp | undefined {
  // A pattern Next.js could not compile is not run here either, simplified or not.
  if (pattern.length > MAX_READ_PATTERN_LENGTH || compiled(pattern) === undefined) {
    return undefined;
  }
  const simple = simplifiedPattern(pattern);
  return runsBounded(simple) ? compiled(simple) : undefined;
}

/**
 * Whether an application's `htmlLimitedBots` pattern runs within bounded cost across a
 * `MAX_TESTED_USER_AGENT_LENGTH` User-Agent header: Next.js's built-in list, a pattern whose
 * simplified shape satisfies `runsBounded`, or one whose polynomial cost budget reaches
 * `MAX_TESTED_USER_AGENT_LENGTH`.
 */
export function runsBoundedHtmlLimitedBots(pattern: string): boolean {
  if (isNextOwnList(pattern)) {
    return true;
  }
  if (compiled(pattern) === undefined) {
    return false;
  }
  if (compiledBoundedHtmlLimitedBots(pattern) !== undefined) {
    return true;
  }
  return longestAffordable(patternCost(pattern, 'i', false)) >= MAX_TESTED_USER_AGENT_LENGTH;
}

/**
 * The application's pattern as the edge judges it, or `undefined` for one it will not run: one
 * that does not compile, or whose simplified form (`simplifiedPattern`) is not of a shape it runs
 * (`runsBounded`). Next.js's own list is read as `isHtmlLimitedBotUserAgent` reads it. What is run
 * is the simplified pattern, which names the agents the one written does.
 */
function judgeOf(pattern: string): BlockingJudge | undefined {
  if (isNextOwnList(pattern)) {
    return isHtmlLimitedBotUserAgent;
  }
  const regex = compiledBoundedHtmlLimitedBots(pattern);
  if (regex === undefined) {
    return undefined;
  }
  return (userAgent) => userAgent.length > MAX_TESTED_USER_AGENT_LENGTH || regex.test(userAgent);
}

/**
 * Whether the edge judges agents by this pattern itself, rather than taking every agent for one it
 * names (`namesEveryAgent`): Next.js's own list in either spelling, or the empty pattern Next.js
 * reads as that list, or one that compiles and, simplified, is of a shape the edge runs
 * (`judgeOf`). A build declares `supportsHtmlLimitedBotPrerenders` only under such a list: the edge
 * then asks it of a visitor only where the document it would serve went out without its metadata
 * (`defersMetadata`), and a list it would not run would pass every visitor of such a page on.
 */
export function judgesHtmlLimitedBotsPattern(pattern: string): boolean {
  return pattern === '' || judgeOf(pattern) !== undefined;
}

/**
 * Whether a stored document went out without its metadata: Next.js 16.5 says so with
 * `x-next-prelude-metadata: 0` (`NEXT_PRELUDE_METADATA_HEADER`), on a shell rendered while the
 * page's metadata was dynamic and on the shell Cache Components recovers an error with. Such a
 * document is not what a visitor `htmlLimitedBots` names is to be sent: it is rendered whole for
 * that visitor instead, as Next.js's own platform renders it (`supportsHtmlLimitedBotPrerenders`),
 * where every other document is served to it as to anyone. One look at headers already in hand:
 * the recorded headers of the route, of a record, or of the build's prerender, keyed in lower case
 * as each of those is.
 */
export function defersMetadata(headers: Readonly<Record<string, unknown>> | undefined): boolean {
  return headers?.[NEXT_PRELUDE_METADATA_HEADER] === '0';
}

/**
 * The judge for a pattern the edge will not run: every agent may be one it names.
 *
 * Such a pattern the Function still runs, and a visitor it names is rendered whole there, with its
 * metadata blocking. No other list stands in for it here. A shell served to a visitor the pattern
 * names would be resumed for that visitor with the blocking tree — the edge forwards the agent —
 * against a postponed state made for the streamed one; React finds the trees differ, renders the
 * resumed boundaries on the client, and a crawler that runs no script is left with no metadata and
 * unfilled fallbacks. So every visitor that names an agent is passed on (`judgesHtmlLimitedBots`
 * says why), and the application loses its shells to all of them rather than its metadata to some.
 * A request that names no agent is still streamed to, as Next.js streams to it whatever the
 * pattern.
 */
const namesEveryAgent: BlockingJudge = () => true;

/** The judge a manifest's list is read by, and whether that list is one the edge runs. */
interface ListJudgement {
  readonly judge: BlockingJudge;
  readonly runs: boolean;
}

/**
 * The application's pattern compiled, once for each manifest that carries it: the same for every
 * request of the deployment, and gone with the manifest.
 */
const judgements = new WeakMap<ProjectManifest, ListJudgement>();

/** Next.js's own list, as the edge judges it: an application that names none. */
const NEXT_JUDGEMENT: ListJudgement = { judge: isHtmlLimitedBotUserAgent, runs: true };

/**
 * The judgement of the list a manifest's application sends blocking metadata by: the one it
 * records, or — in a manifest made before the list was recorded — the one `next build` wrote into
 * its routes' crawler condition (`listWrittenInto`), which is the application's own; Next.js's
 * where there is neither. Read off the routes, an application's own list keeps the agents it
 * leaves out of Next.js's out of it here too: they are streamed to, and served the shell.
 */
function judgementOf(manifest: ProjectManifest): ListJudgement {
  let judgement = judgements.get(manifest);
  if (judgement === undefined) {
    const pattern = manifest.htmlLimitedBots ?? listWrittenInto(manifest);
    if (pattern === undefined || pattern === '') {
      judgement = NEXT_JUDGEMENT;
    } else {
      const judge = judgeOf(pattern);
      judgement =
        judge === undefined ? { judge: namesEveryAgent, runs: false } : { judge, runs: true };
    }
    judgements.set(manifest, judgement);
  }
  return judgement;
}

/**
 * The list `next build` wrote into a manifest's routes as their crawler condition, unwrapped
 * (`listWritten`): the application's `htmlLimitedBots`, or Next.js's where it names none — the
 * same for every route that carries one.
 */
function listWrittenInto(manifest: ProjectManifest): string | undefined {
  for (const entry of Object.values(manifest.routes)) {
    const conditions = entry.bypassFor;
    if (conditions === undefined) {
      continue;
    }
    for (const condition of conditions) {
      const value = userAgentCondition(condition);
      if (value !== undefined) {
        return listWritten(value);
      }
    }
  }
  return undefined;
}

/**
 * Whether the edge runs the list a manifest's application sends blocking metadata by: Next.js's own
 * where it names none, or its own that compiles and, simplified (`simplifiedPattern`), is of a
 * shape the edge runs (`runsBounded`). Where it does not, `wantsBlockingMetadata` names every
 * agent, and a visitor passed on for that is passed on for the list, not for being named by it.
 */
export function judgesHtmlLimitedBots(manifest: ProjectManifest | undefined): boolean {
  return manifest === undefined || judgementOf(manifest).runs;
}

/**
 * Whether Next.js may send blocking metadata to this user agent in the application a manifest
 * publishes, and so render its page whole rather than completing a shell. A request that names no
 * agent is streamed to, as Next.js streams to one, whatever the pattern; an empty pattern is none,
 * as Next.js reads it. Under a pattern the edge will not run, every agent may be named, and is
 * (`namesEveryAgent`).
 */
export function wantsBlockingMetadata(
  userAgent: string | null,
  manifest: ProjectManifest | undefined,
): boolean {
  if (userAgent === null || userAgent === '') {
    return false;
  }
  return (manifest === undefined ? NEXT_JUDGEMENT : judgementOf(manifest)).judge(userAgent);
}

/**
 * Why a navigation is passed on for the metadata Next.js may send it blocking: `bot` for a visitor
 * the application's list names, `html-limited-bots` for any that names an agent under a list the
 * edge will not run (`judgesHtmlLimitedBots`) — or `undefined` where it is not: a page the build
 * finished, whose document is what Next.js sends that visitor too, or a visitor it streams to.
 *
 * Nor on a manifest whose build leaves such visitors to the stored document
 * (`htmlLimitedBotPrerenders`): which document is served is not known here, and only one that went
 * out without its metadata is withheld from them, where it is in hand (`defersMetadata`). The list
 * is not asked of any navigation then, the edge's commonest request among them. A manifest a host
 * published before the field, or read by an edge before it, has no such field, and every visitor
 * the list names is passed on as before: the Function serves it the document all the same where
 * its own bundle says so, and renders it whole where not.
 */
export function blockingMetadataReason(
  entry: Pick<RouteEntry, 'cache'> | undefined,
  userAgent: string | null,
  manifest: ProjectManifest | undefined,
): 'bot' | 'html-limited-bots' | undefined {
  if (
    manifest?.htmlLimitedBotPrerenders === true ||
    entry?.cache?.delivery === 'complete' ||
    !wantsBlockingMetadata(userAgent, manifest)
  ) {
    return undefined;
  }
  return judgesHtmlLimitedBots(manifest) ? 'bot' : 'html-limited-bots';
}

/** The pattern Next.js writes into a partially prerendered route's `bypassFor` for this manifest. */
function blockingMetadataPattern(manifest: Pick<ProjectManifest, 'htmlLimitedBots'>): string {
  const pattern = manifest.htmlLimitedBots;
  return pattern === undefined || pattern === '' ? NEXT_HTML_LIMITED_BOTS : pattern;
}

const USER_AGENT_HEADER = 'user-agent';

/** The pattern of a route's user-agent condition, or `undefined` for any other condition. */
function userAgentCondition(
  condition: NonNullable<RouteEntry['bypassFor']>[number],
): string | undefined {
  return condition.type === 'header' && condition.key?.toLowerCase() === USER_AGENT_HEADER
    ? condition.value
    : undefined;
}

/** How the condition `next build` writes from `htmlLimitedBots` is read (`anyBypassHolds`). */
export interface ListReading {
  /** The application's list, as the build recorded it. */
  readonly htmlLimitedBots: string | undefined;
  /**
   * Whether the visitor skips the prerender for `list`: the one recorded, or the one the condition
   * was written from where none is. `undefined` leaves it to the condition as it is written.
   */
  readonly names: (list: string) => boolean | undefined;
}

/**
 * Whether a prerender's `bypassFor` holds for a request: any one of its conditions, as Next.js reads
 * the list (`anyConditionHolds`), except the one `next build` writes from `htmlLimitedBots`.
 *
 * `next build` gives every App Router page a user-agent condition whose pattern is the
 * application's list verbatim, or Next.js's own where the application names none — wrapped, from
 * Next.js 16.4, to be found anywhere in the agent (`listWritten`) — whenever partial prerendering
 * is on for its routes, a page it finished included, so that a visitor it sends blocking metadata
 * to skips the shell. It writes it for a platform to read, and judges the agent by the list itself,
 * in any case (`shouldServeStreamingMetadata`), where a condition is tested by case: run as one, it
 * held for `Bingbot` and not for the `bingbot` of Bing's own crawler. So it is asked of whoever
 * judges the list (`ListReading`), and run as written only where they leave it to that.
 *
 * Every other condition — a Server Action's header, a multipart body, or a user-agent condition
 * with another pattern beside a recorded list — is run as Next.js's router runs it, by case and
 * unbounded in its shape, as every `has` and `missing` condition is. Bounding those is separate
 * work.
 */
export function anyBypassHolds(
  conditions: NonNullable<RouteEntry['bypassFor']>,
  url: URL,
  headers: Headers,
  { htmlLimitedBots, names }: ListReading,
): boolean {
  return conditions.some((condition) => {
    const named = writtenFromList(condition, htmlLimitedBots)
      ? names(htmlLimitedBots ?? listWritten(condition.value ?? ''))
      : undefined;
    return named ?? anyConditionHolds([condition], url, headers);
  });
}

/**
 * Whether a route's `bypassFor` holds for a request at the edge (`anyBypassHolds`). The condition
 * written from the list would be tested whole and then anywhere in the agent, with no bound on its
 * shape — before the first byte of every navigation to such a route. It is asked of
 * `wantsBlockingMetadata` instead, the bounded judge that already answers the same question for the
 * classification, so the two cannot disagree either. That judge names every agent under a pattern
 * it will not run, so it passes on at least every visitor the condition does.
 *
 * Of a page the build finished (`delivery: 'complete'`) the condition is not asked at all, as the
 * classification does not ask the judge. Next.js's router does pass such a visitor on, and the
 * page is rendered for it anew; but the page has no part left for a request to render, and its
 * metadata was resolved at build time, into the document, so what that render sends is the
 * finished document. This departs from Next.js knowingly, for the cost of a render.
 *
 * A manifest made before the list was recorded (`htmlLimitedBots` absent) still carries the
 * condition `next build` wrote, under the application's own pattern where it had one. That condition
 * is the list, and the only user-agent condition `next build` writes, so it is judged as the list is
 * — by its own pattern, bounded, case-insensitive, and naming every agent where it will not run —
 * rather than run as written: the same agents passed on as by a manifest that records it. The
 * manifest is judged by it once for every route (`listWrittenInto`).
 */
export function bypassForHolds(
  entry: Pick<RouteEntry, 'bypassFor' | 'cache'>,
  url: URL,
  headers: Headers,
  manifest: ProjectManifest,
): boolean {
  const { bypassFor, cache } = entry;
  return (
    bypassFor !== undefined &&
    anyBypassHolds(bypassFor, url, headers, {
      htmlLimitedBots: manifest.htmlLimitedBots,
      names: () => {
        return (
          cache?.delivery !== 'complete' &&
          wantsBlockingMetadata(headers.get(USER_AGENT_HEADER), manifest)
        );
      },
    })
  );
}

/**
 * Whether a condition of a route's `bypassFor` is the user-agent condition `next build` writes from
 * the application's list (`htmlLimitedBots`, or Next.js's own where it names none), which
 * `anyBypassHolds` has judged as the list rather than running it. With no list recorded, that is the
 * only user-agent condition `next build` writes, and every one is read as it.
 */
export function writtenFromList(
  condition: NonNullable<RouteEntry['bypassFor']>[number],
  htmlLimitedBots: string | undefined,
): boolean {
  const value = userAgentCondition(condition);
  if (value === undefined) {
    return false;
  }
  return (
    htmlLimitedBots === undefined ||
    writtenFrom(value, blockingMetadataPattern({ htmlLimitedBots }))
  );
}

/**
 * Whether a route's user-agent condition was written from the recorded list: as it is, or wrapped
 * (`listWritten`). The condition is compared as it is first. Next.js 16.3 writes a list of the
 * wrapper's own shape (`.*(?:…).*`) as it is, and stripped, it would be taken for some other
 * pattern and run as written, unbounded, even on a page the build finished. Next.js's own list
 * stands for itself in either spelling (`isNextOwnList`): an application that records an empty
 * one is written the list of the version that built it, which is not always the one named here.
 */
function writtenFrom(value: string, list: string): boolean {
  const written = listWritten(value);
  return value === list || written === list || (isNextOwnList(list) && isNextOwnList(written));
}

/**
 * Whether a manifest's list names every agent (`namesAll`), once worked out for it: reading the
 * list off the routes and simplifying it is the manifest's to pay once, as its judgement is
 * (`judgements`), not once for each route asked about. Kept apart from that judgement, and worked
 * out only when asked, since no request asks it: the edge judges a manifest on a request's way in,
 * and has no use for this answer there.
 */
const namingEveryAgent = new WeakMap<ProjectManifest, boolean>();

/**
 * Whether the edge passes on every request that names an agent, for this route: the list it judges
 * the route's agents by — the manifest's, or the crawler condition `next build` wrote from it in a
 * manifest that records none — is one it will not run (`namesEveryAgent`), or one that names every
 * agent there is (`namesAll`). Then, and only then, a request that names no agent is the one
 * visitor the route's shell goes to. Of a page the build finished, the list is not asked, and no
 * agent is passed on for it. Where the build leaves the list's agents to the stored document
 * (`htmlLimitedBotPrerenders`), it is the build's shell that decides instead, finished or not: the
 * list is asked only of one that went out without its metadata (`defersMetadata`).
 */
export function passesOnEveryAgent(
  entry: Partial<Pick<RouteEntry, 'headers'>> & Pick<RouteEntry, 'bypassFor' | 'cache'>,
  manifest: ProjectManifest,
): boolean {
  const asked =
    manifest.htmlLimitedBotPrerenders === true
      ? defersMetadata(entry.headers)
      : entry.cache?.delivery !== 'complete';
  if (!asked) {
    return false;
  }
  let names = namingEveryAgent.get(manifest);
  if (names === undefined) {
    const pattern = manifest.htmlLimitedBots ?? listWrittenInto(manifest);
    names = pattern !== undefined && pattern !== '' && namesAll(pattern);
    namingEveryAgent.set(manifest, names);
  }
  return names;
}

/**
 * Whether a list names every agent as the edge judges it: run nowhere, or run as a pattern one of
 * whose alternatives names every agent alone (`namesEveryAgentAlone`) — as the empty one does, which
 * simplification leaves where an alternative matched anything (`simplifiedPattern`).
 */
function namesAll(pattern: string): boolean {
  if (isNextOwnList(pattern)) {
    return false;
  }
  if (judgeOf(pattern) === undefined) {
    return true;
  }
  const alternatives = alternativesOf(simplifiedPattern(pattern));
  return alternatives.some((alternative) => namesEveryAgentAlone(alternative));
}

/**
 * Whether one alternative of a pattern the edge runs names every agent, tested anywhere in it: it
 * matches any agent while taking one character of it at most. Each of its pieces may take nothing —
 * an anchor, or an atom whose quantifier allows none (`a*`, `x?`) — but for one `.` at most, which
 * takes a character every agent holds: its first, with every `^` before it, or its last, with every
 * `$` after it. With anchors of both kinds the match is the whole agent, which the rest of the
 * alternative has to name. `a*`, `^`, `$` and `.` name every agent; `^$`, `^.$`, `..` and `\b` do
 * not. A piece that takes a character other than `.` is not counted as one any agent holds, though
 * one may be (`[\s\S]`): an alternative is taken to name some agents only, where in doubt.
 */
function namesEveryAgentAlone(alternative: string): boolean {
  const pieces = piecesOf(alternative);
  if (pieces === undefined || new Set(pieces.flatMap((piece) => piece.anchor ?? [])).size > 1) {
    return false;
  }
  const taking = pieces.filter(
    (piece) => piece.anchor === undefined && fewestTaken(alternative, piece) !== 0,
  );
  const [taken] = taking;
  if (taken === undefined) {
    return true;
  }
  if (taking.length > 1 || taken.any?.fewest !== 1) {
    return false;
  }
  return pieces.every((piece) => {
    if (piece.anchor === undefined) {
      return true;
    }
    return piece.anchor === '^' ? piece.end <= taken.start : piece.start >= taken.end;
  });
}

/**
 * The fewest times a piece of an alternative is taken — its quantifier's least, or once — or
 * `undefined` for one that is no single atom, such as a group.
 */
function fewestTaken(alternative: string, piece: Piece): number | undefined {
  const atom = atomAt(alternative, piece.start);
  return atom === undefined ? undefined : anyRunOf(alternative, atom.end, piece.end).fewest;
}

/** What Next.js 16.4 wraps the list in, as the route's condition: anywhere in the agent. */
const WRAPPED_LIST_PREFIX = '.*(?:';
const WRAPPED_LIST_SUFFIX = ').*';

/**
 * The list a route's user-agent condition was written from. Next.js 16.3 writes the pattern as it
 * is; from 16.4 its route matchers anchor a header's value, so it writes it wrapped to be found
 * anywhere in the agent (`.*(?:pattern).*`), which names the agents the pattern does. Either is the
 * list, and is judged as one rather than run as a condition is.
 */
function listWritten(value: string): string {
  return value.startsWith(WRAPPED_LIST_PREFIX) && value.endsWith(WRAPPED_LIST_SUFFIX)
    ? value.slice(WRAPPED_LIST_PREFIX.length, -WRAPPED_LIST_SUFFIX.length)
    : value;
}
