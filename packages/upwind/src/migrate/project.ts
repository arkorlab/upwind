import type { Dirent } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { compareCodeUnits } from '@stayingupwind/core/util';

import { readProjectFile } from './files.ts';

/**
 * What `upwind migrate` reads of a project before it says anything: its manifest and scripts, the
 * package manager it is installed with, whether it is an app inside a workspace or the workspace's
 * root, the Node.js and Next.js it asks for, and what it brings from Vercel or OpenNext.
 *
 * Everything here is read from files. Nothing of the project runs — not its `next.config`, not a
 * script — and nothing is installed, fetched or written.
 */

export type Manager = 'bun' | 'npm' | 'pnpm' | 'yarn';

/** A file of the project, as it was read: what an edit starts from and is checked against. */
export interface ReadFile {
  readonly file: string;
  readonly text: string;
}

/** What a version found comes to against the range upwind supports. */
export type Support = 'supported' | 'unsupported' | 'unknown';

export interface ProjectFacts {
  readonly packageJson:
    | (ReadFile & { readonly value: Readonly<Record<string, unknown>> })
    | undefined;
  readonly manager: { readonly name: Manager; readonly from: string };
  /** The workspace the project is in, by its root relative to the project; none where it is in none. */
  readonly workspaceRoot: string | undefined;
  /** Where the project is a workspace's root with no Next.js of its own: the apps under it that have one. */
  readonly workspaceApps: readonly string[];
  readonly node: {
    readonly running: string;
    /** What the project pins or asks for: `engines.node`, `.nvmrc`, `.node-version`. */
    readonly asked: readonly { readonly where: string; readonly range: string }[];
    readonly support: Support;
    readonly note: string;
  };
  readonly next: {
    readonly declared: string | undefined;
    readonly installed: string | undefined;
    readonly support: Support;
    readonly note: string;
  };
  readonly scripts: Readonly<Record<string, string>>;
  readonly installed: { readonly upwind: string | undefined; readonly adapter: string | undefined };
  readonly vercel: { readonly config: boolean; readonly crons: number; readonly linked: boolean };
  readonly openNext: {
    readonly dependency: boolean;
    readonly config: string | undefined;
    /** Files that call `getCloudflareContext`, relative to the project. */
    readonly contextCalls: readonly string[];
  };
  readonly nextConfig: ReadFile | undefined;
  readonly gitignore: ReadFile | undefined;
}

const NODE_MAJOR = 24;
const NODE_MINOR = 10;
const NEXT_MAJOR = 16;
const NEXT_MINOR = 2;
/** The Node.js upwind runs on, as its `engines` says: 24.10 and later. */
export const MIN_NODE = [NODE_MAJOR, NODE_MINOR] as const;
/** The Next.js upwind builds, as its peer range says: 16.2 and later, before 17. */
export const MIN_NEXT = [NEXT_MAJOR, NEXT_MINOR] as const;
const MAX_NEXT_MAJOR = NEXT_MAJOR;
const MANIFEST = 'package.json';

const NEXT_CONFIGS = [
  'next.config.ts',
  'next.config.mts',
  'next.config.mjs',
  'next.config.js',
  'next.config.cjs',
];
const LOCKFILES: readonly (readonly [string, Manager])[] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['yarn.lock', 'yarn'],
  ['package-lock.json', 'npm'],
];
/** Where an app's source is looked through for `getCloudflareContext`, and how much of it. */
const SOURCE_DIRS = ['app', 'src', 'lib', 'pages', 'server'];
const SOURCE_FILE = /\.[cm]?[jt]sx?$/u;
const MAX_SOURCE_FILES = 2000;

