import {
  BuildPatternBudget,
  BuildPatternBudgetExceededError,
  type BuildPatternMatcher,
  type DeploymentBundle,
  edgeServedRewrites,
  shippedFileHeadersOf,
  staticFileAssetPrefixOf,
} from '@stayingupwind/core/bundle';
import {
  type StaticFileAssetPrefix,
  type StaticFileEntry,
  staticFileStatus,
  unescapedKeyOf,
} from '@stayingupwind/core/manifest';

/**
 * The files a deployment's manifest serves beside its routes: this build's, and the ones of the
 * deployment served just before that its documents still open ask for.
 */

const HTTP_OK = 200;

type BundledStaticFile = DeploymentBundle['staticFiles'][number];
type StaticFileBytes = Pick<StaticFileEntry, 'byteLength' | 'contentType' | 'sha256'>;

function staticFileBytes(file: BundledStaticFile): StaticFileBytes {
  return {
    sha256: file.blob.sha256,
    byteLength: file.blob.byteLength,
    contentType: file.blob.contentType,
  };
}

/** The entry for a file, with the status an error document is answered with. */
function staticFileEntry(file: BundledStaticFile, basePath: string): StaticFileEntry {
  const status = staticFileStatus(file.pathname, basePath);
  return {
    ...staticFileBytes(file),
    immutable: file.immutable,
    ...(status !== HTTP_OK && { status }),
  };
}

/** The build's own files under `_next/static`, named by hash; nothing a visitor would type. */
const NEXT_STATIC_PREFIX = '/_next/static/';

/** Whether this build's canonical file keys are themselves claimed by its asset-prefix rewrite. */
function overlappingPrefix(bundle: DeploymentBundle): boolean {
  const prefix = staticFileAssetPrefixOf(bundle);
  return (
    prefix !== undefined &&
    prefix.basePath !== prefix.assetPrefix &&
    `${prefix.basePath}/_next/`.startsWith(`${prefix.assetPrefix}/_next/`)
  );
}

/** A transition keeps actual request keys too, even after leaving the overlapping prefix. */
export function staticFileRequestKeysOf(
  bundle: DeploymentBundle,
  previous: DeploymentBundle | undefined,
): boolean {
  return overlappingPrefix(bundle) || (previous !== undefined && overlappingPrefix(previous));
}

/**
 * The asset prefix the deployment before loaded its files from, when this one does not find them
 * there as it did: another prefix, or the same one onto another base path. Its documents still
 * open ask for their files under it, and the edge takes off only the prefix the manifest names,
 * onto this deployment's base path (`staticFileKey`).
 */
function movedAssetPrefix(
  bundle: DeploymentBundle,
  previous: DeploymentBundle,
): string | undefined {
  const before = staticFileAssetPrefixOf(previous);
  const now = staticFileAssetPrefixOf(bundle);
  return before === undefined ||
    (before.assetPrefix === now?.assetPrefix && before.basePath === now.basePath)
    ? undefined
    : before.assetPrefix;
}

/**
 * A file only the deployment before built, kept for the documents of it still open, which ask for
 * it by its `dpl`. One under the build id both builds have — Next.js gives every build with a
 * deployment id the same one — answers only those (`dplOnly`): its name is this deployment's to
 * answer, with whatever its routing makes of it, for a request that names no deployment, and the
 * documents before put their `dpl` on every request for one of these.
 */
function keptEntry(
  file: BundledStaticFile,
  bundle: DeploymentBundle,
  previous: DeploymentBundle,
): StaticFileEntry {
  const underBuildId = `${previous.config.basePath}${NEXT_STATIC_PREFIX}${previous.buildId}/`;
  const ownName = bundle.buildId === previous.buildId && file.pathname.startsWith(underBuildId);
  return {
    ...staticFileEntry(file, previous.config.basePath),
    deploymentId: previous.deploymentId,
    ...(ownName && { dplOnly: true as const }),
  };
}

/** A name both builds have: this build's entry, with the previous build's bytes beside it. */
function sharedEntry(
  entry: StaticFileEntry,
  file: BundledStaticFile,
  previous: DeploymentBundle,
): StaticFileEntry {
  return entry.immutable
    ? entry
    : { ...entry, previous: { ...staticFileBytes(file), deploymentId: previous.deploymentId } };
}

