/**
 * Where the applications under test live, and the environment their commands run in.
 *
 * Each fixture is copied, once per target, into a working directory outside this repository:
 * `<work>/<fixture>/<target>`. Outside, because a build run from inside the checkout sees the
 * repository's own lockfile and workspace file above it, and both Next.js and the package managers
 * act on what they find there.
 */
import { existsSync, realpathSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { FixtureName } from '../probes/index.ts';
import type { TargetName } from '../targets/types.ts';

export const BENCH_ROOT = path.join(import.meta.dirname, '..', '..');
export const INITIAL_EDIT_TOKEN = 'bench-edit-initial';

/** In the user's own cache: what is installed there is run, and `/tmp` is anybody's to write to. */
export function defaultWorkDir(): string {
  // Set to nothing, or to a path that is not absolute, it is to be taken as not set.
  const set = process.env['XDG_CACHE_HOME'] ?? '';
  const cache = path.isAbsolute(set) ? set : path.join(os.homedir(), '.cache');
  return process.env['BUILD_COMPARISON_WORK_DIR'] ?? path.join(cache, 'upwind-build-comparison');
}

export function fixtureDir(fixture: FixtureName): string {
  return path.join(BENCH_ROOT, 'fixtures', fixture);
}

export function overlayDir(target: TargetName, fixture: FixtureName): string {
  return path.join(BENCH_ROOT, 'overlays', target, fixture);
}

export function appDirOf(workDir: string, fixture: FixtureName, target: TargetName): string {
  return path.join(workDir, fixture, target);
}

/**
 * Where an application's commands keep temporary files: beside it, and its own. What a tool writes
 * there outlives the build, so it is a cache like any other — Vite has Node.js keep the compiled
 * code of Vite itself there — and a build that is to start from nothing must not find it.
 */
function temporaryDirOf(appDir: string): string {
  return `${appDir}.tmp`;
}

/**
 * When Wrangler last asked the registry about a newer Wrangler: it asks again an hour later, or
 * where this is missing. It speeds no build up, and without it every clean one would ask.
 */
const LAST_UPDATE_CHECK = 'update-check';

/** Makes the directory where it is missing; `empty` leaves no cache in it from the builds before. */
export async function readyTemporaryDir(
  appDir: string,
  options: { readonly empty: boolean },
): Promise<void> {
  const directory = temporaryDirOf(appDir);
  await mkdir(directory, { recursive: true });
  if (options.empty) {
    const entries = await readdir(directory);
    await removeAll(
      directory,
      entries.filter((entry) => entry !== LAST_UPDATE_CHECK),
    );
  }
}

/** Refuses a working directory inside a checkout that would change what the builds see. */
export function assertOutsideRepository(workDir: string): void {
  let current = path.resolve(workDir);
  // Where it is, and not where a link to it is. It may not be there yet: what is above it is.
  while (!existsSync(current)) {
    current = path.dirname(current);
  }
  current = realpathSync(current);
  for (;;) {
    for (const marker of [
      'pnpm-workspace.yaml',
      'pnpm-lock.yaml',
      'package-lock.json',
      'yarn.lock',
    ]) {
      if (existsSync(path.join(current, marker))) {
        throw new Error(
          `the working directory ${workDir} is under ${current}, which has a ${marker}: builds there would read it. Choose a directory outside any project with --work-dir.`,
        );
      }
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return;
    }
    current = parent;
  }
}

/**
 * This Node.js's directory, where `inherited` finds another `node` or none. Only there: what else
 * is installed beside Node.js, a pnpm among it, would be found before the one the caller put first.
 */
function ownNodeDir(inherited: string): string[] {
  const first = inherited
    .split(path.delimiter)
    .map((directory) => path.join(directory, 'node'))
    .find((file) => existsSync(file));
  const isThisOne = first !== undefined && realpathSync(first) === realpathSync(process.execPath);
  return isThisOne ? [] : [path.dirname(process.execPath)];
}

/**
 * The environment every build and server command gets: this process's own, with the application's
 * binaries first on `PATH`, this Node.js as its `node`, a temporary directory of the application's
 * own, every tool's telemetry off, and nothing interactive.
 */
export function commandEnv(appDir: string): Record<string, string | undefined> {
  const inherited = process.env['PATH'] ?? '';
  return {
    ...process.env,
    PATH: [path.join(appDir, 'node_modules', '.bin'), ...ownNodeDir(inherited), inherited].join(
      path.delimiter,
    ),
    TMPDIR: temporaryDirOf(appDir),
    CI: '1',
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    NEXT_TELEMETRY_DISABLED: '1',
    UPWIND_TELEMETRY_DISABLED: '1',
    WRANGLER_SEND_METRICS: 'false',
    DO_NOT_TRACK: '1',
    // A build decides these for itself; one inherited from the caller would decide it for all.
    NODE_ENV: undefined,
    NODE_COMPILE_CACHE: undefined,
  };
}

/** A program named without a path is the application's own binary when it has one. */
export function resolveCommand(appDir: string, command: readonly string[]): string[] {
  const [program = '', ...rest] = command;
  if (!program.includes('/')) {
    const local = path.join(appDir, 'node_modules', '.bin', program);
    if (existsSync(local)) {
      return [local, ...rest];
    }
  }
  return [program, ...rest];
}

/** Rewrites the one file the "one file changed" scenario changes. */
export async function writeEditToken(appDir: string, token: string): Promise<void> {
  const file = path.join(appDir, 'app', 'edit-token.js');
  const source = await readFile(file, 'utf8');
  const next = source.replace(/EDIT_TOKEN = '[^']*'/u, `EDIT_TOKEN = '${token}'`);
  if (!next.includes(`EDIT_TOKEN = '${token}'`)) {
    throw new Error(`${file} has no EDIT_TOKEN to rewrite`);
  }
  if (next !== source) {
    await writeFile(file, next);
  }
}

export async function readEditToken(appDir: string): Promise<string> {
  const source = await readFile(path.join(appDir, 'app', 'edit-token.js'), 'utf8');
  const token = /EDIT_TOKEN = '([^']*)'/u.exec(source)?.[1];
  if (token === undefined) {
    throw new Error(`${appDir}/app/edit-token.js has no EDIT_TOKEN`);
  }
  return token;
}

