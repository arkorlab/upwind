import path from 'node:path';

import {
  type DeploymentBundle,
  type Route,
  type Routing,
  type SourceMapRef,
  type StaticFile,
  staticFileLocalesOf,
  travelsWithFunction,
} from '@stayingupwind/core/bundle';
import { compareCodeUnits } from '@stayingupwind/core/util';
import type { AdapterOutput } from 'next';

import { type BlobStore, contentTypeFor } from './blobs.ts';
import { PUBLIC_DIR, refuseKeyFile } from './build-paths.ts';
import {
  aliasPathname,
  type BuildContext,
  exportedPathname,
  immutableByBuild,
  isStaticExport,
  orDefault,
  walk,
} from './collect.ts';
import { exists } from './fs.ts';
import type { KeptMaps } from './kept-maps.ts';
import { withBasePath } from './segments.ts';
import { linkClientMaps, SOURCE_MAP_SUFFIX } from './source-maps.ts';
import { staticFileContentType } from './static-content-type.ts';

/**
 * What a deployment serves as files, and the maps of the ones that have them.
 *
 * Its own module because the two belong together: which outputs are served is decided here, and
 * which are taken out of serving because they describe another file is the same decision.
 */

/**
 * Every file lives at the edge. Split out what the Function also carries in one pass, preserving
 * the order and multiplicity of both groups for rewrite matching and the runtime manifest.
 */
export function partitionStaticFiles(
  files: readonly StaticFile[],
  basePath: string,
  exported: boolean,
): {
  shippedStatic: StaticFile[];
  edgeOnly: StaticFile[];
} {
  const shippedStatic: StaticFile[] = [];
  const edgeOnly: StaticFile[] = [];
  for (const file of files) {
    if (travelsWithFunction(file, basePath, exported)) shippedStatic.push(file);
    else edgeOnly.push(file);
  }
  return { shippedStatic, edgeOnly };
}

/**
 * `_next/static` from the build output, plus the files under `public/` that Next.js's own server
 * sends (`isDotfile`). Next.js names its own outputs under the `basePath`; a public file is
 * requested under it too (`/docs/manual.pdf`), and is named so here.
 *
 * A static export is the whole site instead: `next build` hands over everything it wrote to
 * `out/`, `public/` copied in and all, so the directory is not walked a second time, and each file
 * is named where a static host would serve it (`exportedPathname`).
 */
export interface CollectedStaticFiles {
  readonly files: StaticFile[];
  /**
   * The browser maps, taken out of what is served. Next.js emits one beside every client chunk
   * when `productionBrowserSourceMaps` is on and serves them; a deployment that published them
   * would publish the application's source, so they are carried as blobs and served to nobody.
   * Empty unless the host asked for maps.
   */
  readonly sourceMaps: SourceMapRef[];
}

/**
 * Whether Next.js's own server refuses to send this file of `public/`, so that a deployment does
 * not serve it either: one whose own name starts with a dot. `next start` answers an error for it,
 * by the default of the library it sends files with (`send`, whose `dotfiles` it does not set), and
 * what is named so was seldom put there to be read: `.env`, `.htpasswd`, the `.DS_Store` that lists
 * a directory. A dot in the name of a directory refuses nothing: `.well-known/` is served.
 */
function isDotfile(file: string): boolean {
  return path.basename(file).startsWith('.');
}

/** The most files the build names when it says which ones are not served. */
const MOST_NAMED = 10;

/** Says which files of `public/` are not served: nothing else does, until one is asked for. */
function reportDotfiles(dotfiles: readonly string[]): void {
  if (dotfiles.length === 0) {
    return;
  }
  const named = dotfiles.toSorted(compareCodeUnits).slice(0, MOST_NAMED);
  if (dotfiles.length > named.length) {
    named.push(`and ${String(dotfiles.length - named.length)} more`);
  }
  console.log(
    `@stayingupwind/adapter: files of ${PUBLIC_DIR}/ whose names start with a dot are not served, as Next.js's own server does not serve them: ${named.join(', ')}`,
  );
}

/**
 * What `public/` holds, each named as a URL names it: the edge and the runtime look a file up by
 * the request's own pathname. A static export needs none of this — `next build` copied the
 * directory into `out/` and handed every file over already.
 */
