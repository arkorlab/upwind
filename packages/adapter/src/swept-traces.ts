import path from 'node:path';

import { beneath, realPath } from './build-paths.ts';
import { type RequiredPackages, withDependencies } from './package-closure.ts';
import { isDeclaration, PACKAGES_DIR } from './package-links.ts';

/**
 * A trace that names all of `node_modules`, and what of it is its output's all the same.
 *
 * A trace lists what an output may read as it runs. Turbopack's WebAssembly loader opens a path it
 * is only given then — `resolve(__turbopack_runtime_root__, chunkPath)` — and the tracer reads the
 * loader as it does any module, so to it that is a read of whatever the path could be. One
 * `import './add.wasm'`, in a route or in a package it imports, and the route's trace names every
 * file of every package the project's `node_modules` holds or links to: 69,317 files where the route
 * beside it has 162. `next build` says so, in a warning of its own ("The file pattern … matches
 * 138618 files"). The loader is a module from Next.js 16.3 on; webpack's is not read as one.
 *
 * At its word, such an output needs every package any other route left out of its chunks, and reads
 * every declaration a package ships as `.d.mts` or `.d.cts`. So where only one route of an
 * application had a `.wasm`, that route was weighed with the packages of all the others; where the
 * root layout had it, all of them were in every Worker, and no split could help; and each Function
 * that held the route carried 5,501 declaration files, 29 MiB that nothing reads.
 */

/** What an output reads, by the name its trace gives each file and where the file is. */
type Assets = Readonly<Record<string, string>>;

/** Next.js's own command: installed with every application, and loaded by nothing it serves. */
const NEXT_COMMAND = path.join(PACKAGES_DIR, 'next', 'dist', 'bin', 'next');

const IN_PACKAGES = `${path.sep}${PACKAGES_DIR}${path.sep}`;
/** The name of a package's file: from the repository, by the separator of the machine that built. */
const PACKAGE_FILE = /(?:^|[/\\])node_modules[/\\]/u;

interface Trace {
  /** Where Next.js is, for a trace that names all of `node_modules`; none for any other. */
  readonly next: readonly string[];
  /** Its entries that are no package's. */
  readonly own: readonly (readonly [name: string, file: string])[];
}

/**
 * Each trace as it was read. Every Function of a plan asks after every route's trace, and reading
 * one that names all of `node_modules` takes a tenth of a second: with 40 of them, the five
 * Functions of an application waited 31 s for it.
 */
const traces = new WeakMap<Assets, Trace>();

function traceOf(assets: Assets): Trace {
  const known = traces.get(assets);
  if (known !== undefined) return known;
  const next: string[] = [];
  const own: [string, string][] = [];
  for (const entry of Object.entries(assets)) {
    const [name, file] = entry;
    if (file.endsWith(NEXT_COMMAND)) next.push(path.resolve(file, '..', '..', '..'));
    if (!PACKAGE_FILE.test(name)) own.push(entry);
  }
  const trace = { next, own };
  traces.set(assets, trace);
  return trace;
}

/** The files a trace names that are no package's: the application's, and the build's. */
export function ownFiles(assets: Assets): string[] {
  return traceOf(assets).own.map(([, file]) => file);
}

/** The build whose traces are read: where it is, and what its project has traced itself. */
export interface TracedBuild {
  readonly projectDir: string;
  /** What the traces name their files from, where that is not the project. */
  readonly repoRoot?: string | undefined;
  readonly distDir: string;
  readonly config?:
    | {
        /** For the routes a key names, globs from the project. */
        readonly outputFileTracingIncludes?:
          | Readonly<Record<string, readonly string[]>>
          | undefined;
      }
    | undefined;
}

/** What in a glob stands for more than one name. */
const WILDCARD = /[*?[\]{}()]/u;
/** Where packages are, all of them or a scope's, at the end of a path. */
const HOLDS_PACKAGES = /[/\\]node_modules(?:[/\\]@[^/\\]+)?$/u;
/** The end of a glob that names no `.d.mts` and no `.d.cts`: `**\/*.wasm`, `**\/*.d.ts`. */
const OTHER_FILES = /\.(?![cm]ts$)\w+$/u;
/**
 * The declarations that are in a trace for being installed. No `.d.ts` is: Next.js leaves each out,
 * unless the project includes it for that very output.
 */
const SWEPT = /\.d\.[cm]ts$/iu;
/** A package itself, which a trace names where it is a link to one, or its manifest. */
const PACKAGE = /(?:^|[/\\])node_modules[/\\](?:@[^/\\]+[/\\])?[^/\\]+(?:[/\\]package\.json)?$/u;

/**
 * What the path of a package's `.d.mts` or `.d.cts` has in it where the project includes the file: a
 * glob up to its first wildcard, as the project names the place and as it really is, for a package
 * may be a link into a store. A store keeps each package apart, so a glob for more than one stands
 * for all there are, or all of a scope.
 *
 * The globs of every route, for each: Next.js looks for a key anywhere in the page's own name
 * (`/(docs)/guide/page`), and nothing in a trace says which include put a file there. One too many
 * is so many bytes, and one too few a render that fails.
 */
