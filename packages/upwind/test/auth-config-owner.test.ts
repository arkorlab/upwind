import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { prepareAuth } from '../src/auth/prepare.ts';

/**
 * Whose an `auth.ts` beside `app` is. Auth.js has a project keep its own config under that name and
 * in that place, and the route upwind writes for one of its own imports a package such a project
 * does not have: written there, it fails the project's build over a file nobody wrote.
 */
describe('an auth config beside the app', () => {
  let dir: string;
  let warned: string[];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'upwind-auth-owner-'));
    await mkdir(path.join(dir, 'app'));
    warned = [];
    vi.spyOn(console, 'warn').mockImplementation((text: string) => {
      warned.push(text);
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  function mounted(): boolean {
    return existsSync(path.join(dir, 'app/%5F%5Fupwind/auth/[...all]/route.ts'));
  }

  async function write(file: string, text: string): Promise<void> {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), text);
  }

  // `src/auth.ts`, with the app at the root, is a file upwind has something to say of when it is its
  // own: it would be read from the other place. Of another library's it says nothing.
  it.each(['auth.ts', 'src/auth.ts'])('is left alone in %s when it is Auth.js’s', async (file) => {
    await write(
      file,
      "import NextAuth from 'next-auth';\nexport const { auth } = NextAuth({ providers: [] });\n",
    );

    await expect(prepareAuth(dir)).resolves.toStrictEqual({});
    expect(mounted()).toBe(false);
    expect(warned).toStrictEqual([]);
  });

  it('is mounted when it names the package', async () => {
    await write('auth.ts', "export { defineAuth } from '@stayingupwind/auth';\n");
    await prepareAuth(dir);

    expect(mounted()).toBe(true);
  });

  it('is mounted when it has its instance from elsewhere and the package is installed', async () => {
    await write('node_modules/@stayingupwind/auth/package.json', '{}');
    await write('auth.ts', "export { auth } from './lib/auth';\n");
    await prepareAuth(dir);

    expect(mounted()).toBe(true);
  });
});
