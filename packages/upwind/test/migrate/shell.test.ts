import { execFileSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';

import { shellPath } from '../../src/migrate/shell.ts';

/** A path in a command upwind prints for someone, or a coding agent, to run as it is. */
describe('a path in a printed command', () => {
  it.runIf(process.platform !== 'win32')('is one word to a POSIX shell, and runs nothing', () => {
    for (const at of [
      'apps/web',
      'my app',
      'web$(id)',
      'web`id`',
      "it's",
      '"a"; id',
      'a\nb',
      String.raw`a\b`,
      '日本',
      '*',
    ]) {
      const said = execFileSync('/bin/sh', ['-c', `printf %s ${shellPath(at, 'linux')}`], {
        encoding: 'utf8',
      });

      expect(said).toBe(at);
    }
  });

  it('is no option where it begins with a dash', () => {
    expect(shellPath('-web', 'linux')).toBe('./-web');
    expect(shellPath('-my app', 'linux')).toBe("'./-my app'");
  });

  it('is in double quotes on Windows, and left to the person where those would not hold it', () => {
    expect(shellPath(String.raw`apps\web`, 'win32')).toBe(String.raw`apps\web`);
    expect(shellPath(String.raw`apps\my app & more`, 'win32')).toBe(
      String.raw`"apps\my app & more"`,
    );

    for (const at of ['web$(id)', '%PATH%', 'web`id`', 'web” ; id ; “']) {
      expect(shellPath(at, 'win32')).toBe('"<path to the app>"');
    }
  });
});
