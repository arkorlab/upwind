import { ciOf } from '@stayingupwind/telemetry';

/**
 * How every page of `upwind`'s help is laid out: what the command is for, its usage, the ways it is
 * most often run, then its options in groups — each a two-column table whose second column wraps
 * under itself to the width of the terminal — and a line or two of where to read more.
 *
 * An example is a line that can be copied and run as it is: the command, then what it does as a
 * shell comment. Where the comments do not fit beside the commands they go above them instead.
 *
 * Colour only marks the page's parts — headings in bold, commands in cyan, defaults dim — and is
 * only where someone reads it: a terminal that is not a CI service's log, `NO_COLOR` unset and
 * `TERM` not `dumb`, or wherever `FORCE_COLOR` asks for it. Without it the page reads the same: the
 * structure is in the layout, not in the colour.
 */

export interface HelpRow {
  /** What is typed: a command, an option, a variable. */
  readonly term: string;
  readonly description: string;
  /** Shown after the description, dim: `default: 3000`. */
  readonly note?: string | undefined;
}

export interface HelpSection {
  readonly title: string;
  readonly rows: readonly HelpRow[];
}

export interface HelpPage {
  /** What the command is for, in a sentence. */
  readonly description: string;
  readonly usage: readonly string[];
  readonly examples: readonly HelpRow[];
  readonly sections: readonly HelpSection[];
  /** Lines under everything else: where to read more, what else there is. */
  readonly footer: readonly string[];
}

export interface Style {
  readonly color: boolean;
  readonly width: number;
}

const ESCAPE = '\u{1B}[';
const BOLD = '1';
const DIM = '2';
const CYAN = '36';
const RESET = '0';
const INDENT = '  ';
const GAP = 2;
/** What an example's description is, after its command: a shell's comment, so the line still runs. */
const COMMENT = '# ';
/** The widest the first column is let grow before a row's description goes under it instead. */
const MAX_TERM = 32;
/** The narrowest a description column is worth wrapping into, before it goes under its term. */
const MIN_DESCRIPTION = 28;
const DEFAULT_WIDTH = 80;
const MIN_WIDTH = 40;
/** Past this, lines are harder to read, whatever the terminal could fit. */
const MAX_WIDTH = 100;

function set(value: string | undefined): boolean {
  return value !== undefined && value !== '';
}

/** Whether a page printed to `stream` is coloured. */
export function colorFor(
  stream: { readonly isTTY?: boolean },
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  if (set(env['NO_COLOR'])) {
    return false;
  }
  const forced = env['FORCE_COLOR'];
  if (set(forced)) {
    return forced !== '0' && forced !== 'false';
  }
  if (env['TERM'] === 'dumb' || ciOf(env as NodeJS.ProcessEnv).isCi) {
    return false;
  }
  return stream.isTTY === true;
}

/** How wide a page printed to `stream` is: the terminal's width, within reason; 80 anywhere else. */
export function widthFor(stream: { readonly isTTY?: boolean; readonly columns?: number }): number {
  const columns = stream.isTTY === true ? stream.columns : undefined;
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, columns ?? DEFAULT_WIDTH));
}

/** The style of a page printed to `stream`, as `stream` and the environment have it. */
export function styleFor(
  stream: { readonly isTTY?: boolean; readonly columns?: number },
  env: Readonly<Record<string, string | undefined>>,
): Style {
  return { color: colorFor(stream, env), width: widthFor(stream) };
}

function paint(style: Style, code: string, text: string): string {
  return style.color ? `${ESCAPE}${code}m${text}${ESCAPE}${RESET}m` : text;
}

/** The words of `text`, in lines no wider than `width`; a word wider than that has a line alone. */
export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  const words = text.split(/\s+/u).filter(Boolean);
  for (const word of words) {
    if (line === '') {
      line = word;
    } else if (line.length + 1 + word.length <= width) {
      line += ` ${word}`;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line !== '') {
    lines.push(line);
  }
  return lines.length === 0 ? [''] : lines;
}

/**
 * How wide a page's first column is: as wide as its widest term, across every table on the page so
 * that they read as one, up to a limit past which a term's description goes under it instead.
 */
