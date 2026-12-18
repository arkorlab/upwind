import type { ParseArgsOptionsConfig } from 'node:util';

import type { HelpRow, HelpSection } from './render.ts';

/**
 * An option as a command's definition gives it, and how its help shows it: one line, its value
 * named, its default and whether it may be repeated said after what it does, and `--x` and `--no-x`
 * as the one `--[no-]x` where a command takes both. An advanced option is one `--help` leaves out
 * and `--help-all` shows: what most runs never need, and a first read is shorter without. `create-upwind` lays its options out with this
 * too, so that the two commands' help reads the same.
 */

export interface OptionSpec {
  /** Its long name, without the dashes: `dry-run`. */
  readonly long: string;
  readonly short?: string | undefined;
  /** The value it takes, by name, where it takes one: `port`. */
  readonly value?: string | undefined;
  readonly description: string;
  /** What it is when not given, as a person would put it. */
  readonly default?: string | undefined;
  /** Whether `--no-<long>` is taken too, the opposite: shown as one `--[no-]<long>`. */
  readonly negatable?: boolean | undefined;
  /** May be given more than once. */
  readonly repeatable?: boolean | undefined;
  /** The group it is shown in; `Options` where none is named. */
  readonly group?: string | undefined;
  /** Left out of `--help`, for `--help-all`: an option most runs never need. */
  readonly advanced?: boolean | undefined;
}

export const DEFAULT_GROUP = 'Options';
/** How far a long-only option is indented to line up with one that has a short form. */
const SHORT_FORM = ' '.repeat('-p, '.length);

/** An option as its help spells it: `-p, --port <port>`, `--[no-]git`, `    --dry-run`. */
export function optionTerm(option: OptionSpec, aligned: boolean): string {
  const long = option.negatable === true ? `--[no-]${option.long}` : `--${option.long}`;
  const value = option.value === undefined ? '' : ` <${option.value}>`;
  if (option.short !== undefined) {
    return `-${option.short}, ${long}${value}`;
  }
  return `${aligned ? SHORT_FORM : ''}${long}${value}`;
}

/** What is said after an option's description: that it may be repeated, and its default. */
function noteOf(option: OptionSpec): string | undefined {
  const notes = [
    ...(option.repeatable === true ? ['repeatable'] : []),
    ...(option.default === undefined ? [] : [`default: ${option.default}`]),
  ];
  return notes.length === 0 ? undefined : notes.join('; ');
}

function optionRow(option: OptionSpec, aligned: boolean): HelpRow {
  return {
    term: optionTerm(option, aligned),
    description: option.description,
    note: noteOf(option),
  };
}

/**
 * The options of a page, in their groups, the groups in the order their first option comes. Where a
 * group has an option with a short form, its long-only options are indented to line up with it.
 */
export function optionSections(options: readonly OptionSpec[]): HelpSection[] {
  const groups = new Map<string, OptionSpec[]>();
  for (const option of options) {
    const group = option.group ?? DEFAULT_GROUP;
    groups.set(group, [...(groups.get(group) ?? []), option]);
  }
  return [...groups].map(([title, members]) => {
    const aligned = members.some((option) => option.short !== undefined);
    return { title, rows: members.map((option) => optionRow(option, aligned)) };
  });
}

/** What `parseArgs` is given for these options: the parser reads what the help shows. */
export function parseConfigOf(options: readonly OptionSpec[]): ParseArgsOptionsConfig {
  return Object.fromEntries(
    options.map((option) => {
      return [
        option.long,
        {
          type: option.value === undefined ? 'boolean' : 'string',
          ...(option.short !== undefined && { short: option.short }),
          ...(option.repeatable === true && { multiple: true }),
        },
      ];
    }),
  );
}
