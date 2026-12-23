/**
 * Whether a source says some character by an escape rather than by writing it.
 *
 * A scan that looks for a name in the text of a module — `native-source-scan.ts`,
 * `dynamic-load-scan.ts` — sees what the text shows. A string can hold a name the text does not
 * show (`'.no\x64e'`), and so can an identifier (`\u0072equire`), and a string carried over a
 * line break splits one. No source written by hand does any of that to the names those scans look
 * for, so a source that does is not scanned at all: it goes to the analysis, which reads what the
 * text means.
 */

const HEX = 16;
const OCTAL = 8;
/** How many digits each kind of escape is written with: `\x41`, `\u0041`, `\101`. */
const HEX_DIGITS = 2;
const UNICODE_DIGITS = 4;
const OCTAL_DIGITS = 3;

/** The code point an escape that starts at `at` (after its backslash) names, where it is one. */
function escapedCodePoint(source: string, at: number): number | undefined {
  const kind = source[at];
  if (kind === 'x') return Number.parseInt(source.slice(at + 1, at + 1 + HEX_DIGITS), HEX);
  if (kind === 'u' && source[at + 1] === '{')
    return Number.parseInt(source.slice(at + 2, source.indexOf('}', at)), HEX);
  if (kind === 'u') return Number.parseInt(source.slice(at + 1, at + 1 + UNICODE_DIGITS), HEX);
  const octal = /^[0-7]{1,3}/u.exec(source.slice(at, at + OCTAL_DIGITS))?.[0];
  return octal === undefined ? undefined : Number.parseInt(octal, OCTAL);
}

/**
 * Whether `source` spells a character `characters` matches by an escape, or carries a string over
 * a line. An escaped backslash is two characters and spells nothing.
 */
export function spellsByEscape(source: string, characters: RegExp): boolean {
  for (let at = source.indexOf('\\'); at !== -1; at = source.indexOf('\\', at + 2)) {
    const next = source[at + 1];
    if (next === '\n' || next === '\r') return true;
    const code = escapedCodePoint(source, at + 1);
    if (code !== undefined && !Number.isNaN(code) && characters.test(String.fromCodePoint(code)))
      return true;
  }
  return false;
}
