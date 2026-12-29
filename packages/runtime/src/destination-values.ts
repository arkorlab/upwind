import type { Route as RoutingRoute } from '@next/routing';
import type { Route } from '@stayingupwind/core/bundle';

import {
  type Capture,
  capturesOf,
  holdsItsSlash,
  piecesOf,
  type ReadOff,
} from './route-captures.ts';
import { AUTHORITY, EXTERNAL, redirects } from './routing-routes.ts';

/**
 * The values a rule captured of a request, written into the rule's destination so that each stays
 * the one value it is, in the part of the destination the rule put it in.
 *
 * `@next/routing` fills a destination in as text, with each value just as it captured it
 * (`replaceDestination`), and only then reads a path and a query out of it. A value with an `&` in
 * it went on as a parameter of its own, over one the rule had written or one of the route the
 * request landed on (`?role=viewer&id=$1`, `?nxtPid=$nxtPid`); one with a `?` in it made a query of
 * the rest of the path; one that began with a slash made a redirect's path another host; and one
 * that was escaped was decoded once more than the request had escaped it. Next.js reads the
 * destination first and fills in its parts (`prepareDestination`).
 *
 * The router fills a destination in by its `replace`. So one that takes in a value is handed over
 * as a `Destination`: the text `next build` wrote, whose `replace` writes each value the way its
 * part of the destination takes one. What the router reads from there on — the conditions of the
 * rules after it, the route the request lands on — it reads with the values as they are.
 */

