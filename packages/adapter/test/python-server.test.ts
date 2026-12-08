import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

const PYTHON = fileURLToPath(new URL('../src/python', import.meta.url));

async function hasPython(): Promise<boolean> {
  try {
    await promisify(execFile)('python3', ['--version']);
    return true;
  } catch {
    return false;
  }
}

const python = await hasPython();

describe('the Python Functions server', () => {
  it.skipIf(!python)(
    'passes its own tests (src/python/test_server.py)',
    { timeout: 120_000 },
    async () => {
      const { stderr } = await promisify(execFile)(
        'python3',
        ['-I', '-B', '-m', 'unittest', 'discover', '-s', PYTHON, '-p', 'test_*.py'],
        { cwd: PYTHON, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } },
      );

      expect(stderr).toMatch(/\nOK\n?$/u);
    },
  );
});