/**
 * What the deployment before kept under `_next/static`, filed under the asset prefix it loaded
 * them from as well (`movedAssetPrefix`), where its documents ask for them. A name this build has
 * too, under its own base path, is this build's entry there — the same bytes under a content hash,
 * and else the previous build's beside them, as a name both builds have is anywhere — so that this
 * deployment's own documents, asking under the same prefix, get their own.
 */
function underMovedPrefix(
  files: Record<string, StaticFileEntry>,
  bundle: DeploymentBundle,
  previous: DeploymentBundle,
): void {
  const movedFrom = movedAssetPrefix(bundle, previous);
  if (movedFrom === undefined) {
    return;
  }
  const own = new Map(bundle.staticFiles.map((file) => [file.pathname, file]));
  // The prefix this deployment loads its own files from as well, onto another base path: `next
  // build` rewrites a request under it to the file under this build's base path before it looks
  // for one at the path itself (`beforeFiles`), so a file this build ships at the name answers none.
  const ownPrefix = staticFileAssetPrefixOf(bundle)?.assetPrefix === movedFrom;
  const prefix = `${previous.config.basePath}${NEXT_STATIC_PREFIX}`;
  for (const file of previous.staticFiles) {
    if (!file.pathname.startsWith(prefix)) {
      continue;
    }
    const rest = file.pathname.slice(previous.config.basePath.length);
    const key = `${movedFrom}${rest}`;
    const filed = files[key];
    if (filed !== undefined && !ownPrefix) {
      // The prefix before is this deployment's base path: the name is this build's own file, and
      // a shared one takes the bytes the documents before were built with beside its own.
      if (filed.deploymentId === undefined && filed.previous === undefined) {
        files[key] = sharedEntry(filed, file, previous);
      }
      continue;
    }
    const mine = own.get(`${bundle.config.basePath}${rest}`);
    files[key] =
      mine === undefined
        ? keptEntry(file, bundle, previous)
        : sharedEntry(staticFileEntry(mine, bundle.config.basePath), file, previous);
  }
}

/**
 * This build's files, as the manifest serves them — but no public file under its own asset prefix's
 * `_next`. `next build` rewrites a request under that prefix to this build's
 * `_next` before it looks for a file at the path (`beforeFiles`), so such a file answers no request;
 * filed under its own name, it would be found ahead of the file the request is rewritten to, which
 * the edge finds by taking the prefix off (`staticFileKey`). An explicit rewrite onto the same
 * base path still names the build's own files. Their canonical storage keys are kept even when
 * a nested base path puts them under the prefix too: taking the prefix off must still find them.
 * The same on a first deployment as on any other.
 */
function ownFiles(bundle: DeploymentBundle): Record<string, StaticFileEntry> {
  const prefix = staticFileAssetPrefixOf(bundle);
  const rewritten =
    prefix === undefined || prefix.assetPrefix === prefix.basePath
      ? undefined
      : `${prefix.assetPrefix}/_next/`;
  const built = `${bundle.config.basePath}${NEXT_STATIC_PREFIX}`;
  const files: Record<string, StaticFileEntry> = {};
  for (const file of bundle.staticFiles) {
    if (
      rewritten === undefined ||
      !file.pathname.startsWith(rewritten) ||
      file.pathname.startsWith(built)
    ) {
      files[file.pathname] = staticFileEntry(file, bundle.config.basePath);
    }
  }
  return files;
}

/** Actual request names for a build whose canonical file keys are hidden by its prefix rewrite. */
function requestFiles(
  bundle: DeploymentBundle,
  prefix: StaticFileAssetPrefix | undefined,
): Record<string, StaticFileEntry> {
  if (prefix === undefined || prefix.basePath === prefix.assetPrefix) {
    return ownFiles(bundle);
  }
  const source = `${prefix.assetPrefix}/_next/`;
  const destination = `${prefix.basePath}/_next/`;
  const files: Record<string, StaticFileEntry> = {};
  for (const file of bundle.staticFiles) {
    const alias = file.pathname.startsWith(destination)
      ? `${source}${file.pathname.slice(destination.length)}`
      : undefined;
    const direct = !file.pathname.startsWith(source);
    if (!direct && alias === undefined) {
      continue;
    }
    const entry = staticFileEntry(file, bundle.config.basePath);
    if (direct) {
      files[file.pathname] = entry;
    }
    if (alias !== undefined) {
      files[alias] = entry;
    }
  }
  return files;
}

