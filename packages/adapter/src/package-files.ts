import { closeSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import path from 'node:path';

import type { FunctionModule } from '@stayingupwind/core/bundle';
import { compareCodeUnits, toHex } from '@stayingupwind/core/util';

import type { BuildPaths } from './build-paths.ts';
import { MAX_FUNCTION_BYTES, packageOf, packageRootOf } from './dependencies.ts';
import { uncompressedBytes } from './function-size.ts';
import { isData, type TracedFile } from './traced-files.ts';
import { type CarriedWasm, readWithout } from './wasm.ts';

/**
 * The files of packages a Function reads while it serves a request: the WebAssembly tiktoken counts
 * tokens with, the style sheet jsdom gives a document, the dictionary an application points kuromoji
 * at.
 *
 * `next build` traces them, for a platform that ships each package as it is installed. Here a package's
 * code is bundled, and its files go beside the bundle, each at its path in the project. Not all that a
 * trace lists: where Next.js cannot tell which file is read it lists the whole project, with every
 * package installed in it. A package's files go where the Function's code has the path of something in
 * that package, which it has wherever they are read: `package-paths.ts` writes it for a package that
 * asks where it is, Turbopack for one it bundles, and an application that reads a package's file
 * names it itself.
 */

/**
 * The path of something in a package, as code has it. A package manager that links packages from a
 * store (pnpm, Bun, and npm where it is asked to) keeps them there under paths like
 * `node_modules/.pnpm/jsdom@27.4.0/node_modules/jsdom`, whose store is not taken for a package itself.
 */
const PLACE =
  /(?:\.(?:bun|pnpm|store)\/[^\s"'`/]+\/)?node_modules\/(?!\.(?:bun|pnpm|store)\/)(?:@[\w.~-]+\/)?[\w.~-]+/gu;
/** Between the parts of one that `path.join` is given: `'node_modules', 'kuromoji', 'dict'`. */
const BETWEEN_PARTS = /["'`],\s*["'`]/gu;
const PACKAGES_DIR = 'node_modules/';
/** What a package in a store is noted by, ahead of its name: `packagesNamed`. */
const STORED = 'store:';

/** The packages `code` has a path into. */
export function packagesNamed(code: string): ReadonlySet<string> {
  const places = code.includes('node_modules')
    ? (code.replaceAll(BETWEEN_PARTS, '/').match(PLACE) ?? [])
    : [];
  return new Set(
    places.map((place) => {
      const name = place.slice(place.lastIndexOf(PACKAGES_DIR) + PACKAGES_DIR.length);
      return place.startsWith(PACKAGES_DIR) ? name : `${STORED}${name}`;
    }),
  );
}

/** Whether the package by that name is one of those: `next` is not, which names itself all over. */
export function isNamed(named: ReadonlySet<string>, name: string): boolean {
  return name !== 'next' && (named.has(name) || named.has(`${STORED}${name}`));
}

/** What a package is published with for people, which its code never reads. */
const FOR_PEOPLE = /^(?:authors|change(?:log|s)|contributing|history|licen[cs]e|notice|readme)\b/iu;
/** Text, as those are: a `history.json` is data. */
const TEXT = /^[^.]+$|\.(?:markdown|md|rst|txt)$/iu;

function isForPeople(file: string): boolean {
  const name = path.basename(file);
  return FOR_PEOPLE.test(name) && TEXT.test(name);
}

/** How a program or a native library begins: ELF, and the two of Mach-O. No Worker runs either. */
const PROGRAMS: ReadonlySet<string> = new Set(['7f454c46', 'cafebabe', 'cffaedfe']);
const SIGNATURE_LENGTH = 4;

/** What a file weighs, where it is one, rather than a link to a directory, and no program. */
function weightOf(file: string): number | undefined {
  let descriptor: number;
  try {
    descriptor = openSync(file, 'r');
  } catch {
    return undefined;
  }
  try {
    const stats = fstatSync(descriptor);
    if (!stats.isFile()) return undefined;
    const signature = new Uint8Array(SIGNATURE_LENGTH);
    readSync(descriptor, signature);
    return PROGRAMS.has(toHex(signature)) ? undefined : stats.size;
  } finally {
    closeSync(descriptor);
  }
}

/** A file of a package, and where the package is installed. */
interface PackageFile {
  readonly name: string;
  readonly root: string;
  readonly filePath: string;
}

export interface PackageWeight {
  readonly name: string;
  readonly bytes: number;
}

function realPath(file: string): string | undefined {
  try {
    return realpathSync(file);
  } catch {
    return undefined;
  }
}

/** Where the Function holds a file of a package it names, for each way it names the package. */
function placesOf(
  file: PackageFile,
  named: ReadonlySet<string>,
  project: { readonly projectDir: string; readonly paths: BuildPaths },
): string[] {
  const { name, root, filePath } = file;
  // The project's own link to a package in a store: the Function has no links to follow.
  const link = path.join(project.projectDir, PACKAGES_DIR, name);
  const linked = link !== root && realPath(link) === realPath(root);
  return [
    ...(!linked || named.has(`${STORED}${name}`) ? [filePath] : []),
    ...(linked && named.has(name) ? [path.join(link, path.relative(root, filePath))] : []),
  ].flatMap((place) => project.paths.packageFile(place) ?? []);
}

interface EntryTrace {
  readonly assets: Readonly<Record<string, string>>;
}

/** The files the traces list of the packages `named`, by where each package is installed. */
function filesByPackage(
  traces: readonly EntryTrace[],
  named: ReadonlySet<string>,
): ReadonlyMap<string, PackageWeight & { readonly files: readonly PackageFile[] }> {
  const packages = new Map<string, { name: string; bytes: number; files: PackageFile[] }>();
  const listed = new Set(
    named.size === 0 ? [] : traces.flatMap(({ assets }) => Object.values(assets)),
  );
  for (const filePath of listed) {
    const name = packageOf(filePath);
    const root = packageRootOf(filePath);
    // Next.js reads its own files through the patches.
    if (name === undefined || root === undefined || !isNamed(named, name)) continue;
    if (!isData(filePath) || isForPeople(filePath)) continue;
    const bytes = weightOf(filePath);
    if (bytes === undefined) continue;
    const known = packages.get(root) ?? { name, bytes: 0, files: [] };
    known.bytes += bytes;
    known.files.push({ name, root, filePath });
    packages.set(root, known);
  }
  return packages;
}

/**
 * The files of the packages `named` that the traces list, and the packages whose are more than any
 * Function takes: a browser's (`@sparticuz/chromium`), or a map of the world's addresses.
 */
export function packageFiles(
  traces: readonly EntryTrace[],
  named: ReadonlySet<string>,
  project: { readonly projectDir: string; readonly paths: BuildPaths },
): { readonly files: TracedFile[]; readonly tooLarge: readonly PackageWeight[] } {
  const packages = [...filesByPackage(traces, named).values()];
  const files = new Map<string, TracedFile>();
  for (const { bytes, files: own } of packages) {
    if (bytes > MAX_FUNCTION_BYTES) continue;
    for (const file of own) {
      for (const place of placesOf(file, named, project)) {
        files.set(place, { name: place, filePath: file.filePath });
      }
    }
  }
  return {
    files: [...files.values()].toSorted((a, b) => a.name.localeCompare(b.name)),
    tooLarge: packages
      .filter(({ bytes }) => bytes > MAX_FUNCTION_BYTES)
      .map(({ name, bytes }) => ({ name, bytes })),
  };
}

/** What a Function carries for the packages in it: their files, and the WebAssembly it reads anywhere. */
export interface PackageCargo {
  readonly packageFiles: readonly TracedFile[];
  readonly wasm: readonly CarriedWasm[];
}

/** The modules that are in a Function for these files alone: each, and the WebAssembly that one is. */
export function modulesOf(
  files: ReadonlySet<string>,
  wasm: PackageCargo['wasm'],
): ReadonlySet<string> {
  const read = new Set(readWithout(wasm, files));
  const names = new Set(files);
  for (const each of wasm) {
    if (!read.has(each)) names.add(each.module.name);
  }
  return names;
}

function modulesWithout(
  modules: readonly FunctionModule[],
  names: ReadonlySet<string>,
): FunctionModule[] {
  return modules.filter(({ name }) => !names.has(name));
}

/**
 * A Function's modules, without the files of the packages it has no room for: the largest first,
 * until the rest is within the limit. An application that fits without them goes on being built, and
 * is told of the package.
 *
 * The largest by all that goes with its files. A `.wasm` is in the Function twice, as a file and
 * compiled, and by the file alone a dictionary of 20 MiB went before an engine of 15, and then the
 * engine as well, where there was room for the dictionary without it.
 */
export function withRoom(
  modules: readonly FunctionModule[],
  { packageFiles: carried, wasm }: PackageCargo,
): {
  readonly modules: FunctionModule[];
  readonly wasm: readonly CarriedWasm[];
  readonly leftOut: readonly PackageWeight[];
} {
  const packages = new Map<string, { name: string; bytes: number; files: string[] }>();
  const weights = new Map(modules.map(({ name, blob }) => [name, blob.byteLength]));
  for (const { name: file, filePath } of carried) {
    const root = packageRootOf(filePath);
    if (root === undefined) continue;
    const name = packageOf(`${root}${path.sep}`) ?? root;
    const known = packages.get(root) ?? { name, bytes: 0, files: [] };
    known.bytes += weights.get(file) ?? 0;
    known.files.push(file);
    packages.set(root, known);
  }
  const largestFirst = [...packages]
    .map(([root, each]) => {
      const names = [...modulesOf(new Set(each.files), wasm)];
      return {
        ...each,
        root,
        freed: names.reduce((all, name) => all + (weights.get(name) ?? 0), 0),
      };
    })
    .toSorted((a, b) => b.freed - a.freed || compareCodeUnits(a.root, b.root));
  const left = new Set<string>();
  const leftOut: PackageWeight[] = [];
  let kept = [...modules];
  for (const { name, bytes, files } of largestFirst) {
    if (uncompressedBytes(kept) <= MAX_FUNCTION_BYTES) break;
    for (const file of files) left.add(file);
    leftOut.push({ name, bytes });
    kept = modulesWithout(modules, modulesOf(left, wasm));
  }
  const names = modulesOf(left, wasm);
  return { modules: kept, wasm: wasm.filter(({ module }) => !names.has(module.name)), leftOut };
}
