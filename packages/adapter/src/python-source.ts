/**
 * What a Python module binds at its top level, read without running it: enough to tell a Python
 * Function (`python-functions.ts`) from a module the functions import.
 */

/** The names a module defines its function under, in the order they are taken. */
export const PYTHON_ENTRY_NAMES = ['app', 'application', 'handler'] as const;

/**
 * A top-level statement: as written; with strings blanked (`flat`); and with what brackets hold
 * left out too (`bare`).
 */
interface Statement {
  readonly raw: string;
  readonly flat: string;
  readonly bare: string;
}

/** Where a reading of a module's source is (`topLevelStatements`). */
interface Scan {
  readonly source: string;
  readonly statements: Statement[];
  raw: string;
  flat: string;
  bare: string;
  depth: number;
  lineStart: boolean;
  indented: boolean;
  index: number;
}

const INDENTATION: ReadonlySet<string> = new Set([' ', '\t', '\f']);
/** A line's end, once the source's are translated (`topLevelStatements`). */
const LINE_END = '\n';
/** A Windows or a classic Mac OS line end, which Python reads as `\n`. */
const OTHER_LINE_END = /\r\n?/gu;
const OPENING: ReadonlySet<string> = new Set(['(', '[', '{']);
const CLOSING: ReadonlySet<string> = new Set([')', ']', '}']);
/** A string's prefix (`rb`, `f`…) and its quotes, at the longest: two letters and three quotes. */
const STRING_START = /^[bfrtu]{0,2}("""|'''|"|')/iu;
const LONGEST_STRING_START = 5;
/** A backslash and the line end it escapes. */
const CONTINUATION = '\\\n';
const WORD = /\w/u;

function append(scan: Scan, text: string): void {
  scan.raw += text;
  scan.flat += text;
  if (scan.depth === 0) scan.bare += text;
}

function endStatement(scan: Scan): void {
  if (!scan.indented && scan.bare.trim() !== '') {
    scan.statements.push({ raw: scan.raw, flat: scan.flat, bare: scan.bare });
  }
  scan.raw = '';
  scan.flat = '';
  scan.bare = '';
  scan.lineStart = true;
  scan.indented = false;
}

/** A comment: skipped to the end of its line. */
function readComment(scan: Scan, character: string): boolean {
  if (character !== '#') return false;
  const end = scan.source.indexOf(LINE_END, scan.index);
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
  if (character === LINE_END || readComment(scan, character)) {
    if (character === LINE_END) scan.index += 1;
    scan.indented = false;
    return true;
  }
  scan.lineStart = false;
  return false;
}

/** A backslash that joins a line to the next: one statement, read as a space. */
function readContinuation(scan: Scan): boolean {
  if (!scan.source.startsWith(CONTINUATION, scan.index)) return false;
  scan.index += CONTINUATION.length;
  scan.raw += ' ';
  scan.flat += ' ';
  scan.bare += ' ';
  return true;
}

/** A formatted string's prefix (`f`, `rf`, or a template string's `t`). */
const FORMATTED = /[ft]/iu;

/** What ends a string's literal text besides its quotes (`literalEnd`). */
const PLAIN: ReadonlySet<string> = new Set();
/** In a formatted string, a replacement field's `{`. */
const FIELDS: ReadonlySet<string> = new Set(['{']);
/** In a format specification, a field of its own, or the `}` that ends its field. */
const SPECIFICATION: ReadonlySet<string> = new Set(['{', '}']);

/**
 * Where a string's literal text ends: at its closing quotes, at the line end of a one-line
 * string, or on a character of `stops`.
 */
function literalEnd(
  source: string,
  start: number,
  delimiter: string,
  stops: ReadonlySet<string>,
): number {
  let position = start;
  while (position < source.length) {
    const character = source.charAt(position);
    // A backslash escapes the next character for where a string ends, raw or not, but not a brace
    // of `stops`, which keeps its meaning (`rf"\{{"` is a backslash and a brace, `f"\{x}"` a
    // backslash and a field). `{{` is a brace in a formatted string's text, but in a format
    // specification it opens a field whose expression starts with a brace (`f"{x:{{4}.pop()}}"`).
    const escaped =
      (character === '\\' && !stops.has(source.charAt(position + 1))) ||
      (character === '{' && source[position + 1] === '{' && stops === FIELDS);
    const ends =
      (delimiter.length === 1 && character === LINE_END) ||
      stops.has(character) ||
      source.startsWith(delimiter, position);
    if (escaped) position += 2;
    else if (ends) return position;
    else position += 1;
  }
  return source.length;
}

/**
 * Where a string that starts at `index`, at its prefix, ends; -1 if none starts there. A prefix
 * does not start one after a name's character (the `f` of `if"…"`), but a quote always does, even
 * right after a keyword (`color or'#000'`).
 */
function stringAt(source: string, index: number): number {
  const opening = STRING_START.exec(source.slice(index, index + LONGEST_STRING_START));
  if (opening === null) return -1;
  const [prefix, delimiter = '"'] = opening;
  if (prefix.length > delimiter.length && index > 0 && WORD.test(source.charAt(index - 1)))
    return -1;
  const formatted = FORMATTED.test(prefix.slice(0, prefix.length - delimiter.length));
  return stringEnd(source, index + prefix.length, delimiter, formatted);
}

/**
 * Where a replacement field that starts at `start`, after its `{`, ends (after its `}`). Its
 * expression may hold strings, with any quotes, the string's own included (Python 3.12, PEP 701),
 * and brackets; a `:` outside them starts its format specification, text with fields of its own.
 */
function fieldEnd(source: string, start: number, delimiter: string): number {
  let depth = 0;
  let position = start;
  while (position < source.length) {
    const character = source.charAt(position);
    const string = stringAt(source, position);
    if (string !== -1) position = string;
    else if (character === '#') position = lineEnd(source, position);
    else if (OPENING.has(character)) {
      depth += 1;
      position += 1;
    } else if (character === '}' && depth === 0) return position + 1;
    else if (CLOSING.has(character)) {
      depth = Math.max(0, depth - 1);
      position += 1;
    } else if (character === ':' && depth === 0)
      return specificationEnd(source, position + 1, delimiter);
    else position += 1;
  }
  return source.length;
}

/** Where a format specification that starts at `start` ends: after its field's `}`. */
function specificationEnd(source: string, start: number, delimiter: string): number {
  let position = start;
  while (position < source.length) {
    position = literalEnd(source, position, delimiter, SPECIFICATION);
    const character = source.charAt(position);
    if (character === '{') position = fieldEnd(source, position + 1, delimiter);
    else return character === '}' ? position + 1 : position;
  }
  return position;
}

function lineEnd(source: string, start: number): number {
  const end = source.indexOf(LINE_END, start);
  return end === -1 ? source.length : end;
}

/** Where a string that starts at `start`, after its opening quotes, ends. */
function stringEnd(source: string, start: number, delimiter: string, formatted: boolean): number {
  let position = start;
  while (position < source.length) {
    position = literalEnd(source, position, delimiter, formatted ? FIELDS : PLAIN);
    if (source.startsWith(delimiter, position)) return position + delimiter.length;
    if (source.charAt(position) !== '{') return position;
    position = fieldEnd(source, position + 1, delimiter);
  }
  return source.length;
}

/** A string: kept as written, and blanked to `""` where it is not inside brackets. */
function readString(scan: Scan): boolean {
  const { source, index } = scan;
  const end = stringAt(source, index);
  if (end === -1) return false;
  scan.raw += source.slice(index, end);
  scan.flat += '""';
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
  if (character !== LINE_END) return false;
  if (scan.depth === 0) endStatement(scan);
  else {
    scan.raw += ' ';
    scan.flat += ' ';
  }
  scan.index += 1;
  return true;
}

/**
 * A compound statement's header: what follows its `:` on the same line is its suite. A keyword
 * ends where a Python identifier would (`força` is a name, not `for`), not at an ASCII boundary.
 */
const COMPOUND =
  /^(?:async\s+)?(?:class|def|elif|else|except|finally|for|if|try|while|with)(?!\p{XID_Continue})/u;

/**
 * A semicolon outside brackets: the end of a statement, and another on the same line, in the
 * block the first is in. After a compound statement's header (`def helper(): pass; app = 1`),
 * the rest of the line is its suite, not the module's.
 */
function readSemicolon(scan: Scan, character: string): boolean {
  if (character !== ';' || scan.depth !== 0) return false;
  const bare = scan.bare.trim();
  const suite = scan.indented || (COMPOUND.test(bare) && bare.includes(':'));
  endStatement(scan);
  scan.lineStart = false;
  scan.indented = suite;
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
 * Its line ends are read as Python's tokenizer reads them, every one a `\n`, so that a backslash
 * escapes all of a Windows line end, in a string as outside one.
 */
function topLevelStatements(written: string): readonly Statement[] {
  const source = written.replaceAll(OTHER_LINE_END, '\n');
  const scan: Scan = {
    source,
    statements: [],
    raw: '',
    flat: '',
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

const DEFINITION = /^(?:async\s+)?(?:def|class)\s+(app|application|handler)(?!\p{XID_Continue})/u;
const IMPORTED_AS = /\bas\s+(app|application|handler)\s*(?:,|\)|$)/u;
/** Python 3.15's imports may be lazy (PEP 810), and bind their names as any other. */
const FROM_IMPORT = /^(?:lazy\s+)?from\s+\S+\s+import\s+/u;
const IMPORT = /^(?:lazy\s+)?(?:from|import)\s/u;
/** The brackets a target list unpacks into: `(app, settings)` and `[app, settings]`. */
const UNPACKING: ReadonlySet<string> = new Set(['(', '[']);
/** A starred target's `*` (`settings, *app`). */
const STARRED = /^\*\s*/u;

function entryName(name: string): string | undefined {
  const trimmed = name.trim();
  return (PYTHON_ENTRY_NAMES as readonly string[]).includes(trimmed) ? trimmed : undefined;
}

/** The entry an import binds: one imported as it, or under its own name from a module. */
function importedEntry(raw: string): string | undefined {
  const aliased = IMPORTED_AS.exec(raw);
  if (aliased !== null) return aliased[1];
  if (!FROM_IMPORT.test(raw)) return undefined;
  const names = raw.replace(FROM_IMPORT, '').replaceAll(/[()]/gu, '').split(',');
  return names.map((name) => entryName(name)).find((name) => name !== undefined);
}

/** Whether `=` at `index` assigns: not part of `==`, `!=`, `<=`, `>=` or `:=`. */
function assignsAt(text: string, index: number): boolean {
  return text[index] === '=' && !'!:<=>'.includes(text[index - 1] ?? '') && text[index + 1] !== '=';
}

/** A statement's parts between the characters `at` finds outside brackets. */
function splitOutsideBrackets(text: string, at: (index: number) => boolean): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text.charAt(index);
    if (OPENING.has(character)) depth += 1;
    else if (CLOSING.has(character)) depth = Math.max(0, depth - 1);
    else if (depth === 0 && at(index)) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** Where the bracket that opens `text` closes, or -1 if it does not. */
function closingIndex(text: string): number {
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text.charAt(index);
    if (OPENING.has(character)) depth += 1;
    else if (CLOSING.has(character)) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/**
 * The entry a target list binds: a name of it, or of a list it unpacks into, however nested
 * (`[(config, app), rest]`, `settings, *app`). An attribute (`module.app`) or a subscript
 * (`routes[app]`) binds no name, whatever it holds.
 */
function targetEntry(targets: string): string | undefined {
  const parts = splitOutsideBrackets(targets, (index) => targets[index] === ',');
  for (const part of parts) {
    const target = part.trim().replace(STARRED, '');
    const unpacked = UNPACKING.has(target.charAt(0)) && closingIndex(target) === target.length - 1;
    const found = unpacked ? targetEntry(target.slice(1, -1)) : entryName(target);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** A `lambda` keyword, at the index it is tested at. */
const LAMBDA = /(?<!\p{XID_Continue})lambda(?!\p{XID_Continue})/uy;

/**
 * Whether `=` assigns at each index, given in order, of a statement outside brackets: not in a
 * lambda's parameters, between `lambda` and its `:`, where it gives a default (`lambda x=0: x`),
 * whether the lambda is in the value or in an annotation (`app: lambda x=0: int = make()`).
 */
function assignments(flat: string): (index: number) => boolean {
  let parameters = 0;
  return (index) => {
    LAMBDA.lastIndex = index;
    if (LAMBDA.test(flat)) parameters += 1;
    else if (flat[index] === ':' && parameters > 0) parameters -= 1;
    return parameters === 0 && assignsAt(flat, index);
  };
}

/**
 * The entry an assignment binds, plain, annotated or unpacked (`(app, settings) = make()`): a name
 * of a target before the last `=` that assigns outside brackets. A name in a call's arguments
 * (`run(app=make())`), a lambda's default (`callback = lambda app=1: 0`) or an annotation without
 * a value binds nothing.
 */
function assignedEntry(flat: string): string | undefined {
  const targets = splitOutsideBrackets(flat, assignments(flat)).slice(0, -1);
  for (const target of targets) {
    const [unannotated = ''] = splitOutsideBrackets(target, (index) => target[index] === ':');
    const found = targetEntry(unannotated);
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
  // What a one-line compound statement assigns (`if ready: app = make()`) is its suite's, and its
  // header's names (`def configure(config, app): app.debug = True`) are not targets.
  if (COMPOUND.test(bare)) return undefined;
  return assignedEntry(statement.flat.trim());
}

/**
 * Whether Python source defines a function's entry at its top level: an `app`, `application` or
 * `handler` bound by a definition, an assignment or an import. A module that binds one only inside
 * a block (`if __name__ == '__main__':`) does not.
 */
export function definesPythonEntry(source: string): boolean {
  return topLevelStatements(source).some((statement) => boundEntry(statement) !== undefined);
}
