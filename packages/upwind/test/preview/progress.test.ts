import { describe, expect, it } from 'vitest';

import { drawsInPlace, startProgress } from '../../src/preview/progress.ts';

/** The terminal's escape character, which starts every control sequence. */
const ESCAPE = String.fromCodePoint(0x1b);

/**
 * What `upwind preview --check` shows while it runs: one line redrawn in place on a terminal, and
 * a line a phase — never a control character, never a line a step — anywhere else.
 */

/** A clock the test moves, and a sink that keeps what was written. */
function harness(
  isTTY: boolean,
  columns?: number,
): {
  readonly written: string[];
  readonly at: { ms: number };
  readonly progress: ReturnType<typeof startProgress>;
} {
  const written: string[] = [];
  const at = { ms: 0 };
  const progress = startProgress(
    {
      isTTY,
      columns,
      write: (text) => {
        written.push(text);
      },
    },
    () => at.ms,
  );
  return { written, at, progress };
}

describe('a check’s progress off a terminal', () => {
  it('is a line a phase, with the time taken, and none for each step of a phase', () => {
    const { written, at, progress } = harness(false);

    progress.phase('reading the build');
    at.ms = 61_000;
    progress.phase('starting the stack');
    at.ms = 64_000;
    progress.phase("asking the build's routes", '1 judged, 0 failed, 0 not judged');
    progress.phase("asking the build's routes", '2 judged, 0 failed, 0 not judged');
    progress.phase("asking the build's routes", '3 judged, 1 failed, 0 not judged');
    progress.stop();

    expect(written).toStrictEqual([
      'upwind: reading the build (0 s)\n',
      'upwind: starting the stack (1 min 1 s)\n',
      "upwind: asking the build's routes — 1 judged, 0 failed, 0 not judged (1 min 4 s)\n",
    ]);
    expect(written.join('').includes('\r') || written.join('').includes(ESCAPE)).toBe(false);
  });

  it('prints a warning whole, between phases', () => {
    const { written, progress } = harness(false);

    progress.phase('reading the build');
    progress.above(() => {
      written.push('upwind: a warning\n');
    });
    progress.stop();

    expect(written).toStrictEqual(['upwind: reading the build (0 s)\n', 'upwind: a warning\n']);
  });
});

describe('a check’s progress on a terminal', () => {
  it('is one line drawn in place, cleared for a warning and when it stops', () => {
    const { written, progress } = harness(true);

    progress.phase('reading the build');
    progress.above(() => {
      written.push('upwind: a warning\n');
    });
    progress.stop();
    progress.phase('after the stop');

    expect(written).toStrictEqual([
      '\r\u{1B}[2Kupwind: reading the build (0 s)',
      '\r\u{1B}[2K',
      'upwind: a warning\n',
      '\r\u{1B}[2Kupwind: reading the build (0 s)',
      '\r\u{1B}[2K',
    ]);
  });

  it('fits the phase and elapsed time on one line in a split terminal', () => {
    const { written, progress } = harness(true, 40);
    progress.phase('Checking static files', '9 passed, 0 failed, 0 skipped');
    progress.phase('Checking for changes to your original project');
    progress.stop();

    expect(written[0]).toContain('Checking static files (0 s)');
    expect(written[1]).toContain('… (0 s)');
    expect(written.every((line) => line.slice(5).length < 40)).toBe(true);
    expect(drawsInPlace({ isTTY: true }, false, 'dumb')).toBe(false);
  });

  it('is drawn in place only on a terminal that is not a CI service’s log', () => {
    expect(drawsInPlace({ isTTY: true }, false)).toBe(true);
    expect(drawsInPlace({ isTTY: true }, true)).toBe(false);
    expect(drawsInPlace({ isTTY: false }, false)).toBe(false);
    expect(drawsInPlace({}, false)).toBe(false);
  });
});
