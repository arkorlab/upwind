import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { CREATE_OPTIONS, parseCreateRequest } from '../src/args.ts';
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
    expect(renderCreateHelp(PLAIN, true)).toContain('  --[no-]agents-md ');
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

describe('create-upwind --help-all', () => {
  it('shows the advanced options --help leaves out, and --help ends by saying so', () => {
    const help = renderCreateHelp(PLAIN);
    const all = renderCreateHelp(PLAIN, true);

    const advanced = CREATE_OPTIONS.filter((option) => option.advanced === true);
    for (const option of advanced) {
      expect(help).not.toContain(`--[no-]${option.long} `);
      expect(all).toContain(`--[no-]${option.long} `);
    }

    expect(help.trimEnd().split('\n').at(-1)).toBe('All options: create-upwind --help-all');
    expect(all).toContain('      --help-all ');
    expect(parseCreateRequest(['--help-all']).answer).toBe('help-all');
  });

  it('is read by the parser from the same list: every option, and its opposite where it has one', () => {
    for (const option of CREATE_OPTIONS) {
      expect(() => parseCreateRequest([`--${option.long}`])).not.toThrow();
    }
    const negatable = CREATE_OPTIONS.filter((option) => option.negatable === true);
    for (const option of negatable) {
      expect(() => parseCreateRequest([`--no-${option.long}`])).not.toThrow();
    }

    expect(parseCreateRequest(['app'])).toMatchObject({
      git: true,
      agentsMd: true,
      telemetry: true,
    });
    expect(parseCreateRequest(['app', '--no-git', '--no-agents-md'])).toMatchObject({
      git: false,
      agentsMd: false,
    });
  });

  it('is only printed: no telemetry, not even its notice, and nothing written', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'create-upwind-help-'));
    try {
      for (const directory of ['cwd', 'home', 'config']) {
        mkdirSync(path.join(root, directory));
      }
      for (const flag of ['--help', '--help-all', '-h']) {
        const result = spawnSync(process.execPath, [CLI, flag], {
          cwd: path.join(root, 'cwd'),
          encoding: 'utf8',
          env: {
            NODE_ENV: 'test',
            PATH: process.env['PATH'] ?? '',
            HOME: path.join(root, 'home'),
            XDG_CONFIG_HOME: path.join(root, 'config'),
            UPWIND_TELEMETRY_DEBUG: '1',
            NO_COLOR: '1',
          },
        });

        expect({ status: result.status, stderr: result.stderr }).toStrictEqual({
          status: 0,
          stderr: '',
        });
      }

      expect(readdirSync(root, { recursive: true })).toStrictEqual(['config', 'cwd', 'home']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
