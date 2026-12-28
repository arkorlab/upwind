import { createHash } from 'node:crypto';
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { parse as parseJsonc } from 'jsonc-parser';

import { type BuildContext, orDefault } from './collect.ts';
import { isUnder } from './fs.ts';
import { startsFromAnother, takeLatest } from './worktree-files.ts';

/**
 * TypeScript's record of a type check, which the next one starts from: when it is of use, and to which
 * checkout.
 *
 * TypeScript checks a file again where its text is another than in the record, or where it refers to
 * other files. An import that has come to lead to another file is neither, where the same file refers
 * to that one as well: with `a.ts` and `b.ts` both imported beside it, an alias moved from the one to
 * the other goes unseen, and so does the type error it makes. TypeScript 5.8, 6.0 and 7.0 all pass
 * it. So a record holds for the configuration that every check it came of was made with, and what
 * that said of imports is kept beside it: once it says something else, or a record has nothing
 * beside it, the types are checked from nothing.
 *
 * What it says is in few places: `tsconfig.json`, with what that extends, and how workspace and
 * installed packages name their files and are named to each other. A package is any directory
 * with a `package.json` that a file of the record is in, or that is linked from one. Which files
 * there are is not among them. A file that is new or gone is one that nothing referred to before, or
 * does now.
 */

const NODE_MODULES = 'node_modules';

/** Under the build's directory. Next.js names the file, and TypeScript writes it. */
const RECORD = path.join('cache', '.tsbuildinfo');

/** Beside a record: what its configuration says of where imports lead, as `whereImportsLead` has it. */
function noteOf(record: string): string {
  return path.join(path.dirname(record), 'upwind', 'type-check');
}

function textOf(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

function writtenMs(file: string): number | undefined {
  return statSync(file, { throwIfNoEntry: false })?.mtimeMs;
}

/** Removes a file that may not be there, or be under something that is no directory. */
function remove(file: string): void {
  if (existsSync(file)) rmSync(file);
}

function discard(file: string): void {
  try {
    remove(file);
  } catch {
    // In a cache that cannot be written to, which TypeScript writes no record to either.
  }
}

/** The directories from this one up to the root of its checkout, or of the disk where it is in none. */
function upwards(directory: string): string[] {
  const parent = path.dirname(directory);
  const last = parent === directory || existsSync(path.join(directory, '.git'));
  return last ? [directory] : [directory, ...upwards(parent)];
}

/** The file that `name` is, as `from` would require it, where there is one. */
function required(from: string, name: string): string[] {
  try {
    return [createRequire(from).resolve(name)];
  } catch {
    return [];
  }
}

/** TypeScript accepts a leading UTF-8 BOM in package manifests. */
function packageJson(file: string): Record<string, unknown> {
  const text = readFileSync(file, 'utf8');
  return JSON.parse(text.startsWith('\u{FEFF}') ? text.slice(1) : text) as Record<string, unknown>;
}

/** The configuration that a package has under its own name, by the `tsconfig` of its `package.json`. */
function namedIn(manifest: string): string[] {
  const { tsconfig } = packageJson(manifest) as { readonly tsconfig?: string };
  return tsconfig === undefined ? [] : [path.join(path.dirname(manifest), tsconfig)];
}

/**
 * What `name` is in the `extends` of a `tsconfig.json`: the file of that name beside it, or one of a
 * package. Of a package it is each file that it can be, one of which TypeScript reads.
 */
function extended(from: string, name: string): string[] {
  if (name.startsWith('./') || name.startsWith('../') || path.isAbsolute(name)) {
    const file = path.resolve(path.dirname(from), name);
    return [statSync(file, { throwIfNoEntry: false })?.isFile() === true ? file : `${file}.json`];
  }
  const named = required(from, `${name}/package.json`).flatMap((manifest) => namedIn(manifest));
  const files = [...named, name, `${name}.json`, `${name}/tsconfig.json`]
    .flatMap((wanted) => required(from, wanted))
    // A package by its name alone is what it exports, which is code.
    .filter((file) => file.endsWith('.json'));
  if (files.length === 0) throw new Error(`${from} extends ${name}, which is not to be found`);
  return files;
}

/** A `tsconfig.json` and all it extends, each with its text. */
function configurationOf(file: string, read = new Map<string, string>()): Map<string, string> {
  if (read.has(file)) return read;
  const text = readFileSync(file, 'utf8');
  read.set(file, text);
  const parsed = parseJsonc(text) as { readonly extends?: string | readonly string[] } | undefined;
  const above = [parsed?.extends ?? []].flat().flatMap((name) => extended(file, name));
  for (const each of above) configurationOf(each, read);
  return read;
}

/** A name that a `node_modules` has a link for, and where that leads. */
type Link = readonly [name: string, target: string];

/** The links right in a `node_modules`, and in the scopes there, by the names they are imported by. */
function linksIn(directory: string, scope = ''): Link[] {
  const entries = existsSync(directory) ? readdirSync(directory, { withFileTypes: true }) : [];
  return entries.flatMap((entry): Link[] => {
    const name = `${scope}${entry.name}`;
    const at = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) return existsSync(at) ? [[name, realpathSync.native(at)]] : [];
    return scope === '' && name.startsWith('@') ? linksIn(at, `${name}/`) : [];
  });
}

