import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ownVersion } from '../../src/manifest.ts';
import { runMigrate } from '../../src/migrate/command.ts';
import * as files from '../../src/migrate/files.ts';
import { lineDiff } from '../../src/migrate/line-diff.ts';
import * as output from '../../src/output.ts';
import { PLAIN, written } from './fixtures.ts';

const APPLY = { dryRun: false, apply: true, json: true };

function read(dir: string, file: string): string {
  return readFileSync(path.join(dir, file), 'utf8');
}

function manifest(build: string, next = '16.5.3'): string {
  return JSON.stringify({ name: 'shop', dependencies: { next }, scripts: { build } });
}

describe('migrating a package from its deployment settings to the commands to run', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockReturnValue(undefined);
    vi.spyOn(console, 'error').mockReturnValue(undefined);
    vi.spyOn(output, 'setJson');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses the directory of the build for the config, checks and ignored files', async () => {
    const top = 'export default {};';
    const projectDir = written({
      'package.json': manifest('next build ./site/'),
      'next.config.ts': top,
      'site/app/page.tsx': '',
      'site/next.config.ts': 'export default {};\n',
      'site/wrangler.toml': 'name = "shop"\n',
      'site/upwind.config.ts': 'export default {};\n',
      '.gitignore': '/.arkor/\n/.upwind/\n',
    });

    await expect(runMigrate({ projectDir, ...APPLY })).resolves.toBe(0);
    expect(output.setJson).toHaveBeenCalledWith(
      expect.objectContaining({
        next: expect.arrayContaining([
          'npm install',
          'npx upwind build site',
          'npx upwind preview site --check',
        ]) as unknown,
        deployPlan: expect.objectContaining({
          command: 'npx upwind deploy site --dry-run',
        }) as unknown,
        wrangler: expect.objectContaining({ file: 'site/wrangler.toml' }) as unknown,
      }),
    );
    expect(vi.mocked(output.setJson).mock.calls[0]?.[0]).toMatchObject({
      project: { buildDirectory: 'site', upwindConfig: { file: 'site/upwind.config.ts' } },
    });
    expect(read(projectDir, 'next.config.ts')).toBe(top);
    expect(read(projectDir, 'site/next.config.ts')).toContain('adapterPath');
    expect(read(projectDir, 'package.json')).toContain('"upwind dev site"');
    expect(read(projectDir, '.gitignore').split('\n')).toStrictEqual(
      expect.arrayContaining(['/site/.arkor/', '/site/.upwind/', '/site/.next/']),
    );

    await runMigrate({ projectDir, ...APPLY });

    expect(output.setJson).toHaveBeenLastCalledWith(expect.objectContaining({ changes: [] }));
  });

  it('quotes a literal directory with spaces and keeps Vercel’s config', async () => {
    const projectDir = written({
      'package.json': manifest('next build "web site"'),
      'web site/next.config.mjs': 'export default {}',
      'web site/vercel.json': '{}',
    });

    await expect(runMigrate({ projectDir, ...APPLY })).resolves.toBe(0);

    const target = process.platform === 'win32' ? '"web site"' : "'web site'";

    expect(output.setJson).toHaveBeenCalledWith(
      expect.objectContaining({
        next: expect.arrayContaining([
          `npx upwind build ${target}`,
          `npx upwind preview ${target} --check`,
        ]) as unknown,
      }),
    );
    expect(read(projectDir, 'web site/next.config.mjs')).toBe('export default {}');
  });

  it('does not change a sibling’s config even when a workspace script builds it', async () => {
    const top = written({
      'package.json': JSON.stringify({ private: true, workspaces: ['apps/*'] }),
      'apps/shop/package.json': manifest('next build ../site'),
      'apps/site/next.config.ts': 'export default {}',
    });
    const projectDir = path.join(top, 'apps/shop');

    await expect(runMigrate({ projectDir, ...APPLY })).resolves.toBe(0);
    expect(read(top, 'apps/site/next.config.ts')).toBe('export default {}');
    expect(output.setJson).toHaveBeenCalledWith(
      expect.objectContaining({
        next: expect.arrayContaining(['npx upwind build ../site']) as unknown,
        manual: [expect.stringContaining('outside this package')],
      }),
    );
  });

  it('refuses a directory reached through a link before writing anything', async () => {
    const text = manifest('next build link/site');
    const projectDir = written({ 'package.json': text });
    const other = written({ 'site/next.config.ts': 'export default {}' });
    symlinkSync(other, path.join(projectDir, 'link'), 'junction');

    await expect(runMigrate({ projectDir, ...APPLY })).resolves.toBe(1);
    expect(output.setJson).toHaveBeenCalledWith(
      expect.objectContaining({
        blockers: [expect.objectContaining({ code: 'build-directory' })],
      }),
    );
    expect(read(projectDir, 'package.json')).toBe(text);
    expect(read(other, 'site/next.config.ts')).toBe('export default {}');
  });

  it.each([
    ['15.4.0', 'next-unsupported'],
    ['16.4.0', 'next-unknown'],
  ])('does not let stale node_modules overrule a declaration of %s', async (range, code) => {
    const text = manifest('next build', range);
    const projectDir = written({ ...PLAIN, 'package.json': text });

    await expect(runMigrate({ projectDir, ...APPLY })).resolves.toBe(1);
    expect(output.setJson).toHaveBeenCalledWith(
      expect.objectContaining({ blockers: [expect.objectContaining({ code })] }),
    );
    expect(vi.mocked(output.setJson).mock.calls[0]?.[0]).toMatchObject({
      project: { next: { note: expect.stringContaining('16.5.3 does not match') as unknown } },
    });
    expect(read(projectDir, 'package.json')).toBe(text);
  });

  it('keeps both catalog references and asks to update only the one that differs', async () => {
    const version = String(await ownVersion());
    const settings = `packages: []\ncatalog:\n  upwind: ${version}\ncatalogs:\n  app:\n    "@stayingupwind/adapter": 0.1.0\nallowBuilds:\n  workerd: false\n  esbuild: true\n`;
    const devDependencies = { upwind: 'catalog:', '@stayingupwind/adapter': 'catalog:app' };
    const projectDir = written({
      'package.json': JSON.stringify({
        devDependencies,
        dependencies: { next: '16.5.3' },
        scripts: { build: 'upwind build --target=node && npm run verify' },
      }),
      'next.config.ts': 'export default {}',
      'pnpm-workspace.yaml': settings,
    });

    await expect(runMigrate({ projectDir, ...APPLY })).resolves.toBe(0);
    expect(JSON.parse(read(projectDir, 'package.json'))).toMatchObject({ devDependencies });
    expect(read(projectDir, 'pnpm-workspace.yaml')).toBe(settings);
    expect(output.setJson).toHaveBeenCalledWith(
      expect.objectContaining({
        manual: [
          expect.stringContaining('@stayingupwind/adapter uses `catalog:app`'),
          expect.stringContaining('upwind build --target=node && npm run verify'),
        ],
      }),
    );
  });

  it.each([true, false])(
    'restores only files it still owns after a later write fails (edited %s)',
    async (edited) => {
      const projectDir = written(PLAIN);
      const replace = files.replaceWhole;
      vi.spyOn(files, 'replaceWhole').mockImplementation(async (file, text) => {
        if (file.endsWith('.gitignore')) {
          if (edited)
            writeFileSync(path.join(projectDir, 'next.config.ts'), '// changed meanwhile');
          throw new Error('write stopped');
        }
        await replace(file, text);
      });

      await expect(runMigrate({ projectDir, ...APPLY })).resolves.toBe(1);
      expect(read(projectDir, 'package.json')).toBe(PLAIN['package.json']);
      expect(read(projectDir, 'next.config.ts')).toBe(
        edited ? '// changed meanwhile' : PLAIN['next.config.ts'],
      );
      expect(output.setJson).toHaveBeenLastCalledWith({
        applied: false,
        written: edited ? ['next.config.ts'] : [],
      });
    },
  );
});

describe('large manifests', () => {
  it('compares changes at opposite ends without a matrix as large as the entire file', () => {
    const lines = Array.from({ length: 100_000 }, (_, index) => String(index)).join('\n');

    expect(lineDiff(`old\n${lines}\nend`, `new\n${lines}\nlast`)).toStrictEqual([
      '- old',
      '+ new',
      '  0',
      '  …',
      '  99999',
      '- end',
      '+ last',
    ]);
  });
});
