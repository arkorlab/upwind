import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { UPWIND_BUILD_NOTES_ENV } from '@stayingupwind/core/paas';
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';

import { sentenceOf, tableOf } from '../../src/build/report-text.ts';
import { type BuildReport, reportOf } from '../../src/build/report.ts';
import { BuildWatch } from '../../src/build/watch.ts';

const MIB = 1_048_576;
const FROM = 1_800_000_000_000;
const TURBOPACK = path.join('cache', 'turbopack', 'v16.5.3-975316f4');

/** A line of Next.js's trace: spans in microseconds, begun so many milliseconds into the build. */
function traced(...spans: readonly (readonly [name: string, atMs: number, ms: number])[]): string {
  const written = spans.map(([name, atMs, ms]) => {
    return {
      name,
      duration: ms * 1000,
      startTime: FROM + atMs,
      tags: {},
    };
  });
  return `${JSON.stringify(written)}\n`;
}

/** Processes that use one processor evenly, and hold a MiB more with every sample. */
const moments = Array.from({ length: 41 }, (_, at) => {
  return {
    atMs: FROM + at * 100,
    cpuMs: at * 100,
    bytes: (at + 100) * MIB,
  };
});

describe('the report of a build', () => {
  const work = { dir: '' };
  const distDir = (): string => path.join(work.dir, '.next');

  function write(file: string, text: string, at = FROM + 500): void {
    const target = path.join(distDir(), file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
    utimesSync(target, at / 1000, at / 1000);
  }

  const build = (over: Partial<Parameters<typeof reportOf>[0]> = {}): BuildReport => {
    return reportOf({
      fromMs: FROM,
      toMs: FROM + 4000,
      moments,
      notes: { distDir: distDir(), caches: [TURBOPACK], serverFiles: { compiled: 3, reused: 146 } },
      failed: false,
      ...over,
    });
  };

  beforeEach(() => {
    vi.stubEnv('CI', '');
    work.dir = mkdtempSync(path.join(tmpdir(), 'upwind-report-'));
    write(`${TURBOPACK}/00000004.sst`, 'compiled');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(work.dir, { recursive: true, force: true });
  });

  it.each([
    { workersBundle: true, exitCode: 0, preview: true },
    { workersBundle: true, exitCode: 1, preview: false },
    { workersBundle: undefined, exitCode: 0, preview: false },
  ])(
    'only suggests preview for a successful Workers build ($workersBundle, exit $exitCode)',
    ({ workersBundle, exitCode, preview }) => {
      const watch = new BuildWatch();
      const file = watch.env[UPWIND_BUILD_NOTES_ENV];
      assert.isDefined(file, 'BuildWatch did not create a notes file');
      writeFileSync(file, JSON.stringify({ workersBundle }));
      const ended = watch.end({ exitCode, signalCode: null });

      expect(ended.workersBundle === true).toBe(preview);
    },
  );

  it('says what the whole took, and what it did not have to do again', () => {
    expect(sentenceOf(build())).toBe(
      "upwind: built in 4.0 s, with 4.0 s of CPU time and at most 140 MiB of memory. Reused from an earlier build: Next.js's cache, 146 of 149 server files.",
    );
  });

  it('says so where there was nothing to reuse', () => {
    const notes = { distDir: distDir(), caches: [], serverFiles: { compiled: 149, reused: 0 } };

    expect(sentenceOf(build({ notes }))).toContain(
      '. Nothing of an earlier build could be reused.',
    );
  });

  /** Whether a build is said to have read a cache, of those that were there as it began. */
  const readsOne = (caches: readonly string[]): boolean | undefined =>
    build({ notes: { distDir: distDir(), caches } }).reused?.nextCache;

  it('knows the cache Turbopack read from the others that are there', () => {
    const older = path.join('cache', 'turbopack', 'v16.5.2-11111111');
    // Next.js keeps the cache of its version before for some days, and webpack's is not Turbopack's.
    write(`${older}/00000001.sst`, 'compiled before', FROM - 60_000);
    write('cache/webpack/server-production/0.pack', 'compiled before', FROM - 60_000);

    expect(readsOne([older])).toBe(false);
    expect(readsOne([older, TURBOPACK])).toBe(true);

    // Taken from another checkout as the build began, and so older than the build.
    write(`${TURBOPACK}/00000001.sst`, 'compiled elsewhere', FROM - 60_000);

    expect(readsOne([older])).toBe(true);
  });

  it('knows that a build which keeps no cache read none, and restoring one would not help', () => {
    write(`${TURBOPACK}/00000001.sst`, 'compiled before it was turned off', FROM - 60_000);
    vi.stubEnv('CI', 'true');
    const notes = { distDir: distDir(), serverFiles: { compiled: 3, reused: 146 } };
    const report = build({ notes });

    expect(sentenceOf(report)).toContain(
      '. Reused from an earlier build: 146 of 149 server files.',
    );
    expect(tableOf(report, work.dir, 4096 * MIB)).not.toContain('https:');
  });

  it('takes a cache that cannot be read for one that the build did not read', () => {
    write('cache/turbopack/no-directory', 'a file, which cannot be listed');

    expect(readsOne([])).toBe(false);
  });

  it('gives each part its share, and the rest to Next.js itself', () => {
    write(
      'trace-build',
      traced(['next-build', 200, 3700], ['run-turbopack', 500, 1000], ['static-check', 1500, 800]) +
        traced(['turbopack-emit', 1400, 50], ['adapter-handle-build-complete', 2500, 1200]) +
        // An app without TypeScript: the check is over as it begins.
        traced(['run-typescript', 1500, 2]),
    );

    expect(tableOf(build(), work.dir, 16_384 * MIB).split('\n')).toStrictEqual([
      '',
      '                      time  CPU time  peak memory',
      'Compile the app      1.0 s     1.0 s      115 MiB',
      'Read the routes      0.8 s     0.8 s      123 MiB',
      'Make the deployment  1.2 s     1.2 s      137 MiB',
      'All the rest         1.0 s     1.0 s',
      'The whole build      4.0 s     4.0 s      140 MiB',
    ]);
  });

  it('is of this build alone, and compared with the one before it', () => {
    write('trace-build', traced(['run-turbopack', -90_000, 1000]));
    build({ toMs: FROM + 2000 });
    const second = build();

    expect(second.phases).toStrictEqual([]);
    expect(second.before).toMatchObject({ durationMs: 2000, cpuMs: 2000 });
    expect(tableOf(second, work.dir, 16_384 * MIB)).toContain('The build before');
    // One that failed took what it took, and is no measure for the next.
    expect(build({ failed: true, toMs: FROM + 100 }).before).toBeUndefined();
    expect(build().before).toMatchObject({ durationMs: 4000 });
  });

  it('says what would have the next build take less', () => {
    const notes = { distDir: distDir(), caches: [] };
    const advice = (memoryMib: number): string =>
      tableOf(build({ notes }), work.dir, memoryMib * MIB);

    expect(advice(4096)).not.toContain('https:');

    writeFileSync(path.join(work.dir, '.git'), 'gitdir: /home/ada/app/.git/worktrees/fix-login\n');

    expect(advice(4096)).toContain('#start-a-new-worktree-from-another-checkout');

    vi.stubEnv('CI', 'true');

    expect(advice(4096)).toContain('#keep-it-between-ci-runs');
    expect(advice(150)).toContain('nearly all of the 150 MiB of memory');
  });

  it('says no more than the system and the adapter told', () => {
    const report = build({ moments: undefined, notes: {} });

    expect(sentenceOf(report)).toBe('upwind: built in 4.0 s.');
    expect(tableOf(report, work.dir, 4096 * MIB).trim()).toBe('time\nThe whole build  4.0 s');
  });
});
