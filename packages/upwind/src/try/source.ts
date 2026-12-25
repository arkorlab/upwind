import { createHash } from 'node:crypto';
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  rm,
  symlink,
} from 'node:fs/promises';
import path from 'node:path';

import { compareCodeUnits } from '@stayingupwind/core/util';

import { NEXT_CONFIGS } from '../migrate/apps.ts';
import { exists } from '../migrate/files.ts';
import type { Environment } from './environment.ts';
import { run } from './programs.ts';

/**
 * The copy `upwind try` works on: the project's current commit, whole, so that a workspace's other
 * packages and its lockfile are there as they are in the project. What is not committed is not in it,
 * and is said. A project that is in no commit is copied file by file, without what Git ignores or
 * what an install and a build wrote.
 *
 * No file of variables goes along, committed or not: a value in one may be a production secret, and
 * `--env-file` is how the person says which to use. Git is asked only to read: the project's index
 * is not touched, and the commit is laid out through an index of the run's own.
 */

export interface Source {
  readonly from: 'commit' | 'files';
  readonly commit: string | undefined;
  /** Files changed or added since the commit, which the copy does not have. */
  readonly uncommitted: readonly string[];
  /** Files of variables the project has, which the copy does not. */
  readonly envFiles: readonly string[];
  /** Git submodules of the commit, which are repositories of their own: the copy has none. */
  readonly submodules: readonly string[];
  /** Links that lead out of what was copied: the copy has none, or a run could write through one. */
  readonly links: readonly string[];
  /** The project, relative to what was copied: `apps/store`, or nothing. */
  readonly within: string;
  /** The directory that was copied. */
  readonly root: string;
}

/** `.env`, `.env.production`, `.dev.vars` — and not `.env.example`, which holds no value. */
const ENV_FILE = /^(?:\.env|\.dev\.vars)(?:\..+)?$/u;
const ENV_TEMPLATE = /\.(?:default|defaults|dist|example|sample|template)$/u;
/** What an install, a build or a tool writes, wherever it is. */
const WRITTEN: ReadonlySet<string> = new Set([
  '.arkor',
  '.git',
  '.next',
  '.open-next',
  '.turbo',
  '.upwind',
  '.vercel',
  '.wrangler',
  'node_modules',
]);
const GIT_MS = 120_000;
/** What Git calls the mode of a link and of a submodule. */
const LINK = '120000';
const SUBMODULE = '160000';

function isEnvFile(file: string): boolean {
  const name = path.basename(file);
  return ENV_FILE.test(name) && !ENV_TEMPLATE.test(name);
}

/** What is to be copied. */
export interface Chosen {
  /** The app, or, with `appIn`, the directory it is looked for in. */
  readonly dir: string;
  /** Where a project in no commit is copied from: its workspace's root, or itself. */
  readonly workspace: string;
  /** The app in the commit's copy of `dir`; it is given none where no commit has `dir`. */
  readonly appIn?: (copy: string | undefined) => Promise<string>;
}

export interface Asking {
  readonly env: Environment;
  readonly signal: AbortSignal;
}

/** What `git` says; nothing where it fails, or there is none. */
async function git(
  cwd: string,
  args: readonly string[],
  asking: Asking,
  index?: string,
): Promise<string | undefined> {
  const ended = await run({
    command: 'git',
    args,
    cwd,
    env: index === undefined ? asking.env : { ...asking.env, GIT_INDEX_FILE: index },
    timeoutMs: GIT_MS,
    signal: asking.signal,
  });
  if (ended.truncated) {
    // Part of a list is none: what is missing of it would be taken for not there.
    throw new Error(`\`git ${args[0] ?? ''}\` lists more than can be read`);
  }
  return ended.exitCode === 0 ? ended.stdout : undefined;
}

/** The manifest of the project at `within`, as Git names it. */
function manifestIn(within: string): string {
  return path.join(within, 'package.json').replaceAll('\\', '/');
}

/** The names in a list Git separates with NUL. */
function namesIn(list = ''): string[] {
  return list.split('\0').filter((name) => name !== '');
}

/** The files `git status` lists: each entry's own, and not the old name of one that was renamed. */
function changedIn(status: string | undefined): string[] {
  const entries = namesIn(status);
  const files: string[] = [];
  for (let at = 0; at < entries.length; at += 1) {
    const entry = entries[at] ?? '';
    files.push(entry.slice('XY '.length));
    if (/^(?:R|C|.R|.C)/u.test(entry)) {
      at += 1;
    }
  }
  return files;
}

