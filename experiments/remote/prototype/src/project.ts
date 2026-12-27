import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { hostname } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';

export interface Project {
  /** What is synchronized: the workspace root, because an app in a monorepo compiles its siblings. */
  root: string;
  /** The app, relative to `root`. */
  app: string;
  /** Different for every worktree of a repository, and for the same path on another machine. */
  id: string;
  /** The same for every worktree of a repository. */
  repository: string;
  git: boolean;
  packageManager: 'pnpm' | 'npm' | 'yarn' | 'bun';
  install: string;
  /** Changes when an install would do something else. */
  installKey: string;
  dev: string;
}

const LOCKFILES = {
  'pnpm-lock.yaml': 'pnpm',
  'package-lock.json': 'npm',
  'yarn.lock': 'yarn',
  'bun.lock': 'bun',
  'bun.lockb': 'bun',
} as const;

const INSTALL = {
  pnpm: 'pnpm install --frozen-lockfile --prefer-offline',
  npm: 'npm ci --prefer-offline --no-audit --no-fund',
  yarn: 'yarn install --immutable || yarn install --frozen-lockfile',
  bun: 'bun install --frozen-lockfile',
};

const digest = (...parts: (string | Buffer)[]) => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part).update('\0');
  return hash.digest('hex').slice(0, 24);
};

const git = (cwd: string, ...args: string[]) => {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return undefined;
  }
};

export function readProject(directory: string, devCommand?: string): Project {
  const appDirectory = realpathSync(directory);
  const top = git(appDirectory, 'rev-parse', '--show-toplevel');
  // The nearest lockfile upwards is the workspace root. Without a repository, look no further than here.
  let root = appDirectory;
  let lockfile: keyof typeof LOCKFILES | undefined;
  for (let at = appDirectory; ; at = dirname(at)) {
    lockfile = (Object.keys(LOCKFILES) as (keyof typeof LOCKFILES)[]).find((name) =>
      existsSync(join(at, name)),
    );
    if (lockfile) root = at;
    if (lockfile || !top || at === realpathSync(top) || at === dirname(at)) break;
  }
  const manifest = JSON.parse(readFileSync(join(appDirectory, 'package.json'), 'utf8'));
  const declared = /^(pnpm|npm|yarn|bun)@/.exec(manifest.packageManager ?? '')?.[1];
  const packageManager = (declared ??
    (lockfile ? LOCKFILES[lockfile] : 'npm')) as Project['packageManager'];
  const script: string = manifest.scripts?.dev ?? 'next dev';
  const execute =
    packageManager === 'npm' ? 'npx' : packageManager === 'bun' ? 'bunx' : `${packageManager} exec`;
  // `next dev` listens on every interface unless told otherwise, and this one must be reached through
  // the tunnel only. Any other script is run as it is, with the port in PORT.
  const dev =
    devCommand ??
    (/^next dev\b/.test(script)
      ? `${execute} ${script.replace(/\s(-p|--port|-H|--hostname)[ =]\S+/g, '')} -H localhost -p $PORT`
      : `${packageManager} run dev`);
  return {
    root,
    app: relative(root, appDirectory),
    id: `${basename(root)
      .replace(/[^\w-]/g, '-')
      .slice(0, 24)}-${digest(hostname(), appDirectory)}`,
    repository: digest(
      git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir') ?? root,
    ),
    git: top !== undefined,
    packageManager,
    install: lockfile ? INSTALL[packageManager] : `${packageManager} install`,
    installKey: digest(
      ...(lockfile ? [readFileSync(join(root, lockfile))] : []),
      readFileSync(join(root, 'package.json')),
    ),
    dev,
  };
}
