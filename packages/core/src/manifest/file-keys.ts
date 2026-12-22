import { encodedNameOf, isPageFile } from './built-names.ts';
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
    isFoundEscaped(encoded, record[encoded])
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
 * The key a record of files holds a pathname under decoded whole, where the path writes the base
 * path and a locale in front of the file as the router reads them, as written (`spellsPrefixOf`):
 * Next.js's check finds no file under the base path for `/b%61se/logo.png`.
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
  if (!Object.hasOwn(record, decoded) || !spellsPrefixOf(prefix, pathname, decoded)) {
    return undefined;
  }
  // Request-key aliases may sit outside the base path. Only the decoded-hit branch needs to
  // verify the literal asset prefix too; raw hits and ordinary misses never read this flag.
  const assetPrefix = manifest.staticFileAssetPrefix;
  if (
    assetPrefix !== undefined &&
    manifest.staticFileRequestKeys === true &&
    manifest.schemaVersion !== undefined &&
    manifest.schemaVersion >= REQUEST_FILE_KEYS_SCHEMA_VERSION &&
    decoded.startsWith(`${assetPrefix.assetPrefix}/_next/`) &&
    !spellsPrefixOf({ basePath: assetPrefix.assetPrefix }, pathname, decoded)
  ) {
    return undefined;
  }
  return decoded;
}
