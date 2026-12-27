import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { memoryKills, whyKilled } from '../../src/build/killed.ts';
import { spawnBuild } from '../../src/build/run.ts';
import { ADAPTER_PATH_ENV } from '../../src/dev/adapter.ts';
import { projectWith } from '../deploy/project.ts';

/** What the system's own files hold, in place of this machine's: a list is read one after another. */
const system = vi.hoisted((): { files: Map<string, string | string[]> } => ({ files: new Map() }));

vi.mock(import('node:fs'), async (original) => {
  const actual = await original();
  const readFileSync = (file: string, ...rest: [BufferEncoding]): string => {
    const asked = file.startsWith('/sys/') || /^\/proc\/(?:self\/cgroup|vmstat)$/u.test(file);
    if (!asked) return actual.readFileSync(file, ...rest);
    const held = system.files.get(file);
    const text = Array.isArray(held) ? held.shift() : held;
    if (text === undefined) throw new Error('ENOENT');
    return text;
  };
  return { ...actual, readFileSync: readFileSync as typeof actual.readFileSync };
});

const VMSTAT = '/proc/vmstat';
const counted = (kills: number): string => `oom_kill_x 7\noom_kill ${String(kills)}\npgfault 12\n`;

describe('a build that the system ended', () => {
  const work = { dir: '' };
  const next = (file: string): string => path.join(work.dir, 'node_modules/next', file);

  /** What `upwind build` says on stderr of a `next build` that runs this. */
  async function saidOf(program: string): Promise<string[]> {
    await writeFile(next('build.cjs'), program);
    const said = vi.spyOn(console, 'error').mockReturnValue();
    vi.spyOn(console, 'log').mockReturnValue();
    const env: NodeJS.ProcessEnv = { NODE_ENV: 'production' };
    const extraEnv = { UPWIND_CACHE_HOST_MODULE: '/test/host' };
    await spawnBuild({ projectDir: work.dir }, { env, extraEnv });
    return said.mock.calls.map(([line]) => String(line));
  }

  beforeEach(async () => {
    vi.stubEnv('VERCEL', '');
    vi.stubEnv(ADAPTER_PATH_ENV, '');
    system.files.clear();
    work.dir = projectWith({ adapterVersion: '0.4.0' });
    await mkdir(next(''));
    await writeFile(next('package.json'), JSON.stringify({ bin: './build.cjs' }));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(work.dir, { recursive: true, force: true });
  });

  it('is said to have run out of memory, where the system killed a process of it', async () => {
    // One of Next.js's own processes, whose end it reports as a failure of its own.
    system.files.set(VMSTAT, [counted(3), counted(4)]);

    await expect(saidOf('process.exit(1)')).resolves.toStrictEqual([
      expect.stringMatching(/^upwind: memory ran out during this build.* \d+ MiB here/u),
    ]);
  });

  it.skipIf(process.platform === 'win32')(
    'is said to have been killed, where nothing says what for',
    async () => {
      await expect(saidOf("process.kill(process.pid, 'SIGKILL')")).resolves.toStrictEqual([
        expect.stringContaining('was killed (SIGKILL)'),
      ]);
    },
  );

  it('is left to say itself why it failed, and is nothing to explain where it did not', async () => {
    system.files.set(VMSTAT, counted(3));

    await expect(saidOf('process.exit(1)')).resolves.toStrictEqual([]);

    system.files.set(VMSTAT, [counted(3), counted(4)]);

    await expect(saidOf('process.exit(0)')).resolves.toStrictEqual([]);
  });

  it('is judged by the kills of its own container, not by those of its neighbours', () => {
    system.files.set(VMSTAT, counted(40));

    expect(memoryKills()).toBe(40);

    // Version 2, on a machine and in a container of it, whose own group is the root it sees.
    system.files.set('/proc/self/cgroup', '0::/user.slice/session-1.scope\n');
    system.files.set('/sys/fs/cgroup/user.slice/session-1.scope/memory.events', counted(2));

    expect(memoryKills()).toBe(2);

    // The same in a container that is told the path its group has outside.
    system.files.set('/proc/self/cgroup', '0::/system.slice/docker-4f1a.scope\n');
    system.files.set('/sys/fs/cgroup/memory.events', counted(5));

    expect(memoryKills()).toBe(5);

    // And version 1 there.
    system.files.set('/proc/self/cgroup', '4:memory:/docker/4f1a\n1:cpu:/docker/4f1a\n0::/\n');
    system.files.set('/sys/fs/cgroup/memory/memory.oom_control', counted(1));

    expect(memoryKills()).toBe(1);
  });

  it('is judged by a count that not every system keeps', () => {
    system.files.set(VMSTAT, 'pgfault 12\n');

    expect(memoryKills()).toBeUndefined();

    system.files.clear();

    expect(memoryKills()).toBeUndefined();
    expect(whyKilled('SIGTERM', undefined, 4)).toBeUndefined();
    expect(whyKilled('SIGKILL', 4, 4)).toContain('was killed (SIGKILL)');
  });
});
