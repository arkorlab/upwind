import { parseArgs } from 'node:util';

import { commandOf } from './commands.ts';
import { type OptionSpec, parseConfigOf } from './help/options.ts';

/**
 * A command's arguments, read with the options its definition gives (`commands.ts`): the list its
 * help shows is the list its parser takes, so that neither can name an option the other does not.
 *
 * `--help`, `--help-all` and `--version` are options here rather than words looked for in the
 * arguments: it is the parser that knows where the options end, so `upwind dev -- --help` is a
 * directory named `--help`, and a flag that swallowed one — `--port --help`, where the port is what
 * is missing — is the error it is rather than an answer to a question nobody asked.
 */

/** What a command was asked instead of a run: its help, all of its help, or upwind's version. */
export type Answer = 'help' | 'help-all' | 'version';

/** What every command takes besides its own options; `--help-all` lists them under its own. */
export const COMMON_OPTIONS: readonly OptionSpec[] = [
  { long: 'help', short: 'h', description: 'Show the help, without the advanced options' },
  { long: 'help-all', description: 'Show every option, the advanced ones too' },
  { long: 'version', short: 'v', description: "Show upwind's version" },
];

/** What a command was given: an answer asked for, or its options, read by their names. */
export interface CommandArgs {
  readonly answer: Answer | undefined;
  readonly positionals: readonly string[];
  /** Whether a flag — an option that takes no value — was given. */
  flag: (name: string) => boolean;
  /** The value given to an option that takes one, the last where it was given more than once. */
  value: (name: string) => string | undefined;
  /** Every value given to a repeatable option, in order. */
  values: (name: string) => readonly string[];
}

function answerOf(values: Readonly<Record<string, unknown>>): Answer | undefined {
  if (values['help-all'] === true) {
    return 'help-all';
  }
  if (values['help'] === true) {
    return 'help';
  }
  return values['version'] === true ? 'version' : undefined;
}

/**
 * The arguments of `upwind <command>`, read with that command's options and the common ones. An
 * option the parser asks about that the definition does not give is a mistake in this program, and
 * said as one: a parser cannot read an option its help does not show.
 */
export function parseCommandArgs(command: string, args: readonly string[]): CommandArgs {
  const spec = commandOf(command);
  if (spec === undefined) {
    throw new Error(`\`${command}\` is not a command upwind defines`);
  }
  const options = [...spec.options, ...COMMON_OPTIONS];
  const { values, positionals } = parseArgs({
    args: [...args],
    options: parseConfigOf(options),
    allowPositionals: true,
    strict: true,
  });
  const defined = (name: string, takesValue: boolean): OptionSpec => {
    const option = options.find((candidate) => candidate.long === name);
    if (option === undefined || (option.value !== undefined) !== takesValue) {
      throw new Error(
        `\`upwind ${spec.name}\` defines no ${takesValue ? 'option' : 'flag'} --${name}`,
      );
    }
    return option;
  };
  const strings = (name: string): readonly string[] => {
    const given = values[name];
    if (Array.isArray(given)) {
      return given.filter((value) => typeof value === 'string');
    }
    return typeof given === 'string' ? [given] : [];
  };
  return {
    answer: answerOf(values),
    positionals,
    flag: (name) => {
      defined(name, false);
      return values[name] === true;
    },
    value: (name) => {
      defined(name, true);
      return strings(name).at(-1);
    },
    values: (name) => {
      if (defined(name, true).repeatable !== true) {
        throw new Error(`\`upwind ${spec.name}\`'s --${name} is given once`);
      }
      return strings(name);
    },
  };
}
