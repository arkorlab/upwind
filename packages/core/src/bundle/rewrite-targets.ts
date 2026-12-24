/**
 * Which files of a build its rewrites may land a request on: what the adapter lists for the Function
 * beside the files it carries (`travelsWithFunction`), and so what the Function's router finds by
 * name (`rewritesOnto`, in `gate-routes.ts`).
 */

/** A rule of a build's routing, as far as where it lands a request. */
interface Rewrite {
  readonly source?: string | undefined;
  readonly destination?: string | undefined;
  readonly status?: number | undefined;
}

/** The phases of a build's routing a rewrite of `next.config` is in. */
interface Rewrites {
  readonly beforeFiles: readonly Rewrite[];
  readonly afterFiles: readonly Rewrite[];
  readonly fallback: readonly Rewrite[];
}

/** Where the build's own files are served from, under the base path. */
const BUILD_FILES = '/_next/static';

/** A value a destination is filled in with: `$1` for a parameter of the source, `$name` otherwise. */
const REFERENCE = /\$(?:(\d+)|[A-Za-z_]\w*)|:[A-Za-z_]\w*[*+?]?/gu;
/** What a source pattern's parameter name is made of (`path-to-regexp`). */
const NAME_CHARACTER = /\w/u;
/** The modifiers that repeat a parameter, its slashes with it. */
const REPEATING = new Set(['*', '+']);

/** Where the pattern that opens at `source[open]` ends — past its `)`, groups within it and all. */
function patternEnd(source: string, open: number): number {
  let depth = 0;
  for (let at = open; at < source.length; at += 1) {
    switch (source.charAt(at)) {
      case '\\': {
        at += 1;
        break;
      }
      case '(': {
        depth += 1;
        break;
      }
      case ')': {
        depth -= 1;
        if (depth === 0) {
          return at + 1;
        }
        break;
      }
      default:
    }
  }
  return source.length;
}

/**
 * Where the parameter at `source[at]` — `:name`, `:name(…)` or `(…)` — ends, and whether it may
 * stand for more than one segment, as one that brings its own pattern or repeats may.
 */
function parameterAt(source: string, at: number): { end: number; spans: boolean } {
  let end = at;
  if (source.charAt(end) === ':') {
    end += 1;
    while (NAME_CHARACTER.test(source.charAt(end))) {
      end += 1;
    }
  }
  const ownPattern = source.charAt(end) === '(';
  if (ownPattern) {
    end = patternEnd(source, end);
  }
  return { end, spans: ownPattern || REPEATING.has(source.charAt(end)) };
}

/**
 * Whether each parameter of a rewrite's source, in order, may stand for more than one segment —
 * read as `next build` reads it (`path-to-regexp`, the delimiter `/`): one that repeats (`:path*`,
 * `:path+`, a group that does) or that brings its own pattern (`:path(.*)`, `(.*)`) may; a bare
 * `:name` is one segment. Its position is the number a destination fills it in with (`$1`).
 */
function parameterSpans(source: string): boolean[] {
  const spans: boolean[] = [];
  let group: boolean[] | undefined;
  let at = 0;
  while (at < source.length) {
    switch (source.charAt(at)) {
      case '\\': {
        at += 2;
        break;
      }
      case '{': {
        group = [];
        at += 1;
        break;
      }
      case '}': {
        at += 1;
        // A group's modifier follows the brace, and repeats whatever parameter the group holds.
        const repeats = REPEATING.has(source.charAt(at));
        spans.push(...(group ?? []).map((span) => span || repeats));
        group = undefined;
        break;
      }
      case ':':
      case '(': {
        const parameter = parameterAt(source, at);
        (group ?? spans).push(parameter.spans);
        at = parameter.end;
        break;
      }
      default: {
        at += 1;
      }
    }
  }
  return spans;
}

/**
 * What a rewrite of the build's may land a request on, as a pattern of pathnames: its destination,
 * with each value the request fills it in with matched as what that value may be — one segment for
 * a source's bare parameter, anything for the rest (a repeating one, one with its own pattern, a
 * value a `has` condition captured). `undefined` for a route that lands nowhere in the build: a
 * redirect, which sends the client elsewhere, and an absolute destination, another origin's.
 */
function landingOf(route: Rewrite): RegExp | undefined {
  const destination = route.destination?.split('?', 1)[0];
  if (destination === undefined || route.status !== undefined || !destination.startsWith('/')) {
    return undefined;
  }
  const spans = route.source === undefined ? [] : parameterSpans(route.source);
  let pattern = '';
  let last = 0;
  for (const reference of destination.matchAll(REFERENCE)) {
    const position = reference[1] === undefined ? undefined : Number(reference[1]) - 1;
    const oneSegment = position !== undefined && spans[position] === false;
    pattern += `${escapeRegExp(destination.slice(last, reference.index))}${oneSegment ? '[^/]*' : '.*'}`;
    last = reference.index + reference[0].length;
  }
  pattern += escapeRegExp(destination.slice(last));
  // Made of the build's own configuration, at build time, its literal text escaped.
  // eslint-disable-next-line security/detect-non-literal-regexp
  return new RegExp(`^${pattern}$`, 'u');
}

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
}

/**
 * The files under `_next/static` the Function answers itself, though it does not carry them: each
 * a rewrite of the build's may land a request on (`landingOf`), read from the host that keeps every
 * file of the build when one is asked for. A catch-all that mounts the application under another
 * path (`/docs/:path*` → `/:path*`) is the case: its `/docs/_next/static/…` is the build's own file.
 * The edge serves these files by their own names; under a rewrite's source name a request reaches
 * the Function, which routes it, and before this found no file there and answered the not-found
 * page. Only those a rewrite can reach — none for a build with no such rewrite, and none for one
 * whose destinations fill in a segment at a time (`/:slug` → `/$1`): each is a line of the manifest
 * the Function parses before its first response.
 */
export function rewriteTargetFiles<File extends { readonly pathname: string }>(
  files: readonly File[],
  routing: Rewrites,
  basePath: string,
): File[] {
  const landings = [...routing.beforeFiles, ...routing.afterFiles, ...routing.fallback]
    .map((route) => landingOf(route))
    .filter((landing) => landing !== undefined);
  const prefix = `${basePath}${BUILD_FILES}/`;
  const buildFiles = files.filter((file) => file.pathname.startsWith(prefix));
  return buildFiles.filter((file) => landings.some((landing) => landing.test(file.pathname)));
}
