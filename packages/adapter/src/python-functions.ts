import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { compareCodeUnits } from '@stayingupwind/core/util';
import { parse as parseToml } from 'smol-toml';

import { definesPythonEntry } from './python-source.ts';

/**
 * Python Functions, as Vercel finds them in a Next.js project: each `.py` file under `api/` that
 * defines a top-level `app`, `application` or `handler`, outside a directory or file whose name
 * starts with `_` or `.`, and outside `node_modules`. A file that defines none of them is a module
 * the functions import (`api/_http.py`, `api/models.py`), not a function.
 *
 * - `api/x.py` answers `/api/x`; `api/x/index.py` answers `/api/x` and `/api/x/index`.
 * - The Python version and the dependency manifest are those Vercel's Python builder chooses for
 *   the file: the nearest `.python-version`, else the nearest `requires-python`, else
 *   `Pipfile.lock`, read from the file's directory up to the project's; and the nearest of
 *   `pyproject.toml`, `Pipfile.lock`, `Pipfile` and the `requirements` files.
 */

/** The directory Python Functions are in, relative to the project. */
export const PYTHON_FUNCTIONS_DIRECTORY = 'api';

/**
 * The versions a function runs on, the one taken where nothing asks for another first, then the
 * rest from the most recent: a constraint takes the first it allows, as Vercel's does. 3.15 is the
 * last, as it is there: a range with no end, `>=3.13`, does not move the projects that have one to
 * a version they may never have run on.
 */
export const PYTHON_VERSION_PREFERENCE = ['3.12', '3.14', '3.13', '3.15'] as const;
export type PythonVersion = (typeof PYTHON_VERSION_PREFERENCE)[number];
export const DEFAULT_PYTHON_VERSION: PythonVersion = '3.12';

/** The files a function's dependencies are declared in, in the order one is taken over another. */
export const PYTHON_MANIFESTS = [
  'pyproject.toml',
  'Pipfile.lock',
  'Pipfile',
  'requirements.frozen.txt',
  'requirements-frozen.txt',
  'requirements.txt',
  'requirements.in',
  'requirements/prod.txt',
] as const;

const SKIPPED_DIRECTORY = 'node_modules';

export interface PythonFunctionFile {
  /** The file, relative to the project, with `/` separators. */
  readonly file: string;
  /** The pathnames it answers. */
  readonly pathnames: readonly string[];
}

/** Whether a name is one Vercel leaves out of `api/`: a `_` or `.` prefix, or `node_modules`. */
function skipped(name: string): boolean {
  return name.startsWith('_') || name.startsWith('.') || name === SKIPPED_DIRECTORY;
}

/** The pathnames a function's file answers: its path without `.py`, and its directory's for `index`. */
export function pythonPathnames(file: string): readonly string[] {
  const route = `/${file.slice(0, -'.py'.length)}`;
  const index = '/index';
  return route.endsWith(index) ? [route.slice(0, -index.length), route] : [route];
}

/** A segment of a pathname that a Next.js route would read as dynamic: `[id]`, `[...slug]`. */
export function dynamicSegment(file: string): string | undefined {
  return file.split('/').find((segment) => segment.includes('[') || segment.includes(']'));
}

