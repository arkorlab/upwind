import { parseArgs } from 'node:util';

import { type OptionSpec, parseConfigOf } from '../../upwind/src/help/options.ts';
import { PACKAGE_MANAGERS, type PackageManager } from './package-manager.ts';

/**
 * What `create-upwind` understands.
 *
 * A directory, and four things about what is written with it. Everything a scaffolder usually
 * asks about the application itself — the language, the router, the bundler — is decided by what
 * upwind runs, so there is nothing to ask and nothing to flag.
 *
 * `--no-agents-md` is the one exception, and it is `create-next-app`'s: what an agent is told
 * about this Next.js is not a fact about the application, and a project that keeps its agent rules
 * somewhere else has nothing to gain from one more file.
 */

const PACKAGE_MANAGER = 'Package manager';

/** Every option `create-upwind` takes: what its parser reads and its help shows, from one list. */
export const CREATE_OPTIONS: readonly OptionSpec[] = [
  { long: 'skip-install', description: 'Write the app, and install nothing' },
  {
    long: 'git',
    negatable: true,
    description: 'Create a Git repo with a first commit',
    default: 'on',
  },
  {
    long: 'agents-md',
    negatable: true,
    description: 'Write AGENTS.md, for coding agents',
    default: 'on',
    advanced: true,
  },
  { long: 'use-npm', description: 'Install with npm', group: PACKAGE_MANAGER },
  { long: 'use-pnpm', description: 'Install with pnpm', group: PACKAGE_MANAGER },
  { long: 'use-yarn', description: 'Install with Yarn', group: PACKAGE_MANAGER },
  { long: 'use-bun', description: 'Install with Bun', group: PACKAGE_MANAGER },
  {
    long: 'telemetry',
    negatable: true,
    description: 'Send anonymous usage data',
    default: 'on',
  },
];

/** What every run takes besides those: `--help-all` lists them under the others. */
export const COMMON_OPTIONS: readonly OptionSpec[] = [
  { long: 'help', short: 'h', description: 'Show the help, without the advanced options' },
  { long: 'help-all', description: 'Show every option, the advanced ones too' },
  { long: 'version', short: 'v', description: "Show create-upwind's version" },
];

export interface CreateRequest {
  /** What was asked for instead of an application, if anything. */
  readonly answer: 'help' | 'help-all' | 'version' | undefined;
  /** Where the application goes; nothing when it is still to be asked for. */
  readonly directory: string | undefined;
  readonly install: boolean;
  readonly git: boolean;
  /** Write `AGENTS.md`, as `create-next-app` does unless told not to. */
  readonly agentsMd: boolean;
  /** The manager to install with, or nothing to use the one this was started from. */
  readonly packageManager: PackageManager | undefined;
  /** Report this run's anonymous usage data, which `--no-telemetry` turns off for it. */
  readonly telemetry: boolean;
}

/** At most one `--use-*`: two would be a question about which, and there is no good answer. */
function packageManagerOf(values: Readonly<Record<string, unknown>>): PackageManager | undefined {
  const chosen = PACKAGE_MANAGERS.filter((manager) => values[`use-${manager}`] === true);
  if (chosen.length > 1) {
    throw new Error(`only one package manager can be asked for, and ${chosen.length} were`);
  }
  return chosen[0];
}

/** `--help` and `--version` are options here rather than words looked for in the arguments, so that
 * `create-upwind -- --help` makes a directory called `--help` the way `parseArgs` says it should. */
function answerOf(values: Readonly<Record<string, unknown>>): CreateRequest['answer'] {
  if (values['help-all'] === true) {
    return 'help-all';
  }
  if (values['help'] === true) {
    return 'help';
  }
  return values['version'] === true ? 'version' : undefined;
}

export function parseCreateRequest(args: readonly string[]): CreateRequest {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: parseConfigOf([...CREATE_OPTIONS, ...COMMON_OPTIONS]),
    allowNegative: true,
    allowPositionals: true,
    strict: true,
  });
  const answer = answerOf(values);
  if (answer === undefined && positionals.length > 1) {
    throw new Error(`one directory at most, and ${positionals.length} were given`);
  }
  return {
    answer,
    directory: positionals[0],
    install: values['skip-install'] !== true,
    // On unless turned off: `--no-git` is the one that says so.
    git: values['git'] !== false,
    agentsMd: values['agents-md'] !== false,
    packageManager: answer === undefined ? packageManagerOf(values) : undefined,
    telemetry: values['telemetry'] !== false,
  };
}

/** Every flag this command defines, as a command line spells it; any other is counted, not named. */
const KNOWN_FLAGS: ReadonlySet<string> = new Set([
  '--agents-md',
  '--git',
  '--help',
  '--help-all',
  '--no-agents-md',
  '--no-git',
  '--no-telemetry',
  '--skip-install',
  '--telemetry',
  '--use-bun',
  '--use-npm',
  '--use-pnpm',
  '--use-yarn',
  '--version',
  '-h',
  '-v',
]);

/** A word's flags by name: `--git=false` is `--git`, and `-hv` is `-h` and `-v`. */
function flagNames(arg: string): string[] {
  if (arg.startsWith('--')) {
    return [arg.split('=', 1)[0] ?? arg];
  }
  const names: string[] = Array.from(arg.slice(1), (letter) => `-${letter}`);
  return names;
}

/**
 * The flags a run was given, for its telemetry: by name where they are this command's, and how many
 * were not — what was typed in their place could be anything, and is not reported.
 */
export function flagsOf(args: readonly string[]): {
  readonly known: string[];
  readonly unknown: number;
} {
  const end = args.indexOf('--');
  const options = end === -1 ? args : args.slice(0, end);
  const names = options
    .filter((arg) => arg.startsWith('-') && arg !== '-')
    .flatMap((arg) => flagNames(arg));
  const known = names.filter((name) => KNOWN_FLAGS.has(name));
  return {
    known: [...new Set(known)].toSorted((a, b) => a.localeCompare(b)),
    unknown: names.length - known.length,
  };
}
