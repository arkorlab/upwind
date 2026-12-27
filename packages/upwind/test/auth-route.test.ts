import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { prepareAuth } from '../src/auth/prepare.ts';

/** The one file upwind writes into a project's source: which projects get it. */
describe('the generated auth route', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'upwind-auth-route-'));
    await mkdir(path.join(dir, 'app'));
    // None of these runs has anything to say.
    vi.spyOn(console, 'warn').mockImplementation((text: string) => {
      throw new Error(text);
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  function routeFile(name = 'route.ts'): string {
    return path.join(dir, 'app/%5F%5Fupwind/auth/[...all]', name);
  }

  it.each([
    ['auth.ts', 'route.ts'],
    ['auth.mjs', 'route.js'],
  ])('is written for a project with an %s, as a %s', async (config, route) => {
    await writeFile(
      path.join(dir, config),
      "export { defineAuth as auth } from '@stayingupwind/auth';",
    );
    await prepareAuth(dir);

    await expect(readFile(routeFile(route), 'utf8')).resolves.toContain(
      "from '@stayingupwind/auth/next'",
    );
  });

  /**
   * Auth.js keeps its config in a file of the same name and in the same place. The route imports a
   * package such a project does not have, so writing it would fail the project's build.
   */
  it.each(['auth.ts', 'src/auth.ts'])(
    'is not written for the config of another library in %s',
    async (config) => {
      await mkdir(path.join(dir, 'src'));
      await writeFile(path.join(dir, config), "import NextAuth from 'next-auth';");

      await expect(prepareAuth(dir)).resolves.toStrictEqual({});
      expect(existsSync(path.join(dir, 'app/%5F%5Fupwind'))).toBe(false);
    },
  );

  it('goes where an earlier release wrote it for such a config', async () => {
    const config = path.join(dir, 'auth.ts');
    await writeFile(config, "import '@stayingupwind/auth';");
    await prepareAuth(dir);

    expect(existsSync(routeFile())).toBe(true);

    await writeFile(config, "import NextAuth from 'next-auth';");
    await prepareAuth(dir);

    expect(existsSync(path.join(dir, 'app/%5F%5Fupwind'))).toBe(false);
  });

  it('is written for a config that has its instance from elsewhere, where the package is installed', async () => {
    await mkdir(path.join(dir, 'node_modules/@stayingupwind/auth'), { recursive: true });
    await writeFile(path.join(dir, 'auth.ts'), "export { auth } from './lib/auth';");
    await prepareAuth(dir);

    expect(existsSync(routeFile())).toBe(true);
  });

  it('is written through a link to a project whose workspace has the package installed', async () => {
    const workspace = path.join(dir, 'workspace');
    await mkdir(path.join(workspace, 'site/app'), { recursive: true });
    await mkdir(path.join(workspace, 'node_modules/@stayingupwind/auth'), { recursive: true });
    await writeFile(path.join(workspace, 'site/auth.ts'), "export { auth } from './lib/auth';");
    const link = path.join(dir, 'link');
    await symlink(path.join(workspace, 'site'), link, 'dir');

    await expect(prepareAuth(link)).resolves.not.toStrictEqual({});
  });
});
