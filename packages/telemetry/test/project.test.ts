import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { normalizeRemote, projectIdOf, projectProperties } from '../src/project.ts';

/** Each test's own project directory. */
const temp = { root: '' };

/** A file in the project, with the directories it is in. */
async function put(relative: string, contents: string): Promise<void> {
  const file = path.join(temp.root, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, contents);
}

describe('project', () => {
  beforeEach(async () => {
    temp.root = await mkdtemp(path.join(os.tmpdir(), 'upwind-telemetry-project-'));
  });

  afterEach(async () => {
    await rm(temp.root, { recursive: true, force: true });
  });

  describe('projectProperties', () => {
    it('describes the project by what it depends on and the files that configure it', async () => {
      await put(
        'package.json',
        JSON.stringify({
          name: 'acme-secret-launch',
          type: 'module',
          scripts: { dev: 'upwind dev', build: 'upwind build' },
          dependencies: {
            next: '16.5.1',
            react: '19.3.1',
            '@stayingupwind/sdk': '^0.6.0',
            'acme-internal-lib': '1.0.0',
          },
          devDependencies: { upwind: '^0.6.0', typescript: '6.0.3' },
        }),
      );
      await put('node_modules/next/package.json', JSON.stringify({ version: '16.5.1' }));
      await put('node_modules/react/package.json', JSON.stringify({ version: '19.3.1' }));
      await put('app/page.tsx', '');
      await put('upwind.config.ts', '');
      await put('next.config.ts', '');
      await put('pnpm-lock.yaml', '');
      await put('.env.local', 'SECRET=1');
      await mkdir(path.join(temp.root, '.git'));
      await put(
        '.git/config',
        '[core]\n\tbare = false\n[remote "origin"]\n\turl = git@github.com:acme/secret-launch.git\n',
      );

      const properties = projectProperties(temp.root, 'salt');

      expect(properties).toMatchObject({
        next_version: '16.5.1',
        react_version: '19.3.1',
        module_type: 'module',
        dependency_count: 4,
        dev_dependency_count: 2,
        known_dependencies: ['@stayingupwind/sdk', 'next', 'react', 'typescript', 'upwind'],
        scripts_use_upwind: true,
        has_app_router: true,
        has_pages_router: false,
        upwind_config: 'upwind.config.ts',
        next_config: 'next.config.ts',
        lockfile: 'pnpm',
        env_files: ['.env.local'],
        in_git_repository: true,
        has_git_remote: true,
        git_host: 'github.com',
      });

      const sent = JSON.stringify(properties);

      expect(sent).not.toContain('acme');
      expect(sent).not.toContain('SECRET');
      expect(sent).not.toContain(temp.root);
    });

    it('names a self-hosted repository only as another host', async () => {
      await mkdir(path.join(temp.root, '.git'));
      await put(
        '.git/config',
        '[remote "origin"]\n\turl = https://git.acme.internal/web/site.git\n',
      );

      expect(projectProperties(temp.root, 'salt')['git_host']).toBe('other');
    });

    it('says what it can of a directory with nothing in it', () => {
      expect(projectProperties(temp.root, 'salt')).toMatchObject({ has_package_json: false });
    });
  });

  describe('projectIdOf', () => {
    it('is the same for the same repository however it was cloned, and differs by salt', async () => {
      await mkdir(path.join(temp.root, 'a', '.git'), { recursive: true });
      await mkdir(path.join(temp.root, 'b', '.git'), { recursive: true });
      await put('a/.git/config', '[remote "origin"]\n\turl = git@github.com:Acme/Site.git\n');
      await put('b/.git/config', '[remote "origin"]\n\turl = https://token@github.com/acme/site\n');
      const a = projectIdOf(path.join(temp.root, 'a'), 'salt');

      expect(a).toBe(projectIdOf(path.join(temp.root, 'b'), 'salt'));
      expect(a).not.toBe(projectIdOf(path.join(temp.root, 'a'), 'other salt'));
      expect(a).toMatch(/^[\da-f]{32}$/u);
    });

    it('normalizes the ways a remote is written', () => {
      expect(normalizeRemote('git@github.com:acme/site.git')).toBe('github.com/acme/site');
      expect(normalizeRemote('https://user:pw@github.com/acme/site.git/')).toBe(
        'github.com/acme/site',
      );
      expect(normalizeRemote('ssh://git@github.com/acme/site')).toBe('github.com/acme/site');
    });
  });
});
