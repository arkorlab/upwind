import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createPage, renderCreateHelp } from '../src/help.ts';

/** What `create-upwind --help` prints, and what an option it does not take is told. */

const CLI = path.join(import.meta.dirname, '../src/cli.ts');
const PLAIN = { color: false, width: 80 };

function run(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, UPWIND_TELEMETRY_DISABLED: '1', NO_COLOR: '1' },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('create-upwind --help', () => {
  it('shows an option and its opposite as one, with what it is when not given', () => {
    const help = renderCreateHelp(PLAIN);

    expect(help).toContain('  --[no-]git ');
    expect(help).toContain('  --[no-]agents-md ');
    expect(help).toContain('  --[no-]telemetry ');
    expect(help.split('\n').find((line) => line.startsWith('  --[no-]git '))).toContain(
      '(default: on)',
    );
    expect(help).not.toMatch(/^ {2}--no-git/mu);
  });

  it('goes description, usage, examples, options, and keeps every line in 80 columns', () => {
    const lines = renderCreateHelp(PLAIN).split('\n');

    expect(lines[0]).toBe(createPage().description);
    expect(lines.indexOf('Usage')).toBeLessThan(lines.indexOf('Examples'));
    expect(lines.indexOf('Examples')).toBeLessThan(lines.indexOf('Options'));
    expect(lines.filter((line) => line.length > PLAIN.width)).toStrictEqual([]);
  });

  it('is what the command prints, with -h as with --help', () => {
    const help = run('--help');

    expect({ status: help.status, stderr: help.stderr }).toStrictEqual({ status: 0, stderr: '' });
    expect(help.stdout).toBe(renderCreateHelp(PLAIN));
    expect(run('-h').stdout).toBe(help.stdout);
  });

  it('answers an option it does not take in a line and points to its help, the value not repeated', () => {
    const typo = run('--acme-token=s3cr3t');

    expect(typo.status).toBe(1);
    expect(typo.stdout).toBe('');
    expect(typo.stderr).toBe(
      'create-upwind: it does not take --acme-token\nRun `create-upwind --help` for its examples and options.\n',
    );
  });
});
