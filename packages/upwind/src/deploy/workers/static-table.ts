/**
 * What the Worker of a static site (`static.ts`) is told of the build it serves, and what the
 * command that packages one (`../static-assets-package.ts`) tells it: every path that is not a file
 * Cloudflare can answer by itself, with the status and headers of its answer and the file its body
 * is in.
 *
 * Everything an answer says is decided when the site is packaged, by the functions that decide it
 * for the edge, so the Worker holds none of the rules: it looks a path up, and says what the table
 * says.
 */

/**
 * Where the files the Worker answers with are kept among the site's assets, each under the digest of
 * its bytes and type. The Worker is asked first for anything under it and has nothing there to
 * answer with, so none of them is reached but as the answer it is part of.
 */
export const HIDDEN_FILES = '/__upwind_static/';

/** The module the table is uploaded as, beside the Worker's own. */
export const TABLE_MODULE = 'static-table.mjs';

/** The status an answer goes out with, and its headers; many answers share one. */
export interface StaticAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
}

/** An answer, by its place in the table's list of them, and the file of its body (`HIDDEN_FILES`). */
export type StaticBody = readonly [answer: number, file: string];

/** What a page is answered with: whole, as its payload to a router, or one of its parts to one. */
export interface StaticPage {
  readonly document: StaticBody;
  readonly payload: StaticBody;
  /** By what the router names the part it asks for. */
  readonly segments: Readonly<Record<string, StaticBody>>;
}

export interface StaticTable {
  readonly answers: readonly StaticAnswer[];
  /** Files Cloudflare would answer otherwise than Next.js does, by path (`tableKey`). */
  readonly files: Readonly<Record<string, StaticBody>>;
  readonly pages: Readonly<Record<string, StaticPage>>;
  /** What a path the site has nothing at is answered with: the application's own `not-found`. */
  readonly notFound: StaticBody;
}

/**
 * A path as the table spells it: every segment escaped as `encodeURIComponent` escapes it, whichever
 * way the request or the build did. Nothing for one that does not decode, which names nothing.
 */
export function tableKey(pathname: string): string | undefined {
  try {
    return pathname
      .split('/')
      .map((segment) => encodeURIComponent(decodeURIComponent(segment)))
      .join('/');
  } catch {
    return undefined;
  }
}
