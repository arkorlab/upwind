import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { devNull, tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import type { NextAdapter } from 'next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAdapter } from '../src/index.ts';
import { emptied } from '../src/own-directories.ts';

const execute = promisify(execFile);

describe('the directories Upwind keeps in a project', () => {
  type Hook = NonNullable<NextAdapter['modifyConfig']>;
  type Phase = Parameters<Hook>[1]['phase'];
  let project: string;

  async function git(...args: readonly string[]): Promise<string> {
    // Without what this machine's own configuration leaves out of every repository.
    const env = { ...process.env, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1' };
    const { stdout } = await execute('git', args, { cwd: project, env });
    return stdout.trim();
  }

  beforeEach(async () => {
    // A build for Node.js says so to the processes after it, this one included.
    vi.stubEnv('UPWIND_BUILD_TARGET', '');
    project = await mkdtemp(path.join(tmpdir(), 'upwind-own-directories-'));
    await git('init', '--quiet');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(project, { recursive: true, force: true });
  });

  async function write(file: string, text = 'flex underline'): Promise<void> {
    await mkdir(path.dirname(path.join(project, file)), { recursive: true });
    await writeFile(path.join(project, file), text);
  }

  /** The files of the project as Git has them, and with it what looks for its sources. */
  const seen = async (): Promise<string> => git('ls-files', '--others', '--exclude-standard');

  /** What the adapter does before Next.js compiles anything. */
  async function configure(phase: Phase, target: 'cloudflare' | 'node'): Promise<void> {
    type Config = Parameters<Hook>[0];
    await createAdapter({ target }).modifyConfig?.({ experimental: {} } as Config, {
      phase,
      projectDir: project,
      nextVersion: '16.5.3',
    });
  }

  it.each([
    ['phase-production-build', 'cloudflare'],
    ['phase-production-build', 'node'],
    ['phase-development-server', 'cloudflare'],
  ] as const)('are left out before the app is compiled, in %s for %s', async (phase, target) => {
    await write('app/page.tsx');
    // As an earlier version left them, in a project whose `.gitignore` names neither.
    await write('.arkor/blobs/0a1b');
    await write('.upwind/kv/blobs/0a1b');

    await expect(seen()).resolves.toContain('.arkor/blobs/0a1b');

    await configure(phase, target);

    await expect(seen()).resolves.toBe('app/page.tsx');
  });

  it('are not made where there are none', async () => {
    await configure('phase-development-server', 'cloudflare');

    expect(existsSync(path.join(project, '.arkor'))).toBe(false);
    expect(existsSync(path.join(project, '.upwind'))).toBe(false);
  });

  it('keep a `.gitignore` that somebody put there', async () => {
    await write('.upwind/.gitignore', '*\n!.gitignore\n!seed.sql\n');
    await write('.upwind/seed.sql');
    await configure('phase-development-server', 'cloudflare');

    await expect(seen()).resolves.toBe('.upwind/.gitignore\n.upwind/seed.sql');
  });

  it('are left out as a build empties them, and hold nothing of the build before', async () => {
    await write('.arkor/blobs/before');
    const directory = await emptied(path.join(project, '.arkor'));
    await write('.arkor/blobs/after');

    expect(existsSync(path.join(directory, 'blobs/before'))).toBe(false);
    await expect(seen()).resolves.toBe('');
    await expect(readFile(path.join(directory, '.gitignore'), 'utf8')).resolves.toContain('\n*\n');
  });
});
