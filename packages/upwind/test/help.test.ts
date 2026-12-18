import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  closest,
  COMMAND_HELP,
  commandHelp,
  editDistance,
  unknownCommandMessage,
  usageErrorMessage,
} from '../src/help.ts';

/**
 * What `upwind <command> --help` prints and what a mistyped command or option is told, both as the
 * help module words them and as the command line prints them.
 */

const CLI = path.join(import.meta.dirname, '../src/cli.ts');

function run(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, UPWIND_TELEMETRY_DISABLED: '1' },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('a command’s own help', () => {
  it('leads with what the command is for, then examples, then its own options', () => {
    const help = commandHelp('deploy') ?? '';
    const lines = help.split('\n');

    expect(lines[0]).toBe(
      'upwind deploy — build the project and deploy it to a Cloudflare account of your own',
    );
    expect(lines.indexOf('Examples')).toBeLessThan(lines.indexOf('Options'));
    expect(help).toContain('--dry-run');
    expect(help).not.toContain('--port');
    expect(help).not.toContain('--remote-ai');
  });

  it('differs from command to command', () => {
    const helps = Object.keys(COMMAND_HELP).map((command) => commandHelp(command));

    expect(new Set(helps).size).toBe(helps.length);
  });

  it('is what `upwind <command> --help` prints, and `upwind --help` still lists every command', () => {
    const dev = run('dev', '--help');
    const deploy = run('deploy', '--help');
    const top = run('--help');

    expect({ dev: dev.status, deploy: deploy.status, top: top.status }).toStrictEqual({
      dev: 0,
      deploy: 0,
      top: 0,
    });
    expect(dev.stdout).not.toBe(deploy.stdout);
    expect(dev.stdout).toContain('upwind dev — ');

    for (const command of Object.keys(COMMAND_HELP)) {
      expect(top.stdout).toContain(`upwind ${command}`);
    }

    expect(top.stdout).toContain('upwind <command> --help');
  });
});

describe('a mistyped command', () => {
  it('is told the likeliest one meant, its usage and where its help is, not every command', () => {
    const typo = run('deplyo');

    expect(typo.status).toBe(1);
    expect(typo.stdout).toBe('');
    expect(typo.stderr).toBe(
      [
        'upwind: `deplyo` is not an upwind command. Did you mean `upwind deploy`?',
        '  upwind deploy [directory] [--dry-run] [--build-only | --prebuilt] [options]',
        'Run `upwind deploy --help` for its examples and options.',
        '',
      ].join('\n'),
    );
  });

  it('is never said back where it is close to no command, as a pasted secret would be', () => {
    const pasted = run('hunter2-token-value');

    expect(pasted.status).toBe(1);
    expect(pasted.stderr).not.toContain('hunter2');
    expect(unknownCommandMessage('sk_live_0123456789')).not.toContain('sk_live');
    expect(unknownCommandMessage('correcthorse')).not.toContain('correcthorse');
  });

  it('names nothing where two commands are as close', () => {
    expect(closest('deploys', ['deploy', 'deployments'])).toBe('deploy');
    expect(closest('dep', ['deploy', 'deployments', 'destroy'])).toBeUndefined();
    expect(closest('xy', ['dev'])).toBeUndefined();
  });

  it('counts a swap of neighbours as one edit', () => {
    expect(editDistance('deplyo', 'deploy')).toBe(1);
    expect(editDistance('bulid', 'build')).toBe(1);
    expect(editDistance('preview', 'preview')).toBe(0);
  });
});

describe('a mistyped option', () => {
  it('is told the option likeliest meant and the command’s own help', () => {
    const typo = run('deploy', '--dryrun');

    expect(typo.status).toBe(1);
    expect(typo.stderr).toBe(
      [
        'upwind: `upwind deploy` does not take --dryrun. Did you mean --dry-run?',
        'Run `upwind deploy --help` for its examples and options.',
        '',
      ].join('\n'),
    );
  });

  it('never repeats the value it was given', () => {
    const typo = run('deploy', '--token=s3cr3t-value');

    expect(typo.status).toBe(1);
    expect(typo.stderr).not.toContain('s3cr3t');
    expect(
      usageErrorMessage('deploy', {
        code: 'ERR_PARSE_ARGS_UNKNOWN_OPTION',
        message: "Unknown option '--x=$(secret)'",
      }),
    ).not.toContain('secret');
  });
});