/** A file's text; nothing where it is not there, is a link, or cannot be read. */
async function readText(file: string): Promise<string | undefined> {
  try {
    return await readProjectFile(file);
  } catch {
    return undefined;
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

/** Whether a value read from a file is a mapping, and not a list. */
export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringsOf(value: unknown): Readonly<Record<string, string>> {
  if (!isRecord(value)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** A dependency's range as the manifest declares it, in either list. */
function declared(manifest: Readonly<Record<string, unknown>>, name: string): string | undefined {
  return stringsOf(manifest['dependencies'])[name] ?? stringsOf(manifest['devDependencies'])[name];
}

/** `major.minor.patch` of a version or a range's lower bound; nothing where it says none. */
export function versionNumbers(text: string): readonly [number, number, number] | undefined {
  const match = /\d{1,9}(?:\.\d{1,9}){0,2}/u.exec(text);
  if (match === null) {
    return undefined;
  }
  const [major = 0, minor = 0, patch = 0] = match[0].split('.').map(Number);
  return [major, minor, patch];
}

function atLeast(version: readonly number[], minimum: readonly number[]): boolean {
  for (const [index, part] of minimum.entries()) {
    const at = version[index] ?? 0;
    if (at !== part) {
      return at > part;
    }
  }
  return true;
}

/** The installed package's version, from the nearest `node_modules` up from the project. */
async function installedVersion(projectDir: string, name: string): Promise<string | undefined> {
  for (let at = projectDir; ;) {
    const text = await readText(path.join(at, 'node_modules', name, MANIFEST));
    if (text !== undefined) {
      try {
        const value: unknown = JSON.parse(text);
        return isRecord(value) && typeof value['version'] === 'string'
          ? value['version']
          : undefined;
      } catch {
        return undefined;
      }
    }
    const up = path.dirname(at);
    if (up === at) {
      return undefined;
    }
    at = up;
  }
}

/** Which manager the project is installed with: what its manifest says, else its lockfile. */
async function managerOf(
  projectDir: string,
  manifest: Readonly<Record<string, unknown>> | undefined,
  workspaceRoot: string | undefined,
): Promise<ProjectFacts['manager']> {
  const named = typeof manifest?.['packageManager'] === 'string' ? manifest['packageManager'] : '';
  const name = /^(bun|npm|pnpm|yarn)@/u.exec(named)?.[1] as Manager | undefined;
  if (name !== undefined) {
    return { name, from: 'packageManager' };
  }
  const dirs = [
    projectDir,
    ...(workspaceRoot === undefined ? [] : [path.resolve(projectDir, workspaceRoot)]),
  ];
  for (const dir of dirs) {
    for (const [file, manager] of LOCKFILES) {
      if (await exists(path.join(dir, file))) {
        return { name: manager, from: file };
      }
    }
  }
  return { name: 'npm', from: 'no lockfile, so npm' };
}

/** The workspace's root up from the project, relative to it, where one encloses it. */
async function workspaceRootOf(projectDir: string): Promise<string | undefined> {
  for (let at = projectDir; ;) {
    if (await exists(path.join(at, 'pnpm-workspace.yaml'))) {
      return path.relative(projectDir, at) || '.';
    }
    const text = await readText(path.join(at, MANIFEST));
    if (text !== undefined) {
      try {
        const value: unknown = JSON.parse(text);
        if (isRecord(value) && value['workspaces'] !== undefined) {
          return path.relative(projectDir, at) || '.';
        }
      } catch {
        // A manifest that does not parse says nothing of a workspace.
      }
    }
    const up = path.dirname(at);
    if (up === at) {
      return undefined;
    }
    at = up;
  }
}

/** The apps one level under a workspace's usual folders that declare Next.js. */
async function appsUnder(root: string): Promise<string[]> {
  const apps: string[] = [];
  for (const folder of ['apps', 'packages', 'sites', 'web']) {
    let entries: string[];
    try {
      entries = await readdir(path.join(root, folder));
    } catch {
      continue;
    }
    for (const entry of entries.toSorted(compareCodeUnits)) {
      const text = await readText(path.join(root, folder, entry, MANIFEST));
      try {
        const value: unknown = text === undefined ? undefined : JSON.parse(text);
        if (isRecord(value) && declared(value, 'next') !== undefined) {
          apps.push(path.join(folder, entry));
        }
      } catch {
        // Not an app this can read.
      }
    }
  }
  return apps;
}

/** A comparator's operator, where it has one. */
const OPERATOR = /^(?:[<>]=?|[=~^])/u;
const DIGITS = /^\d{1,9}$/u;
/** Major, minor and patch. */
const VERSION_PARTS = 3;
/** An operator written apart from its version: `>= 20`. */
const OPERATOR_ALONE = /^(?:[<>]=?|[=~^])$/u;

/** A part of a version as a comparator writes it: a number, or nothing for one left out or `x`. */
function partOf(text: string | undefined): number | undefined {
  return text !== undefined && DIGITS.test(text) ? Number(text) : undefined;
}

/**
 * A comparator's operator and version, the version's prerelease apart: `<=24.10.0-rc.1` is `<=`, 24,
 * 10 and 0, and a prerelease. Build metadata, `+…`, counts for nothing, as in semver.
 */
function comparatorParts(comparator: string): {
  readonly operator: string;
  readonly major: number | undefined;
  readonly minor: number | undefined;
  readonly patch: number | undefined;
  readonly prerelease: boolean;
} {
  const operator = OPERATOR.exec(comparator)?.[0] ?? '';
  const written = comparator.slice(operator.length).replace(/^v/iu, '');
  const [version = ''] = written.split('+', 1);
  const dash = version.indexOf('-');
  const core = dash === -1 ? version : version.slice(0, dash);
  const [majorText, minorText, patchText] = core.split('.', VERSION_PARTS);
  return {
    operator,
    major: partOf(majorText),
    minor: partOf(minorText),
    patch: partOf(patchText),
    prerelease: dash !== -1,
  };
}

/**
 * The first version a comparator lets nothing at or past through: `<24` is 24.0.0, `^20.1` 21.0.0,
 * `~24.9` 24.10.0, `20` 21.0.0, and `<=24.10.0-rc.1` 24.10.0, as a prerelease comes before its release.
 * Nothing for one with no upper bound — `>=18`, `*`, `lts/*` — or one this does not read.
 */
function upperBound(comparator: string): readonly number[] | undefined {
  const { operator, major, minor, patch, prerelease } = comparatorParts(comparator);
  if (major === undefined || operator.startsWith('>')) {
    return undefined;
  }
  if (operator === '<') {
    return [major, minor ?? 0, patch ?? 0];
  }
  // `^24`, `24`, and a tilde with no minor — `~24`, `~24.x` — let all of a major through.
  if (operator === '^' || minor === undefined) {
    return [major + 1, 0, 0];
  }
  if (operator === '~' || patch === undefined) {
    return [major, minor + 1, 0];
  }
  // `<=24.9.3`, `=24.9.3` or `24.9.3`: everything up to and with it, which is everything before the
  // patch after it — and for a prerelease, everything before its release.
  return [major, minor, prerelease ? patch : patch + 1];
}

/** The comparators of one alternative of a range: `18 - 22` is `>=18 <=22`, `>= 20` is `>=20`. */
function comparatorsOf(alternative: string): string[] {
  const tokens = alternative.trim().split(/\s+/u).filter(Boolean);
  const comparators: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? '';
    if (tokens[index + 1] === '-') {
      comparators.push(`>=${token}`, `<=${tokens[index + 2] ?? ''}`);
      index += 2;
    } else if (OPERATOR_ALONE.test(token)) {
      comparators.push(`${token}${tokens[index + 1] ?? ''}`);
      index += 1;
    } else {
      comparators.push(token);
    }
  }
  return comparators;
}

/**
 * The lowest version a comparator lets through: `>=18` is 18.0.0, `^16.2` 16.2.0, `16.5.3` itself, and
 * `>` the release after it, as semver has it — `>24.10.0` is 24.10.1, `>24.10` 24.11.0, `>24` 25.0.0.
 * Nothing for one with no lower bound — `<24`, `*` — or one this does not read.
 */
function lowerBound(comparator: string): readonly number[] | undefined {
  const { operator, major, minor, patch, prerelease } = comparatorParts(comparator);
  if (major === undefined || operator.startsWith('<')) {
    return undefined;
  }
  if (operator !== '>' || (prerelease && minor !== undefined && patch !== undefined)) {
    return [major, minor ?? 0, patch ?? 0];
  }
  if (minor === undefined) {
    return [major + 1, 0, 0];
  }
  return patch === undefined ? [major, minor + 1, 0] : [major, minor, patch + 1];
}

/** Whether a range lets any version from `minimum` and, where there is one, before `ceiling` through. */
function admitsWithin(
  range: string,
  minimum: readonly number[],
  ceiling: readonly number[] | undefined,
): boolean {
  return range.split('||').some((alternative) => {
    let from: readonly number[] = minimum;
    let to = ceiling;
    for (const comparator of comparatorsOf(alternative)) {
      const lower = lowerBound(comparator);
      const upper = upperBound(comparator);
      if (lower !== undefined && atLeast(lower, from)) {
        from = lower;
      }
      if (upper !== undefined && (to === undefined || !atLeast(upper, to))) {
        to = upper;
      }
    }
    return to === undefined || !atLeast(from, to);
  });
}

/**
 * Whether a range of Node.js versions lets any version upwind runs on through: whether any of its
 * alternatives has no upper bound at or before upwind's lowest. A range this cannot read is given
 * the benefit of the doubt, as `next` would be.
 */
export function admitsSupportedNode(range: string): boolean {
  return admitsWithin(range, MIN_NODE, undefined);
}

/** Whether a range of Next.js versions lets any version upwind builds through: 16.2 and later, before 17. */
export function admitsSupportedNext(range: string): boolean {
  return admitsWithin(range, MIN_NEXT, [MAX_NEXT_MAJOR + 1, 0, 0]);
}

function nodeFacts(asked: ProjectFacts['node']['asked']): ProjectFacts['node'] {
  const running = process.versions.node;
  const minimum = `${String(MIN_NODE[0])}.${String(MIN_NODE[1])}`;
  for (const { where, range } of asked) {
    if (!admitsSupportedNode(range)) {
      return {
        running,
        asked,
        support: 'unsupported',
        note: `${where} asks for Node.js ${range}, and upwind runs on ${minimum} and later: change it yourself — migrate does not`,
      };
    }
  }
  const named = asked.map(({ where, range }) => [where, range].join(' ')).join(', ');
  return {
    running,
    asked,
    support: 'supported',
    note:
      asked.length === 0
        ? `the project names no Node.js; upwind runs on ${minimum} and later`
        : `${named} — upwind runs on ${minimum} and later`,
  };
}

function nextFacts(
  declaredRange: string | undefined,
  installed: string | undefined,
): ProjectFacts['next'] {
  const minimum = `${String(MIN_NEXT[0])}.${String(MIN_NEXT[1])}`;
  const known = installed ?? declaredRange;
  const numbers = known === undefined ? undefined : versionNumbers(known);
  if (known === undefined) {
    return {
      declared: declaredRange,
      installed,
      support: 'unsupported',
      note: 'no Next.js is declared or installed here: run upwind migrate in the Next.js app',
    };
  }
  if (numbers === undefined) {
    return {
      declared: declaredRange,
      installed,
      support: 'unknown',
      note: `Next.js ${known} cannot be told apart from a version until it is installed: install, then run this again`,
    };
  }
  // An installed version is the one the build runs; a range, not installed yet, is judged whole —
  // `<16.2.0` has a number upwind builds in it, and lets no such version through.
  const supported =
    installed === undefined
      ? admitsSupportedNext(known)
      : atLeast(numbers, MIN_NEXT) && numbers[0] <= MAX_NEXT_MAJOR;
  const range = `${minimum} to ${String(MAX_NEXT_MAJOR)}.x`;
  const pending = installed === undefined ? ', not installed yet' : '';
  return {
    declared: declaredRange,
    installed,
    support: supported ? 'supported' : 'unsupported',
    note: supported
      ? `Next.js ${known}${pending} — upwind builds ${range}`
      : `Next.js ${known} is not one upwind builds (${range}): upgrade it yourself first (https://nextjs.org/docs/app/guides/upgrading) — migrate upgrades nothing`,
  };
}

/** Files under the app's source folders that call OpenNext's `getCloudflareContext`. */
async function contextCallsIn(projectDir: string): Promise<string[]> {
  const found: string[] = [];
  let read = 0;
  const visit = async (dir: string): Promise<void> => {
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (read >= MAX_SOURCE_FILES || entry.name === 'node_modules' || entry.name.startsWith('.')) {
        continue;
      }
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(at);
      } else if (SOURCE_FILE.test(entry.name)) {
        read += 1;
        if ((await readText(at))?.includes('getCloudflareContext') === true) {
          found.push(path.relative(projectDir, at));
        }
      }
    }
  };
  for (const dir of SOURCE_DIRS) {
    await visit(path.join(projectDir, dir));
  }
  return found.toSorted(compareCodeUnits);
}

async function readIf(projectDir: string, file: string): Promise<ReadFile | undefined> {
  const text = await readText(path.join(projectDir, file));
  return text === undefined ? undefined : { file, text };
}

/** The manifest, parsed; nothing where there is none or it does not parse. */
export async function manifestOf(
  projectDir: string,
): Promise<
  { readonly text: string; readonly value: Readonly<Record<string, unknown>> } | undefined
> {
  const text = await readText(path.join(projectDir, MANIFEST));
  if (text === undefined) {
    return undefined;
  }
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? { text, value } : undefined;
  } catch {
    return undefined;
  }
}