/** What a commit holds, as `git ls-tree` lists it: `<mode> <type> <hash>\t<name>`. */
function heldBy(tree: string): {
  readonly files: string[];
  readonly links: string[];
  readonly submodules: string[];
} {
  const held = namesIn(tree).map((entry) => {
    return {
      name: entry.slice(entry.indexOf('\t') + 1),
      mode: entry.slice(0, entry.indexOf(' ')),
    };
  });
  const names = (of: (mode: string) => boolean): string[] =>
    held.filter(({ mode }) => of(mode)).map(({ name }) => name);
  return {
    files: names((mode) => mode !== SUBMODULE),
    links: names((mode) => mode === LINK),
    submodules: names((mode) => mode === SUBMODULE),
  };
}

export function isInside(relative: string): boolean {
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`);
}

/** Whether a link of the copy leads to a place in it: as it is written, and past any other link. */
async function staysInside(copy: string, file: string): Promise<boolean> {
  const at = path.join(copy, file);
  const link = await readlink(at);
  const written = path.join(path.dirname(file), link);
  if (path.isAbsolute(link) || !isInside(written)) {
    return false;
  }
  try {
    const real = await realpath(at);
    return isInside(path.relative(copy, real));
  } catch {
    // It leads to nothing, which what it says is all there is to go by.
    return true;
  }
}

/** Take the links that lead out of the copy out of it, and name them. */
async function withoutLinksOut(copy: string, links: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const link of links) {
    const at = path.join(copy, link);
    // Where a checkout makes no links, as Git on Windows may, each is a file that holds the path.
    if ((await lstat(at)).isSymbolicLink() && !(await staysInside(copy, link))) {
      await rm(at);
      out.push(link);
    }
  }
  return out;
}

/**
 * The files of a project that is in no commit, but for what Git ignores: as its repository lists
 * them, or, in none or one that ignores the project itself, as an empty repository of the run's own
 * does, which reads each `.gitignore`.
 */
async function filesIn(
  at: { readonly workspace: string; readonly manifest: string },
  repository: string,
  asking: Asking,
): Promise<string[]> {
  const { workspace, manifest } = at;
  const list = ['ls-files', '--others', '--exclude-standard', '-z'];
  let listed = await git(workspace, [...list, '--cached'], asking);
  if (!namesIn(listed).includes(manifest)) {
    asking.signal.throwIfAborted();
    await git(workspace, ['init', '--quiet', '--bare', '--template=', repository], asking);
    const from = [`--git-dir=${repository}`, `--work-tree=${workspace}`];
    listed = await git(workspace, [...from, ...list], asking);
  }
  if (listed === undefined) {
    asking.signal.throwIfAborted();
    throw new Error(
      'its files could not be listed: Git does that, and is not on the PATH or failed',
    );
  }
  return namesIn(listed);
}

/** Copy the files, each a regular file or a link as it is, and name the links. */
async function copyFiles(root: string, files: readonly string[], to: string): Promise<string[]> {
  const links: string[] = [];
  for (const file of files) {
    const [from, target] = [path.join(root, file), path.join(to, file)];
    const found = await lstat(from);
    await mkdir(path.dirname(target), { recursive: true });
    if (found.isFile()) {
      await copyFile(from, target);
    } else if (found.isSymbolicLink()) {
      await symlink(await readlink(from), target);
      links.push(file);
    }
  }
  return links;
}

/** Lay the commit out in `to`, through an index of the run's own. */
async function checkOut(
  root: string,
  commit: string,
  to: { readonly copy: string; readonly index: string },
  asking: Asking,
): Promise<void> {
  const steps = [
    ['read-tree', commit],
    ['checkout-index', '--all', '--quiet', `--prefix=${to.copy}${path.sep}`],
  ];
  for (const args of steps) {
    if ((await git(root, args, asking, to.index)) === undefined) {
      asking.signal.throwIfAborted();
      throw new Error('the current commit could not be laid out as a copy');
    }
  }
}

/**
 * The repository the project is in, and the commit it is at, where the commit has the project: its
 * manifest, or, where the app is still to be found in it, the directory.
 */
async function committed(
  projectDir: string,
  isApp: boolean,
  asking: Asking,
): Promise<{ root: string; commit: string; within: string } | undefined> {
  const said = await git(projectDir, ['rev-parse', '--show-cdup', 'HEAD'], asking);
  const [up = '', commit = ''] = said?.split('\n') ?? [];
  if (commit === '') {
    return undefined;
  }
  const root = path.resolve(projectDir, up);
  const within = path.relative(root, projectDir);
  const wanted = isApp ? manifestIn(within) : within.replaceAll('\\', '/');
  const has = await git(root, ['cat-file', '-e', `${commit}:${wanted}`], asking);
  return has === undefined ? undefined : { root, commit, within };
}

/** Copy the project, and say what of it was copied. */
export async function copySource(
  { dir, workspace: askedWorkspace, appIn }: Chosen,
  to: { readonly copy: string; readonly index: string; readonly repository: string },
  asking: Asking,
): Promise<Source> {
  // Git answers from where a directory really is: a link to it has other directories above it.
  const [projectDir, workspace] = [await realpath(dir), await realpath(askedWorkspace)];
  const at = await committed(projectDir, appIn === undefined, asking);
  asking.signal.throwIfAborted();
  if (at !== undefined) {
    await checkOut(at.root, at.commit, to, asking);
    const status = await git(at.root, ['status', '--porcelain=v1', '-z'], asking);
    const uncommitted = changedIn(status).filter((file) => !isEnvFile(file));
    const tree = await git(at.root, ['ls-tree', '-r', '-z', at.commit], asking);
    if (tree === undefined) {
      asking.signal.throwIfAborted();
      throw new Error('what the current commit holds could not be listed');
    }
    const { files, links, submodules } = heldBy(tree);
    const tracked = files.filter((file) => isEnvFile(file));
    await withoutEnvFiles(to.copy, tracked);
    const app = await appIn?.(path.join(to.copy, at.within));
    const within = app === undefined ? at.within : path.relative(to.copy, app);
    const envFiles = await envFilesOf(at.root, within, tracked);
    const out = await withoutLinksOut(
      to.copy,
      links.filter((file) => !isEnvFile(file)),
    );
    return { ...at, within, from: 'commit', uncommitted, envFiles, submodules, links: out };
  }
  await appIn?.(undefined);
  // In a repository with no commit of it yet, what Git would take.
  const within = path.relative(workspace, projectDir);
  const manifest = manifestIn(within);
  const all = await filesIn({ workspace, manifest }, to.repository, asking);
  const present: string[] = [];
  for (const file of all) {
    const written = file.split(/[/\\]/u).some((part) => WRITTEN.has(part));
    if (!written && !isEnvFile(file) && (await exists(path.join(workspace, file)))) {
      present.push(file);
    }
  }
  const links = await withoutLinksOut(to.copy, await copyFiles(workspace, present, to.copy));
  return {
    from: 'files',
    commit: undefined,
    uncommitted: [],
    submodules: [],
    links,
    envFiles: await envFilesOf(workspace, within, []),
    within,
    root: workspace,
  };
}

async function withoutEnvFiles(copy: string, files: readonly string[]): Promise<void> {
  for (const file of files) {
    await rm(path.join(copy, file), { force: true });
  }
}

/** The files of variables beside the project and its workspace's root, with those that are committed. */
async function envFilesOf(
  root: string,
  within: string,
  tracked: readonly string[],
): Promise<string[]> {
  const found = new Set(tracked);
  const dirs = new Set(['', within]);
  for (const dir of dirs) {
    const at = path.join(root, dir);
    // An app of the commit may be gone from the project since.
    const names = (await exists(at)) ? await readdir(at) : [];
    for (const name of names) {
      if (isEnvFile(name)) {
        found.add(path.join(dir, name));
      }
    }
  }
  return [...found].toSorted(compareCodeUnits);
}

/** The files an edit, an install or a build of the project itself would have changed. */
const WATCHED = [
  ...NEXT_CONFIGS,
  '.gitignore',
  'bun.lock',
  'bun.lockb',
  'package-lock.json',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'yarn.lock',
  '.arkor/bundle.json',
  '.upwind',
];

/** What the project is, to be compared once the run ends: nothing it does may show here. */
export async function fingerprint(source: Source, asking: Asking): Promise<string> {
  const hash = createHash('sha256');
  if (source.from === 'commit') {
    hash.update((await git(source.root, ['status', '--porcelain=v1', '-z'], asking)) ?? '');
  }
  const dirs = new Set(['', source.within]);
  for (const dir of dirs) {
    for (const name of WATCHED) {
      const file = path.join(source.root, dir, name);
      try {
        const found = await lstat(file);
        hash.update(`${file}\0`);
        hash.update(found.isFile() ? await readFile(file) : String(found.mtimeMs));
      } catch {
        // Not there; one that is there later changes the hash.
      }
    }
  }
  return hash.digest('hex');
}
