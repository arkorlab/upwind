import { imageOptimizerNames } from '../images/optimizer-path.ts';
import { builtNameOf, encodedNameOf, isPageFile } from '../manifest/built-names.ts';
import { decodedPath, requestSpelling } from '../manifest/pages-data-prefix.ts';
import { type DocumentCandidate, documentPrerenders } from './documents.ts';
import { resolvedByName } from './spelling.ts';

/**
 * The names the deployment's router is handed to resolve exactly, read once for the runtime, which
 * hands them to `@next/routing`, and for the checks a bundle's gates are held to, which follow that
 * router to where it lands a request (`gate-routes.ts`): the two read a build alike.
 */

/**
 * A prerender, as far as whether the router resolves it by name (`resolvedByName`) and whether it
 * is a document (`documentPrerenders`).
 */
type NamedPrerender = DocumentCandidate & Parameters<typeof resolvedByName>[0];

/** A file of the build, as far as its name, whether it is a page, and whether a Function carries it. */
interface NamedFile {
  readonly pathname: string;
  readonly blob: { readonly contentType: string; readonly byteLength: number };
}

/** What of a build names what its router resolves exactly. */
export interface RouterNamed<P extends NamedPrerender = NamedPrerender> {
  readonly config: {
    readonly basePath: string;
    readonly trailingSlash: boolean;
    readonly skipTrailingSlashRedirect?: boolean | undefined;
    readonly i18n?: { readonly locales: readonly string[] } | null | undefined;
    readonly images?: { readonly path: string } | undefined;
  };
  readonly entrypoints: readonly { readonly pathname: string; readonly kind: string }[];
  readonly prerenders: readonly P[];
  readonly staticFiles: readonly NamedFile[];
}

/** What the router is handed to resolve exactly, and which of it is a name spelled with a slash. */
export interface RouterNames {
  readonly pathnames: string[];
  /** Each spelling among `pathnames` with a trailing slash, to the name it spells. */
  readonly slashSpellings: ReadonlyMap<string, string>;
}

/**
 * Whether Next.js spells `pathname` with a trailing slash under `trailingSlash`: a path whose last
 * segment names no file, which its redirect gives the slash. A template is never asked for by
 * name with one: a dynamic route's matcher takes the slash itself.
 */
function takesTrailingSlash(pathname: string): boolean {
  // The last segment, where it names no file: written in place, as a pattern of the module's own
  // costs every Function that carries the module a statement of its own.
  return /\/[^./]+$/u.test(pathname) && !pathname.includes('[');
}

/**
 * The pages named with a trailing slash that are the page without it: every page that takes one,
 * where the application keeps its pages there, or where no redirect takes the slash off
 * (`skipTrailingSlashRedirect`): Next.js's router looks a path up without its trailing slash
 * (`getItem`, `server/lib/router-utils/filesystem.ts`), so with no redirect ahead of it a page is
 * found at both spellings, where `@next/routing` matches only the one it is handed. The base path's
 * own root takes one whatever its last segment reads like (`/docs.v1/`), as a request asks for it
 * (`requestedPathname`). And, in an
 * application with `i18n` that does neither, the root of each locale. `@next/routing` routes the
 * application's root as `/<locale>/`, the default locale put in front of the root's own slash, and
 * Next.js serves `/<locale>/` as that locale's root when no redirect takes the slash off first
 * (`internalRedirect`).
 */
function slashSpellingsOf(
  config: RouterNamed['config'],
  named: readonly string[],
): Map<string, string> {
  if (config.trailingSlash || config.skipTrailingSlashRedirect === true) {
    const root = config.basePath === '' ? undefined : config.basePath;
    return new Map(
      named
        .filter((pathname) => pathname === root || takesTrailingSlash(pathname))
        .map((pathname) => [`${pathname}/`, pathname] as const),
    );
  }
  const roots = new Set(
    (config.i18n?.locales ?? []).map((locale) => `${config.basePath}/${locale}`),
  );
  return new Map(
    named.filter((pathname) => roots.has(pathname)).map((pathname) => [`${pathname}/`, pathname]),
  );
}

/**
 * The files of `public/` a path finds by their names unescaped, by those names: `/icon@2x.png` for
 * the file `/icon%402x.png`. The adapter files such a file under its name escaped, a URL keeps some
 * of what it escapes, and Next.js's filesystem check escapes a path last to find one
 * (`encodedNameOf`). Only a name a URL keeps every character of is one a path can write. A page is
 * none of these, a prerender or one written as a file (`isPageFile`): Next.js answers its name
 * unescaped 404. Nor is one another name is spelled as, which the path is.
 */