/** Where the project says which Node.js it runs on. */
async function nodeAsked(
  projectDir: string,
  manifest: Readonly<Record<string, unknown>> | undefined,
): Promise<{ where: string; range: string }[]> {
  const asked: { where: string; range: string }[] = [];
  const engines = isRecord(manifest?.['engines']) ? manifest['engines'] : {};
  if (typeof engines['node'] === 'string') {
    asked.push({ where: 'engines.node', range: engines['node'] });
  }
  for (const file of ['.nvmrc', '.node-version']) {
    // Its first line, as nvm reads it: what is after it says nothing of the version.
    const pinned = (await readText(path.join(projectDir, file)))?.split('\n', 1)[0]?.trim();
    if (pinned !== undefined && pinned !== '') {
      asked.push({ where: file, range: pinned });
    }
  }
  return asked;
}

/** What the project brings from Vercel: its file, its cron jobs, a linked project. */
async function vercelOf(projectDir: string): Promise<ProjectFacts['vercel']> {
  const text = await readText(path.join(projectDir, 'vercel.json'));
  let crons = 0;
  if (text !== undefined) {
    try {
      const value: unknown = JSON.parse(text);
      crons = isRecord(value) && Array.isArray(value['crons']) ? value['crons'].length : 0;
    } catch {
      // A vercel.json that does not parse holds no cron job this can count.
    }
  }
  return {
    config: text !== undefined,
    crons,
    linked: await exists(path.join(projectDir, '.vercel')),
  };
}

