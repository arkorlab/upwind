import { spawn } from 'node:child_process';
import { once } from 'node:events';

import { describe, expect, it } from 'vitest';

import { BuildUsage, usedBetween } from '../../src/build/usage.ts';

const MIB = 1_048_576;

/** Works for 300 ms of processor time, with 128 MiB in its memory, and has another process do so too. */
const PROGRAM = `
const held = Buffer.alloc(${String(128 * MIB)}, 1);
const work = () => { while (process.cpuUsage().user < 300_000) held.fill(2, 0, 65_536); };
if (process.argv[1] === 'child') work();
else {
  const child = require('node:child_process').spawn(process.execPath, ['-e', process.env.PROGRAM, 'child']);
  work();
  child.on('exit', () => setTimeout(() => {}, 250));
}`;

describe('what a build uses', () => {
  it.runIf(process.platform === 'linux')(
    'is counted for every process it starts, and for those that they start',
    async () => {
      const usage = BuildUsage.watch();
      const child = spawn(process.execPath, ['-e', PROGRAM], {
        env: { ...process.env, PROGRAM },
        stdio: 'inherit',
      });
      await once(child, 'exit');
      const moments = usage?.stop() ?? [];
      const [first, last] = [moments[0], moments.at(-1)];
      const used = usedBetween(moments, first?.atMs ?? 0, last?.atMs ?? 0);
      const heldByAll = (used.peakMemoryBytes ?? 0) - (last?.bytes ?? 0);

      expect(used.cpuMs).toBeGreaterThanOrEqual(600);
      expect(heldByAll).toBeGreaterThan(256 * MIB);
      // The two run the same program, which is in memory once: 281 MiB together, and 368 added up.
      expect(heldByAll).toBeLessThan(320 * MIB);
    },
  );

  it('is told of a part of it by the samples around and in it', () => {
    const moments = [
      { atMs: 1000, cpuMs: 50, bytes: 10 },
      { atMs: 1100, cpuMs: 150, bytes: 30 },
      { atMs: 1200, cpuMs: 550, bytes: 20 },
    ];

    expect(usedBetween(moments, 1000, 1200)).toStrictEqual({ cpuMs: 500, peakMemoryBytes: 30 });
    // Half of what was used between the last two, and one sample of the memory.
    expect(usedBetween(moments, 1100, 1150)).toStrictEqual({ cpuMs: 200, peakMemoryBytes: 30 });
    // Too short for a sample: the time is still known, and the memory is not.
    expect(usedBetween(moments, 1110, 1120)).toStrictEqual({ cpuMs: 40 });
    // A part that began before the first sample, or ended after the last.
    expect(usedBetween(moments, 0, 5000)).toStrictEqual({ cpuMs: 500, peakMemoryBytes: 30 });
    expect(usedBetween([], 0, 5000)).toStrictEqual({ cpuMs: 0 });
  });
});