async function publicFiles(
  projectDir: string,
  basePath: string,
  blobs: BlobStore,
): Promise<StaticFile[]> {
  const publicDir = path.join(projectDir, PUBLIC_DIR);
  if (!(await exists(publicDir))) {
    return [];
  }
  const collected: StaticFile[] = [];
  const dotfiles: string[] = [];
  const found = await walk(publicDir);
  for (const file of found) {
    // Asked of a dotfile too: a build's own (`.rscinfo`) says what the files beside it are.
    refuseKeyFile(file);
    const segments = path.relative(publicDir, file).split(path.sep);
    if (isDotfile(file)) {
      dotfiles.push(path.posix.join(PUBLIC_DIR, ...segments));
      continue;
    }
    const pathname = `/${segments.map((segment) => encodeURIComponent(segment)).join('/')}`;
    collected.push({
      pathname: withBasePath(basePath, pathname),
      blob: await blobs.putFile(file, contentTypeFor(file)),
      immutable: false,
    });
  }
  reportDotfiles(dotfiles);
  return collected;
}

/**
 * The files the build hands over that are served: all of them, but for what a static export copied
 * into `out/` from `public/` and `publicFiles` would leave out. Such a file is one that `public/` has
 * under the path the export names it by (`id`). One that a route of the application answered,
 * `app/.name/route.ts`, is the application's own.
 */
async function outputsServed(ctx: BuildContext): Promise<AdapterOutput['STATIC_FILE'][]> {
  const publicDir = path.join(ctx.projectDir, PUBLIC_DIR);
  const served: AdapterOutput['STATIC_FILE'][] = [];
  const dotfiles: string[] = [];
  for (const output of ctx.outputs.staticFiles) {
    refuseKeyFile(output.filePath);
    const exportedDotfile = isStaticExport(ctx.config) && isDotfile(output.filePath);
    if (exportedDotfile && (await exists(path.join(publicDir, output.id)))) {
      dotfiles.push(path.posix.join(PUBLIC_DIR, ...output.id.split(path.sep)));
    } else {
      served.push(output);
    }
  }
  reportDotfiles(dotfiles);
  return served;
}

/**
 * Whether a file of a static export is one Next.js wrote under the build id,
 * `_next/static/<buildId>/`: a name the build id gives it, not its bytes. Every build with a
 * `deploymentId` and no `generateBuildId` of its own has the same build id (`getBuildId`; before
 * 16.4, every build with one) and writes its own manifests there, so the name is not the same bytes
 * for every deployment, whatever the rule says of the response (`immutableByBuild`). Next.js says
 * the same by giving these files no `immutableHash`.
 */
function underBuildId(pathname: string, basePath: string, buildId: string): boolean {
  return pathname.startsWith(`${basePath}/_next/static/${buildId}/`);
}

/**
 * A map put aside, or a script noted for the pass that ties the two together.
 *
 * Answers whether this output was a map, which is the one case the caller stops on: a map is not
 * a file the deployment serves. It is put aside as the file, not yet as a blob: only a map some
 * chunk names is carried, and it is carried as `linkClientMaps` writes it.
 */
function sorted(
  output: AdapterOutput['STATIC_FILE'],
  maps: Map<string, string>,
  scripts: { pathname: string; filePath: string }[],
): boolean {
  if (output.pathname.endsWith(SOURCE_MAP_SUFFIX)) {
    maps.set(output.pathname, output.filePath);
    return true;
  }
  if (output.pathname.endsWith('.js')) {
    scripts.push({ pathname: output.pathname, filePath: output.filePath });
  }
  return false;
}