/** What neither a URL nor a header holds as it is. */
const NOT_PRINTABLE = /[^\u{21}-\u{7E}]/gu;
/** What ends a path, and the backslash, which a URL reads as a slash in one. */
const ENDS_A_PATH = /[#?\\]/gu;
const ENDS_A_QUERY_VALUE = /[#&]/gu;
const REPEATED_SLASHES = /\/{2,}/gu;
/** A segment a URL drops as it is read; one of two dots, with the segment ahead of it. */
const DOT_SEGMENT = /(?<=^|\/)(?:\.|%2e){1,2}(?=\/|$)/giu;

function escaped(text: string, what: RegExp): string {
  return text.replaceAll(what, (found) => encodeURIComponent(found));
}

/** `text` as both a URL and a header can hold it. */
export function printable(text: string): string {
  return escaped(text.toWellFormed(), NOT_PRINTABLE);
}

/** `value` as the whole of one value of a query. */
function queryValue(value: string): string {
  return encodeURIComponent(value.toWellFormed());
}

/** `value` decoded once, or as it is where it does not decode (`decodeQueryPathParameter`). */
function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Gives the value of a capture: an empty one, where it matched nothing. */
type Read = (capture: Capture) => string;
/** A destination, or a part of one, with the values it takes in. */
type Filled = (read: Read) => string;
/** Writes a value into a part of a destination, by what of the request it was read off. */
type Write = (value: string, from: ReadOff) => string;

/** What a destination takes in. */
interface TakenIn {
  /** The values its rule may capture. */
  readonly captures: readonly Capture[];
  /**
   * The keys of its query that `next build` added for one of them, each with what stands between two
   * of its values (`Route.added`).
   */
  readonly added: ReadonlyMap<string, string>;
}

function part(text: string, captures: readonly Capture[], write: Write): Filled {
  const pieces = piecesOf(text, captures);
  return (read) => {
    return pieces
      .map((piece) => (typeof piece === 'string' ? piece : write(read(piece), piece.from)))
      .join('');
  };
}

const asItIs: Write = (value) => value;

/** `text` up to the first `mark` in it, and the rest from there on. */
function cutAt(text: string, mark: string): readonly [string, string] {
  const at = text.indexOf(mark);
  return at === -1 ? [text, ''] : [text.slice(0, at), text.slice(at)];
}

/**
 * The destination of a dynamic route, whose query names the route's parameters for the route's
 * handler (`nxtP…`): each decoded once, as Next.js's own route matcher decodes it. Its path is the
 * name of an output, which routing looks up as it is spelled.
 */
function namingParameters(text: string, { captures }: TakenIn): Filled {
  const [path, query] = cutAt(text, '?');
  const output = part(path, captures, asItIs);
  const parameters = part(query, captures, (value) => queryValue(decoded(value)));
  return (read) => `${output(read)}${parameters(read)}`;
}

/**
 * A value as Next.js has the application read it: what the request's path held as the path spelled
 * it, and what a cookie held decoded.
 */
function held(value: string, from: ReadOff): string {
  return from === 'cookie' ? decoded(value) : value;
}

/** A value in a path, where what the request's own path held is spelled as a path's already. */
function inPath(value: string, from: ReadOff): string {
  return from === 'path' ? value : escaped(value, ENDS_A_PATH);
}

function dotSegments(path: string): number {
  return path.match(DOT_SEGMENT)?.length ?? 0;
}

/** The segments of dots a rule writes in a path itself, whatever its values are. */
function ownDotSegments(path: string, captures: readonly Capture[]): number {
  const pieces = piecesOf(path, captures).map((piece) => {
    if (typeof piece === 'string') {
      return piece;
    }
    return holdsItsSlash(piece) ? '/x' : 'x';
  });
  return dotSegments(pieces.join(''));
}

/**
 * A value in the query of a URL that leaves the application, whose reader decodes it once: what the
 * request's query held came decoded, and is encoded again (`stringifyQuery`); anything else goes out
 * as it was spelled, but for what would end it.
 */
function inSentQuery(value: string, from: ReadOff): string {
  return from === 'query' ? queryValue(value) : escaped(value, ENDS_A_QUERY_VALUE);
}

/**
 * The path of a rewrite within the application. Where a value makes a segment of dots of it
 * (`/docs/$page`, for a page of `../admin`), the path read as a URL would climb out of the one the
 * rule names, to one the middleware was never asked about. Next.js leaves the segment where it is. No
 * URL spells one, so its dots are escaped twice: it stays a segment, and one that names nothing.
 */
function pathWithin(path: string, captures: readonly Capture[]): Filled {
  const own = ownDotSegments(path, captures);
  const target = part(path, captures, (value, from) => inPath(held(value, from), from));
  return (read) => {
    const landed = target(read);
    return dotSegments(landed) > own
      ? landed.replaceAll(DOT_SEGMENT, (dots) =>
          dots.replaceAll('%', '%25').replaceAll('.', '%252E'),
        )
      : landed;
  };
}

/**
 * A pair of a rewrite's query. One `next build` added is given as Next.js gives it: a pair for each
 * of its values, and none where the request left the parameter out, which leaves what the request's
 * own query has under its name, or a rule ahead of this one gave it.
 */
function pairOf(pair: string, { captures, added }: TakenIn, write: Write): Filled {
  const [start, value] = piecesOf(pair, captures);
  const key = typeof start === 'string' ? start.slice(0, -1) : '';
  const between = added.get(key);
  if (between === undefined || value === undefined || typeof value === 'string') {
    return part(pair, captures, write);
  }
  return (read) => {
    const text = read(value);
    const values = between === '' ? [text] : text.split(between);
    return text === '' ? '' : values.map((one) => `${key}=${write(one, value.from)}`).join('&');
  };
}

/** The query of a rewrite's destination. */
function queryOf(query: string, taken: TakenIn, write: Write): Filled {
  if (taken.added.size === 0) {
    return part(query, taken.captures, write);
  }
  const pairs = query
    .slice(1)
    .split('&')
    .map((pair) => pairOf(pair, taken, write));
  return (read) => {
    const given = pairs.map((filled) => filled(read)).filter((pair) => pair !== '');
    return given.length === 0 ? '' : `?${given.join('&')}`;
  };
}

/** A rewrite within the application, whose query the application reads. */
function within(text: string, taken: TakenIn): Filled {
  const [path, query] = cutAt(text, '?');
  const target = pathWithin(path, taken.captures);
  const parameters = queryOf(query, taken, (value, from) => queryValue(held(value, from)));
  return (read) => printable(`${target(read)}${parameters(read)}`);
}

/**
 * The same with its query as it goes on to another origin, where a rule after it sends the request:
 * what the path held as `a%20b` is `a%20b` to the application, and `a b` to whoever is asked next.
 */
function withinThenAway(text: string, taken: TakenIn): Filled {
  const [path, query] = cutAt(text, '?');
  const target = pathWithin(path, taken.captures);
  const parameters = queryOf(query, taken, inSentQuery);
  return (read) => printable(`${target(read)}${parameters(read)}`);
}

/** The parts of a destination read as a URL. A value in its authority may stand for all of it. */
function urlPartsOf(text: string): {
  readonly authority: string;
  readonly path: string;
  readonly query: string;
  readonly fragment: string;
} {
  const authority = AUTHORITY.exec(text)?.[0] ?? '';
  const [target, fragment] = cutAt(text.slice(authority.length), '#');
  const [path, query] = cutAt(target, '?');
  return { authority, path, query, fragment };
}

/**
 * A rewrite to another origin. A value in its host is written as it is, and the URL held to the host
 * the rule names (`keptToTheirHosts`), as is a redirect's.
 */
function elsewhere(text: string, taken: TakenIn): Filled {
  const { authority, path, query, fragment } = urlPartsOf(text);
  const { captures } = taken;
  const parts = [
    part(authority, captures, asItIs),
    part(path, captures, inPath),
    queryOf(query, taken, inSentQuery),
    part(fragment, captures, asItIs),
  ];
  return (read) => printable(parts.map((filled) => filled(read)).join(''));
}

/**
 * A redirect, whose path has a backslash read as a slash and each run of slashes made one, as Next.js
 * has it (`normalizeRepeatedSlashes`): a client takes `//example.com` for another host. A fragment a
 * value gives the path is the redirect's. Where a value stands in the host as well, what comes out is
 * compared with what the rule wrote (`keptToTheirHosts`), and its slashes stay.
 */
function redirect(text: string, { captures }: TakenIn): Filled {
  const { authority, path, query, fragment } = urlPartsOf(text);
  const host = part(authority, captures, asItIs);
  const target = part(path, captures, (value, from) =>
    from === 'path' ? value : value.replaceAll('\\', '/').replaceAll('?', '%3F'),
  );
  const parameters = part(query, captures, inSentQuery);
  const own = part(fragment, captures, asItIs);
  const compared = takesIn(authority, captures);
  return (read) => {
    const [to, given] = cutAt(target(read), '#');
    const kept = compared ? to : to.replaceAll(REPEATED_SLASHES, '/');
    return printable(`${host(read)}${kept}${parameters(read)}${given || own(read)}`);
  };
}

function takesIn(text: string, captures: readonly Capture[]): boolean {
  return piecesOf(text, captures).length > 1;
}

/**
 * Asked of the router in place of a reference, which it hands back where the rule captured nothing by
 * the name: a lone surrogate, which no value of a request holds.
 */
const NO_VALUE = '\u{D800}';

/** A destination that takes in a value of the request, as `next build` wrote it. */
class Destination extends String {
  readonly #filled: Filled;
  /** The same, filled in as it goes on to another origin (`onItsWayOut`). */
  readonly away: Destination;

  constructor(text: string, filled: Filled, away?: Filled) {
    super(text);
    this.#filled = filled;
    this.away = away === undefined ? this : new Destination(text, away);
  }

  /** Fills the destination in, by the values the router replaces its own references with. */
  override replace(_references: unknown, replacer: unknown): string {
    // Of a reference and the name it makes, the value of that name, or the reference where it has none.
    const valueOf = replacer as (reference: string, name: string) => string;
    return this.#filled(({ name }) => {
      const value = valueOf(NO_VALUE, name);
      return value === NO_VALUE ? '' : value;
    });
  }
}

