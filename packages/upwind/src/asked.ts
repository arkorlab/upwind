import path from 'node:path';

import { parseCommandArgs } from './command-args.ts';
import { commandOf } from './commands.ts';

/**
 * What a command line asks for, told from its words before the command reads them: its help, a
 * version, one JSON result, or the directory to run in.
 */

/** What answers for itself before a command names one. */
export const HELP_FLAGS: ReadonlySet<string> = new Set(['--help', '--help-all', '-h']);
export const VERSION_FLAGS: ReadonlySet<string> = new Set(['--version', '-v']);

/** Whether a command that takes `--json` was given it, before any `--`. */
export function asksForJson(command: string, args: readonly string[]): boolean {
  const end = args.indexOf('--');
  const options = end === -1 ? args : args.slice(0, end);
  const takesJson = commandOf(command)?.options.some((option) => option.long === 'json') ?? false;
  return takesJson && options.includes('--json');
}

/**
 * Whether a run asks for help, of upwind or of a command: `-h`, `--help` or `--help-all` before any
 * `--`, or no command at all. Help is printed and nothing else is done.
 */
export function asksForHelp(argv: readonly string[]): boolean {
  const end = argv.indexOf('--');
  const options = end === -1 ? argv : argv.slice(0, end);
  const [command = ''] = argv;
  return (
    argv.length === 0 ||
    options.some((arg, index) => HELP_FLAGS.has(arg) || (index > 0 && helpCluster(arg, command)))
  );
}

/**
 * Whether a cluster of short flags after a command asks for its help, as its parser reads one: a
 * letter at a time, `-h` among them, until one that takes a value, whose value is the rest — so
 * `-hv` and `-hvp3000` ask, and `-ph` is a port of `h`.
 */
function helpCluster(arg: string, command: string): boolean {
  if (!arg.startsWith('-') || arg.startsWith('--')) {
    return false;
  }
  const options = commandOf(command)?.options ?? [];
  for (const letter of arg.slice(1)) {
    if (letter === 'h') {
      return true;
    }
    if (options.some((option) => option.short === letter && option.value !== undefined)) {
      return false;
    }
  }
  return false;
}

/** Whether a command was asked for upwind's version, as its own parser reads its arguments. */
export function asksForVersion(command: string, rest: readonly string[]): boolean {
  try {
    return parseCommandArgs(command, rest).answer === 'version';
  } catch {
    return false;
  }
}

/** How a command's usage names the directory it runs in. */
const DIRECTORY = '[directory]';

/**
 * The directory a command was given to run in, as its own parser reads its arguments: where the run
 * is, if none was given. Nothing for a command that takes no directory, for one asked for an answer
 * instead, and for arguments the command will not understand, which are then what is wrong.
 */
export function directoryAsked(command: string, rest: readonly string[]): string | undefined {
  const usage = commandOf(command)?.usage.find((line) => line.includes(DIRECTORY));
  if (usage === undefined) {
    return undefined;
  }
  // `upwind inspect <path> [directory]`: what a command must be given comes before its directory.
  const before = usage.slice(0, usage.indexOf(DIRECTORY)).split('<').length - 1;
  try {
    const { answer, positionals } = parseCommandArgs(command, rest);
    return answer === undefined ? path.resolve(positionals[before] ?? '.') : undefined;
  } catch {
    return undefined;
  }
}
