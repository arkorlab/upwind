import { createHash } from 'node:crypto';
import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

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
 * What it says is in few places: `tsconfig.json`, with what that extends, and how workspace and
 * installed packages name their files and are named to each other. A package is any directory
 * with a `package.json` that a file of the record is in, or that is linked from one. Which files
 * there are is not among them. A file that is new or gone is one that nothing referred to before, or
 * does now.
 *
 * Which packages those are is said by the record alone, and the check writes that. So the note of a
 * record is written once the check is over, as the process of the build ends.
 */

const NODE_MODULES = 'node_modules';

/** Under the build's directory. Next.js names the file, and TypeScript writes it. */
const RECORD = path.join('cache', '.tsbuildinfo');

/** Under it as well: what Next.js has a build take, for there to be one at a time. */
const LOCK = 'lock';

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

/**
 * When a file was written or put where it is, or something was put in or taken out of a directory;
 * nothing where there is none. Of a link that is when it was made as well: it may have led elsewhere
 * until then. Throws where no time tells: of a link to what is gone, or to what another link leads to.
 */
function changedMs(file: string): number | undefined {
  const own = lstatSync(file, { throwIfNoEntry: false });
  if (own === undefined) return undefined;
  const last = Math.max(own.ctimeMs, own.mtimeMs);
  if (!own.isSymbolicLink()) return last;
  const target = path.resolve(realpathSync.native(path.dirname(file)), readlinkSync(file));
  if (realpathSync.native(file) !== target) throw new Error(`${file} leads by another link`);
  const found = statSync(target);
  return Math.max(last, found.ctimeMs, found.mtimeMs);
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

/** Puts a record in the place of its note, by which TypeScript does not start from it, or removes it. */
function setAside(record: string, note: string): void {
  try {
    renameSync(record, note);
  } catch {
    discard(record);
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

/**
 * What a `package.json` says of which file an import leads to. As text, for the first of the
 * conditions there that holds is the one that counts.
 */
function exportsOf(directory: string): string | undefined {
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
  return JSON.stringify(fields.map((field) => said[field]));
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
 * Files named by the record in this checkout, including installed declarations. A package can
 * redirect an export between two unchanged declarations. Leave out Next.js's generated types:
 * they live under a manifest that does not exist yet in a new worktree.
 */
function sourcesIn(text: string, built: string): string[] {
  const from = path.dirname(path.join(built, RECORD));
  return namesIn(text)
    .map((name) => path.resolve(from, name))
    .filter((file) => !isUnder(built, file));
}

/** Adds a directory and each above it up to `root`, or up to the disk's where it is not under that. */
function addUpwards(directory: string, root: string, known: Set<string>): void {
  if (known.has(directory)) return;
  known.add(directory);
  if (directory !== root) addUpwards(path.dirname(directory), root, known);
}

/** What one directory says of where imports lead. */
interface Scope {
  readonly exports: string | undefined;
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

/** What says where the imports of a project lead, each file and directory as it was when first read. */
interface Reading {
  /** Its `tsconfig.json` and all that extends, each with its text. */
  readonly configuration: ReadonlyMap<string, string>;
  /** Each directory that the files of a record it was asked about are in, or are led to by a link. */
  readonly scopes: ReadonlyMap<string, Scope>;
  /**
   * What is noted of a record: a hash of the record, and of what is said of the files it is about,
   * which is the same in every checkout that says the same. Nothing where there is no record.
   */
  readonly noteFor: (record: string) => string | undefined;
}

/**
 * Reads that of the project in `projectDir`, for the records of its builds in `distDir`. Throws where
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
  const configuration = configurationOf(path.resolve(project, tsconfig));
  const scopes = new Map<string, Scope>();
  const read = (directory: string): Scope => {
    const known = scopes.get(directory);
    if (known !== undefined) return known;
    const scope = scopeOf(directory);
    scopes.set(directory, scope);
    return scope;
  };

  const noteFor = (record: string): string | undefined => {
    const text = textOf(record);
    const directories = new Set(above);
    const sources = sourcesIn(text ?? '', built);
    for (const file of sources) addUpwards(path.dirname(file), root, directories);
    const include = (directory: string): void => {
      for (const linked of read(directory).workspaces) {
        if (directories.has(linked)) continue;
        directories.add(linked);
        include(linked);
      }
    };
    const direct = [...directories];
    for (const directory of direct) include(directory);
    if (text === undefined) return undefined;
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
    const configured = [...configuration].map(([file, its]) => [placeOf(file), its]);
    return createHash('sha256')
      .update(JSON.stringify([configured, said]))
      .update(text)
      .digest('hex');
  };
  return { configuration, scopes, noteFor };
}

/** What a `node_modules` or a scope in one has by names that packages go by, which `.cache` is not. */
function packagesIn(directory: string): string[] {
  return readdirSync(directory)
    .filter((name) => !name.startsWith('.'))
    .map((name) => path.join(directory, name));
}

/**
 * Whether a directory has said what it says since before `ms`: nothing of that has been written since,
 * and nothing put in the directory or taken out, which a `package.json` or `node_modules` that is not
 * there may have been. Nor was the directory itself put in the place of another. One that is gone has
 * nothing to say, as none of the files that it was asked for are left.
 *
 * Its packages are asked one by one, as a link among them may lead to another link, wherever that is.
 */
function hasSaidSince(ms: number, directory: string): boolean {
  const modules = path.join(directory, NODE_MODULES);
  const packages = existsSync(modules) ? packagesIn(modules) : [];
  const scoped = packages
    .filter((file) => path.basename(file).startsWith('@'))
    .flatMap((scope) => packagesIn(scope));
  const manifest = path.join(directory, 'package.json');
  return [directory, manifest, modules, ...packages, ...scoped].every(
    (file) => (changedMs(file) ?? 0) < ms,
  );
}

/**
 * Whether what is said now was said all the while since a build began, at `beganMs`: it is what was
 * read `before` that. A package that files came to be in with this check was not read then, as few
 * are in the first build of a checkout. It counts where nothing of it has been written since.
 *
 * Nor is the configuration to have been written since, by which it may have said something else for a
 * while. That is not asked of a `package.json` that was read before: Contentlayer, for one, writes
 * its own anew in every build.
 */
function isAsItWas(before: Reading, now: Reading, beganMs: number): boolean {
  return (
    isDeepStrictEqual(before.configuration, now.configuration) &&
    [...now.configuration].every(([file]) => (changedMs(file) ?? beganMs) < beganMs) &&
    [...now.scopes].every(([directory, scope]) => {
      const then = before.scopes.get(directory);
      return then === undefined ? hasSaidSince(beganMs, directory) : isDeepStrictEqual(then, scope);
    })
  );
}

/**
 * Has a worktree without a record take the last one of a checkout that says the same as this one of
 * it, and returns what is noted of that; nothing where there is none.
 */
function takeRecord(distDir: string, record: string, reading: Reading): string | undefined {
  let taken: string | undefined;
  takeLatest(distDir, {
    own: record,
    writtenMs(at) {
      const noted = textOf(noteOf(at));
      return noted !== undefined && noted === reading.noteFor(at) ? writtenMs(at) : undefined;
    },
    // Not linked: TypeScript writes its next record over this one, which would be over theirs.
    take(from, to) {
      copyFileSync(from, to, constants.COPYFILE_FICLONE);
      const noted = reading.noteFor(to);
      if (textOf(noteOf(from)) !== noted) throw new Error('it is being made anew over there');
      taken = noted;
    },
    starts: 'starts from the type check kept in',
    without: 'checks the types of every file, as the check of another checkout could not be taken',
  });
  return taken;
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
  const lock = path.join(distDir, LOCK);
  try {
    const before = whereImportsLead(projectDir, distDir, tsconfigPath);
    let noted = before.noteFor(record);
    if (noted === undefined || textOf(note) !== noted) {
      // Where this is no note but a record that could not be noted, the directories it is about are
      // read now, before the next check. What was made anew in one of them does not matter then.
      before.noteFor(note);
      // The note before the record: another checkout may be reading the two.
      remove(note);
      remove(record);
      noted = startsFromAnother(config) ? takeRecord(distDir, record, before) : undefined;
    }
    mkdirSync(path.dirname(note), { recursive: true });
    // In every build, for what is written later to have a later time than this, by the disk's clock.
    writeFileSync(note, noted ?? '');
    const beganMs = writtenMs(note) ?? 0;
    const recordedMs = writtenMs(record);
    // And not where the adapter hears that a build is done: one that finds a type error is over
    // before that, and is run again as soon as the error is mended.
    process.once('exit', () => {
      try {
        // Next.js refuses a build while another is at work, which took the lock before this one began.
        // The record that came since is of that one's check, and for that one to note.
        if ((writtenMs(lock) ?? beganMs) < beganMs) return;
        if (writtenMs(record) === recordedMs) return;
        const now = whereImportsLead(projectDir, distDir, tsconfigPath);
        const made = now.noteFor(record);
        if (made !== undefined && isAsItWas(before, now, beganMs)) {
          writeFileSync(note, made);
          return;
        }
      } catch {
        // What cannot be read cannot be noted either.
      }
      // Not left where it is for the next build to throw away: one that waits for this one to end has
      // begun already, and starts from what is there.
      setAside(record, note);
    });
  } catch {
    // TypeScript would still trust its local record even without our note. Check from scratch.
    discard(note);
    discard(record);
  }
}
