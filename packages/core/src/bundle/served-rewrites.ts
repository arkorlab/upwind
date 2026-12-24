import { encodedNameOf } from '../manifest/built-names.ts';
import { decodedPath, requestSpelling } from '../manifest/pages-data-prefix.ts';
import type { SpelledPrefix } from '../manifest/schema.ts';
import { spellsPrefixOf } from '../manifest/spelled-prefix.ts';
import { type BuildPatternMatcher, nativeBuildPatterns } from './pattern-matcher.ts';
import type { Route, StaticFile } from './schema.ts';
import { reproducesDynamicRouting, type ServingBundle } from './serving.ts';
import { spelledPrefixOf } from './spelled-prefix.ts';
import { routerSpellings } from './spelling.ts';
import { travelsWithFunction } from './static-files.ts';

function isConditional(rule: Route): boolean {
  return rule.has !== undefined || rule.missing !== undefined;
}

/**
 * A path with nothing in it for a router to interpret: no parameter, no group, no wildcard. Only
 * such a source and destination say, at build time, exactly which request a rule answers and with
 * what — which is what `edgeServedRewrites` needs before it may answer one itself.
 */
const LITERAL_PATHNAME = /^\/[^\s:(*?#[]*$/u;
export interface ServedRewrite {
  /** The rule this came from, so the routing it is taken out of can leave it out. */
  readonly rule: Route;
  /** What the visitor asks for. */
  readonly pathname: string;
  readonly file: StaticFile;
}

/** A rule that can change where this pathname goes, for at least one request. */
function mayRoutePath(rule: Route, pathname: string, patterns: BuildPatternMatcher): boolean {
  if (rule.destination === undefined && rule.status === undefined) {
    return false;
  }
  // Conditions cannot be settled at build time: an alias must be right for every request. Match
  // the compiled pattern, including parameterized sources and Next.js's case-insensitive default.
  return patterns.test(rule.sourceRegex, 'i', pathname);
}

/** `pathname` decoded whole, where it writes the prefix as the router reads it. */
function decodedNameOf(pathname: string, prefix: SpelledPrefix | undefined): string | undefined {
  const decoded = decodedPath(pathname);
  return decoded !== undefined && spellsPrefixOf(prefix, pathname, decoded) ? decoded : undefined;
}

/** `pathname` escaped (`encodedNameOf`), where it writes the prefix as the router reads it. */
function escapedNameOf(pathname: string, prefix: SpelledPrefix | undefined): string | undefined {
  const escaped = encodedNameOf(pathname, prefix?.basePath);
  return escaped !== undefined && spellsPrefixOf(prefix, pathname, escaped) ? escaped : undefined;
}

/**
 * The file a destination names, in the order Next.js's filesystem check looks for one: as written,
 * as the router sets it on the URL (`asked`), decoded whole, and then escaped (`escapedNameOf`), as
 * `keyOf` finds a request's. The first found is the only one, whether or not the edge may serve it.
 * A page found by anything but its own name is answered 404, and is no file here: by its name
 * decoded, what the build put under `_next` and what `public/` holds are found, and by its name
 * escaped a file of `public/` alone, the only one filed so (`StaticFile.public`).
 */
function destinationFile(
  files: ReadonlyMap<string, StaticFile>,
  destination: string,
  asked: string,
  prefix: SpelledPrefix | undefined,
): StaticFile | undefined {
  const named = files.get(destination) ?? files.get(asked);
  if (named !== undefined) {
    return named;
  }
  const decoded = files.get(decodedNameOf(asked, prefix) ?? asked);
  if (decoded !== undefined) {
    const built = `${prefix?.basePath ?? ''}/_next/`;
    return decoded.public === true || decoded.pathname.startsWith(built) ? decoded : undefined;
  }
  const escaped = files.get(escapedNameOf(asked, prefix) ?? asked);
  return escaped?.public === true ? escaped : undefined;
}

/** A rewrite the edge may serve, and the path it sends a request on to, as the router reads it. */
interface Candidate {
  readonly served: ServedRewrite;
  readonly asked: string;
}

/** The literal file a rule can name, before routing precedence is considered. */
function rewriteCandidate(
  rule: Route,
  files: ReadonlyMap<string, StaticFile>,
  basePath: string,
  prefix: SpelledPrefix | undefined,
): Candidate | undefined {
  const { source, destination } = rule;
  if (
    source === undefined ||
    destination === undefined ||
    rule.status !== undefined ||
    isConditional(rule) ||
    !LITERAL_PATHNAME.test(source) ||
    !LITERAL_PATHNAME.test(destination)
  ) {
    return undefined;
  }
  // `/i.png` for `/dir/../i.png`, and `/%E5%86%99.png` for `/写.png`.
  const asked = requestSpelling(destination);
  const file = destinationFile(files, destination, asked, prefix);
  return file === undefined || travelsWithFunction(file, basePath)
    ? undefined
    : { served: { rule, pathname: source, file }, asked };
}

/**
 * The rewrites the edge serves from its own storage rather than handing to the Function.
 *
 * A rewrite to a file too large to travel with the Function had nowhere to be answered: the Function
 * is where routing happens, and the file it resolves to is not in the manifest compiled into it,
 * so the request came back a miss while the edge held the bytes all along. Resolved here, once,
 * against the build — never at request time — and the edge serves the source pathname as the
 * static file it names.
 *
 * Only a rule that says at build time exactly what it answers qualifies: a literal source and
 * destination, no condition, no status, and no earlier rule that may claim its source. A
 * `beforeFiles` rewrite overrides an existing pathname, but must leave its destination alone for
 * the rest of that phase; an `afterFiles` rewrite is reached only when no file or exact route
 * claims its source. Conditions and rewrite chains stay with the router that can resolve them.
 */
export function edgeServedRewrites(
  bundle: ServingBundle,
  patterns: BuildPatternMatcher = nativeBuildPatterns,
): ServedRewrite[] {
  if (!reproducesDynamicRouting(bundle)) {
    return [];
  }
  const { basePath } = bundle.config;
  const prefix = spelledPrefixOf(bundle);
  const files = new Map(bundle.staticFiles.map((file) => [file.pathname, file]));
  // A page or a file is found under every spelling the router finds it by (`routerSpellings`):
  // `/about/` is the page `/about`, and `/manual/` the file `/manual`, ahead of `afterFiles`.
  const spellings = (pathname: string): readonly string[] => routerSpellings(bundle, pathname);
  const own = bundle.entrypoints.map((output) => output.pathname);
  const found = new Set([...files.keys(), ...own].flatMap((pathname) => spellings(pathname)));
  const prerendered = new Set(bundle.prerenders.flatMap(({ pathname }) => spellings(pathname)));
  // Next.js's filesystem check finds a file and a page of its own by its name decoded and unescaped
  // as well (`escapedNameOf`), ahead of `afterFiles`. It holds no member of a dynamic route.
  const isClaimed = (pathname: string): boolean => {
    return (
      found.has(pathname) ||
      prerendered.has(pathname) ||
      found.has(decodedNameOf(pathname, prefix) ?? pathname) ||
      found.has(escapedNameOf(pathname, prefix) ?? pathname)
    );
  };
  const served: ServedRewrite[] = [];
  // Every earlier rule counts, including one serving a small file, a conditional rule and a
  // redirect before middleware. Failing to promote one does not mean routing skipped it.
  const earlier = [...bundle.routing.beforeMiddleware];
  const phases = [
    { rules: bundle.routing.beforeFiles, beforeFiles: true },
    { rules: bundle.routing.afterFiles, beforeFiles: false },
  ];
  for (const phase of phases) {
    for (const [index, rule] of phase.rules.entries()) {
      const candidate = rewriteCandidate(rule, files, basePath, prefix);
      const prior =
        candidate !== undefined &&
        earlier.some((route) => mayRoutePath(route, candidate.served.pathname, patterns));
      earlier.push(rule);
      if (
        candidate === undefined ||
        prior ||
        (!phase.beforeFiles && isClaimed(candidate.served.pathname))
      ) {
        continue;
      }
      // Unlike afterFiles, beforeFiles keeps rewriting before checking the filesystem. A later
      // rule can replace this destination, even though the build already contains a file there.
      if (
        phase.beforeFiles &&
        phase.rules.slice(index + 1).some((route) => mayRoutePath(route, candidate.asked, patterns))
      ) {
        continue;
      }
      served.push(candidate.served);
    }
  }
  return served;
}
