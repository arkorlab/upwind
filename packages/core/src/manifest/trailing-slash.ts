/**
 * The slash a path may end in, as Next.js's redirects and its router read it: which spelling of a
 * path a request asks for a page by, and which paths the redirects give no slash.
 */

/** A path that begins with the name the trailing-slash redirect leaves alone, in any case. */
const WELL_KNOWN = /^\/\.well-known/iu;

/**
 * Whether a pathname's last segment names no file: nothing in it Next.js reads as an extension. A
 * dynamic segment's own brackets and dots (`[...slug]`) say nothing of the member it stands for.
 */
export function namesNoFile(pathname: string): boolean {
  const last = pathname.slice(pathname.lastIndexOf('/') + 1);
  return last !== '' && !last.replaceAll(/\[[^[\]]*\]/gu, '').includes('.');
}

/**
 * The spelling a request asks for a pathname by, in an application that keeps its pages behind a
 * trailing slash (`trailingSlash`): with the slash, which Next.js redirects the pathname without it
 * to, and which it takes off again before it looks the page up. A last segment that names a file
 * keeps none — Next.js redirects the other way there — and neither does the root, which is a slash.
 */
export function withTrailingSlash(pathname: string): string {
  // The redirect leaves a path that begins `/.well-known` alone, whatever follows — at the root of
  // the path only: under a base path, `/docs/.well-known/…` gains the slash like any other. In any
  // case, too: Next.js's router matches its rules without regard to case (`sensitive: false`), and
  // the redirect's exemption with them, so `/.WELL-KNOWN/acme` keeps no slash either.
  return namesNoFile(pathname) && !WELL_KNOWN.test(pathname) ? `${pathname}/` : pathname;
}

/** A path without the one slash it may end in, the root's aside. */
export function withoutTrailingSlash(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}
