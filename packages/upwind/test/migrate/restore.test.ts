import { existsSync, promises as fs, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { link, rename } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';

import { runMigrate } from '../../src/migrate/command.ts';
import { restoreWhole } from '../../src/migrate/files.ts';
import * as output from '../../src/output.ts';
import { PLAIN, written } from './fixtures.ts';

vi.mock(import('node:fs/promises'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, rename: vi.fn(actual.rename), link: vi.fn(actual.link) };
});

const CONFIG = 'next.config.ts';
const SAVE = '// saved just before rollback\n';
const LATER = '// saved again during rollback\n';

async function failedMigration(twice: boolean) {
  const projectDir = written(PLAIN);
  const target = path.join(projectDir, CONFIG);
  const ignore = path.join(projectDir, '.gitignore');
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to === ignore) throw new Error('simulated write failure');
    // An editor saves just after the last read, and possibly once the path is vacant.
    if (from === target) writeFileSync(target, SAVE);
    await fs.rename(from, to);
    if (from === target && twice) writeFileSync(target, LATER);
  });

  const status = await runMigrate({ projectDir, apply: true, dryRun: false, json: true });
  const temporary = readdirSync(projectDir).filter((file) => file.startsWith('.upwind-migrate-'));

  return { projectDir, target, temporary, status };
}

describe('a save during migration rollback', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockReturnValue(undefined);
    vi.spyOn(console, 'error').mockReturnValue(undefined);
    vi.spyOn(output, 'setJson');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetAllMocks();
  });

  it('puts back a save made after the last check and restores the other files', async () => {
    const { status, projectDir, target, temporary } = await failedMigration(false);

    expect(status).toBe(1);
    expect(readFileSync(target, 'utf8')).toBe(SAVE);
    expect(readFileSync(path.join(projectDir, 'package.json'), 'utf8')).toBe(PLAIN['package.json']);
    expect(temporary).toStrictEqual([]);
    expect(output.setJson).toHaveBeenLastCalledWith({ applied: false, written: [CONFIG] });
  });

  it('reports the displaced copy when another save wins the path', async () => {
    const { status, projectDir, target, temporary } = await failedMigration(true);
    const saved = path.join(temporary[0] ?? '', 'saved');

    expect(status).toBe(1);
    expect(temporary).toHaveLength(1);
    expect(readFileSync(target, 'utf8')).toBe(LATER);
    expect(readFileSync(path.join(projectDir, saved), 'utf8')).toBe(SAVE);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining(saved));
    expect(output.setJson).toHaveBeenLastCalledWith({
      applied: false,
      written: [CONFIG],
      recovery: { [CONFIG]: saved },
    });
  });

  it('does not replace a save published after the file was taken aside', async () => {
    const file = path.join(written({ [CONFIG]: 'after' }), CONFIG);
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      await fs.rename(from, to);
      writeFileSync(file, LATER);
    });

    const result = await restoreWhole(file, { before: 'before', after: 'after' });

    assert(typeof result === 'object');

    expect(readFileSync(file, 'utf8')).toBe(LATER);
    expect(readFileSync(result.recovery, 'utf8')).toBe('before');
  });

  it('removes a file created by the migration', async () => {
    const file = path.join(written({ '.gitignore': 'after' }), '.gitignore');

    await expect(restoreWhole(file, { before: undefined, after: 'after' })).resolves.toBe(
      'restored',
    );
    expect(existsSync(file)).toBe(false);
  });

  it('keeps a file created by the migration if someone has edited it', async () => {
    const file = path.join(written({ '.gitignore': SAVE }), '.gitignore');

    await expect(restoreWhole(file, { before: undefined, after: 'after' })).resolves.toBe(
      'changed',
    );
    expect(readFileSync(file, 'utf8')).toBe(SAVE);
  });

  it('leaves the path untouched if the filesystem cannot publish without overwriting', async () => {
    const root = written({ [CONFIG]: 'after' });
    const file = path.join(root, CONFIG);
    vi.mocked(link).mockRejectedValueOnce(new Error('hard links unavailable'));

    await expect(restoreWhole(file, { before: 'before', after: 'after' })).rejects.toThrow(
      'hard links unavailable',
    );
    expect(readFileSync(file, 'utf8')).toBe('after');
    expect(readdirSync(root)).toStrictEqual([CONFIG]);
  });
});
