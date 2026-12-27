import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseDevRequest } from '../src/args.ts';
import { parseBuildRequest } from '../src/build/args.ts';
import { parseCommandArgs } from '../src/command-args.ts';
import { COMMANDS } from '../src/commands.ts';
import {
  parseDeploymentsRequest,
  parseDeployRequest,
  parseDestroyRequest,
  parseRollbackRequest,
} from '../src/deploy/args.ts';
import { parseInspectRequest } from '../src/inspect/args.ts';
import { parseMigrateRequest } from '../src/migrate/args.ts';
import { parsePreviewRequest } from '../src/preview/args.ts';
import { parseStartRequest } from '../src/start/args.ts';
import { parseTryRequest } from '../src/try/args.ts';

/**
 * That each command's parser takes the options its help shows, and no other: both are read from one
 * definition (`commands.ts`), and these say so of every command and every option in it.
 */

type Parser = (args: readonly string[]) => { readonly answer: unknown };

/** Each command's parser, and what it needs before its options: `inspect` asks a path. */
const PARSERS: Readonly<Record<string, readonly [Parser, readonly string[]]>> = {
  dev: [parseDevRequest, []],
  build: [parseBuildRequest, []],
  preview: [parsePreviewRequest, []],
  inspect: [parseInspectRequest, ['/']],
  start: [parseStartRequest, []],
  deploy: [parseDeployRequest, []],
  deployments: [parseDeploymentsRequest, []],
  rollback: [parseRollbackRequest, []],
  destroy: [parseDestroyRequest, []],
  migrate: [parseMigrateRequest, []],
  try: [parseTryRequest, []],
};

/** A value each option that takes one can be given; what it is matters only to the option. */
const SAMPLE: Readonly<Record<string, string>> = {
  port: '4000',
  hostname: 'localhost',
  target: 'node',
  keep: '3',
  to: 'dpl_0123456789abcdefghijk',
  origin: 'https://example.com',
  keepAliveTimeout: '1000',
};

/** The code `parseArgs` gives an option it was not told of, or nothing where it was. */
function refusal(parse: () => unknown): unknown {
  try {
    parse();
    return undefined;
  } catch (error) {
    return error instanceof Error && 'code' in error ? error.code : undefined;
  }
}

const UNKNOWN = 'ERR_PARSE_ARGS_UNKNOWN_OPTION';

/**
 * Each option of every command that has a parser, as a command line gives it: `--port 4000`, and
 * the parser it is given to.
 */
function ownOptionLines(): { parse: Parser; args: string[] }[] {
  return COMMANDS.flatMap((command) => {
    const [parse, before = []] = PARSERS[command.name] ?? [];
    if (parse === undefined) {
      return [];
    }
    return command.options.map((option) => {
      const value = option.value === undefined ? [] : [SAMPLE[option.long] ?? 'x'];
      return { parse, args: [...before, `--${option.long}`, ...value] };
    });
  });
}

/** Each option some command defines, given to every parser whose command does not define it. */
function otherOptionLines(): { parse: Parser; args: string[] }[] {
  const everyOption = new Set(COMMANDS.flatMap(({ options }) => options.map(({ long }) => long)));
  const lines: { parse: Parser; args: string[] }[] = [];
  for (const command of COMMANDS) {
    const [parse, before = []] = PARSERS[command.name] ?? [];
    const own = new Set(command.options.map(({ long }) => long));
    for (const long of everyOption) {
      if (parse !== undefined && !own.has(long)) {
        lines.push({ parse, args: [...before, `--${long}`] });
      }
    }
  }
  return lines;
}

describe('every command’s parser', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is there for every command that takes options', () => {
    const withOptions = COMMANDS.filter((command) => command.options.length > 0);

    expect(
      withOptions.map(({ name }) => name).toSorted((a, b) => a.localeCompare(b)),
    ).toStrictEqual(Object.keys(PARSERS).toSorted((a, b) => a.localeCompare(b)));
  });

  it('takes every option its help shows, the advanced ones too', () => {
    // Another error — a value the option does not take, an option given without another — is the
    // option read; only an unknown one is an option the parser was not given.
    const unknown = ownOptionLines()
      .filter(({ parse, args }) => refusal(() => parse(args)) === UNKNOWN)
      .map(({ args }) => args.join(' '));

    expect(unknown).toStrictEqual([]);
    expect(ownOptionLines().length).toBeGreaterThan(COMMANDS.length);
  });

  it('refuses every option its help does not show, another command’s among them', () => {
    const taken = otherOptionLines()
      .filter(({ parse, args }) => refusal(() => parse(args)) !== UNKNOWN)
      .map(({ args }) => args.join(' '));

    expect(taken).toStrictEqual([]);
    expect(otherOptionLines().length).toBeGreaterThan(COMMANDS.length);
  });

  it('answers --help, --help-all, -h and -v without reading anything else', () => {
    for (const [parse, before] of Object.values(PARSERS)) {
      expect(parse([...before, '--help-all']).answer).toBe('help-all');
      expect(parse(['--help', '--help-all']).answer).toBe('help-all');
      expect(parse(['-h']).answer).toBe('help');
      expect(parse(['-v']).answer).toBe('version');
    }
  });

  it('takes a --help after `--` as the directory it is', () => {
    const request = parseBuildRequest(['--', '--help']);

    expect(request.answer).toBeUndefined();
    expect('options' in request && request.options.projectDir).toBe(path.resolve('--help'));
  });
});

describe('parseCommandArgs', () => {
  it('refuses to read an option the command does not define, or one read as the wrong kind', () => {
    const given = parseCommandArgs('dev', ['--port', '4000']);

    expect(given.value('port')).toBe('4000');
    expect(() => given.flag('json')).toThrow('`upwind dev` defines no flag --json');
    expect(() => given.flag('port')).toThrow('defines no flag --port');
    expect(() => given.values('port')).toThrow('is given once');
  });

  it('reads a repeatable option’s every value, in order', () => {
    const given = parseCommandArgs('deploy', ['--env-file', 'a', '--env-file=b']);

    expect(given.values('env-file')).toStrictEqual(['a', 'b']);
    expect(parseCommandArgs('deploy', []).values('env-file')).toStrictEqual([]);
  });

  it('defaults where the help says it does', () => {
    vi.stubEnv('PORT', '');
    const dev = parseDevRequest([]);
    const preview = parsePreviewRequest([]);
    const devOptions = COMMANDS.find(({ name }) => name === 'dev')?.options ?? [];
    const defaults = Object.fromEntries(
      devOptions.map(({ long, default: given }) => [long, given]),
    );

    expect(defaults).toStrictEqual({
      port: '$PORT or 3000',
      hostname: '127.0.0.1',
      'remote-ai': undefined,
    });
    expect('options' in dev && [dev.options.port, dev.options.hostname]).toStrictEqual([
      3000,
      '127.0.0.1',
    ]);
    expect('options' in preview && preview.options.port).toBe(3000);

    vi.stubEnv('PORT', '4321');

    const fromEnvironment = parseDevRequest([]);

    expect('options' in fromEnvironment && fromEnvironment.options.port).toBe(4321);
  });
});