export async function collectStaticFiles(
  ctx: BuildContext,
  blobs: BlobStore,
  /**
   * Whether the host asked for the maps. Off, a `.map` is a file like any other and is served as
   * it always was — a project may have turned `productionBrowserSourceMaps` on itself, and a
   * static export ships whatever `public/` held.
   */
  carryMaps = false,
  /** The maps that came through the build's `runAfterProductionCompile` (`kept-maps.ts`). */
  kept?: KeptMaps,
): Promise<CollectedStaticFiles> {
  const basePath = orDefault(ctx.config.basePath, '');
  const exported = isStaticExport(ctx.config);
  const naming = { basePath, trailingSlash: orDefault(ctx.config.trailingSlash, false) };
  const files: StaticFile[] = [];
  /** Map files by their own served pathname, until `linkClientMaps` says which file each describes. */
  const maps = new Map<string, string>();
  /** The built JavaScript, for the same pass: only these carry a `sourceMappingURL`. */
  const scripts: { pathname: string; filePath: string }[] = [];
  const outputs = await outputsServed(ctx);
  for (const output of outputs) {
    if (carryMaps && sorted(output, maps, scripts)) {
      continue;
    }
    const blob = await blobs.putFile(output.filePath, await staticFileContentType(output));
    // The name the file is served under, which is the name a rule is judged against: a document
    // moves from `/index` to `/` and from `/about/index` to `/about/`, and the edge matches the
    // header rules on the request's own pathname, not on the one the build handed over.
    const pathname = exported ? exportedPathname(output, naming) : output.pathname;
    // A content hash is the build's word for any build. A static export before 16.4 has none to
    // give (`immutableByBuild`), and its hashed names are read off the rule its server answers by.
    const immutable =
      output.immutableHash !== undefined ||
      (exported &&
        immutableByBuild(ctx.routing.onMatch, pathname) &&
        !underBuildId(pathname, basePath, ctx.buildId));
    files.push({ pathname, blob, immutable });
    // A Pages Router page written as `/index` answers the application's root under both names. An
    // export needs no alias: every document of one is already named where a static host serves it,
    // and a rewrite — the reason the build's own name is kept — is not followed for one anyway.
    const alias = exported ? undefined : aliasPathname(output.pathname, basePath);
    if (alias !== undefined) {
      files.push({ pathname: alias, blob, immutable });
    }
  }
  files.push(...(exported ? [] : await publicFiles(ctx.projectDir, basePath, blobs)));
  return {
    files,
    sourceMaps: carryMaps ? await linkClientMaps(scripts, maps, blobs, kept) : [],
  };
}

/** A value a destination is filled in with: `$1` for a parameter of the source, `$name` otherwise. */
const REFERENCE = /\$(?:(\d+)|[A-Za-z_]\w*)|:[A-Za-z_]\w*[*+?]?/gu;
/** What a source pattern's parameter name is made of (`path-to-regexp`). */
const NAME_CHARACTER = /\w/u;
/** The modifiers that repeat a parameter, its slashes with it. */
const REPEATING = new Set(['*', '+']);

/** Where the pattern that opens at `source[open]` ends — past its `)`, groups within it and all. */
function patternEnd(source: string, open: number): number {
  let depth = 0;
  for (let at = open; at < source.length; at += 1) {
    switch (source.charAt(at)) {
      case '\\': {
        at += 1;
        break;
      }
      case '(': {
        depth += 1;
        break;
      }
      case ')': {
        depth -= 1;
        if (depth === 0) {
          return at + 1;
        }
        break;
      }
      default:
    }
  }
  return source.length;
}

/**
 * Where the parameter at `source[at]` — `:name`, `:name(…)` or `(…)` — ends, and whether it may
 * stand for more than one segment, as one that brings its own pattern or repeats may.
 */
function parameterAt(source: string, at: number): { end: number; spans: boolean } {
  let end = at;
  if (source.charAt(end) === ':') {
    end += 1;
    while (NAME_CHARACTER.test(source.charAt(end))) {
      end += 1;
    }
  }
  const ownPattern = source.charAt(end) === '(';
  if (ownPattern) {
    end = patternEnd(source, end);
  }
  return { end, spans: ownPattern || REPEATING.has(source.charAt(end)) };
}

/**
 * Whether each parameter of a rewrite's source, in order, may stand for more than one segment —
 * read as `next build` reads it (`path-to-regexp`, the delimiter `/`): one that repeats (`:path*`,
 * `:path+`, a group that does) or that brings its own pattern (`:path(.*)`, `(.*)`) may; a bare
 * `:name` is one segment. Its position is the number a destination fills it in with (`$1`).
 */
