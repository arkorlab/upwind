import { decodedPath, requestSpelling } from './pages-data-prefix.ts';

export const MAX_REWRITE_HINT_CHARS = 1024;

/** The spelling of a single literal, non-root request pathname. */
export function literalRewritePath(pathname: string): boolean {
  if (pathname === '/' || !pathname.startsWith('/') || pathname.includes('//')) return false;
  if (/^[\w/-]+$/u.test(pathname)) return true;
  const decoded = decodedPath(pathname);
  return (
    decoded !== undefined &&
    !/[?#[\]*:\\\p{Cc}]/u.test(decoded) &&
    requestSpelling(pathname) === pathname
  );
}

/** A guessed document path must preserve segment boundaries and cannot hide another escape. */
export function literalDocumentPath(pathname: string): boolean {
  return (
    pathname.length <= MAX_REWRITE_HINT_CHARS &&
    !/%(?:2f|25)/iu.test(pathname) &&
    literalRewritePath(pathname)
  );
}

/** The decoded name shared by a literal request prefix and a concrete route key at publication. */
export function literalDocumentName(pathname: string): string | undefined {
  if (literalDocumentPath(pathname)) return decodedPath(pathname);
  const requested = requestSpelling(pathname);
  // Next.js can name a page with literal Unicode. A URL may escape that name, but it must not
  // resolve away part of the path or turn a backslash into a segment boundary.
  return literalDocumentPath(requested) && decodedPath(requested) === pathname
    ? pathname
    : undefined;
}
