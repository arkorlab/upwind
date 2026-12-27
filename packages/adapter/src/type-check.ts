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
 * that said of imports is noted beside it: once it says something else, or a record has no note of
 * its own, the types are checked from nothing.
 *
 * What it says is in few places: `tsconfig.json`, with what that extends, and how the packages that
 * are the repository's own name their files and are named to each other. A package is any directory
 * with a `package.json` that a file of the record is in, or that is linked from one. Which files
 * there are is not among them. A file that is new or gone is one that nothing referred to before, or
 * does now.
 *
 * A package that nothing links is known by the record alone, which the check writes. So the note of
 * it is written once the check is over, as the process of the build ends.
 */

const NODE_MODULES = 'node_modules';

/** Under the build's directory. Next.js names the file, and TypeScript writes it. */
const RECORD = path.join('cache', '.tsbuildinfo');

/** Beside a record: what is noted of it, as `whereImportsLead` has that. */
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

/** When a file was written or put where it is, or something was put in or taken out of a directory. */
function changedMs(file: string): number | undefined {
  const found = statSync(file, { throwIfNoEntry: false });
  return found && Math.max(found.ctimeMs, found.mtimeMs);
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

/** The configuration that a package has under its own name, by the `tsconfig` of its `package.json`. */
function namedIn(manifest: string): string[] {
  const { tsconfig } = JSON.parse(readFileSync(manifest, 'utf8')) as { readonly tsconfig?: string };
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
 * Those that lead to another name: an alias (`"a": "npm:b@1"`), and the packages of the repository,
 * each a directory of its own. Any other name can lead to no file that a second one leads to.
 */
function renamedIn(modules: string): Link[] {
  return linksIn(modules)
    .filter(([name, target]) => !target.endsWith(path.join(path.sep, NODE_MODULES, name)))
    .toSorted(([first], [second]) => (first < second ? -1 : 1));
}

/**
 * These directories, and those of the packages of the repository that any of them has a link to, each
 * with the links of its `node_modules` that `renamedIn` names.
 */
function linkedFrom(
  directories: readonly string[],
  known = new Map<string, readonly Link[]>(),
): Map<string, readonly Link[]> {
  for (const directory of directories) {
    if (known.has(directory)) continue;
    const links = renamedIn(path.join(directory, NODE_MODULES));
    known.set(directory, links);
    for (const [, target] of links) {
      if (!target.split(path.sep).includes(NODE_MODULES)) linkedFrom(upwards(target), known);
    }
  }
  return known;
}

/** What a `package.json` says of which file an import leads to. */
function exportsOf(directory: string): unknown {
  const text = textOf(path.join(directory, 'package.json'));
  if (text === undefined) return undefined;
  const said = JSON.parse(text) as Record<string, unknown>;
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
function namesIn(text: string): readonly string[] {
  let said: { readonly fileNames?: string[]; readonly program?: { readonly fileNames: string[] } };
  try {
    said = JSON.parse(text) as typeof said;
  } catch {
    return [];
  }
  // TypeScript had them a level down until 5.6.
  const names = said.fileNames ?? said.program?.fileNames;
  if (names === undefined) throw new Error('a record of a type check that names no files');
  return names;
}

/**
 * The files a record is about that are the repository's own, as this checkout has them: `built` is
 * where it keeps the record, by which that names them. The types that Next.js writes with a build
 * are there too, under a `package.json` of the build's, and a new worktree has neither.
 */
function sourcesIn(text: string, built: string): string[] {
  const from = path.dirname(path.join(built, RECORD));
  return namesIn(text)
    .filter((name) => !name.includes(`${NODE_MODULES}/`))
    .map((name) => path.resolve(from, name))
    .filter((file) => !isUnder(built, file));
}

/** Adds a directory and each above it up to `root`, or up to the disk's where it is not under that. */
function addUpwards(directory: string, root: string, known: Set<string>): void {
  if (known.has(directory)) return;
  known.add(directory);
  if (directory !== root) addUpwards(path.dirname(directory), root, known);
}

/** Where the imports of the files of a record lead, as a checkout says it now. */
interface Leading {
  /**
   * What says it: each file of the project's configuration, and each directory that may be a
   * package's, with a text that is the same in every checkout that says the same.
   */
  readonly said: ReadonlyMap<string, string>;
  /** What is noted of the record it is so for: a hash of the two. Empty where there is no record. */
  readonly noted: string;
}

type Reading = (record: string) => Leading;

function compare(first: string, second: string): number {
  return first < second ? -1 : 1;
}

/**
 * Reads it of the project in `projectDir`, for the records of its builds in `distDir`. Throws where
 * it cannot be told, as where there is no `tsconfig.json`, or one that extends what is not there.
 */
function whereImportsLead(
  projectDir: string,
  distDir: string,
  tsconfig = 'tsconfig.json',
): Reading {
  const project = realpathSync.native(projectDir);
  const built = path.join(project, path.relative(projectDir, distDir));
  const above = upwards(project);
  const root = above.at(-1) ?? project;
  const placeOf = (file: string): string =>
    file === root || isUnder(root, file) ? path.relative(root, file) : file;
  const configuration = [...configurationOf(path.resolve(project, tsconfig))].map(
    ([file, text]): [string, string] => [file, JSON.stringify([placeOf(file), text])],
  );
  const packages = linkedFrom(above);
  const saidIn = (directory: string, links: readonly Link[]): string => {
    const leading = links.map(([name, target]) => [name, placeOf(target)]);
    return JSON.stringify([placeOf(directory), exportsOf(directory), leading]);
  };

  return (record) => {
    const text = textOf(record);
    const sources = sourcesIn(text ?? '', built);
    const directories = new Set<string>();
    for (const file of sources) addUpwards(path.dirname(file), root, directories);
    const linked = linkedFrom([...directories], new Map(packages));
    const said = new Map(configuration);
    for (const [directory, links] of linked) said.set(directory, saidIn(directory, links));
    if (text === undefined) return { said, noted: '' };
    const saying = JSON.stringify([...said.values()].toSorted(compare));
    return { said, noted: createHash('sha256').update(saying).update(text).digest('hex') };
  };
}

/** The note beside a record; an empty one where there is none, which is of no record. */
function noteBeside(record: string): string {
  return textOf(noteOf(record)) ?? '';
}

/**
 * Has a worktree without a record take the last one of a checkout that says the same as this one of
 * it, where there is one.
 */
function takeRecord(distDir: string, record: string, read: Reading): void {
  takeLatest(distDir, {
    own: record,
    writtenMs(at) {
      const noted = noteBeside(at);
      return noted !== '' && noted === read(at).noted ? writtenMs(at) : undefined;
    },
    // Not linked: TypeScript writes its next record over this one, which would be over theirs.
    take(from, to) {
      copyFileSync(from, to, constants.COPYFILE_FICLONE);
      const taken = read(to);
      if (noteBeside(from) !== taken.noted) throw new Error('it is being made anew over there');
    },
    starts: 'starts from the type check kept in',
    without: 'checks the types of every file, as the check of another checkout could not be taken',
  });
}

/**
 * Whether a directory has said what it says since before `ms`: nothing of it has been written since,
 * nor in the directory itself where it has no `package.json`, or no `node_modules`, and may have had.
 */
function hasSaidSince(ms: number, directory: string): boolean {
  const modules = path.join(directory, NODE_MODULES);
  const names = existsSync(modules) ? readdirSync(modules) : [];
  const scopes = names
    .filter((name) => name.startsWith('@'))
    .map((name) => path.join(modules, name));
  return [path.join(directory, 'package.json'), modules, ...scopes].every(
    (file) => (changedMs(file) ?? changedMs(directory) ?? ms) < ms,
  );
}

/**
 * Notes of the record that a check has written what was so all the while: what was read as it began,
 * and is so now. A package that files have come to be in with it was not read then, as none that
 * nothing links is in the first build of a checkout. It counts where nothing of it has been written
 * since the check began, which was at `ms`. Where one thing is another, the record is left with a
 * note that is not of it, and the next build checks everything.
 */
function noteCheck(record: string, ms: number, before: Leading, now: Leading): void {
  const isAsItWas = [...now.said].every(([at, text]) => {
    const then = before.said.get(at);
    return then === undefined ? hasSaidSince(ms, at) : then === text;
  });
  if (isAsItWas) writeFileSync(noteOf(record), now.noted);
}

/**
 * Has the type check of a build that begins start from a record that holds for it, or from none, and
 * the one that it writes be noted as the build ends.
 *
 * Its own is one of the build before. A new worktree has none, and Next.js, which can have its first
 * build start from Turbopack's cache in another checkout of the repository
 * (`experimental.turbopackSeedCacheFromWorktree`), takes that cache alone: every type was checked
 * again, of every package too, which is 11 seconds of 29 in a chat application, and 4 with a record.
 * So where the project has set that, the record comes along.
 */
export function beginTypeCheck(
  config: Pick<BuildContext['config'], 'experimental' | 'typescript'>,
  projectDir: string,
  distDir: string,
): void {
  const { ignoreBuildErrors, tsconfigPath } = orDefault<
    Partial<BuildContext['config']['typescript']>
  >(config.typescript, {});
  if (ignoreBuildErrors === true) return;
  const record = path.join(distDir, RECORD);
  const note = noteOf(record);
  try {
    const read = whereImportsLead(projectDir, distDir, tsconfigPath);
    const own = read(record);
    const noted = noteBeside(record) === own.noted ? own.noted : '';
    if (noted === '') {
      // The note before the record: another checkout may be reading the two.
      remove(note);
      remove(record);
    }
    if (startsFromAnother(config)) takeRecord(distDir, record, read);
    mkdirSync(path.dirname(note), { recursive: true });
    // In every build, for what is written later to have a later time than this, by the disk's clock.
    writeFileSync(note, noted);
    const beganMs = writtenMs(note) ?? 0;
    // And not where the adapter hears that a build is done: one that finds a type error is over
    // before that, and is run again as soon as the error is mended.
    process.once('exit', () => {
      try {
        const now = whereImportsLead(projectDir, distDir, tsconfigPath)(record);
        noteCheck(record, beganMs, own, now);
      } catch {
        // The next build checks everything.
      }
    });
  } catch {
    // Where imports lead cannot be told, or not be noted: the check is TypeScript's own affair.
    discard(note);
  }
}
