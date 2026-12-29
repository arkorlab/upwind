import { encodedNameOf, isPageFile, isPagePath } from './built-names.ts';
import {
  type ProjectManifest,
  REQUEST_FILE_KEYS_SCHEMA_VERSION,
  type SpelledPrefix,
  type StaticFileEntry,
} from './schema.ts';
import { spellsPrefixOf } from './spelled-prefix.ts';

const HTTP_OK = 200;

/** What of a manifest finds a file the build shipped (`staticFileKey`). */
export type FileLookup = Pick<
  ProjectManifest,
  | 'routesAsWritten'
  | 'staticFiles'
  | 'staticFileLocales'
  | 'staticFileAssetPrefix'
  | 'staticFileRequestKeys'
  | 'staticFileTrailingSlash'
  | 'spelledPrefix'
> & { readonly schemaVersion?: ProjectManifest['schemaVersion'] };

/**
 * The key a record of files holds a pathname under: as the request spelled it, then decoded whole
 * (`decodedKeyOf`), and then with each segment escaped (`encodedNameOf`), the three ways Next.js's
 * filesystem check looks a file up (`getItem`, `server/lib/router-utils/filesystem.ts`). A pathname
 * with nothing to decode and nothing to escape costs the one lookup it always did. A page Next.js
 * built is looked up as Next.js finds it (`pageKeyOf`). `prefix` is what the path is still to be
 * read by, and absent for one made of the request's; the base path in front of the file is the
 * manifest's either way.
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
  const encoded = encodedNameOf(pathname, manifest.spelledPrefix?.basePath);
  return encoded !== undefined &&
    Object.hasOwn(record, encoded) &&
    isFile(encoded, record[encoded]) &&
    writesPrefixOf(pathname, encoded, prefix, manifest)
    ? encoded
    : undefined;
}

/**
 * Whether the entry under `key` is a file Next.js finds by a path that escapes it otherwise than its
 * name does: no page of the build, and no rewrite's source, which only the paths its rule matches
 * ask for (`/download%40latest`, never `/download@latest`). The entry of a rewrite always says its
 * status, 200 included (`staticFilesOf`), and a file's says one only for an error
 * document, a page.
 */
function isFile(key: string, entry: StaticFileEntry | undefined): boolean {
  return entry !== undefined && entry.status === undefined && !isPageFile(key, entry.contentType);
}

/**
 * Whether the entry under `key` is a page Next.js wrote as a file, which a project's nonces go into
 * as they go into a document. The entry of a rewrite, which alone says a status of 200, is under a
 * name that says nothing of the file it leads to: it says itself that the file is a page (`page`).
 */
export function isPageEntry(key: string, entry: StaticFileEntry): boolean {
  return entry.page === true || (entry.status !== HTTP_OK && isPageFile(key, entry.contentType));
}

/**
 * The key a record of files holds a pathname under decoded whole, where the path writes what stands
 * in front of the file as written (`writesPrefixOf`). A page the build wrote as a file, and what a
 * rewrite is answered with, only by the one path a URL writes the name as (`isPagePath`), where the
 * deployment's Functions find a page so (`routesAsWritten`, as in `pageKeyOf`).
 *
 * Where they are not said to, by any path that decodes to it, though those of 0.10.0 and 0.11.0
 * answer the others 404: a static export says nothing of its Functions, which find no page at all,
 * and its manifest is not to be told from one of theirs.
 */
function decodedKeyOf(
  record: Readonly<Record<string, StaticFileEntry>>,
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
  return Object.hasOwn(record, decoded) &&
    (manifest.routesAsWritten !== true ||
      isFile(decoded, record[decoded]) ||
      isPagePath(pathname, decoded)) &&
    writesPrefixOf(pathname, decoded, prefix, manifest)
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
