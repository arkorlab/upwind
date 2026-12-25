import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';

import type { OutputChunk } from 'rolldown';

import { BUNDLE_ROOT } from './build-paths.ts';
import type { NativeAddonEntryTrace } from './native-addons.ts';
import { isVfsName, PACKAGES_DIR } from './package-links.ts';
import type { TracedFile } from './traced-files.ts';

/**
 * The files a package reads beside its code while it runs: the font metrics `pdfkit` draws text by,
 * the tables `@react-pdf/renderer` breaks lines with, `jsdom`'s default stylesheet, a `.wasm` that is
 * compiled from its bytes, a font of `@fontsource/*` an image is drawn with.
 *
 * Next.js traces each, as it does a file of the application's, and lists it among a route's `assets`.
 * The Function carries a package's code in its own bundles, though, so nothing of the package was
 * where its code or the application looked, and the first request that read one failed: `no such file
 * or directory, readAll '/data/Helvetica.afm'`.
 *
 * So the Function holds each under the package's name, at `/bundle/node_modules/<name>`, which is
 * where `path.join(process.cwd(), 'node_modules/<name>/…')` leads, as it does under `next start`. And
 * a package that has such files is told that it is there: its `__dirname`, its `__filename` and its
 * `import.meta.url` name its own place rather than the bundle's (`package-place.ts`). A package with
 * none is bundled as it was, to the byte.
 *
 * Only what is data travels (`isData`). Of that, only what the code in hand may read: the files of a
 * package whose code is in the Function, or that the Function's code names (`carriedFiles`).
 */
export interface PackageFiles {
  readonly packages: readonly PackageData[];
  /** Where the Function holds a file of a package that has data: `/bundle/node_modules/<name>/…`. */
  readonly placeOf: (file: string) => string | undefined;
  /** A name for a file of any package: the one the Function holds it by, or the package's own. */
  readonly nameOf: (file: string) => string;
}

/** A package with data among a Function's traces. */
interface PackageData {
  readonly name: string;
  /** The directory it is installed in, as the trace names its files. */
  readonly root: string;
  readonly files: readonly TracedFile[];
}

/** Code, which is bundled, and what only describes or debugs it. */
const CODE = new Set(['.cjs', '.cts', '.js', '.jsx', '.map', '.mjs', '.mts', '.ts', '.tsx']);
/** What a compiler reads or writes for a machine: nothing a Function can load. */
const NATIVE = /\.(?:[acho]|cc|[ch]pp|dll|dylib|exe|gypi?|lib|node|so(?:\.\d+)*)$/iu;
/** A package with one of these is run where native code can be, with its whole directory beside it. */
const ADDON = '.node';
/** What a package is described by, which a trace lists for the resolver or by a wide pattern. */
const DESCRIPTIONS = [
  /^(?:package|tsconfig(?:\..*)?)\.json$/iu,
  /^(?:authors|changelog|copying|history|licen[cs]e|notice|readme)(?:\..*)?$/iu,
  /\.(?:markdown|md)$/iu,
];
/** A package's own tests, which such a pattern reaches as well. */
const TESTS = new Set(['__tests__', 'test', 'tests']);
/** The Function has Next.js's own files by ways of their own, or not at all. */
const NEXT = 'next';

/** The package a file is in, and its path inside it. */
interface Owner {
  readonly name: string;
  /** The directory it is installed in. */
  readonly root: string;
  readonly inside: readonly string[];
}

/** Whose a file is, by the last `node_modules` on its path. */
function ownerOf(file: string): Owner | undefined {
  const marker = `${path.sep}${PACKAGES_DIR}${path.sep}`;
  const at = file.lastIndexOf(marker);
  if (at === -1) return undefined;
  const directory = file.slice(0, at + marker.length);
  const segments = file.slice(directory.length).split(path.sep);
  const own = segments.slice(0, segments[0]?.startsWith('@') === true ? 2 : 1);
  const inside = segments.slice(own.length);
  return inside.length === 0
    ? undefined
    : { name: own.join('/'), root: `${directory}${own.join(path.sep)}`, inside };
}

function isData(inside: readonly string[]): boolean {
  const base = inside.at(-1) ?? '';
  const extension = path.extname(base).toLowerCase();
  return (
    extension !== '' &&
    !CODE.has(extension) &&
    !NATIVE.test(base) &&
    DESCRIPTIONS.every((pattern) => !pattern.test(base)) &&
    inside.every((segment) => !TESTS.has(segment))
  );
}

/** Where a file really is, which is how the bundler names it; `undefined` for one that is not there. */
function realFile(file: string): string | undefined {
  try {
    const real = realpathSync(file);
    return statSync(real).isFile() ? real : undefined;
  } catch {
    return undefined;
  }
}

function realDirectory(directory: string): string | undefined {
  try {
    return realpathSync(directory);
  } catch {
    return undefined;
  }
}