/** Copies a fixture and one target's overlay of it into an empty application directory. */
export async function materialise(
  workDir: string,
  fixture: FixtureName,
  target: TargetName,
): Promise<string> {
  const appDir = appDirOf(workDir, fixture, target);
  await rm(appDir, { recursive: true, force: true });
  await mkdir(appDir, { recursive: true });
  await readyTemporaryDir(appDir, { empty: true });
  await cp(fixtureDir(fixture), appDir, { recursive: true });
  const overlay = overlayDir(target, fixture);
  if (existsSync(overlay)) {
    await cp(overlay, appDir, { recursive: true });
  }
  return appDir;
}

export async function removeAll(appDir: string, relativePaths: readonly string[]): Promise<void> {
  for (const relative of relativePaths) {
    await rm(path.join(appDir, relative), { recursive: true, force: true });
  }
}

/**
 * The installed version of a package, as its own manifest states it: one the application depends on,
 * or one its dependencies brought, which pnpm keeps out of the application's own `node_modules`.
 */
export async function installedVersion(appDir: string, name: string): Promise<string | undefined> {
  const installed = path.join(appDir, 'node_modules');
  for (const directory of [installed, path.join(installed, '.pnpm', 'node_modules')]) {
    try {
      const manifest = JSON.parse(
        await readFile(path.join(directory, name, 'package.json'), 'utf8'),
      ) as { version?: string };
      return manifest.version;
    } catch {
      // Not in this one.
    }
  }
  return undefined;
}