/** A previous file's bytes, held at the request name its own documents could reach. */
function keepRequest(
  files: Record<string, StaticFileEntry>,
  pathname: string,
  file: BundledStaticFile,
  input: { readonly bundle: DeploymentBundle; readonly previous: DeploymentBundle },
): void {
  const current = files[pathname];
  files[pathname] =
    current === undefined
      ? keptEntry(file, input.bundle, input.previous)
      : sharedEntry(current, file, input.previous);
}

/** Keep only the previous build's real request names, not canonical keys that it rewrote away. */
function keepRequestFiles(
  files: Record<string, StaticFileEntry>,
  bundle: DeploymentBundle,
  previous: DeploymentBundle,
): void {
  const prefix = staticFileAssetPrefixOf(previous);
  const source = prefix === undefined ? undefined : `${prefix.assetPrefix}/_next/`;
  const destination = `${previous.config.basePath}/_next/`;
  const staticPrefix = `${previous.config.basePath}${NEXT_STATIC_PREFIX}`;
  const input = { bundle, previous };
  for (const file of previous.staticFiles) {
    if (!file.pathname.startsWith(staticPrefix)) {
      continue;
    }
    if (source === undefined || source === destination || !file.pathname.startsWith(source)) {
      keepRequest(files, file.pathname, file, input);
    }
    const alias =
      source === undefined ? undefined : `${source}${file.pathname.slice(destination.length)}`;
    if (alias !== undefined && alias !== file.pathname) {
      keepRequest(files, alias, file, input);
    }
  }
}

/**
 * This build's entry for a name under its own asset prefix's `_next`: the file under its base path
 * the name lands on, which `next build` rewrites a request under the prefix to before it looks for
 * one at the path itself (`beforeFiles`). The base path before may be that prefix, and a name the
 * deployment before built there is then this build's to answer, as a name both builds have is.
 * `undefined` for a name under no such prefix, or where this build ships nothing it lands on.
 */
function landingEntry(
  bundle: DeploymentBundle,
  own: ReadonlyMap<string, BundledStaticFile>,
  pathname: string,
): StaticFileEntry | undefined {
  const prefix = staticFileAssetPrefixOf(bundle);
  const under = prefix === undefined ? undefined : `${prefix.assetPrefix}/_next/`;
  if (under === undefined || !pathname.startsWith(under)) {
    return undefined;
  }
  const mine = own.get(`${bundle.config.basePath}/_next/${pathname.slice(under.length)}`);
  return mine === undefined ? undefined : staticFileEntry(mine, bundle.config.basePath);
}

/**
 * The files the manifest serves: this build's, and under `_next/static` those of the deployment
 * served just before. A document of that deployment still open in a browser asks for the
 * scripts it was built with, by their own paths and its own `dpl`; its Workers are kept for a
 * rollback, and its files are kept for the same interval, one deployment back — never a file
 * from further back, since the previous build's files, not its manifest, are what is carried.
 * A name both builds have is one entry: the same bytes when the name is a content hash, and
 * else this build's bytes with the previous build's beside them, for the deployment that asks
 * for those — a name under this build's asset prefix among them, which this build has where it
 * ships the file the name lands on (`landingEntry`). A `public/` file that disappeared is gone:
 * that is what removing it means.
 */
export function staticFilesOf(
  bundle: DeploymentBundle,
  previous: DeploymentBundle | undefined,
  patterns: BuildPatternMatcher = new BuildPatternBudget(),
  headerPatterns: BuildPatternMatcher = new BuildPatternBudget(),
): Record<string, StaticFileEntry> {
  return staticFilesWithHeadersOf(bundle, previous, patterns, headerPatterns).files;
}

/**
 * What became of the headers the rules of `next.config` set on a deployment's files
 * (`StaticFileEntry.headers`), for whoever deploys it to say: stored, on so many files — none, where
 * the rules set nothing on any; not applicable, for a build whose rules the edge judges on each
 * request; or left out, and why — the matching a build is allowed ran out (`patterns`), or the
 * manifest would not fit with them (`size`). A deployment they were left out of is published all the
 * same, and its files answer without the headers its application set on them, as every file of such
 * a build did before the field: which is what this is for its deployer to know.
 */
