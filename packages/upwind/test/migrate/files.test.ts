import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { NotProjectFileError, readProjectFile } from '../../src/migrate/files.ts';

/**
 * A file of the project as `upwind migrate` reads it: a regular file of the checkout, and never what
 * a link points at — which could be anything on the machine, `/proc/self/environ` among it.
 */

const SECRET = 'UPWIND_TEST_SECRET_7d1c';

function project(): { dir: string; outside: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'upwind-migrate-files-'));
  const elsewhere = mkdtempSync(path.join(tmpdir(), 'upwind-migrate-outside-'));
  const outside = path.join(elsewhere, 'env');
  writeFileSync(outside, `${SECRET}=1\n`);
  return { dir, outside };
}

describe('a file of the project, as migrate reads it', () => {
  it('reads a regular file', async () => {
    const { dir } = project();
    writeFileSync(path.join(dir, '.nvmrc'), '24\n');

    await expect(readProjectFile(path.join(dir, '.nvmrc'))).resolves.toBe('24\n');
  });

  it('never reads what a link points at, and does not say where it points', async () => {
    const { dir, outside } = project();
    symlinkSync(outside, path.join(dir, '.nvmrc'));

    const read = readProjectFile(path.join(dir, '.nvmrc'));

    await expect(read).rejects.toThrow(NotProjectFileError);
    await expect(read).rejects.toThrow('it is a link, which migrate does not follow');
    await expect(read).rejects.not.toThrow(outside);
  });

  it('reads nothing that is not a regular file', async () => {
    const { dir } = project();
    mkdirSync(path.join(dir, '.nvmrc'));

    await expect(readProjectFile(path.join(dir, '.nvmrc'))).rejects.toThrow(
      'it is not a regular file',
    );
  });

  it('throws as readFile does for a file that is not there', async () => {
    const { dir } = project();

    await expect(readProjectFile(path.join(dir, '.nvmrc'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });
});
