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
 * that said of imports is kept beside it: once it says something else, the types are checked from
 * nothing.
 *
 * What it says is in few places: `tsconfig.json`, with what that extends, and how the packages that
 * are the repository's own name their files and are named to each other. Which files there are is
 * not among them. A file that is new or gone is one that nothing referred to before, or does now.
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

function discard(file: string): void {
  try {
    rmSync(file, { force: true });
  } catch {
    // Under something that is no directory: not there.
  }
}

/** The directories from this one up to the root of its checkout, or of the disk where it is in none. */
function upwards(directory: string): string[] {
  const parent = path.dirname(directory);
  const last = parent === directory || existsSync(path.join(directory, '.git'));
  return last ? [directory] : [directory, ...upwards(parent)];
}

/** The file that `name` is in the `extends` of a `tsconfig.json`: one beside it, or one of a package. */
function extended(from: string, name: string): string {
  if (name.startsWith('./') || name.startsWith('../') || path.isAbsolute(name)) {
    const file = path.resolve(path.dirname(from), name);
    return statSync(file, { throwIfNoEntry: false })?.isFile() === true ? file : `${file}.json`;
  }
  const packages = createRequire(from);
  for (const wanted of [name, `${name}.json`, `${name}/tsconfig.json`]) {
    try {
      const file = packages.resolve(wanted);
      // A package by its name alone is what it exports, which is code.
      if (file.endsWith('.json')) return file;
    } catch {
      // The next one, or none.
    }
  }
  throw new Error(`${from} extends ${name}, which is not to be found`);
}

/** A `tsconfig.json` and all it extends, each with its text. */
function configurationOf(file: string, read = new Map<string, string>()): Map<string, string> {
  if (read.has(file)) return read;
  const text = readFileSync(file, 'utf8');
  read.set(file, text);
  const parsed = parseJsonc(text) as { readonly extends?: string | readonly string[] } | undefined;
  const names = [parsed?.extends ?? []].flat();
  for (const name of names) configurationOf(extended(file, name), read);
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

/**
 * What the configuration of the project in `projectDir` says of where imports lead, as one hash: the
 * same in every checkout that says the same. Throws where that cannot be told, as where there is no
 * `tsconfig.json`, or one that extends what is not there.
 */
function whereImportsLead(projectDir: string, tsconfig = 'tsconfig.json'): string {
  const project = realpathSync.native(projectDir);
  const above = upwards(project);
  const root = above.at(-1) ?? project;
  const placeOf = (file: string): string =>
    file === root || isUnder(root, file) ? path.relative(root, file) : file;
  const configuration = [...configurationOf(path.resolve(project, tsconfig))].map(
    ([file, text]) => [placeOf(file), text],
  );
  const packages = [...linkedFrom(above)].map(([directory, links]) => {
    return [
      placeOf(directory),
      exportsOf(directory),
      links.map(([name, target]) => [name, placeOf(target)]),
    ];
  });
  return createHash('sha256')
    .update(JSON.stringify([configuration, packages]))
    .digest('hex');
}

/** Has a worktree without a record take the last one of a checkout that says the same as this one. */
function takeRecord(distDir: string, record: string, now: string): void {
  const saysTheSame = (at: string): boolean => textOf(noteOf(at)) === now;
  takeLatest(distDir, {
    own: record,
    writtenMs: (at) => (saysTheSame(at) ? writtenMs(at) : undefined),
    // Not linked: TypeScript writes its next record over this one, which would be over theirs. Where a
    // build over there is writing one just now, this is the beginning of it, which TypeScript ignores.
    take(from, to) {
      copyFileSync(from, to, constants.COPYFILE_FICLONE);
      if (!saysTheSame(from)) throw new Error('it is being made anew over there');
    },
    starts: 'starts from the type check kept in',
    without: 'checks the types of every file, as the check of another checkout could not be taken',
  });
}

/**
 * Has the type check of a build that begins start from a record that holds for it, or from none.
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
  const takes = startsFromAnother(config);
  try {
    const now = whereImportsLead(projectDir, tsconfigPath);
    const before = textOf(note);
    if (before !== now) {
      // Before the record, and written after it: another checkout may be reading the two.
      if (before !== undefined) rmSync(note, { force: true });
      if (existsSync(record)) {
        // One without a note is of a build that wrote none. It is as good as TypeScript takes it to
        // be, which is what a build without this adapter has, but not known to be right elsewhere.
        if (before === undefined && !takes) return;
        rmSync(record, { force: true });
      }
    }
    if (takes) takeRecord(distDir, record, now);
    mkdirSync(path.dirname(note), { recursive: true });
    writeFileSync(note, now);
  } catch {
    // Where imports lead cannot be told, or not be noted: the check is TypeScript's own affair.
    discard(note);
  }
}