export type FileHeadersOutcome =
  | { readonly kind: 'not-applicable' }
  | { readonly kind: 'stored'; readonly files: number }
  | { readonly kind: 'left-out'; readonly reason: 'patterns' | 'size' };

/** The files the manifest serves (`staticFilesOf`), and what became of their headers. */
export function staticFilesWithHeadersOf(
  bundle: DeploymentBundle,
  previous: DeploymentBundle | undefined,
  patterns: BuildPatternMatcher = new BuildPatternBudget(),
  headerPatterns: BuildPatternMatcher = new BuildPatternBudget(),
): { readonly files: Record<string, StaticFileEntry>; readonly fileHeaders: FileHeadersOutcome } {
  return withStoredHeaders(staticFilesWithoutHeadersOf(bundle, previous, patterns), bundle, {
    headerPatterns,
    prefixedSpelling: assetPrefixSpelling(bundle, previous),
  });
}

/** What `withStoredHeaders` judges with beside the files and their build. */
interface HeaderJudgement {
  readonly headerPatterns: BuildPatternMatcher;
  /** The other spelling a file is found by under the asset prefix, where it has one. */
  readonly prefixedSpelling: ((pathname: string) => string | undefined) | undefined;
}

/**
 * The spelling the edge finds a file of the build's `_next` by under the application's asset
 * prefix as well (`withoutAssetPrefix`, in `staticFileKey`): `/_next/static/x.js` asked for as
 * `/assets/_next/static/x.js`, which is how the pages ask for every one of them. Its rules are
 * judged on that path, as Next.js judges them on the path asked for before its rewrite of the
 * prefix runs (`beforeFiles`). `undefined` for a build without such a prefix, and for one whose
 * files are named by the paths asked for themselves (`staticFileRequestKeysOf`), where each
 * spelling is an entry of its own, judged under its own name — and for a file the prefix spells
 * already, which is asked for by its own name.
 */
function assetPrefixSpelling(
  bundle: DeploymentBundle,
  previous: DeploymentBundle | undefined,
): HeaderJudgement['prefixedSpelling'] {
  const prefix = staticFileAssetPrefixOf(bundle);
  if (prefix === undefined || staticFileRequestKeysOf(bundle, previous)) {
    return undefined;
  }
  const own = `${prefix.basePath}/_next/`;
  const under = `${prefix.assetPrefix}/_next/`;
  return (pathname) => {
    return pathname.startsWith(own) && !pathname.startsWith(under)
      ? `${under}${pathname.slice(own.length)}`
      : undefined;
  };
}

type HeaderSet = Readonly<Record<string, string>>;

/** A set for the prefixed spelling that the rules set nothing on, where its own name is set some. */
const NONE: HeaderSet = {};

/** What the rules set on a file by one of its names, and on that name under the asset prefix. */
interface NameSets {
  readonly headers: HeaderSet | undefined;
  readonly prefixed: HeaderSet | undefined;
}

/**
 * What is stored of a name's sets: its own, and the prefixed spelling's only where that is another
 * (`assetPrefixHeaders`). Sets are one object for equal headers (`shippedFileHeadersOf`), so telling
 * them apart is telling the objects apart.
 */
function storedSets({
  headers,
  prefixed,
}: NameSets): Pick<StaticFileEntry, 'assetPrefixHeaders' | 'headers'> {
  return {
    ...(headers !== undefined && { headers }),
    ...(prefixed !== headers && { assetPrefixHeaders: prefixed ?? NONE }),
  };
}

/**
 * An entry with what is stored for each spelling it is asked for by: its own name's sets, and those
 * of its name unescaped only where they are others (`unescaped`).
 */
function withSets(entry: StaticFileEntry, own: NameSets, unescaped: NameSets): StaticFileEntry {
  const apart = own.headers !== unescaped.headers || own.prefixed !== unescaped.prefixed;
  if (!apart && own.headers === undefined && own.prefixed === undefined) {
    return entry;
  }
  return { ...entry, ...storedSets(own), ...(apart && { unescaped: storedSets(unescaped) }) };
}