export function unescapedFilesOf(
  build: RouterNamed,
  { pathnames, slashSpellings }: RouterNames,
): Map<string, string> {
  const unescaped = new Map<string, string>();
  const escaped = pathnames.filter((name) => name.includes('%'));
  if (escaped.length === 0) {
    return unescaped;
  }
  const { basePath } = build.config;
  const names = new Set(pathnames);
  const pages = new Set([...build.entrypoints, ...build.prerenders].map((page) => page.pathname));
  const files = new Map(build.staticFiles.map((file) => [file.pathname, file]));
  for (const name of escaped) {
    const pathname = slashSpellings.get(name) ?? name;
    const file = pages.has(pathname) ? undefined : files.get(pathname);
    if (file === undefined || isPageFile(pathname, file.blob.contentType)) {
      continue;
    }
    const base = name.startsWith(`${basePath}/`) ? basePath : '';
    const path = `${base}${decodedPath(name.slice(base.length)) ?? ''}`;
    if (
      !names.has(path) &&
      requestSpelling(path) === path &&
      encodedNameOf(path, basePath) === name
    ) {
      unescaped.set(path, name);
    }
  }
  return unescaped;
}

/**
 * What the router resolves exactly: the pages, the Pages Router's data routes (which its dynamic
 * routes rewrite to), the shipped files, the spellings of those with a trailing slash that are the
 * page without it (`slashSpellingsOf`), and the optimizer's paths (`imageOptimizerNames`), which
 * Next.js answers ahead of its rewrites and dynamic routes as a file of its own: `/_next/image`,
 * and the path `images.path` advertises where that is another. Of the prerenders, those it
 * resolves by name (`resolvedByName`): naming one makes it the route a request resolves to, which
 * is not the route the build filed its shell under, and the runtime puts that back (`renderedBy`),
 * so a member of a closed route is still served from its shell and resumed rather than rendered
 * whole.
 *
 * `isDocument` is the build's own reading of which outputs are documents, which a caller that has
 * one already — the runtime, which files its shells by it — hands in rather than read it again.
 */
export function routerPathnames<P extends NamedPrerender>(
  build: RouterNamed<P>,
  isDocument: (prerender: P) => boolean = documentPrerenders(build.prerenders, build.entrypoints),
): RouterNames {
  const named = [
    ...build.entrypoints.map((entry) => entry.pathname),
    ...build.prerenders
      .filter((prerender) => resolvedByName(prerender, build.config.basePath, isDocument))
      .map((prerender) => prerender.pathname),
    ...build.staticFiles.map((file) => file.pathname),
  ];
  const slashSpellings = slashSpellingsOf(build.config, named);
  return {
    pathnames: [...named, ...slashSpellings.keys(), ...imageOptimizerNames(build.config)],
    slashSpellings,
  };
}

/** The names a path may spell: the router's own (`routerPathnames`), and files' by theirs unescaped. */
export interface SpelledNames {
  readonly names: ReadonlySet<string>;
  readonly unescapedFiles: ReadonlyMap<string, string>;
}

/** A path without the one slash it may end in, the root's aside. */
function withoutTrailingSlash(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

/**
 * The names among `names` (`routerPathnames`) the router may resolve `path` as, other than `path`
 * itself. Beside those names, the runtime hands the router their escaped spellings
 * (`namesWithSpellings`) — a rewrite's destination written out in full among them — and the path
 * a request asks by where that spells one (`pathnamesFor`); and whatever it resolves, it serves as
 * the name it reads it back as (`escapedNameOf`), which a page of its own or a file the path also
 * spells may be, whether or not the path is a name itself. Each such spelling holds an escape, and
 * is read back decoded whole or by the name Next.js builds a member under (`builtNameOf`), with or
 * without a trailing slash: so is a path here, and every name it may be read as is said — whether
 * the router is handed it depends on the request, and on which of them it finds first. A file of
 * `public/`'s name written unescaped is one more, read back as the file (`unescapedFilesOf`): the one
 * a path with no escape may be.
 */
export function namesSpelledBy(path: string, { names, unescapedFiles }: SpelledNames): string[] {
  const decoded = path.includes('%') ? [path, decodedPath(path), builtNameOf(path)] : [];
  const readings = decoded.flatMap((reading) =>
    reading === undefined ? [] : [reading, withoutTrailingSlash(reading)],
  );
  const file = unescapedFiles.get(path);
  const spelled = new Set(file === undefined ? readings : [...readings, file]);
  return [...spelled].filter((reading) => reading !== path && names.has(reading));
}
