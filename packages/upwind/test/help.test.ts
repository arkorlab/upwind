import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { COMMANDS, commandOf } from '../src/commands.ts';
import {
  closest,
  editDistance,
  renderHelp,
  unknownCommandMessage,
  usageErrorMessage,
} from '../src/help.ts';

/**
 * What `upwind <command> --help` prints and what a mistyped command or option is told, both as the
 * help module words them and as the command line prints them.
 */

const CLI = path.join(import.meta.dirname, '../src/cli.ts');
const PLAIN = { color: false, width: 80 };

function run(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, UPWIND_TELEMETRY_DISABLED: '1', NO_COLOR: '1' },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** The long options a page's option tables list, as `--name`: not those its prose mentions. */
function listedOptions(page: string): string[] {
  return page
    .split('\n')
    .flatMap((line) => /^ {2}(?:-\w, | {4})?--(?:\[no-\])?([\w-]+)/u.exec(line)?.[1] ?? [])
    .map((name) => `--${name}`);
}

describe('a command’s own help', () => {
  it('leads with what the command is for, then usage, examples and its own options', () => {
    const help = renderHelp('deploy', PLAIN);
    const lines = help.split('\n');

    expect(lines[0]).toBe(commandOf('deploy')?.description);
    expect(lines.indexOf('Usage')).toBeLessThan(lines.indexOf('Examples'));
    expect(lines.indexOf('Examples')).toBeLessThan(lines.indexOf('Options'));
    expect(help).toContain('  upwind deploy --dry-run');
    expect(listedOptions(help)).toContain('--dry-run');
    expect(help).not.toContain('--port');
    expect(help).not.toContain('--remote-ai');
  });

  it('lists only the options its command takes, every one of them', () => {
    for (const command of COMMANDS) {
      const own = command.options.map((option) => `--${option.long}`);

      const listed = listedOptions(renderHelp(command.name, PLAIN));

      expect(new Set(listed)).toStrictEqual(new Set(own));
    }
  });

  it('differs from command to command, and an alias has its command’s page', () => {
    const helps = COMMANDS.map((command) => renderHelp(command.name, PLAIN));

    expect(new Set(helps).size).toBe(helps.length);
    expect(renderHelp('init', PLAIN)).toBe(renderHelp('migrate', PLAIN));
  });

  it('links to a page of the documentation, and to no other command’s', () => {
    for (const command of COMMANDS) {
      expect(renderHelp(command.name, PLAIN)).toContain(`Docs: ${command.docs}`);
      expect(command.docs).toMatch(/^https:\/\/(?:www\.stayingupwind\.com|github\.com)\//u);
    }
  });

  it('is what `upwind <command> --help` prints, and `upwind --help` lists every command', () => {
    const top = run('--help');

    expect(top.status).toBe(0);

    for (const command of COMMANDS) {
      const own = run(command.name, '--help');

      expect({ status: own.status, stderr: own.stderr }).toStrictEqual({ status: 0, stderr: '' });
      expect(own.stdout).toBe(renderHelp(command.name, PLAIN));
      expect(top.stdout).toContain(`  ${command.name} `);
    }

    expect(top.stdout).toBe(renderHelp(undefined, PLAIN));
    expect(top.stdout).toContain('upwind <command> --help');
  });

  it('answers -h as it answers --help, and `upwind` alone as `upwind --help`', () => {
    expect(run('deploy', '-h').stdout).toBe(run('deploy', '--help').stdout);
    expect(run('-h').stdout).toBe(run().stdout);
    expect(run().stdout).toBe(renderHelp(undefined, PLAIN));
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
        '  upwind deploy [directory] [options]',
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
