import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BuildUsage, usedBetween } from '../../src/build/usage.ts';

const MIB = 1_048_576;
const KIB_PER_MIB = 1024;

interface Process {
  readonly parent: number;
  /** The processor time it has used, in hundredths of a second. */
  readonly ticks: number;
  readonly ownMib: number;
}

/** What `/proc` shows, in place of this machine's: nothing where it cannot be read. */
interface Proc {
  shown?: ReadonlyMap<number, Process> | undefined;
  /** Whether each process can be read, and the list of them cannot. */
  unlisted?: boolean;
}

const proc = vi.hoisted((): Proc => ({}));

vi.mock(import('node:fs'), async (original) => {
  const actual = await original();
  const shown = (): ReadonlyMap<number, Process> => {
    if (proc.shown === undefined) throw new Error('EMFILE');
    return proc.shown;
  };
  const textOf = (file: string): string => {
    const pid = path.basename(path.dirname(file));
    const found = shown().get(Number(pid));
    if (found === undefined) throw new Error('ENOENT');
    if (file.endsWith('cmdline')) return `node\0${pid}\0`;
    if (file.endsWith('stat')) {
      const before = `${pid} (next-build (v16)) S ${String(found.parent)}`;
      return `${before} 1 1 0 -1 0 0 0 0 0 ${String(found.ticks)} 0 0 0 20 0`;
    }
    return `RssAnon:\t${String(found.ownMib * KIB_PER_MIB)} kB\nRssFile:\t${String(KIB_PER_MIB)} kB\n`;
  };
  const readdirSync = (directory: string): string[] => {
    if (directory !== '/proc') return actual.readdirSync(directory);
    if (proc.unlisted === true) throw new Error('EACCES');
    return ['meminfo', ...[...shown().keys()].map(String)];
  };
  const readFileSync = (file: string, encoding: BufferEncoding): string => {
    if (!file.startsWith('/proc/')) return actual.readFileSync(file, encoding);
    return textOf(file);
  };
  return {
    ...actual,
    readdirSync: readdirSync as typeof actual.readdirSync,
    readFileSync: readFileSync as typeof actual.readFileSync,
  };
});

describe('the processes of a build', () => {
  const COMMAND = process.pid;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    proc.unlisted = false;
    Object.defineProperty(process, 'pid', { value: COMMAND });
  });

  it('are those under the command, where it is the first process of a container as well', () => {
    Object.defineProperty(process, 'pid', { value: 1 });
    proc.shown = new Map([
      [1, { parent: 0, ticks: 10, ownMib: 50 }],
      [7, { parent: 1, ticks: 200, ownMib: 300 }],
      [8, { parent: 7, ticks: 100, ownMib: 100 }],
      // A shell somebody opened in the container, whose parent is outside of it.
      [20, { parent: 0, ticks: 9000, ownMib: 4000 }],
    ]);
    const moments = BuildUsage.watch()?.stop() ?? [];

    // The files are in memory once.
    expect(moments.at(-1)).toMatchObject({ cpuMs: 3100, bytes: 451 * MIB });
  });

  it('are counted as before, once the system answers again', () => {
    const [before, after] = [100, 250].map(
      (ticks) => new Map([[process.pid, { parent: 1, ticks, ownMib: 50 }]]),
    );
    proc.shown = before;
    const usage = BuildUsage.watch();
    proc.shown = undefined;
    vi.advanceTimersByTime(500);
    proc.shown = after;
    const moments = usage?.stop() ?? [];

    expect(usedBetween(moments, 0, Date.now())).toStrictEqual({
      cpuMs: 1500,
      peakMemoryBytes: 51 * MIB,
    });
  });

  it('are not said to have used nothing, where the system does not list them', () => {
    proc.shown = new Map([[process.pid, { parent: 1, ticks: 100, ownMib: 50 }]]);
    proc.unlisted = true;
    const usage = BuildUsage.watch();
    vi.advanceTimersByTime(500);

    expect(usage).toBeDefined();
    expect(usage?.stop()).toBeUndefined();
  });
});
