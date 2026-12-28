import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { localChecks } from '../src/local-checks.ts';
import { shellPath } from '../src/migrate/shell.ts';

describe('copying the commands for a local Workers build', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it.each(['script', 'exec'])('runs in the package selected by pnpm --filter (%s)', (mode) => {
    const root = process.cwd();
    const dir = path.join('apps', "web team's site");
    const cwd = path.join(root, dir);
    vi.spyOn(process, 'cwd').mockReturnValue(cwd);
    vi.stubEnv('npm_config_user_agent', 'pnpm/12.18.0');
    vi.stubEnv('INIT_CWD', root);
    vi.stubEnv('npm_package_json', mode === 'script' ? path.join(cwd, 'package.json') : undefined);
    vi.stubEnv('PNPM_PACKAGE_NAME', mode === 'exec' ? 'web' : undefined);

    const run = `pnpm --dir ${shellPath(dir)} exec upwind`;

    expect(localChecks(cwd)).toStrictEqual({
      build: `${run} build`,
      check: `${run} preview --check`,
      preview: `${run} preview`,
    });
    expect(localChecks(path.join(cwd, 'client')).check).toBe(`${run} preview client --check`);
  });

  it.each(['\n', '\t', '\u{1B}', '\u{202E}'])(
    'uses a placeholder for a path containing %j',
    (mark) => {
      vi.stubEnv('npm_config_user_agent', 'bun/1.4.4');

      expect(localChecks(path.resolve(`my${mark}app`)).build).toBe(
        `bunx upwind build ${shellPath('<path to the app>')}`,
      );
    },
  );

  it('also checks the package path when pnpm switched directories', () => {
    const root = process.cwd();
    const cwd = path.join(root, 'web\napp');
    vi.spyOn(process, 'cwd').mockReturnValue(cwd);
    vi.stubEnv('npm_config_user_agent', 'pnpm/12.18.0');
    vi.stubEnv('INIT_CWD', root);
    vi.stubEnv('npm_package_json', path.join(cwd, 'package.json'));

    expect(localChecks(cwd).preview).toBe(
      `pnpm --dir ${shellPath('<path to the app>')} exec upwind preview`,
    );
  });
});