/**
 * Keep aliases and workspace links, plus ordinary pnpm links into packages the record names.
 * Two versions of the same package may both be imported through aliases, and its ordinary
 * name can switch from one to the other without changing any file of the record.
 */
function usedLinks(links: readonly Link[], directories: ReadonlySet<string>): Link[] {
  return links
    .filter(
      ([name, target]) =>
        directories.has(target) || !target.endsWith(path.join(path.sep, NODE_MODULES, name)),
    )
    .toSorted(([first], [second]) => (first < second ? -1 : 1));
}

/** What a `package.json` says of which file an import leads to. */
function exportsOf(directory: string): unknown {
  const file = path.join(directory, 'package.json');
  if (!existsSync(file)) return undefined;
  const said = packageJson(file);
  const fields = [
    'name',
    'type',
    'exports',
    'imports',
    'main',
    'types',
    'typings',
    'typesVersions',
  ];
  return fields.map((field) => said[field]);
}

/** The names a record has for the files it is about; none where it was cut off, and is none. */
function namesIn(record: string): readonly string[] {
  let said: { readonly fileNames?: string[]; readonly program?: { readonly fileNames: string[] } };
  try {
    said = JSON.parse(textOf(record) ?? '') as typeof said;
  } catch {
    return [];
  }
  // TypeScript had them a level down until 5.6.
  const names = said.fileNames ?? said.program?.fileNames;
  if (names === undefined) throw new Error(`${record} names no files`);
  return names;
}

/**
 * Files named by the record in this checkout, including installed declarations. A package can
 * redirect an export between two unchanged declarations. Leave out Next.js's generated types:
 * they live under a manifest that does not exist yet in a new worktree.
 */
function sourcesIn(record: string, built: string): string[] {
  const from = path.dirname(path.join(built, RECORD));
  return namesIn(record)
    .map((name) => path.resolve(from, name))
    .filter((file) => !isUnder(built, file));
}

/** Adds a directory and each above it up to `root`, or up to the disk's where it is not under that. */
function addUpwards(directory: string, root: string, known: Set<string>): void {
  if (known.has(directory)) return;
  known.add(directory);
  if (directory !== root) addUpwards(path.dirname(directory), root, known);
}

/** Resolution inputs visible from one directory before TypeScript starts. */
interface Scope {
  readonly exports: unknown;
  readonly links: readonly Link[];
  readonly workspaces: readonly string[];
}

function scopeOf(directory: string): Scope {
  const links = linksIn(path.join(directory, NODE_MODULES));
  const workspaces = links.flatMap(([, target]) =>
    target.split(path.sep).includes(NODE_MODULES) ? [] : upwards(target),
  );
  return { links, workspaces, exports: exportsOf(directory) };
}

/**
 * The previous record tells us where to look, except on the first check or when a new import
 * reaches a directory for the first time. Look ahead a bounded distance for those, breadth first.
 * On repeat builds skip installed packages here: the record already names the ones in use.
 * If this misses a directory, finish discards only the note. The next build can then snapshot
 * every directory named by the record before throwing the record away and checking afresh.
 */
const EMPTY_SCOPE: Scope = { exports: undefined, links: [], workspaces: [] };
const FIRST_DIRECTORIES = 4096;
const MORE_DIRECTORIES = 128;

function scanDirectory(directory: string, scopes: Map<string, Scope>): string[] {
  try {
    const entries = readdirSync(directory, { withFileTypes: true });
    if (!scopes.has(directory)) {
      const inputs = entries.some(({ name }) => name === 'package.json' || name === NODE_MODULES);
      scopes.set(directory, inputs ? scopeOf(directory) : EMPTY_SCOPE);
    }
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    // An unreadable directory is no reason to lose the check if no file in it is used.
    return [];
  }
}

function lookAhead(start: string, built: string, scopes: Map<string, Scope>, first: boolean): void {
  let left = (first ? FIRST_DIRECTORIES : MORE_DIRECTORIES) - 1;
  let level = [start];
  while (level.length > 0) {
    const next: string[] = [];
    for (const directory of level) {
      const entries = scanDirectory(directory, scopes);
      if (left > 0) {
        const children = entries
          .filter((name) => first || name !== NODE_MODULES)
          .filter((name) => name === '.pnpm' || !name.startsWith('.'))
          .map((name) => path.join(directory, name))
          .filter((child) => child !== built)
          .slice(0, left);
        next.push(...children);
        left -= children.length;
      }
    }
    level = next;
  }
}

/**
 * What the configuration of a project says of where the imports of the files of a record lead, as one
 * hash: the same in every checkout that says the same.
 */
type Saying = (record: string) => string;

/**
 * Reads that of the project in `projectDir`, for the records of its builds in `distDir`. Throws where
 * it cannot be told, as where there is no `tsconfig.json`, or one that extends what is not there.
 */