/** The first of the files that is there, read. */
async function firstOf(
  projectDir: string,
  files: readonly string[],
): Promise<ReadFile | undefined> {
  for (const file of files) {
    const read = await readIf(projectDir, file);
    if (read !== undefined) {
      return read;
    }
  }
  return undefined;
}

/** What the project brings from OpenNext. */
async function openNextOf(
  projectDir: string,
  manifest: Readonly<Record<string, unknown>> | undefined,
): Promise<ProjectFacts['openNext']> {
  const config = await firstOf(projectDir, [
    'open-next.config.ts',
    'open-next.config.mjs',
    'open-next.config.js',
  ]);
  const dependency =
    manifest !== undefined && declared(manifest, '@opennextjs/cloudflare') !== undefined;
  return {
    dependency,
    config: config?.file,
    contextCalls: dependency || config !== undefined ? await contextCallsIn(projectDir) : [],
  };
}

/** Everything `upwind migrate` reads of the project, read and never run. */
export async function readProject(projectDir: string): Promise<ProjectFacts> {
  const manifest = await manifestOf(projectDir);
  const value = manifest?.value;
  const workspaceRoot = await workspaceRootOf(projectDir);
  const nextDeclared = value === undefined ? undefined : declared(value, 'next');
  const atRoot = workspaceRoot === '.' && nextDeclared === undefined;
  return {
    packageJson: manifest === undefined ? undefined : { file: MANIFEST, ...manifest },
    manager: await managerOf(projectDir, value, workspaceRoot),
    workspaceRoot,
    workspaceApps: atRoot ? await appsUnder(projectDir) : [],
    node: nodeFacts(await nodeAsked(projectDir, value)),
    next: nextFacts(nextDeclared, await installedVersion(projectDir, 'next')),
    scripts: stringsOf(value?.['scripts']),
    installed: {
      upwind: value === undefined ? undefined : declared(value, 'upwind'),
      adapter: value === undefined ? undefined : declared(value, '@stayingupwind/adapter'),
    },
    vercel: await vercelOf(projectDir),
    openNext: await openNextOf(projectDir, value),
    nextConfig: await firstOf(projectDir, NEXT_CONFIGS),
    gitignore: await readIf(projectDir, '.gitignore'),
  };
}
