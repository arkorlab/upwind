import { readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runMigrate } from '../../src/migrate/command.ts';
import { readWrangler } from '../../src/migrate/wrangler.ts';
import { OPEN_NEXT, written } from './fixtures.ts';

/**
 * A Wrangler configuration that is there and cannot be opened — its permissions, an I/O error — is
 * not one the project lacks: what it asks of Cloudflare cannot be said, so migrate plans nothing.
 * Permissions are not what makes it so here, since a test run as root reads every file.
 */

vi.mock(import('../../src/migrate/files.ts'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    readProjectFile: async (file: string): Promise<string> => {
      if (path.basename(file) === 'wrangler.jsonc') {
        throw Object.assign(new Error(`EACCES: permission denied, open '${file}'`), {
          code: 'EACCES',
        });
      }
      return await actual.readProjectFile(file);
    },
  };
});

describe('a Wrangler configuration migrate cannot open', () => {
  let said: string[];

  beforeEach(() => {
    said = [];
    const keep = (text: string): void => {
      said.push(text);
    };
    vi.spyOn(console, 'log').mockImplementation(keep);
    vi.spyOn(console, 'error').mockImplementation(keep);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is said to be unreadable, without its path, rather than taken to be absent', async () => {
    const dir = written(OPEN_NEXT);

    await expect(readWrangler(dir)).resolves.toStrictEqual({
      why: 'wrangler.jsonc: it could not be read (EACCES)',
    });
  });

  it('stops migrate before anything is written', async () => {
    const dir = written(OPEN_NEXT);

    await expect(
      runMigrate({ projectDir: dir, dryRun: false, apply: true, json: false }),
    ).resolves.toBe(1);
    expect(said.join('\n')).toContain(
      'upwind: wrangler.jsonc: it could not be read (EACCES); nothing was changed',
    );
    expect(said.join('\n')).not.toContain(dir);

    for (const [file, text] of Object.entries(OPEN_NEXT)) {
      expect(readFileSync(path.join(dir, file), 'utf8')).toBe(text);
    }
  });
});
