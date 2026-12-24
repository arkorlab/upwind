import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { normalizeRemote, projectIdOf, projectProperties, rangeKind } from '../src/project.ts';

/** Each test's own project directory. */
const temp = { root: '' };

/** A file in the project, with the directories it is in. */
async function put(relative: string, contents: string): Promise<void> {
  const file = path.join(temp.root, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, contents);
}

/** What every project reports, with or without a manifest. */
const EMPTY_PROJECT_FIELDS: readonly string[] = [
  'project_id',
  'next_version',
  'react_version',
  'installed_versions',
  'has_package_json',
  'has_src_dir',
  'has_app_router',
  'has_pages_router',
  'next_config',
  'upwind_config',
  'middleware_file',
  'instrumentation_file',
  'has_tsconfig',
  'has_vercel_json',
  'has_wrangler_config',
  'has_agents_md',
  'has_built_bundle',
  'has_native_artifact',
  'lockfile',
  'lockfile_depth',
  'in_monorepo',
];

/** And what a project with a `package.json` reports besides. */
const MANIFEST_FIELDS: readonly string[] = [
  'module_type',
  'dependency_count',
  'dev_dependency_count',
  'known_dependencies',
  'declared_versions',
  'has_workspaces',
  'scripts_use_upwind',
  'scripts_use_next',
];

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
            '@stayingupwind/acme-private-service': 'file:./internal',
            'acme-internal-lib': '1.0.0',
            'next-intl': 'acme-secret-preview',
          },
          devDependencies: {
            upwind: '^0.6.0',
            typescript: '6.0.3',
            tailwindcss: 'file:../acme-vendor/tailwindcss',
            'better-auth': 'github:acme/better-auth-fork',
          },
        }),
      );
      await put('node_modules/next/package.json', JSON.stringify({ version: '16.5.1' }));
      await put('node_modules/react/package.json', JSON.stringify({ version: '19.3.1' }));
      await put(
        'node_modules/typescript/package.json',
        JSON.stringify({ version: '6.0.3-acme-patched' }),
      );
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
        dependency_count: 6,
        dev_dependency_count: 4,
        known_dependencies: [
          '@stayingupwind/sdk',
          'better-auth',
          'next',
          'next-intl',
          'react',
          'tailwindcss',
          'typescript',
          'upwind',
        ],
        declared_versions: {
          '@stayingupwind/sdk': '^0.6.0',
          'better-auth': 'other',
          next: '16.5.1',
          'next-intl': 'other',
          react: '19.3.1',
          tailwindcss: 'local',
          typescript: '6.0.3',
          upwind: '^0.6.0',
        },
        installed_versions: { next: '16.5.1', react: '19.3.1', typescript: 'other' },
        scripts_use_upwind: true,
        has_app_router: true,
        has_pages_router: false,
        upwind_config: 'upwind.config.ts',
        next_config: 'next.config.ts',
        lockfile: 'pnpm',
      });

      const sent = JSON.stringify(properties);

      // A populated project reports the same fields as an empty one, and the manifest's own few.
      expect(Object.keys(properties).toSorted((a, b) => a.localeCompare(b))).toStrictEqual(
        [...EMPTY_PROJECT_FIELDS, ...MANIFEST_FIELDS].toSorted((a, b) => a.localeCompare(b)),
      );
      expect(sent).not.toContain('acme');
      expect(sent).not.toContain('SECRET');
      expect(sent).not.toContain(temp.root);
    });

    /** A project half way to another language has two, and only one of them is in effect. */
    it('names the configuration that is loaded where there are two', async () => {
      await put('next.config.ts', '');
      await put('next.config.js', '');
      await put('upwind.config.js', '');
      await put('upwind.jsonc', '');

      expect(projectProperties(temp.root, 'salt')).toMatchObject({
        next_config: 'next.config.js',
        upwind_config: 'upwind.jsonc',
      });
    });

    it('reports exactly the fields docs/telemetry.md lists, and no others', () => {
      // A field added here is a field to add to the documentation, and to argue for there.
      expect(
        Object.keys(projectProperties(temp.root, 'salt')).toSorted((a, b) => a.localeCompare(b)),
      ).toStrictEqual([...EMPTY_PROJECT_FIELDS].toSorted((a, b) => a.localeCompare(b)));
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
      expect(normalizeRemote('https://github.com/Acme/Site.GIT')).toBe('github.com/acme/site');
      expect(normalizeRemote('git@github.com:Acme/Site.GIT')).toBe('github.com/acme/site');

      const greek = normalizeRemote('https://git.example/team/ΟΣ');

      expect(normalizeRemote('https://git.example/team/ΟΣ.git')).toBe(greek);
      expect(normalizeRemote('https://git.example/team/ΟΣ.GIT')).toBe(greek);
    });
  });
});

describe('rangeKind', () => {
  it('reports a range made of versions, or a public tag, as itself', () => {
    for (const range of [
      '16.5.1',
      '^19.3.1',
      '>=6 <7',
      '1 - 2',
      '^15 || ^16',
      '16.5.0-canary.3',
      '19.x',
      '*',
      'latest',
      'canary',
    ]) {
      expect(rangeKind(range)).toBe(range);
    }
  });

  it('reports anything else by what kind of thing it is, never as itself', () => {
    expect(rangeKind('acme-private-preview')).toBe('other');
    expect(rangeKind('1.0.0-acme-launch')).toBe('other');
    expect(rangeKind('github:acme/fork')).toBe('other');
    expect(rangeKind('https://acme.example/pkg.tgz')).toBe('other');
    expect(rangeKind('file:../vendor')).toBe('local');
    expect(rangeKind('workspace:*')).toBe('workspace');
    expect(rangeKind('npm:acme-fork@1')).toBe('alias');
  });
});