/**
 * Each file with what the unconditional rules of `next.config` set on it, where the edge does not
 * judge the build's rules on each request (`shippedFileHeadersOf`): under the pathname it is asked
 * for, which for a file kept from the deployment before, or one a rewrite names, is the path the
 * rules are judged against by this deployment's router — the rules being this deployment's — and,
 * for a file of the build's `_next`, under the asset prefix it is asked for by as well
 * (`assetPrefixSpelling`).
 *
 * A file whose name is escaped is asked for by that name unescaped as well (`/report@2026.html` for
 * the file `/report%402026.html`), and Next.js judges the rules on whichever is asked. It is read off
 * each name the manifest files something under (`unescapedKeyOf`), as the edge looks a path up: a
 * file kept from the deployment before has one, and so has each name one file is asked for by where
 * the prefix is over the base path (`staticFileRequestKeysOf`).
 *
 * Every rule against every file is matched within an allowance of its own (`headerPatterns`), and
 * past it no file stores any, as none did before the field: what the files lose is the improvement,
 * where spending the manifest's own allowance on it would refuse a deployment that was published
 * before it. That they lost it is said (`FileHeadersOutcome`).
 */
function withStoredHeaders(
  files: Record<string, StaticFileEntry>,
  bundle: DeploymentBundle,
  judgement: HeaderJudgement,
): { readonly files: Record<string, StaticFileEntry>; readonly fileHeaders: FileHeadersOutcome } {
  const headersOf = shippedFileHeadersOf(bundle, judgement.headerPatterns);
  if (headersOf === undefined) {
    return { files, fileHeaders: { kind: 'not-applicable' } };
  }
  const setsOf = (pathname: string): NameSets => {
    const alias = judgement.prefixedSpelling?.(pathname);
    const headers = headersOf(pathname);
    return { headers, prefixed: alias === undefined ? headers : headersOf(alias) };
  };
  const stored: Record<string, StaticFileEntry> = {};
  let storing = 0;
  try {
    for (const [pathname, entry] of Object.entries(files)) {
      const own = setsOf(pathname);
      const asked = unescapedKeyOf(files, pathname, bundle.config.basePath);
      const file = withSets(entry, own, asked === undefined ? own : setsOf(asked));
      stored[pathname] = file;
      storing += file === entry ? 0 : 1;
    }
  } catch (error) {
    if (error instanceof BuildPatternBudgetExceededError) {
      return { files, fileHeaders: { kind: 'left-out', reason: 'patterns' } };
    }
    throw error;
  }
  return { files: stored, fileHeaders: { kind: 'stored', files: storing } };
}

/**
 * The manifest's file entries before evaluating configured response headers. Includes rewrite
 * aliases and files carried from the previous deployment under the same rules as publication.
 */
export function staticFilesWithoutHeadersOf(
  bundle: DeploymentBundle,
  previous: DeploymentBundle | undefined,
  patterns: BuildPatternMatcher = new BuildPatternBudget(),
): Record<string, StaticFileEntry> {
  const prefix = staticFileAssetPrefixOf(bundle);
  const requestKeys = staticFileRequestKeysOf(bundle, previous);
  const files = requestKeys ? requestFiles(bundle, prefix) : ownFiles(bundle);
  // A rewrite to a file the Worker does not carry, served here under the path it is asked for.
  for (const served of edgeServedRewrites(bundle, patterns)) {
    const entry = staticFileEntry(served.file, bundle.config.basePath);
    // Keep the destination's status explicit: the edge otherwise infers 404/500 from the alias, and
    // tells a rewrite's source from a file's name by it (`isFoundEscaped`).
    // And never immutable, whatever the file it names is: the name is the rewrite's, not a hash of
    // the bytes, and a later deployment's rewrite may answer it with others.
    files[served.pathname] = { ...entry, immutable: false, status: entry.status ?? HTTP_OK };
  }
  if (previous === undefined) {
    return files;
  }
  if (requestKeys) {
    keepRequestFiles(files, bundle, previous);
    return files;
  }
  // Named under the basePath, as Next.js names everything of a build.
  const previousPrefix = `${previous.config.basePath}${NEXT_STATIC_PREFIX}`;
  const own = new Map(bundle.staticFiles.map((file) => [file.pathname, file]));
  for (const file of previous.staticFiles) {
    if (!file.pathname.startsWith(previousPrefix)) {
      continue;
    }
    const current = files[file.pathname] ?? landingEntry(bundle, own, file.pathname);
    files[file.pathname] =
      current === undefined
        ? keptEntry(file, bundle, previous)
        : sharedEntry(current, file, previous);
  }
  underMovedPrefix(files, bundle, previous);
  return files;
}