async function exists(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

/**
 * What is read of a file or a directory `readdir` found, by its name relative to the project. That
 * has U+FFFD for what is not UTF-8 in a name on the disk, and nothing is found by it: no path in the
 * artifact or the bundle could say such a name either.
 */
export async function readNamed<T>(name: string, reading: Promise<T>): Promise<T> {
  try {
    return await reading;
  } catch (error) {
    const missing = error instanceof Error && 'code' in error && error.code === 'ENOENT';
    if (!missing || !name.includes('\u{FFFD}')) throw error;
    throw new Error(
      `@stayingupwind/adapter: ${name}: a file or directory whose name is not UTF-8 cannot be in the Python Functions' artifact. Rename it.`,
      { cause: error },
    );
  }
}

/** The project's Python Functions, in the order of their files. */
export async function findPythonFunctions(projectDir: string): Promise<PythonFunctionFile[]> {
  const found: PythonFunctionFile[] = [];
  async function visit(relative: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(path.join(projectDir, relative), { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((left, right) => compareCodeUnits(left.name, right.name));
    for (const entry of entries) {
      if (skipped(entry.name)) continue;
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        await visit(child);
      } else if (entry.isFile() && entry.name.endsWith('.py')) {
        const reading = readFile(path.join(projectDir, child), 'utf8');
        const source = await readNamed(child, reading);
        if (definesPythonEntry(source))
          found.push({ file: child, pathnames: pythonPathnames(child) });
      }
    }
  }
  await visit(PYTHON_FUNCTIONS_DIRECTORY);
  return found;
}

/** The directories from a function's own up to the project's, nearest first. */
function directoriesOf(file: string): string[] {
  const directories: string[] = [];
  let directory = path.posix.dirname(file);
  for (;;) {
    directories.push(directory);
    if (directory === '.' || directory === '') break;
    directory = path.posix.dirname(directory);
  }
  return directories;
}

/** A version as major and minor, the only parts a constraint is read to. */
type MajorMinor = readonly [number, number];

const VERSION = /^v?(\d+)(?:\.(\d+))?/u;
const CLAUSE = /^(===|==|!=|<=|>=|~=|<|>)?\s*(v?[\d.*]+)$/u;
/** A bound of the major version alone, `3` or `3.*`. */
const MAJOR_ONLY = /^v?\d+(?:\.\*)?$/u;
/** A prefix match of the major version alone, `3.*`. */
const MAJOR_PREFIX = /^v?\d+\.\*$/u;

/** A version to its minor, a missing minor read as 0, as PEP 440 pads a release with zeros. */
function parseVersion(text: string): MajorMinor | undefined {
  const match = VERSION.exec(text.trim());
  return match === null ? undefined : [Number(match[1]), Number(match[2] ?? 0)];
}

function compare(left: MajorMinor, right: MajorMinor): number {
  return left[0] === right[0] ? left[1] - right[1] : left[0] - right[0];
}

/** What each operator asks of a version's order against its bound, to the minor version. */
const HOLDS: ReadonlyMap<string, (order: number) => boolean> = new Map([
  ['!=', (order) => order !== 0],
  ['<', (order) => order < 0],
  ['<=', (order) => order <= 0],
  ['==', (order) => order === 0],
  ['===', (order) => order === 0],
  ['>', (order) => order > 0],
  ['>=', (order) => order >= 0],
  // Read as `==X.Y.*`, as Vercel's builder reads it.
  ['~=', (order) => order === 0],
]);

/** Whether a version satisfies one clause of a specifier set; nothing for one that does not read. */
function satisfiesClause(candidate: MajorMinor, clause: string): boolean | undefined {
  const match = CLAUSE.exec(clause);
  const text = match?.[2] ?? '';
  const bound = parseVersion(text);
  if (match === null || bound === undefined) return undefined;
  const operator = match[1] ?? '==';
  // `==3.*` and `!=3.*` match the major version alone; `<4` and `>=3` compare against `4.0`, `3.0`.
  const prefix = MAJOR_PREFIX.test(text) && (operator === '==' || operator === '!=');
  return HOLDS.get(operator)?.(prefix ? candidate[0] - bound[0] : compare(candidate, bound));
}

/**
 * Whether a version satisfies a PEP 440 specifier set, read as Vercel's builder reads it: to the
 * minor version, with `~=X.Y` meaning `==X.Y.*`.
 */
export function satisfies(version: string, specifiers: string): boolean | undefined {
  const candidate = parseVersion(version);
  const clauses = specifiers
    .split(',')
    .map((clause) => clause.trim())
    .filter((clause) => clause !== '');
  if (candidate === undefined || clauses.length === 0) return undefined;
  const results = clauses.map((clause) => satisfiesClause(candidate, clause));
  if (results.includes(undefined)) return undefined;
  return results.every(Boolean);
}

export interface PythonVersionChoice {
  readonly version: PythonVersion;
  /** Where the version was asked for, relative to the project; none for the default. */
  readonly source?: string;
  /** Why what was asked for was not taken, as Vercel warns. */
  readonly warning?: string;
}

/** The version a constraint takes, as Vercel's builder takes one: the first it allows. */
function chosen(specifiers: string, source: string): PythonVersionChoice {
  const results = PYTHON_VERSION_PREFERENCE.map((version) => satisfies(version, specifiers));
  if (results.includes(undefined)) {
    return {
      version: DEFAULT_PYTHON_VERSION,
      source,
      warning: `Python version "${specifiers}" in ${source} is invalid and is ignored; using ${DEFAULT_PYTHON_VERSION}`,
    };
  }
  const index = results.indexOf(true);
  const version = PYTHON_VERSION_PREFERENCE[index];
  if (version === undefined) {
    return {
      version: DEFAULT_PYTHON_VERSION,
      source,
      warning: `Python version "${specifiers}" in ${source} is not available (${PYTHON_VERSION_PREFERENCE.join(', ')}) and is ignored; using ${DEFAULT_PYTHON_VERSION}`,
    };
  }
  return { version, source };
}

async function readText(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return undefined;
  }
}

/** The `requires-python` of a `pyproject.toml`'s `[project]` table. */
function requiresPython(text: string): string | undefined {
  try {
    const parsed = parseToml(text) as { project?: { 'requires-python'?: unknown } };
    const value = parsed.project?.['requires-python'];
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The `python_version` a `Pipfile.lock` requires. */
function lockedPython(text: string): string | undefined {
  try {
    const parsed = JSON.parse(text) as {
      _meta?: { requires?: { python_version?: unknown; python_full_version?: unknown } };
    };
    const requires = parsed._meta?.requires;
    const value = requires?.python_version ?? requires?.python_full_version;
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The version the nearest `.python-version` asks for, if there is one (`pythonVersionFor`). */
async function pinnedVersion(
  projectDir: string,
  directories: readonly string[],
): Promise<PythonVersionChoice | undefined> {
  for (const directory of directories) {
    const source = path.posix.join(directory, '.python-version');
    const text = await readText(path.join(projectDir, source));
    if (text === undefined) continue;
    const line = text
      .split(/\r?\n/u)
      .map((each) => each.trim())
      .find((each) => each !== '' && !each.startsWith('#'));
    const requested = parseVersion(line ?? '');
    if (requested === undefined) {
      return {
        version: DEFAULT_PYTHON_VERSION,
        source,
        warning: `Python version "${line ?? ''}" in ${source} is invalid and is ignored; using ${DEFAULT_PYTHON_VERSION}`,
      };
    }
    return chosen(pinned(line ?? '', requested), source);
  }
  return undefined;
}

/** The specifier a pinned version asks for: its minor version, or any of a major version alone. */
function pinned(text: string, requested: MajorMinor): string {
  return MAJOR_ONLY.test(text.trim()) ? `==${requested[0]}.*` : `==${requested[0]}.${requested[1]}`;
}

/**
 * The version the nearest `requires-python` asks for, from the function's directory up: a
 * `pyproject.toml` without one is passed over, whatever the dependencies are installed from.
 */
async function requiredVersion(
  projectDir: string,
  directories: readonly string[],
): Promise<PythonVersionChoice | undefined> {
  for (const directory of directories) {
    const manifest = path.posix.join(directory, 'pyproject.toml');
    const text = await readText(path.join(projectDir, manifest));
    const specifiers = text === undefined ? undefined : requiresPython(text);
    if (specifiers !== undefined) return chosen(specifiers, `"requires-python" in ${manifest}`);
  }
  return undefined;
}

/** The version the nearest `Pipfile.lock` locked, from the function's directory up. */
async function lockedVersion(
  projectDir: string,
  directories: readonly string[],
): Promise<PythonVersionChoice | undefined> {
  for (const directory of directories) {
    const manifest = path.posix.join(directory, 'Pipfile.lock');
    const text = await readText(path.join(projectDir, manifest));
    const locked = text === undefined ? undefined : lockedPython(text);
    const requested = parseVersion(locked ?? '');
    if (locked === undefined || requested === undefined) continue;
    // A lockfile that pins a version below the default moves up to it, as on Vercel.
    const floor = parseVersion(DEFAULT_PYTHON_VERSION);
    if (floor !== undefined && compare(requested, floor) < 0) {
      return { version: DEFAULT_PYTHON_VERSION, source: manifest };
    }
    return chosen(pinned(locked, requested), manifest);
  }
  return undefined;
}

/**
 * The Python version a function's file runs on, as Vercel's builder chooses it: the nearest
 * `.python-version`, else the nearest `requires-python`, else the nearest `Pipfile.lock`'s, each
 * looked for on its own, apart from the manifest the dependencies come from.
 */
export async function pythonVersionFor(
  projectDir: string,
  file: string,
): Promise<PythonVersionChoice> {
  const directories = directoriesOf(file);
  return (
    (await pinnedVersion(projectDir, directories)) ??
    (await requiredVersion(projectDir, directories)) ??
    (await lockedVersion(projectDir, directories)) ?? { version: DEFAULT_PYTHON_VERSION }
  );
}

/** The dependency manifest in one directory, by the order one is taken over another. */
async function dependencyManifestIn(
  projectDir: string,
  directory: string,
): Promise<string | undefined> {
  for (const name of PYTHON_MANIFESTS) {
    const relative = path.posix.join(directory, name);
    if (await exists(path.join(projectDir, relative))) return relative;
  }
  return undefined;
}

/** The manifest a function's dependencies come from: the nearest, from its directory up. */
export async function dependencyManifestFor(
  projectDir: string,
  file: string,
): Promise<string | undefined> {
  for (const directory of directoriesOf(file)) {
    const found = await dependencyManifestIn(projectDir, directory);
    if (found !== undefined) return found;
  }
  return undefined;
}
