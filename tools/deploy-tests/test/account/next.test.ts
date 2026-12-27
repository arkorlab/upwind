import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { builtProject, startCommand } from '../../src/account/next.ts';
import { addressIn, serverEnvironment } from '../../src/local-server.ts';
import { isCompared, isLocal, targetOf } from '../../src/target.ts';

function write(appDir: string, output: string, project: string, buildId: string): void {
  const directory = path.join(appDir, output);
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, 'BUILD_ID'), `${buildId}\n`);
  writeFileSync(
    path.join(directory, 'required-server-files.json'),
    JSON.stringify({ appDir: path.join(appDir, project) }),
  );
}

describe('an application Next.js serves with no adapter', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** An application whose build wrote `output`, for the project at `project`. */
  function built(output: string, project = '.'): string {
    const appDir = mkdtempSync(path.join(os.tmpdir(), 'upwind-next-'));
    dirs.push(appDir);
    write(appDir, output, project, 'the-build');
    return appDir;
  }

  it.each([
    { what: 'beside it', output: '.next', project: '.' },
    { what: 'under a name of its own', output: 'dist/server-output', project: '.' },
    { what: 'in a package of its workspace', output: 'apps/web/.next', project: 'apps/web' },
    { what: 'outside the package it is of', output: 'build', project: 'apps/web' },
  ])('is found where its build is $what', ({ output, project }) => {
    const appDir = built(output, project);

    expect(builtProject(appDir)).toStrictEqual({
      dir: path.join(appDir, project),
      buildId: 'the-build',
    });
  });

  it('is served beside its build where the project was copied there, as Nx does', () => {
    const appDir = built('dist/apps/web/.next', 'apps/web');
    writeFileSync(path.join(appDir, 'dist/apps/web/package.json'), '{}');

    expect(builtProject(appDir).dir).toBe(path.join(appDir, 'dist/apps/web'));
  });

  it('is not taken for a copy of a build, nor for one of a package it installs', () => {
    const appDir = built('.next');
    write(appDir, 'a/node_modules/other/.next', '.', 'installed');
    write(appDir, 'standalone', '.', 'copied');

    expect(builtProject(appDir).buildId).toBe('the-build');
  });

  it('says so where the build left nothing', () => {
    const appDir = mkdtempSync(path.join(os.tmpdir(), 'upwind-next-'));
    dirs.push(appDir);

    expect(() => builtProject(appDir)).toThrow('next build left no output');
  });

  it('is started where it was built, and serves where it says', () => {
    const appDir = built('apps/web/.next', 'apps/web');
    const bin = path.join(appDir, 'node_modules', '.bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(path.join(bin, 'next'), '');
    const { file, args, ready } = startCommand(appDir, 4001, 1000);

    expect(file).toBe(path.join(bin, 'next'));
    expect(args.slice(0, 4)).toStrictEqual([
      'start',
      path.join(appDir, 'apps/web'),
      '--port',
      '4001',
    ]);

    // As Next.js 16.5.3 prints it.
    const said = '▲ Next.js 16.5.3\n- Local:         http://localhost:4001\n✓ Ready in 162ms\n';

    expect(addressIn(said, ready)).toBe('http://localhost:4001');
  });

  it('is a target of this machine whose failures are results', () => {
    expect(targetOf({ ADAPTER_TEST_TARGET: 'next' })).toBe('next');
    expect(isLocal('next')).toBe(true);
    expect(isCompared('next')).toBe(true);
  });

  it('has the variables of the application, and nothing of this machine’s', () => {
    process.env['SECRET_OF_THE_MACHINE'] = 'kept';
    const env = serverEnvironment('next', { FEATURE: 'on', NODE_ENV: 'test' });
    delete process.env['SECRET_OF_THE_MACHINE'];

    expect(env).toMatchObject({ FEATURE: 'on', NODE_ENV: 'production' });
    expect(env).not.toHaveProperty('SECRET_OF_THE_MACHINE');
  });
});
