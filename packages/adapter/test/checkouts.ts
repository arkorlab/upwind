import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Repositories for the tests of what one checkout takes of another. They are Git's own: where it
 * writes what it knows of its worktrees is what the code under test reads.
 */

/** Runs Git as it is where nothing is configured: the tests' repositories are nobody's. */
export function git(directory: string, ...args: readonly string[]): void {
  const settings = ['user.name=test', 'user.email=test@example.com', 'protocol.file.allow=always'];
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- the developer's own Git
  execFileSync('git', [...settings.flatMap((setting) => ['-c', setting]), ...args], {
    cwd: directory,
    stdio: 'pipe',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
}

const APP = { 'package.json': '{}' };

/** A repository with one commit, of these files. */
export async function repository(
  directory: string,
  files: Readonly<Record<string, string>> = APP,
): Promise<void> {
  await mkdir(directory, { recursive: true });
  git(directory, 'init', '--quiet', '--initial-branch=main');
  for (const [name, text] of Object.entries(files)) {
    await writeFile(path.join(directory, name), text);
  }
  git(directory, 'add', '.');
  git(directory, 'commit', '--quiet', '--message=app');
}
