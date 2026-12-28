import { existsSync, readFileSync, symlinkSync } from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runMigrate } from '../../src/migrate/command.ts';
import { buildDirectory, rewriteScript } from '../../src/migrate/scripts.ts';
import { buildsWithWebpack } from '../../src/migrate/webpack.ts';
import * as output from '../../src/output.ts';
import { written } from './fixtures.ts';

const APPLY = { dryRun: false, apply: true, json: true };

function manifest(build: string): string {
  return JSON.stringify({ dependencies: { next: '16.5.3' }, scripts: { build } });
}

describe('a Windows build path in a package script', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockReturnValue(undefined);
    vi.spyOn(console, 'error').mockReturnValue(undefined);
    vi.spyOn(output, 'setJson');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [String.raw`next build .\site --webpack`, 'site', 'upwind build ./site --webpack'],
    [
      String.raw`upwind build --webpack "apps\web site"`,
      'apps/web site',
      'upwind build --webpack "apps/web site"',
    ],
  ] as const)(
    'keeps the site in the config, scripts and checks for %s',
    async (build, site, updated) => {
      const projectDir = written({
        'package.json': manifest(build),
        [`${site}/next.config.ts`]: 'export default {};',
      });

      await expect(runMigrate({ ...APPLY, projectDir })).resolves.toBe(0);

      const quoted = site.includes(' ') ? '"apps/web site"' : 'site';
      const target = process.platform === 'win32' ? quoted : quoted.replaceAll('"', "'");
      const changed = readFileSync(path.join(projectDir, 'package.json'), 'utf8');

      expect(readFileSync(path.join(projectDir, site, 'next.config.ts'), 'utf8')).toContain(
        'adapterPath',
      );
      expect(existsSync(path.join(projectDir, 'next.config.ts'))).toBe(false);
      expect(JSON.parse(changed)).toMatchObject({
        scripts: { build: updated, dev: `upwind dev ${quoted}` },
      });
      expect(output.setJson).toHaveBeenCalledWith(
        expect.objectContaining({
          next: expect.arrayContaining([
            `npx upwind build --webpack ${target}`,
            `npx upwind preview ${target} --check`,
          ]) as unknown,
          deployPlan: expect.objectContaining({
            command: `npx upwind deploy ${target} --dry-run --webpack`,
          }) as unknown,
        }),
      );
      await expect(runMigrate({ ...APPLY, projectDir })).resolves.toBe(0);
      expect(output.setJson).toHaveBeenLastCalledWith(expect.objectContaining({ changes: [] }));
    },
  );

  it('changes only the directory argument and leaves redirects and comments alone', () => {
    const build = String.raw`next build >.\site .\site --webpack # .\site`;

    expect(buildDirectory(build)).toBe('./site');
    expect(buildsWithWebpack(build)).toBe(true);
    expect(rewriteScript('build', build)).toStrictEqual({
      script: String.raw`upwind build >.\site ./site --webpack # .\site`,
    });
  });

  it.each([
    String.raw`C:\site`,
    'C:site',
    String.raw`\\host\share`,
    String.raw`..\site`,
    String.raw`.\%APP%`,
    String.raw`web\ site`,
    'site\\ --webpack',
  ])('does not edit the package root for an unsafe target %s', async (target) => {
    const text = manifest(`next build ${target}`);
    const projectDir = written({ 'package.json': text });

    await expect(runMigrate({ ...APPLY, projectDir })).resolves.toBe(1);
    expect(output.setJson).toHaveBeenCalledWith(
      expect.objectContaining({
        blockers: [expect.objectContaining({ code: 'build-directory' })],
      }),
    );
    expect(readFileSync(path.join(projectDir, 'package.json'), 'utf8')).toBe(text);
    expect(existsSync(path.join(projectDir, 'next.config.ts'))).toBe(false);
  });

  it('checks every parent for links after converting separators', async () => {
    const projectDir = written({ 'package.json': manifest(String.raw`next build .\apps\site`) });
    const other = written({ 'site/next.config.ts': 'export default {}' });
    symlinkSync(other, path.join(projectDir, 'apps'), 'junction');

    await expect(runMigrate({ ...APPLY, projectDir })).resolves.toBe(1);
    expect(readFileSync(path.join(other, 'site/next.config.ts'), 'utf8')).toBe('export default {}');
  });
});