/** What fills in a destination made of `text`, which takes in `taken`. */
type Fill = (text: string, taken: TakenIn) => Filled;

/** `text`, which the router is to fill in as `fill` has it, and as `away` has it on its way out. */
function filledBy(fill: Fill, text: string, taken: TakenIn, away?: Fill): string {
  const filled = fill(text, taken);
  // The router has a destination typed as a string, and reads one by a string's methods alone.
  return takesIn(text, taken.captures)
    ? (new Destination(text, filled, away?.(text, taken)) as unknown as string)
    : filled(() => '');
}

/**
 * The destination of a rewrite (`keepingValues`) as it goes on where a later rule sends the request
 * to another origin.
 */
export function onItsWayOut(destination: string): string {
  const made: unknown = destination;
  return made instanceof Destination ? (made.away as unknown as string) : destination;
}

/**
 * A rule's pattern, with a group of its own that is always empty where every value the rule may
 * capture is of the request's host: where that captures nothing either, the router has no name to
 * fill a destination in by, and hands it back as it is, its references still in it.
 */
function capturing(route: RoutingRoute, captures: readonly Capture[]): string {
  return captures.length > 0 && captures.every(({ from }) => from === 'host')
    ? `(?:${route.sourceRegex})()`
    : route.sourceRegex;
}

/**
 * A rule of `next.config` whose destination, or `Location`, the router fills in with each value kept
 * whole, and with what `next build` added to its query (`added`) given as Next.js gives it. A rule
 * that sends a request nowhere is the rule itself.
 */
export function keepingValues(route: RoutingRoute, added: Route['added'] = {}): RoutingRoute {
  const { destination, headers = {} } = route;
  const leaves = redirects(route);
  if (destination === undefined && !leaves) {
    return route;
  }
  const taken: TakenIn = { captures: capturesOf(route), added: new Map(Object.entries(added)) };
  const out: RoutingRoute = { ...route, sourceRegex: capturing(route, taken.captures) };
  if (destination !== undefined && (leaves || EXTERNAL.test(destination))) {
    out.destination = filledBy(leaves ? redirect : elsewhere, destination, taken);
  } else if (destination !== undefined) {
    out.destination = filledBy(within, destination, taken, withinThenAway);
  }
  if (leaves) {
    out.headers = Object.fromEntries(
      Object.entries(headers).map(([name, value]) => {
        const leads = name.toLowerCase() === 'location';
        return [name, leads ? filledBy(redirect, value, taken) : value];
      }),
    );
  }
  return out;
}

/** A dynamic route whose destination the router names the route's parameters in, each kept whole. */
export function keepingParameters(route: RoutingRoute): RoutingRoute {
  const { destination } = route;
  if (destination === undefined) {
    return route;
  }
  const taken: TakenIn = { captures: capturesOf(route), added: new Map() };
  return { ...route, destination: filledBy(namingParameters, destination, taken) };
}
