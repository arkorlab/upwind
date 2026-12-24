import { encodedNameOf, isPageFile, unescapedNameOf } from './built-names.ts';
import {
  type ProjectManifest,
  REQUEST_FILE_KEYS_SCHEMA_VERSION,
  type SpelledPrefix,
  type StaticFileEntry,
} from './schema.ts';
import { spellsPrefixOf } from './spelled-prefix.ts';

/** What of a manifest finds a file the build shipped (`staticFileKey`). */
export type FileLookup = Pick<
  ProjectManifest,
  | 'staticFiles'
  | 'staticFileLocales'
  | 'staticFileAssetPrefix'
  | 'staticFileRequestKeys'
  | 'staticFileTrailingSlash'
  | 'staticFileUnescapedNames'
  | 'spelledPrefix'
> & { readonly schemaVersion?: ProjectManifest['schemaVersion'] };

/**
 * The key a record of files holds a pathname under: as the request spelled it, then decoded whole
 * (`decodedKeyOf`), and then with each segment escaped (`encodedNameOf`), the three ways Next.js's
 * filesystem check looks a file up (`getItem`, `server/lib/router-utils/filesystem.ts`) — the last
 * only where the manifest says a file is found so (`staticFileUnescapedNames`). A pathname with
 * nothing to decode costs the one lookup it always did where none is. A page Next.js built is
 * looked up as Next.js finds it (`pageKeyOf`). `prefix` is what the path is still to be read by,
 * and absent for one made of the request's; the base path in front of the file is the manifest's
 * either way.
 */
export function keyOf(
  record: Readonly<Record<string, StaticFileEntry>>,
  pathname: string,
  prefix: SpelledPrefix | undefined,
  manifest: FileLookup,
): string | undefined {
  if (Object.hasOwn(record, pathname)) {
    return pathname;
  }
  const decoded = decodedKeyOf(record, pathname, prefix, manifest);
  if (decoded !== undefined) {
    return decoded;
  }
  if (manifest.staticFileUnescapedNames !== true) {
    return undefined;
  }
  const encoded = encodedNameOf(pathname, manifest.spelledPrefix?.basePath);
  return encoded !== undefined &&
    Object.hasOwn(record, encoded) &&
    isFoundEscaped(encoded, record[encoded]) &&
    writesPrefixOf(pathname, encoded, prefix, manifest)
    ? encoded
    : undefined;
}

/**
 * Whether the entry under `key` is a file a path finds by escaping it: no page of the build, and no
 * rewrite's source, which only the paths its rule matches ask for (`/download%40latest`, never
 * `/download@latest`). The entry of a rewrite always says its status, 200 included
 * (`staticFilesWithoutHeadersOf`), and a file's says one only for an error document, a page.
 */
function isFoundEscaped(key: string, entry: StaticFileEntry | undefined): boolean {
  return entry !== undefined && entry.status === undefined && !isPageFile(key, entry.contentType);
}

/**
 * The path that finds the file under `key` by its name unescaped, as `keyOf` finds it last: none for
 * an entry escaping a path does not find, nor for a path that is a file's own name.
 */
export function unescapedKeyOf(
  record: Readonly<Record<string, StaticFileEntry>>,
  key: string,
  basePath: string,
): string | undefined {
  const path = isFoundEscaped(key, record[key]) ? unescapedNameOf(key, basePath) : undefined;
  return path === undefined || Object.hasOwn(record, path) ? undefined : path;
}

/** Whether any file is found by its name unescaped (`ProjectManifest.staticFileUnescapedNames`). */
export function unescapedNamesFlag(
  files: ProjectManifest['staticFiles'] = {},
  basePath = '',
): Pick<ProjectManifest, 'staticFileUnescapedNames'> {
  const found = Object.keys(files).some(
    (key) => unescapedKeyOf(files, key, basePath) !== undefined,
  );
  return found ? { staticFileUnescapedNames: true } : {};
}

/**
 * The key a record of files holds a pathname under decoded whole, where the path writes what stands
 * in front of the file as written (`writesPrefixOf`).
 */
function decodedKeyOf(
  record: Readonly<Record<string, unknown>>,
  pathname: string,
  prefix: SpelledPrefix | undefined,
  manifest: FileLookup,
): string | undefined {
  if (!pathname.includes('%')) {
    return undefined;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  return Object.hasOwn(record, decoded) && writesPrefixOf(pathname, decoded, prefix, manifest)
    ? decoded
    : undefined;
}

/**
 * Whether a path writes the base path and a locale in front of `key`, a file found by decoding or
 * escaping it, as the router reads them, as written (`spellsPrefixOf`): Next.js's check finds no
 * file under the base path for `/b%61se/logo.png`, nor under `/%40app` for `/@app/logo.png`.
 */
function writesPrefixOf(
  pathname: string,
  key: string,
  prefix: SpelledPrefix | undefined,
  manifest: FileLookup,
): boolean {
  if (!spellsPrefixOf(prefix, pathname, key)) {
    return false;
  }
  // Request-key aliases may sit outside the base path. Only a file found by another name needs its
  // literal asset prefix verified too; raw hits and ordinary misses never read this flag.
  const assetPrefix = manifest.staticFileAssetPrefix;
  return (
    assetPrefix === undefined ||
    manifest.staticFileRequestKeys !== true ||
    manifest.schemaVersion === undefined ||
    manifest.schemaVersion < REQUEST_FILE_KEYS_SCHEMA_VERSION ||
    !key.startsWith(`${assetPrefix.assetPrefix}/_next/`) ||
    spellsPrefixOf({ basePath: assetPrefix.assetPrefix }, pathname, key)
  );
}