function whereImportsLead(projectDir: string, distDir: string, tsconfig = 'tsconfig.json') {
  const project = realpathSync.native(projectDir);
  const built = path.join(project, path.relative(projectDir, distDir));
  const above = upwards(project);
  const root = above.at(-1) ?? project;
  const placeOf = (file: string): string =>
    file === root || isUnder(root, file) ? path.relative(root, file) : file;
  const configuration = [...configurationOf(path.resolve(project, tsconfig))].map(
    ([file, text]) => [placeOf(file), text],
  );
  const scopes = new Map<string, Scope>();
  let sealed = false;
  const read = (directory: string): Scope => {
    const known = scopes.get(directory);
    if (known !== undefined) return known;
    if (sealed) throw new Error(`No pre-check inputs for ${directory}`);
    const scope = scopeOf(directory);
    scopes.set(directory, scope);
    return scope;
  };

  const sayingOf: Saying = (record) => {
    const directories = new Set(above);
    for (const file of sourcesIn(record, built)) addUpwards(path.dirname(file), root, directories);
    const include = (directory: string): void => {
      for (const linked of read(directory).workspaces) {
        if (directories.has(linked)) continue;
        directories.add(linked);
        include(linked);
      }
    };
    const direct = [...directories];
    for (const directory of direct) include(directory);
    const said = [...directories]
      .map((directory) => {
        const scope = read(directory);
        const links = usedLinks(scope.links, directories);
        return {
          at: placeOf(directory),
          exports: scope.exports,
          links: links.map(([name, target]) => [name, placeOf(target)]),
        };
      })
      .filter(({ exports, links }) => exports !== undefined || links.length > 0)
      .toSorted(({ at: first }, { at: second }) => (first < second ? -1 : 1));
    // Earlier notes could include edits made after the check. Never accept one of those.
    return createHash('sha256')
      .update(JSON.stringify(['pre-check', configuration, said]))
      .digest('hex');
  };
  return {
    sayingOf,
    seal: (first: boolean) => {
      // Never walk from the root of the disk in a project outside a Git checkout.
      lookAhead(path.dirname(root) === root ? project : root, built, scopes, first);
      sealed = true;
    },
  };
}

/**
 * Has a worktree without a record take the last one of a checkout that says the same as this one of
 * it, and returns what that is; nothing where there is none.
 */
function takeRecord(distDir: string, record: string, sayingOf: Saying): string | undefined {
  let taken: string | undefined;
  takeLatest(distDir, {
    own: record,
    writtenMs(at) {
      const noted = textOf(noteOf(at));
      return noted !== undefined && noted === sayingOf(at) ? writtenMs(at) : undefined;
    },
    // Not linked: TypeScript writes its next record over this one, which would be over theirs. Where a
    // build over there is writing one just now, this is the beginning of it, which TypeScript ignores.
    take(from, to) {
      copyFileSync(from, to, constants.COPYFILE_FICLONE);
      taken = sayingOf(to);
      if (textOf(noteOf(from)) !== taken) throw new Error('it is being made anew over there');
    },
    starts: 'starts from the type check kept in',
    without: 'checks the types of every file, as the check of another checkout could not be taken',
  });
  return taken;
}

/**
 * Has the type check of a build that begins start from a record that holds for it, or from none.
 *
 * Its own is one of the build before. A new worktree has none, and Next.js, which can have its first
 * build start from Turbopack's cache in another checkout of the repository
 * (`experimental.turbopackSeedCacheFromWorktree`), takes that cache alone: every type was checked
 * again, of every package too, which is 11 seconds of 29 in a chat application, and 4 with a record.
 * So where the project has set that, the record comes along.
 *
 * The returned function finishes the note once TypeScript has written its new record. A first build
 * has no file list at the start, and a later one may have added a relative import into a package
 * that no workspace link names. Only the new record tells us to include that package.
 */
export function beginTypeCheck(
  config: Pick<BuildContext['config'], 'experimental' | 'typescript'>,
  projectDir: string,
  distDir: string,
): (() => void) | undefined {
  const { ignoreBuildErrors, tsconfigPath } = orDefault<
    Partial<BuildContext['config']['typescript']>
  >(config.typescript, {});
  if (ignoreBuildErrors === true) return undefined;
  const record = path.join(distDir, RECORD);
  const note = noteOf(record);
  try {
    const { sayingOf, seal } = whereImportsLead(projectDir, distDir, tsconfigPath);
    const first = !existsSync(record);
    const now = sayingOf(record);
    if (textOf(note) !== now) {
      // The note before the record: another checkout may be reading the two.
      remove(note);
      remove(record);
    }
    const taken = startsFromAnother(config) ? takeRecord(distDir, record, sayingOf) : undefined;
    mkdirSync(path.dirname(note), { recursive: true });
    const initial = taken ?? now;
    writeFileSync(note, initial);
    const before = writtenMs(record);
    seal(first && before === undefined);
    return () => {
      try {
        const after = writtenMs(record);
        if (after === undefined || after === before) return;
        const finished = sayingOf(record);
        if (finished !== initial) writeFileSync(note, finished);
      } catch {
        discard(note);
      }
    };
  } catch {
    // TypeScript would still trust its local record even without our note. Check from scratch.
    discard(note);
    discard(record);
    return undefined;
  }
}
