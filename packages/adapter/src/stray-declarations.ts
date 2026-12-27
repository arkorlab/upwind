import { realpathSync } from 'node:fs';
import path from 'node:path';

import { beneath } from './build-paths.ts';
import type { BuildContext } from './collect.ts';
import { PACKAGES_DIR } from './package-links.ts';
import { type TracedFile, type TracedOutput, tracedFiles } from './traced-files.ts';

/**
 * The type declarations a trace lists and nothing reads.
 *
 * A package's declaration goes up for TypeScript to read in the Function, and is the project's to
 * ask for (`outputFileTracingIncludes`): Next.js leaves every other `.d.ts` out of a trace. It does
 * not leave out the ES module and CommonJS spellings, `.d.mts` and `.d.cts`; and Turbopack's
 * WebAssembly loader, which builds the path of its chunk as it runs, has the trace of a Node.js
 * route that imports a `.wasm`, as every Rust route does, list all of `node_modules`. Each of those
 * declarations went up as a module of the Function's own: 1,944 of an application's 1,979.
 *
 * A trace does not say what a file is in it for. So a package's `.d.mts` or `.d.cts` goes up where
 * the project may have asked for it, and where the Function's code names declaration files at all:
 * a route can open one by its path, and TypeScript opens those of the packages a program imports.
 * Otherwise it is left out, as a `.d.ts` is. The project's own declarations are its data.
 */

/** What the code of a Function reads through `node:fs`. */
export interface FilesRead {
  readonly files: readonly TracedFile[];
  /** The same and the stray declarations, where the trace lists any: proved only if asked for. */
  readonly withStrays?: (() => readonly TracedFile[]) | undefined;
}

/** What a build says of where its files are, and of the ones it adds to its traces. */
export interface Build {
  readonly projectDir: string;
  readonly distDir: string;
  readonly repoRoot?: string | undefined;
  readonly config?: Pick<BuildContext['config'], 'outputFileTracingIncludes'> | undefined;
}

/** A package's declaration in a spelling Next.js traces, by its path on any system. */
const TRACED_SPELLING = /(?:^|[\\/])node_modules[\\/].+\.d\.[cm]ts$/iu;
/** A pattern that names files of one extension, and none a stray has. */
const OTHER_EXTENSION = /\.(?![cm]ts$)\w+$/iu;
/** The first character of a pattern that stands for others. */
const WILDCARD = /[*?[{(]/u;
/**
 * A declaration file's name as code spells it: a path (`index.d.cts`), an extension (`.d.mts`), or
 * a pattern of either (`/\.d\.[cm]?ts$/`, `*.d.{ts,mts}`).
 */
const DECLARATION_NAME = /\.d\\*\.(?:[({](?:\?:)?)?(?:\[(?:cm|mc)\]|[cm]?ts\b)/u;

/** The directory a pattern looks in, or the file it names. */
function directoryOf(projectDir: string, pattern: string): string {
  // As Next.js reads a pattern written on Windows.
  const name = pattern.replaceAll('\\', '/');
  const wildcard = name.search(WILDCARD);
  const literal = wildcard === -1 ? name : name.slice(0, name.lastIndexOf('/', wildcard) + 1);
  return path.resolve(projectDir, literal);
}

/** Whether a pattern that looks in `directory` may name any package's files, through a link or not. */
function holdsPackages(directory: string, projectDir: string): boolean {
  const name = path.basename(directory);
  return (
    beneath(directory, projectDir) !== undefined ||
    name === PACKAGES_DIR ||
    (name.startsWith('@') && path.basename(path.dirname(directory)) === PACKAGES_DIR)
  );
}

function realPathOf(file: string): string | undefined {
  try {
    return realpathSync(file);
  } catch {
    return undefined;
  }
}

/** Whether a traced file is a stray: a declaration no pattern of the project's may have named. */
function strayTest(build: Build): (logical: string, filePath: string) => boolean {
  const { projectDir } = build;
  const directories = Object.values(build.config?.outputFileTracingIncludes ?? {})
    .flat()
    .filter((pattern) => !OTHER_EXTENSION.test(pattern))
    .map((pattern) => directoryOf(projectDir, pattern));
  if (directories.some((directory) => holdsPackages(directory, projectDir))) return () => false;
  // A package a link leads to is traced where it really is.
  const asked = directories.flatMap((directory) => realPathOf(directory) ?? []);
  return (logical, filePath) => {
    if (!TRACED_SPELLING.test(logical)) return false;
    const file = asked.length === 0 ? filePath : (realPathOf(filePath) ?? filePath);
    return asked.every((directory) => beneath(directory, file) === undefined);
  };
}

/** What the outputs on the Node.js runtime read (`tracedFiles`), the strays apart. */
export function filesReadBy(outputs: readonly TracedOutput[], build: Build): FilesRead {
  const { projectDir, distDir, repoRoot } = build;
  const isStray = strayTest(build);
  let strays = 0;
  const own = outputs.map((output) => {
    const assets = Object.entries(output.assets).filter(([logical, filePath]) => {
      const stray = isStray(logical, filePath);
      strays += stray ? 1 : 0;
      return !stray;
    });
    return { ...output, assets: Object.fromEntries(assets) };
  });
  return {
    files: tracedFiles(own, projectDir, distDir, repoRoot),
    ...(strays > 0 && {
      withStrays: () => tracedFiles(outputs, projectDir, distDir, repoRoot),
    }),
  };
}

/** The files read, and more beside them. */
export function withFiles(read: FilesRead, more: readonly TracedFile[]): FilesRead {
  const { files, withStrays } = read;
  return {
    files: [...files, ...more],
    ...(withStrays !== undefined && { withStrays: () => [...withStrays(), ...more] }),
  };
}

/**
 * Whether `code` names a declaration file. Asked of a Function's code as each file of it is compiled:
 * together they are the size of the application, and are read for this by nobody.
 */
export function namesDeclaration(code: string): boolean {
  return DECLARATION_NAME.test(code);
}

/** The files a Function carries: the strays among them where its code names a declaration file. */
export function carriedFiles(
  read: FilesRead,
  code: readonly ({ readonly namesDeclarations: boolean } | undefined)[],
): readonly TracedFile[] {
  return read.withStrays !== undefined && code.some((bundle) => bundle?.namesDeclarations === true)
    ? read.withStrays()
    : read.files;
}
