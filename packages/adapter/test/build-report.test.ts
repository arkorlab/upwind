import { describe, expect, it } from 'vitest';

import { type PhaseClock, phaseLine, timePhases } from '../src/build-report.ts';

/** A clock that reads `times` in order, and the lines written against it. */
function clockOf(times: readonly number[]): { clock: PhaseClock; lines: string[] } {
  const lines: string[] = [];
  let next = 0;
  return {
    clock: {
      now: () => {
        const at = times[next];
        if (at === undefined) throw new Error(`read the clock more than ${times.length} times`);
        next += 1;
        return at;
      },
      write: (line) => {
        lines.push(line);
      },
    },
    lines,
  };
}

describe('timePhases', () => {
  it('writes each part as the next begins, then the whole', async () => {
    const { clock, lines } = clockOf([0, 0, 1200, 1300, 13_600]);
    const written: string[][] = [];

    const value = await timePhases(
      'the build',
      async (begin) => {
        begin('setup');
        await Promise.resolve();
        begin('page bodies');
        written.push([...lines]);
        begin('static files');
        return 'done';
      },
      clock,
    );

    expect(value).toBe('done');
    // The part before is written when the next begins, not held to the end of the run.
    expect(written).toStrictEqual([['@stayingupwind/adapter: setup in 1.2s']]);
    expect(lines).toStrictEqual([
      '@stayingupwind/adapter: setup in 1.2s',
      '@stayingupwind/adapter: page bodies in 0.1s',
      '@stayingupwind/adapter: static files in 12.3s',
      '@stayingupwind/adapter: the build in 13.6s',
    ]);
  });

  it('writes the part under way, and the whole, as failed when the run throws', async () => {
    const { clock, lines } = clockOf([0, 100, 2100, 5100]);
    const error = new Error('no manifest');

    await expect(
      timePhases(
        'the build',
        async (begin) => {
          begin('setup');
          await Promise.resolve();
          begin('server code');
          throw error;
        },
        clock,
      ),
    ).rejects.toBe(error);
    expect(lines).toStrictEqual([
      // The first part counts from the start of the run: the parts add up to the whole.
      '@stayingupwind/adapter: setup in 2.1s',
      '@stayingupwind/adapter: server code failed after 3.0s',
      '@stayingupwind/adapter: the build failed after 5.1s',
    ]);
  });

  it('passes the run’s error on when the log refuses a line, and still writes the whole', async () => {
    const { clock, lines } = clockOf([0, 100, 2100]);
    const error = new Error('no manifest');
    let refused = 0;
    const refusing: PhaseClock = {
      now: clock.now,
      write: (line) => {
        if (line.includes('setup')) {
          refused += 1;
          throw new Error('the log is closed');
        }
        clock.write(line);
      },
    };

    await expect(
      timePhases(
        'the build',
        async (begin) => {
          begin('setup');
          await Promise.resolve();
          throw error;
        },
        refusing,
      ),
    ).rejects.toBe(error);
    expect(refused).toBe(1);
    expect(lines).toStrictEqual(['@stayingupwind/adapter: the build failed after 2.1s']);
  });

  it('ends as the run does when the log refuses every line', async () => {
    const { clock } = clockOf([0, 0, 500, 900]);
    const refusing: PhaseClock = {
      now: clock.now,
      write: () => {
        throw new Error('the log is closed');
      },
    };

    await expect(
      timePhases(
        'the build',
        async (begin) => {
          begin('setup');
          await Promise.resolve();
          begin('page bodies');
          return 'done';
        },
        refusing,
      ),
    ).resolves.toBe('done');
  });

  it('writes only the whole for a run that names no part', async () => {
    const { clock, lines } = clockOf([10, 60]);

    await expect(timePhases('the build', () => Promise.resolve(7), clock)).resolves.toBe(7);
    expect(lines).toStrictEqual(['@stayingupwind/adapter: the build in 0.1s']);
  });
});

describe('phaseLine', () => {
  it('rounds to a tenth of a second', () => {
    expect(phaseLine('setup', 0, true)).toBe('@stayingupwind/adapter: setup in 0.0s');
    expect(phaseLine('setup', 75_049, true)).toBe('@stayingupwind/adapter: setup in 75.0s');
    expect(phaseLine('setup', 1949, false)).toBe('@stayingupwind/adapter: setup failed after 1.9s');
  });
});
