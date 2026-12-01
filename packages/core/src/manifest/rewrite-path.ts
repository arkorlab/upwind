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