function parameterSpans(source: string): boolean[] {
  const spans: boolean[] = [];
  let group: boolean[] | undefined;
  let at = 0;
  while (at < source.length) {
    switch (source.charAt(at)) {
      case '\\': {
        at += 2;
        break;
      }
      case '{': {
        group = [];
        at += 1;
        break;
      }
      case '}': {
        at += 1;
        // A group's modifier follows the brace, and repeats whatever parameter the group holds.
        const repeats = REPEATING.has(source.charAt(at));
        spans.push(...(group ?? []).map((span) => span || repeats));
        group = undefined;
        break;
      }
      case ':':
      case '(': {
        const parameter = parameterAt(source, at);
        (group ?? spans).push(parameter.spans);
        at = parameter.end;
        break;
      }
      default: {
        at += 1;
      }
    }
  }
  return spans;
}

/** `text`, a path or a part of one, decoded; as it is where an escape in it is no character's. */
function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * What a rewrite of the build's may land a request on, as a pattern of decoded pathnames: its
 * destination, with each value the request fills it in with matched as what that value may be — one
 * segment for a source's bare parameter, anything for the rest (a repeating one, one with its own
 * pattern, a value a `has` condition captured) — and without a slash at its end, which the router
 * looks a file up without. `undefined` for a route that lands nowhere in the build: a redirect,
 * which sends the client elsewhere, and an absolute destination, another origin's.
 */
function landingOf(route: Route): RegExp | undefined {
  const destination = route.destination?.split('?', 1)[0]?.replace(/(?<=.)\/$/u, '');
  if (destination === undefined || route.status !== undefined || !destination.startsWith('/')) {
    return undefined;
  }
  const spans = route.source === undefined ? [] : parameterSpans(route.source);
  let pattern = '';
  let last = 0;
  for (const reference of destination.matchAll(REFERENCE)) {
    const position = reference[1] === undefined ? undefined : Number(reference[1]) - 1;
    const oneSegment = position !== undefined && spans[position] === false;
    const text = escapeRegExp(decoded(destination.slice(last, reference.index)));
    pattern += `${text}${oneSegment ? '[^/]*' : '.*'}`;
    last = reference.index + reference[0].length;
  }
  pattern += escapeRegExp(decoded(destination.slice(last)));
  // Made of the build's own configuration, at build time, its literal text escaped.
  // eslint-disable-next-line security/detect-non-literal-regexp
  return new RegExp(`^${pattern}$`, 'u');
}

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
}

/**
 * Of `files`, which the Function does not carry, those it answers itself all the same: each a
 * rewrite of the build's may land a request on (`landingOf`), read from the host that keeps every
 * file of the build when one is asked for. A catch-all that mounts the application under another
 * path (`/docs/:path*` → `/:path*`) is one case: its `/docs/_next/static/…` is the build's own file.
 * A rewrite to a large file of `public/` that waits for a condition is another. The edge serves
 * these files by their own names, and the source of a rewrite to one where the build alone says what
 * it answers (`edgeServedRewrites`); any other request a rewrite takes to one reaches the Function,
 * which routes it. A name its router is not handed it finds no file by, and goes on to the dynamic
 * routes with: a catch-all rendered the path in the file's place, its gate asked by nobody, or the
 * request was answered with the not-found page.
 *
 * Only those a rewrite can reach — none for a build with no such rewrite, and none for one whose
 * destinations fill in a segment at a time (`/:slug` → `/$1`) and whose files are deeper: each is a
 * line of the manifest the Function parses before its first response. In an application with
 * `i18n` a rewrite's destination has a locale in front of it, which a file is found behind as well
 * (`staticFileLocalesOf`).
 */
export function rewriteTargetFiles(
  files: readonly StaticFile[],
  routing: Routing,
  config: Pick<DeploymentBundle['config'], 'basePath' | 'i18n'>,
): StaticFile[] {
  const landings = [...routing.beforeFiles, ...routing.afterFiles, ...routing.fallback]
    .map((route) => landingOf(route))
    .filter((landing) => landing !== undefined);
  const { basePath } = config;
  const locales = staticFileLocalesOf({ config })?.locales ?? [];
  const prefixes = [basePath, ...locales.map((locale) => `${basePath}/${locale}`)];
  return files.filter((file) => {
    const name = decoded(file.pathname.slice(basePath.length));
    return prefixes.some((prefix) => landings.some((landing) => landing.test(`${prefix}${name}`)));
  });
}