function placesIncluded({ projectDir, config }: TracedBuild): string[] {
  const globs = Object.values(config?.outputFileTracingIncludes ?? {}).flat();
  return globs.flatMap((glob) => {
    const names = glob.replaceAll('\\', '/').split('/');
    const wild = names.findIndex((name) => WILDCARD.test(name));
    // With no wildcard it may be a directory, and stands for all that is in it: `highlight.js`.
    if (wild !== -1 && OTHER_FILES.test(glob)) return [];
    const fixed = wild === -1 ? names : names.slice(0, wild);
    const place = path.resolve(projectDir, fixed.join('/'));
    if (beneath(place, projectDir) !== undefined) return [IN_PACKAGES];
    const packages = HOLDS_PACKAGES.exec(place)?.[0];
    const places = packages === undefined ? [place, realPath(place)] : [packages];
    return places.map((found) => path.join(found, path.sep));
  });
}

/**
 * The declarations the project includes of what a trace names that has all of `node_modules`, and
 * what each is found by: its package's manifest, and the link that leads to its package.
 */
function declarationsIncluded(assets: Assets, build: TracedBuild): [string, string][] {
  const places = placesIncluded(build);
  const entries = Object.entries(assets);
  const included = entries.filter(([name, file]) => {
    if (!SWEPT.test(name)) return isDeclaration(name);
    const whole = path.join(file, path.sep);
    return places.some((place) => whole.includes(place));
  });
  return included.length === 0
    ? []
    : [...entries.filter(([name]) => PACKAGE.test(name)), ...included];
}

/** The data of each trace that names all of `node_modules`, as it was read (`readBy`). */
const read = new WeakMap<Assets, Record<string, string>>();

/**
 * The outputs with what of its trace each may read as data: all of it, unless that is all of
 * `node_modules`. Of what a package carries only a declaration can be data (`traced-files.ts`), and
 * an application that reads a package's types names them in `outputFileTracingIncludes`, for
 * Next.js leaves every `.d.ts` out of a trace. Of such a trace, then, it is what is no package's and
 * what the project named: not each `.d.mts` and `.d.cts` that was there to be found.
 */
export function readBy(
  outputs: readonly { readonly runtime?: string; readonly assets: Record<string, string> }[],
  build: TracedBuild,
): { readonly runtime?: string; readonly assets: Record<string, string> }[] {
  return outputs.map((output) => {
    const { next, own } = traceOf(output.assets);
    if (next.length === 0) return output;
    let assets = read.get(output.assets);
    if (assets === undefined) {
      const included = declarationsIncluded(output.assets, build);
      assets = { ...Object.fromEntries(own), ...Object.fromEntries(included) };
      read.set(output.assets, assets);
    }
    return { ...output, assets };
  });
}

/** The directory of the package a file is in: the innermost `node_modules/<name>` on its path. */
function packageDirectory(file: string): string | undefined {
  const at = file.lastIndexOf(IN_PACKAGES);
  if (at === -1) return undefined;
  const name = at + IN_PACKAGES.length;
  const first = file.indexOf(path.sep, name);
  const end = first !== -1 && file.charAt(name) === '@' ? file.indexOf(path.sep, first + 1) : first;
  return end === -1 ? file : file.slice(0, end);
}

/**
 * The files an output's code reaches, its WebAssembly among them: all its trace names, unless that is
 * all of `node_modules`. Then, of the packages, only these:
 *
 * - each that Turbopack left out of the output's chunks, which name it through a link of the build's
 *   own (`.next/node_modules/pg-587764f78a6c7a9c`) that the trace lists beside it, with every package
 *   it requires in turn. The link is known by its name: of one out of the project, into a store or
 *   another of `turbopackAdditionalRoots`, the trace has the copy Next.js writes for an output that
 *   is moved (`.next/adapter/synthetic_symlinks`), which leads nowhere from where it is;
 * - Next.js, with every package it requires. Which of its files the output loads cannot be told from
 *   such a trace, and it names `@vercel/og`, of 2 MiB, whether or not the output draws an image. An
 *   output weighed without what it does load would have its Function come out larger than planned,
 *   and past the limit;
 * - one whose directory begins with a dot, as that of Prisma's generated client does
 *   (`node_modules/.prisma/client`): the tracer looks into none, so one it names is read.
 */
export async function reachedFiles(
  output: { readonly assets: Assets; readonly wasm: readonly string[] },
  { projectDir, distDir, repoRoot = projectDir }: TracedBuild,
  required: RequiredPackages,
): Promise<readonly string[]> {
  const files = [...Object.values(output.assets), ...output.wasm];
  const { next } = traceOf(output.assets);
  if (next.length === 0) return files;
  const links = path.join(path.relative(repoRoot, distDir), PACKAGES_DIR, path.sep);
  const linked = Object.keys(output.assets).filter((name) => name.startsWith(links));
  const packages = await withDependencies(
    [...next, ...linked.map((name) => path.join(repoRoot, name))],
    required,
  );
  const reached = new Set(packages.map(({ real }) => real));
  return files.filter((file) => {
    const directory = packageDirectory(file);
    return (
      directory === undefined || reached.has(directory) || path.basename(directory).startsWith('.')
    );
  });
}
