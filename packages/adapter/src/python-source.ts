/**
 * What a Python module binds at its top level, read without running it: enough to tell a Python
 * Function (`python-functions.ts`) from a module the functions import.
 */

/** The names a module defines its function under, in the order they are taken. */
export const PYTHON_ENTRY_NAMES = ['app', 'application', 'handler'] as const;

/** A top-level statement: as written, and with strings blanked and what brackets hold left out. */
interface Statement {
  readonly raw: string;
  readonly bare: string;
}

/** Where a reading of a module's source is (`topLevelStatements`). */
interface Scan {
  readonly source: string;
  readonly statements: Statement[];
  raw: string;
  bare: string;
  depth: number;
  lineStart: boolean;
  indented: boolean;
  index: number;
}

const INDENTATION: ReadonlySet<string> = new Set([' ', '\t', '\f']);
const LINE_END: ReadonlySet<string> = new Set(['\n', '\r']);
const OPENING: ReadonlySet<string> = new Set(['(', '[', '{']);
const CLOSING: ReadonlySet<string> = new Set([')', ']', '}']);
/** A string's prefix (`rb`, `f`…) and its quotes, at the longest: two letters and three quotes. */
const STRING_START = /^[bfrtu]{0,2}("""|'''|"|')/iu;
const LONGEST_STRING_START = 5;
/** A backslash and the line end it escapes, at the longest: `\\\r\n`. */
const CONTINUATION = /^\\(?:\r\n|\r|\n)/u;
const LONGEST_CONTINUATION = 3;
const WORD = /\w/u;

function append(scan: Scan, text: string): void {
  scan.raw += text;
  if (scan.depth === 0) scan.bare += text;
}

function endStatement(scan: Scan): void {
  if (!scan.indented && scan.bare.trim() !== '') {
    scan.statements.push({ raw: scan.raw, bare: scan.bare });
  }
  scan.raw = '';
  scan.bare = '';
  scan.lineStart = true;
  scan.indented = false;
}

/** A comment: skipped to the end of its line. */
function readComment(scan: Scan, character: string): boolean {
  if (character !== '#') return false;
  const end = scan.source.indexOf('\n', scan.index);
  scan.index = end === -1 ? scan.source.length : end;
  return true;
}

/** The start of a line: its indentation, a blank line, or a line that is only a comment. */
function readLineStart(scan: Scan, character: string): boolean {
  if (!scan.lineStart) return false;
  if (INDENTATION.has(character)) {
    scan.indented = true;
    scan.index += 1;
    return true;
  }
  if (LINE_END.has(character) || readComment(scan, character)) {
    if (LINE_END.has(character)) scan.index += 1;
    scan.indented = false;
    return true;
  }
  scan.lineStart = false;
  return false;
}

/** A backslash that joins a line to the next: one statement, read as a space. */
function readContinuation(scan: Scan): boolean {
  const continued = CONTINUATION.exec(
    scan.source.slice(scan.index, scan.index + LONGEST_CONTINUATION),
  );
  if (continued === null) return false;
  scan.index += continued[0].length;
  scan.raw += ' ';
  scan.bare += ' ';
  return true;
}

/** Where a string that starts at `start`, after its opening quotes, ends. */
function stringEnd(source: string, start: number, delimiter: string): number {
  let position = start;
  while (position < source.length) {
    // A backslash escapes the next character for where a string ends, raw or not.
    if (source[position] === '\\') {
      position += 2;
    } else if (source.startsWith(delimiter, position)) {
      return position + delimiter.length;
    } else if (delimiter.length === 1 && source[position] === '\n') {
      return position;
    } else {
      position += 1;
    }
  }
  return source.length;
}

/** A string: kept as written, and blanked to `""` where it is not inside brackets. */
function readString(scan: Scan): boolean {
  const { source, index } = scan;
  const opening = STRING_START.exec(source.slice(index, index + LONGEST_STRING_START));
  if (opening === null || (index > 0 && WORD.test(source.charAt(index - 1)))) return false;
  const [prefix, delimiter = '"'] = opening;
  const end = stringEnd(source, index + prefix.length, delimiter);
  scan.raw += source.slice(index, end);
  if (scan.depth === 0) scan.bare += '""';
  scan.index = end;
  return true;
}

/** A bracket: what it holds is one statement, left out of the bare one. */
function readBracket(scan: Scan, character: string): boolean {
  if (OPENING.has(character)) {
    append(scan, character);
    scan.depth += 1;
  } else if (CLOSING.has(character)) {
    scan.depth = Math.max(0, scan.depth - 1);
    append(scan, character);
  } else {
    return false;
  }
  scan.index += 1;
  return true;
}

/** The end of a line: the end of a statement, unless brackets are open. */
function readLineEnd(scan: Scan, character: string): boolean {
  if (!LINE_END.has(character)) return false;
  if (scan.depth === 0) endStatement(scan);
  else scan.raw += ' ';
  scan.index += 1;
  return true;
}

/** A semicolon outside brackets: the end of a statement, and another on the same line. */
function readSemicolon(scan: Scan, character: string): boolean {
  if (character !== ';' || scan.depth !== 0) return false;
  const { indented } = scan;
  endStatement(scan);
  scan.lineStart = false;
  scan.indented = indented;
  scan.index += 1;
  return true;
}

const READERS = [
  readLineStart,
  readComment,
  readContinuation,
  readString,
  readBracket,
  readLineEnd,
  readSemicolon,
] as const;

/**
 * The top-level statements of Python source, one string each, with strings, comments and what
 * brackets hold blanked: enough to see what a module binds at its top level without running it.
 */
function topLevelStatements(source: string): readonly Statement[] {
  const scan: Scan = {
    source,
    statements: [],
    raw: '',
    bare: '',
    depth: 0,
    lineStart: true,
    indented: false,
    index: 0,
  };
  while (scan.index < source.length) {
    const character = source.charAt(scan.index);
    if (READERS.every((read) => !read(scan, character))) {
      append(scan, character);
      scan.index += 1;
    }
  }
  endStatement(scan);
  return scan.statements;
}

const DEFINITION = /^(?:async\s+)?(?:def|class)\s+(app|application|handler)\b/u;
const IMPORTED_AS = /\bas\s+(app|application|handler)\s*(?:,|\)|$)/u;
const FROM_IMPORT = /^from\s+\S+\s+import\s+/u;
const IMPORT = /^(?:from|import)\s/u;
/** An `=` that assigns: not part of `==`, `!=`, `<=`, `>=` or `:=`. */
const ASSIGNMENT = /(?<![!:<=>])=(?!=)/u;

function entryName(name: string): string | undefined {
  const trimmed = name.trim();
  return (PYTHON_ENTRY_NAMES as readonly string[]).includes(trimmed) ? trimmed : undefined;
}

/** The entry an import binds: one imported as it, or under its own name from a module. */
function importedEntry(raw: string): string | undefined {
  const aliased = IMPORTED_AS.exec(raw);
  if (aliased !== null) return aliased[1];
  if (!raw.startsWith('from')) return undefined;
  const names = raw.replace(FROM_IMPORT, '').replaceAll(/[()]/gu, '').split(',');
  return names.map((name) => entryName(name)).find((name) => name !== undefined);
}

/**
 * The entry an assignment binds, plain or annotated: a target before the last `=`. An annotation
 * without a value binds nothing.
 */
function assignedEntry(bare: string): string | undefined {
  const parts = bare.split(ASSIGNMENT);
  const targets = parts.slice(0, -1);
  for (const target of targets) {
    const [unannotated = ''] = target.split(':', 1);
    const found = unannotated
      .split(',')
      .map((name) => entryName(name))
      .find((name) => name !== undefined);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The name a statement binds among `app`, `application` and `handler`, if it binds one. */
function boundEntry(statement: Statement): string | undefined {
  const bare = statement.bare.trim();
  const definition = DEFINITION.exec(bare);
  if (definition !== null) return definition[1];
  if (IMPORT.test(bare)) return importedEntry(statement.raw.trim());
  return assignedEntry(bare);
}

/**
 * Whether Python source defines a function's entry at its top level: an `app`, `application` or
 * `handler` bound by a definition, an assignment or an import. A module that binds one only inside
 * a block (`if __name__ == '__main__':`) does not.
 */
export function definesPythonEntry(source: string): boolean {
  return topLevelStatements(source).some((statement) => boundEntry(statement) !== undefined);
}
