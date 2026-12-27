/** The worktrees of one application's repository, one for each agent. */
import { execFile } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface Worktree {
  readonly id: number;
  readonly directory: string;
  /** How long Git took to write it, and the package manager to install it. */
  readonly checkoutMs: number;
  readonly installMs: number;
}

async function git(app: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-C', app, ...args], { maxBuffer: 2 ** 28 });
  return stdout;
}

/** The directory of an agent's worktree: beside the application, where only worktrees of it are. */
function directoryOf(app: string, id: number): string {
  return path.join(`${path.resolve(app)}-worktrees`, `w${id}`);
}

/** Makes an agent's worktree from nothing: one an earlier run left is removed first. */
export async function addWorktree(
  app: string,
  id: number,
  install: readonly string[],
): Promise<Worktree> {
  const directory = directoryOf(app, id);
  await removeWorktree(app, id);
  const started = performance.now();
  await git(app, 'worktree', 'add', '--force', '--detach', '--quiet', directory);
  const checkedOut = performance.now();
  // Its own, and in no commit: a page that shows another's is served by the wrong server.
  writeFileSync(path.join(directory, '.env.local'), `WORKLOAD_ID=agent-${id}\n`);
  const [program = '', ...args] = install;
  await run(program, args, { cwd: directory, maxBuffer: 2 ** 26 });
  return {
    id,
    directory,
    checkoutMs: Math.round(checkedOut - started),
    installMs: Math.round(performance.now() - checkedOut),
  };
}

/** Removes an agent's worktree. Git refuses a directory that is not a worktree of the application. */
export async function removeWorktree(app: string, id: number): Promise<void> {
  const directory = directoryOf(app, id);
  if (existsSync(directory)) await git(app, 'worktree', 'remove', '--force', directory);
  await git(app, 'worktree', 'prune');
}

export interface DiskUsage {
  /** The files of `node_modules` and `.next`, those shared by hard links with another counted too. */
  readonly nodeModulesMib: number;
  readonly nextMib: number;
}

/** What one worktree takes, by itself. `du` over several of them at once counts shared files once. */
export async function diskUsage(directory: string): Promise<DiskUsage> {
  const size = async (name: string): Promise<number> => {
    const target = path.join(directory, name);
    if (!existsSync(target)) return 0;
    const { stdout } = await run('du', ['-sk', target], { maxBuffer: 2 ** 20 });
    return Math.round(Number(stdout.split('\t')[0]) / 1024);
  };
  return { nodeModulesMib: await size('node_modules'), nextMib: await size('.next') };
}

export async function diskOfAll(directories: readonly string[]): Promise<number> {
  const { stdout } = await run('du', ['-skc', ...directories], { maxBuffer: 2 ** 20 });
  return Math.round(Number(stdout.trim().split('\n').at(-1)?.split('\t')[0]) / 1024);
}

export async function commitOf(app: string): Promise<string> {
  return (await git(app, 'rev-parse', 'HEAD')).trim();
}
