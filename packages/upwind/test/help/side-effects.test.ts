import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { COMMANDS } from '../../src/commands.ts';
import { renderHelp } from '../../src/help.ts';

/**
 * That help is only printed: asked anywhere — outside a project, with no configuration and no
 * credentials, without the arguments a command needs — it exits 0, and writes, sends and asks
 * nothing. Telemetry runs in its debug mode here, which prints each event instead of sending it and
 * writes its state file, so a run that started it would be seen twice over.
 */

const CLI = path.join(import.meta.dirname, '../../src/cli.ts');
const PLAIN = { color: false, width: 80 };
const roots: string[] = [];

/** Every file under `directory`, by its path from there. */
function filesUnder(directory: string): string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => path.relative(directory, path.join(entry.parentPath, entry.name)));
}

/**
 * `upwind` with these arguments, in an empty directory, with a home and configuration of its own
 * and an environment that is no CI service's: only what it needs to run, a token it must not read.
 */
function runAlone(args: readonly string[]): {
  status: number | null;
  stdout: string;
  stderr: string;
  written: string[];
} {
  const root = mkdtempSync(path.join(os.tmpdir(), 'upwind-help-'));
  roots.push(root);
  for (const directory of ['cwd', 'home', 'config', 'cache']) {
    mkdirSync(path.join(root, directory));
  }
  const env = {
    // As every spawned test run has it, from Vitest: nothing here reads it.
    NODE_ENV: 'test' as const,
    PATH: process.env['PATH'] ?? '',
    ...(process.env['SystemRoot'] !== undefined && { SystemRoot: process.env['SystemRoot'] }),
    HOME: path.join(root, 'home'),
    USERPROFILE: path.join(root, 'home'),
    XDG_CONFIG_HOME: path.join(root, 'config'),
    XDG_CACHE_HOME: path.join(root, 'cache'),
    UPWIND_TELEMETRY_DEBUG: '1',
    CLOUDFLARE_API_TOKEN: 'not-a-token',
    NO_COLOR: '1',
  };
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: path.join(root, 'cwd'),
    encoding: 'utf8',
    env,
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    written: filesUnder(root),
  };
}

describe('help, asked anywhere', () => {
  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(COMMANDS.map(({ name }) => name))(
    '`upwind %s --help` and `--help-all` print their page, and nothing else happens',
    (command) => {
      for (const flag of ['--help', '--help-all']) {
        const run = runAlone([command, flag]);

        expect({ status: run.status, stderr: run.stderr, written: run.written }).toStrictEqual({
          status: 0,
          stderr: '',
          written: [],
        });
        expect(run.stdout).toBe(renderHelp(command, PLAIN, flag === '--help-all'));
      }
    },
  );

  it('answers upwind itself the same way, and a required argument left out is no error', () => {
    for (const args of [
      [],
      ['--help'],
      ['-h'],
      ['--help-all'],
      ['inspect', '-h'],
      ['build', '-hv'],
      ['build', '-vh'],
      ['dev', '-hvp3000'],
    ]) {
      const run = runAlone(args);

      expect({ args, status: run.status, stderr: run.stderr, written: run.written }).toStrictEqual({
        args,
        status: 0,
        stderr: '',
        written: [],
      });
    }
  });

  it('is told apart from a run that is not help, which this harness would see', () => {
    const version = runAlone(['--version']);

    expect(version.status).toBe(0);
    expect(version.stderr).toContain('[upwind telemetry]');
    expect(version.written).not.toStrictEqual([]);
  });

  it('is not what a --help after `--` asks for: that is a directory, as before', () => {
    const run = runAlone(['build', '--', '--help']);

    expect(run.status).not.toBe(0);
    expect(run.stdout).not.toBe(renderHelp('build', PLAIN));
  });
});
