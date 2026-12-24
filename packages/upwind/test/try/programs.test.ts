import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { run } from '../../src/try/programs.ts';

describe('a program of a trial', () => {
  it('is ended, and the run told why, where what it writes cannot be kept', async () => {
    // A log at a directory's own path, which no stream opens.
    const logFile = mkdtempSync(path.join(tmpdir(), 'upwind-programs-'));
    const program = run({
      command: process.execPath,
      args: ['-e', "console.log('hello'); setInterval(() => {}, 1000)"],
      cwd: tmpdir(),
      env: {},
      timeoutMs: 60_000,
      signal: new AbortController().signal,
      logFile,
    });

    await expect(program).rejects.toThrow('EISDIR');
  });
});
