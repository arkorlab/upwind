/**
 * What `upwind --help` and `upwind <command> --help` print, and what a command that was not
 * understood is told.
 *
 * Each page is built from the command's definition (`commands.ts`) and laid out by one renderer
 * (`help/render.ts`): what the command is for, its usage, the ways it is most often run, then its
 * options in groups and the environment it reads — its own, and none of another's. `--help` leaves
 * out what most runs never need, and says where it is: `--help-all`, which shows every option. `upwind --help`
 * lists every command in a line, by what it is for. A mistyped command or option is answered with the likeliest one meant and where
 * its help is, never with every command's text again: a page of usage under one wrong letter hides
 * the line that says what was wrong.
 *
 * Nothing typed is repeated back unless it reads as a word a command or an option could have been.
 * A value pasted in the wrong place — a token, a password — is the one thing a terminal's scrollback
 * and a CI log must not be handed again.
 */

import { COMMON_OPTIONS } from './command-args.ts';
import { type CommandSpec, COMMANDS, commandOf, type VariableSpec } from './commands.ts';
import { DEFAULT_GROUP, optionSections } from './help/options.ts';
import {
  type HelpPage,
  type HelpRow,
  type HelpSection,
  renderPage,
  type Style,
  styleFor,
} from './help/render.ts';
import { terminal } from './terminal.ts';

/** How short a word may be and still be matched to one meant: shorter ones match too much. */
const SHORTEST_MATCHED = 3;
/** Up to this long, a word is one edit from the one meant; longer, two. */
const SHORT_WORD = 4;
const CLI_DOCS = 'https://upwind.surf/docs/reference/cli';
const OTHER = 'Other options';

/** What ends the options, which `--help-all` lists with the options every command takes. */
const END_OF_OPTIONS: HelpRow = {
  term: '    --',
  description: 'End the options; the rest is the directory',
};

/** The options every command takes: `--help-all`'s last group, with `--` where a command has it. */
function commonOptions(title: string, ended: boolean): HelpSection {
  const [section] = optionSections(COMMON_OPTIONS);
  return { title, rows: [...(section?.rows ?? []), ...(ended ? [END_OF_OPTIONS] : [])] };
}

/** Whether a page shows this: everything, for `--help-all`; for `--help`, all but the advanced. */
function shown(item: { readonly advanced?: boolean | undefined }, all: boolean): boolean {
  return all || item.advanced !== true;
}

function variableRow(variable: VariableSpec): HelpRow {
  return { term: variable.name, description: variable.description, note: variable.note };
}

function exampleRows(examples: CommandSpec['examples']): HelpRow[] {
  return examples.map(([term, description]) => ({ term, description }));
}

/**
 * A command's own page: what it is for, how it is run, and its options and environment alone. Its
 * `--help` leaves the advanced ones out and ends by saying where they are; its `--help-all` has them,
 * and the options every command takes.
 */
export function commandPage(command: CommandSpec, all = false): HelpPage {
  const sections: HelpSection[] = [];
  if (command.subcommands !== undefined) {
    sections.push({
      title: 'Commands',
      rows: command.subcommands.map(([term, description]) => ({ term, description })),
    });
  }
  sections.push(...optionSections(command.options.filter((option) => shown(option, all))));
  const environment = (command.environment ?? []).filter((variable) => shown(variable, all));
  sections.push({
    title: 'Environment variables',
    rows: environment.map((variable) => variableRow(variable)),
  });
  if (all) {
    // A command of commands takes no directory, so nothing for `--` to end the options before.
    sections.push(commonOptions(OTHER, command.subcommands === undefined));
  }
  return {
    description: command.description,
    usage: command.usage,
    examples: exampleRows([...command.examples, ...(all ? (command.advancedExamples ?? []) : [])]),
    sections,
    footer: [
      ...(command.notes ?? []),
      `Docs: ${command.docs}`,
      ...(all ? [] : [`All options: upwind ${command.name} --help-all`]),
    ],
  };
}

/** `upwind --help`: what upwind is, and every command in a line, by what it is for. */
export function topPage(all = false): HelpPage {
  const sections: HelpSection[] = (['Develop', 'Deploy', 'Project'] as const).map((title) => {
    return {
      title,
      rows: COMMANDS.filter((command) => command.section === title).map((command) => {
        return {
          term: command.name,
          description: command.summary,
          note: command.aliases === undefined ? undefined : `also: ${command.aliases.join(', ')}`,
        };
      }),
    };
  });
  if (all) {
    sections.push(commonOptions(DEFAULT_GROUP, false));
  } else {
    sections.push({
      title: DEFAULT_GROUP,
      rows: [
        { term: '-h, --help', description: 'Show help, for upwind or for a command' },
        { term: '-v, --version', description: "Show upwind's version" },
      ],
    });
  }
  return {
    description: 'upwind runs, builds and deploys your Next.js app.',
    usage: ['upwind <command> [options]'],
    examples: [
      { term: 'upwind dev', description: 'Work on your app with Next.js and Fast Refresh' },
      { term: 'upwind build', description: 'Package your app without deploying' },
      { term: 'upwind preview', description: 'Try that build on Workers on your machine' },
    ],
    sections,
    footer: [
      "Run `upwind <command> --help` for a command's options.",
      `Docs: ${CLI_DOCS}`,
      all
        ? 'Run `upwind <command> --help-all` for every option of a command.'
        : 'All options: upwind <command> --help-all',
    ],
  };
}