/** Every file of `traces` that is a package's data, and every addon, each once and with its package. */
function candidatesIn(
  traces: readonly Pick<NativeAddonEntryTrace, 'assets'>[],
): { readonly file: string; readonly owner: Owner }[] {
  // Every route lists what it shares with the rest: each file is looked at once (`tracedFiles`).
  const listed = new Set(traces.flatMap(({ assets }) => Object.values(assets)));
  return [...listed].flatMap((traced) => {
    const { name, inside } = ownerOf(traced) ?? { name: NEXT, inside: [] };
    if (name === NEXT || !(isData(inside) || traced.endsWith(ADDON))) return [];
    const file = realFile(traced);
    const owner = file === undefined ? undefined : ownerOf(file);
    return file === undefined || owner === undefined ? [] : [{ file, owner }];
  });
}

/**
 * `Map.groupBy`, written out. The repository's own tools are type-checked against ES2023 and reach
 * this file through the adapter's entry, where that name fails them: `Property 'groupBy' does not
 * exist on type 'MapConstructor'`.
 */
function groupedBy<Item>(
  items: readonly Item[],
  keyOf: (item: Item) => string,
): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [item]);
    else group.push(item);
  }
  return groups;
}

/**
 * Where the Function holds each package. The one the project itself finds by its name has that name,
 * since that is what the project's own code reads it by; so has a package only another package finds,
 * where it is the only one of its name. A second version of one has a place of its own.
 */
function placesOf(owners: readonly Owner[], projectDir: string): Map<string, string> {
  const places = new Map<string, string>();
  const names = new Map(owners.map(({ name, root }) => [root, name]));
  const roots = [...names.keys()].toSorted((a, b) => a.localeCompare(b));
  const byName = groupedBy(roots, (root) => names.get(root) ?? '');
  for (const [name, own] of byName) {
    const found = realDirectory(path.join(projectDir, PACKAGES_DIR, name));
    const first = own.find((root) => root === found) ?? own[0];
    const others = own.filter((root) => root !== first);
    if (first !== undefined) places.set(first, `${PACKAGES_DIR}/${name}`);
    for (const [index, root] of others.entries()) {
      places.set(root, `${PACKAGES_DIR}/.upwind/${String(index + 2)}/${name}`);
    }
  }
  return places;
}

/** The packages of a Function's traces that have data, and where each is; none for most Functions. */
export function packageFiles(
  traces: readonly Pick<NativeAddonEntryTrace, 'assets'>[],
  projectDir: string,
): PackageFiles {
  const candidates = candidatesIn(traces);
  const native = new Set(
    candidates.filter(({ file }) => file.endsWith(ADDON)).map(({ owner }) => owner.root),
  );
  const data = candidates.filter(({ owner }) => !native.has(owner.root));
  const places = placesOf(
    data.map(({ owner }) => owner),
    projectDir,
  );
  const heldAs = (file: string): string | undefined => {
    const owner = ownerOf(file);
    const place = owner === undefined ? undefined : places.get(owner.root);
    return place === undefined ? undefined : [place, ...(owner?.inside ?? [])].join('/');
  };
  const packages = [...groupedBy(data, ({ owner }) => owner.root)].map(([root, own]) => {
    const files = own
      .map(({ file }) => ({ name: heldAs(file) ?? '', filePath: file }))
      .filter(({ name }) => isVfsName(name))
      .toSorted((a, b) => a.name.localeCompare(b.name));
    return { name: own[0]?.owner.name ?? '', root, files };
  });
  return {
    packages: packages.toSorted((a, b) => a.root.localeCompare(b.root)),
    placeOf(file) {
      const name = heldAs(file);
      return name === undefined ? undefined : `${BUNDLE_ROOT}/${name}`;
    },
    nameOf(file) {
      const { name, inside } = ownerOf(file) ?? { name: path.basename(file), inside: [] };
      return heldAs(file) ?? [name, ...inside].join('/');
    },
  };
}

/**
 * The files the Function carries for the packages in it: those of a package whose code `chunks`
 * hold, which may read them, and those of one whose name that code says, which is the application
 * reading them itself. Not a file the bundler has read into the code already (a JSON a `require`
 * names).
 */
export function carriedFiles(
  files: PackageFiles,
  chunks: readonly Pick<OutputChunk, 'code' | 'modules'>[],
): TracedFile[] {
  if (files.packages.length === 0) return [];
  const bundled = new Set(chunks.flatMap((chunk) => Object.keys(chunk.modules)));
  const owners = new Set([...bundled].map((file) => ownerOf(file)?.root));
  const isNamed = (name: string): boolean =>
    name.split('/').every((part) => chunks.some(({ code }) => code.includes(part)));
  return files.packages
    .filter(({ name, root }) => owners.has(root) || isNamed(name))
    .flatMap((each) => each.files.filter(({ filePath }) => !bundled.has(filePath)));
}