function termWidthOf(sections: readonly HelpSection[]): number {
  const terms = sections.flatMap((section) => section.rows.map((row) => row.term.length));
  return Math.min(MAX_TERM, Math.max(0, ...terms));
}

/** A table of terms and what each is, the second column wrapped under itself. */
function table(rows: readonly HelpRow[], style: Style, termWidth: number): string[] {
  const descriptionWidth = style.width - INDENT.length - termWidth - GAP;
  const stacked = descriptionWidth < MIN_DESCRIPTION;
  const lines: string[] = [];
  for (const row of rows) {
    const text = row.note === undefined ? row.description : `${row.description} (${row.note})`;
    const term = paint(style, BOLD, row.term);
    if (stacked || row.term.length > termWidth) {
      // Too wide to sit beside its description: the description goes under it, indented.
      const under = INDENT.repeat(2);
      const parts = wrap(text, style.width - under.length - INDENT.length);
      lines.push(`${INDENT}${term}`);
      for (const part of parts) {
        lines.push(`${under}${INDENT}${noted(part, row, style)}`);
      }
      continue;
    }
    const pad = ' '.repeat(termWidth - row.term.length + GAP);
    const parts = wrap(text, descriptionWidth);
    lines.push(`${INDENT}${term}${pad}${noted(parts[0] ?? '', row, style)}`);
    const hang = ' '.repeat(INDENT.length + termWidth + GAP);
    for (const part of parts.slice(1)) {
      lines.push(`${hang}${noted(part, row, style)}`);
    }
  }
  return lines;
}

/** A line of an example's description, as the shell comment it is. */
function commented(part: string, style: Style): string {
  return INDENT + paint(style, DIM, COMMENT + part);
}

/**
 * The examples, each a line that runs as it is copied: beside each other where every one fits, and
 * otherwise each under its comment, apart.
 */
function exampleLines(rows: readonly HelpRow[], style: Style): string[] {
  const widest = Math.max(0, ...rows.map((row) => row.term.length));
  const fits = rows.every(
    (row) => INDENT.length + widest + GAP + COMMENT.length + row.description.length <= style.width,
  );
  if (fits) {
    return rows.map((row) => {
      const pad = ' '.repeat(widest - row.term.length + GAP);
      const comment = paint(style, DIM, `${COMMENT}${row.description}`);
      return `${INDENT}${paint(style, CYAN, row.term)}${pad}${comment}`;
    });
  }
  return rows.flatMap((row, index) => {
    return [
      ...(index === 0 ? [] : ['']),
      ...wrap(row.description, style.width - INDENT.length - COMMENT.length).map((part) =>
        commented(part, style),
      ),
      `${INDENT}${paint(style, CYAN, row.term)}`,
    ];
  });
}

/** A line of a description with its note, where the line holds it, dimmed. */
function noted(part: string, row: HelpRow, style: Style): string {
  if (row.note === undefined || !style.color) {
    return part;
  }
  const marker = `(${row.note})`;
  return part.endsWith(marker)
    ? `${part.slice(0, -marker.length)}${paint(style, DIM, marker)}`
    : part;
}

function heading(title: string, style: Style): string {
  return paint(style, BOLD, title);
}

/** The page, as it is printed. */
export function renderPage(page: HelpPage, style: Style): string {
  const lines: string[] = [...wrap(page.description, style.width), '', heading('Usage', style)];
  for (const usage of page.usage) {
    // A usage too wide for the line goes on under itself, indented past where it starts.
    const [first = '', ...rest] = wrap(usage, style.width - INDENT.length * 2);
    lines.push(`${INDENT}${first}`, ...rest.map((part) => `${INDENT.repeat(2)}${part}`));
  }
  if (page.examples.length > 0) {
    lines.push('', heading('Examples', style), ...exampleLines(page.examples, style));
  }
  const termWidth = termWidthOf(page.sections);
  for (const section of page.sections) {
    if (section.rows.length > 0) {
      lines.push('', heading(section.title, style), ...table(section.rows, style, termWidth));
    }
  }
  if (page.footer.length > 0) {
    lines.push('');
    for (const line of page.footer) {
      lines.push(...wrap(line, style.width));
    }
  }
  return `${lines.join('\n')}\n`;
}