/**
 * What `upwind <command> --help` prints, in the style given; `upwind --help`'s page for no command,
 * or for a word that names none. With `all`, what `--help-all` prints instead.
 */
export function renderHelp(command: string | undefined, style: Style, all = false): string {
  const spec = command === undefined ? undefined : commandOf(command);
  return renderPage(spec === undefined ? topPage(all) : commandPage(spec, all), style);
}

/** The help, styled for this process's stdout and environment. */
export function helpText(command?: string, all = false): string {
  const style = styleFor(process.stdout, process.env);
  if (command === undefined) {
    const page = topPage(all);
    return renderPage({ ...page, description: terminal().mark + page.description }, style);
  }
  return renderHelp(command, style, all);
}

/** Every command `upwind` takes, aliases among them, in the order the help lists them. */
export function commandNames(): readonly string[] {
  return COMMANDS.flatMap((command) => [command.name, ...(command.aliases ?? [])]);
}

/**
 * How many single-character edits, or swaps of two neighbours, turn one word into the other: what a
 * typo is, as people make them.
 */
export function editDistance(a: string, b: string): number {
  // The first row and column are the lengths of the prefixes: that many insertions or deletions.
  const rows = Array.from({ length: a.length + 1 }, (_, i) => {
    const row = Array.from({ length: b.length + 1 }, () => 0);
    row[0] = i;
    return row;
  });
  rows[0] = Array.from({ length: b.length + 1 }, (_, j) => j);
  const at = (i: number, j: number): number => rows[i]?.[j] ?? Infinity;
  for (let i = 1; i <= a.length; i += 1) {
    const row = rows[i];
    if (row === undefined) {
      continue;
    }
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, at(i - 2, j - 2) + 1);
      }
      row[j] = best;
    }
  }
  return at(a.length, b.length);
}

/** The one candidate the word most likely meant, or nothing where none is close or two are. */
export function closest(word: string, candidates: readonly string[]): string | undefined {
  const typed = word.toLowerCase();
  if (typed.length < SHORTEST_MATCHED) {
    return undefined;
  }
  const prefixed = candidates.filter((candidate) => candidate.startsWith(typed));
  if (prefixed.length === 1) {
    return prefixed[0];
  }
  const allowed = typed.length <= SHORT_WORD ? 1 : 2;
  const scored = candidates
    .map((candidate) => ({ candidate, distance: editDistance(typed, candidate) }))
    .filter(({ distance }) => distance <= allowed)
    .toSorted((a, b) => a.distance - b.distance);
  const [best, next] = scored;
  return best === undefined || next?.distance === best.distance ? undefined : best.candidate;
}

/** A word that reads as a command someone meant, and is safe to say back: no value hides in it. */
const COMMAND_WORD = /^[A-Za-z][A-Za-z-]{0,23}$/u;
/** An option as it is spelled, without its value. */
const OPTION_WORD = /^-{1,2}[A-Za-z][\w-]{0,31}$/u;

/**
 * What an unknown command is told: the likeliest one meant, and where to look. What was typed is
 * said back only where it is a word close to a command — a typo, which is then plainly no secret.
 */
export function unknownCommandMessage(typed: string): string {
  const meant = COMMAND_WORD.test(typed) ? closest(typed, commandNames()) : undefined;
  if (meant === undefined) {
    return 'that is not an upwind command. Run `upwind --help` to see every command.';
  }
  const usage = commandOf(meant)?.usage[0];
  return [
    `\`${typed}\` is not an upwind command. Did you mean \`upwind ${meant}\`?`,
    ...(usage === undefined ? [] : [`  ${usage}`]),
    `Run \`upwind ${meant} --help\` for its examples and options.`,
  ].join('\n');
}

/** The long flags a command takes, its own and every command's, as a command line spells them. */
function optionsOf(command: string): string[] {
  return [...(commandOf(command)?.options ?? []), ...COMMON_OPTIONS].flatMap((option) => {
    const long = `--${option.long}`;
    return option.negatable === true ? [long, `--no-${option.long}`] : [long];
  });
}

interface ParseError {
  readonly code?: unknown;
  readonly message: string;
}

/**
 * What a command whose arguments were not understood is told: what was wrong, the option likeliest
 * meant where an option was not known, and the command's own help — never every command's.
 */
export function usageErrorMessage(command: string, error: ParseError): string {
  const help = `Run \`upwind ${command} --help\` for its examples and options.`;
  if (error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
    const typed = /^Unknown option '([^']*)'/u.exec(error.message)?.[1] ?? '';
    if (!OPTION_WORD.test(typed)) {
      return `\`upwind ${command}\` does not take that option.\n${help}`;
    }
    const meant = typed.startsWith('--') ? closest(typed, optionsOf(command)) : undefined;
    const suggestion = meant === undefined ? '' : ` Did you mean ${meant}?`;
    return `\`upwind ${command}\` does not take ${typed}.${suggestion}\n${help}`;
  }
  return `${error.message}\n${help}`;
}
