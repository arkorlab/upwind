import path from 'node:path';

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
 * At its word, such an output needs every package any other route left out of its chunks. So where
 * only one route of an application had a `.wasm`, that route was weighed with the packages of all the
 * others; and where the root layout had it, all of them were in every Worker, and no split could help.
 * (Which of the declarations such a trace names a Function carries is `stray-declarations.ts`.)
 */

/** What an output reads, by the name its trace gives each file and where the file is. */
type Assets = Readonly<Record<string, string>>;

/** Next.js's own command: installed with every application, and loaded by nothing it serves. */
const NEXT_COMMAND = path.join(PACKAGES_DIR, 'next', 'dist', 'bin', 'next');

const IN_PACKAGES = `${path.sep}${PACKAGES_DIR}${path.sep}`;
/** The name of a package's file: from the repository, by the separator of the machine that built. */
const PACKAGE_FILE = /(?:^|[/\\])node_modules[/\\]/u;
/** A package itself, which a trace names where it is a link to one, or its manifest. */
const PACKAGE = /(?:^|[/\\])node_modules[/\\](?:@[^/\\]+[/\\])?[^/\\]+(?:[/\\]package\.json)?$/u;

interface Trace {
  /** Where Next.js is, for a trace that names all of `node_modules`; none for any other. */
  readonly next: readonly string[];
  /** The files it names that are no package's. */
  readonly own: readonly string[];
  /** What of it can be data (`dataOf`). */
  readonly data: Assets;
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
  const entries = Object.entries(assets);
  const own = entries.filter(([name]) => !PACKAGE_FILE.test(name));
  const next = entries
    .filter(([, file]) => file.endsWith(NEXT_COMMAND))
    .map(([, file]) => path.resolve(file, '..', '..', '..'));
  const data =
    next.length === 0
      ? assets
      : Object.fromEntries(
          entries.filter(
            ([name]) => !PACKAGE_FILE.test(name) || isDeclaration(name) || PACKAGE.test(name),
          ),
        );
  const trace = { next, own: own.map(([, file]) => file), data };
  traces.set(assets, trace);
  return trace;
}

/** The files a trace names that are no package's: the application's, and the build's. */
export function ownFiles(assets: Assets): readonly string[] {
  return traceOf(assets).own;
}

/**
 * What of a trace can be data, for `traced-files.ts` to go through: of what a package carries only a
 * declaration can, which is found by the link that leads to its package and by its manifest. Of a
 * trace that names all of `node_modules` it is those and what is no package's; any other is as it is.
 */
export function dataOf(assets: Assets): Assets {
  return traceOf(assets).data;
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
  build: {
    readonly projectDir: string;
    readonly distDir: string;
    readonly repoRoot?: string | undefined;
  },
  required: RequiredPackages,
): Promise<readonly string[]> {
  const { projectDir, distDir, repoRoot = projectDir } = build;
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
