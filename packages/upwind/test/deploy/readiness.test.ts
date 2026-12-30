import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { rerunCommand } from '../../src/deploy/readiness.ts';

/** The command a refused deploy says to run again: the same project, mode and env files. */

const CWD = path.resolve('/work');
const MODE = { dryRun: false, buildOnly: false, prebuilt: false };

describe('the command to run again', () => {
  it('keeps the project and its env files, from where the command was run', () => {
    expect(
      rerunCommand(
        { ...MODE, projectDir: path.join(CWD, 'site'), envFiles: [path.join(CWD, 'runtime.env')] },
        CWD,
      ),
    ).toBe('upwind deploy site --env-file runtime.env');
    expect(rerunCommand({ ...MODE, dryRun: true, projectDir: CWD }, CWD)).toBe(
      'upwind deploy --dry-run',
    );
  });

  it('keeps the bundler the build was asked for', () => {
    expect(
      rerunCommand(
        {
          ...MODE,
          dryRun: true,
          webpack: true,
          projectDir: path.join(CWD, 'site'),
          envFiles: [path.join(CWD, 'runtime.env')],
        },
        CWD,
      ),
    ).toBe('upwind deploy site --dry-run --webpack --env-file runtime.env');
    expect(rerunCommand({ ...MODE, buildOnly: true, webpack: true, projectDir: CWD }, CWD)).toBe(
      'upwind deploy --build-only --webpack',
    );
  });

  it('quotes what a shell would split, and keeps a path from being read as an option', () => {
    expect(
      rerunCommand(
        {
          ...MODE,
          prebuilt: true,
          projectDir: path.join(CWD, "my app's"),
          envFiles: [path.join(CWD, '-secrets.env')],
        },
        CWD,
      ),
    ).toBe(String.raw`upwind deploy 'my app'\''s' --prebuilt --env-file ./-secrets.env`);
  });

  it('names a project outside the current directory whole', () => {
    expect(rerunCommand({ ...MODE, projectDir: path.resolve('/elsewhere/shop') }, CWD)).toBe(
      `upwind deploy ${path.resolve('/elsewhere/shop')}`,
    );
  });
});
