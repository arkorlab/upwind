import { spellsByEscape, withoutIdleEscapes } from './escaped-text.ts';

/**
 * Whether a chunk's text shows that it could start no Node Worker: `true` only where
 * `mayUseNodeWorker` (`native-worker.ts`) would say it could not of the chunk parsed, and `false`
 * wherever the text does not show that, which leaves the chunk to be parsed and asked.
 *
 * Every Worker that analysis follows starts at a string naming `worker_threads`, and the one such
 * string it lets pass is the argument of the declaration Turbopack's runtime opens with,
 * `var { workerData } = require("worker_threads")`, which takes the data sent to this thread and
 * no constructor. That line is in every Function built from Turbopack's output, so a chunk that
 * otherwise starts no Worker was parsed whole, megabytes of Next.js's runtime, to find it.
 *
 * A string that names the module is written with the name in it, unless an escape or a line break
 * spells part of it, and a chunk with such an escape is not answered here. So every string that
 * names the module is one of the places the text says `worker_threads`, and each of those is
 * required to stand in that declaration: on one line, so that it starts inside no comment, and
 * with no quote in it but the name's own, so that it starts inside no string.
 */

const MODULE_NAME = 'worker_threads';
const IDENTIFIER = String.raw`[A-Za-z_$][\w$]*`;
/**
 * The declaration as a chunk spells it: `workerData`, under its own name or another, taken off a
 * `require` of the module and nothing more of that call.
 */
// eslint-disable-next-line security/detect-non-literal-regexp -- built from the literals above.
const DATA_ONLY = new RegExp(
  String.raw`(?<![\w$.])(?:var|let|const)[ \t]*\{[ \t]*workerData(?:[ \t]*:[ \t]*${IDENTIFIER})?[ \t]*\}[ \t]*=[ \t]*require\((?<quote>["'\u0060])(?:node:)?${MODULE_NAME}\k<quote>\)[ \t]*[;,}]`,
  'gu',
);
/** The characters the module's names are written with, any of which an escape could stand for. */
const MODULE_NAME_CHARACTERS = /[a-z_:]/u;

function occurrencesOf(code: string, text: string): number {
  let count = 0;
  for (let at = code.indexOf(text); at !== -1; at = code.indexOf(text, at + 1)) count += 1;
  return count;
}

export function textShowsNoNodeWorker(code: string): boolean {
  if (spellsByEscape(code, MODULE_NAME_CHARACTERS)) return false;
  // Each declaration says the name once, in its string: a binding of that name beside it would be
  // a second mention, and is left to the parse with every other.
  const mentions = occurrencesOf(withoutIdleEscapes(code), MODULE_NAME);
  return [...code.matchAll(DATA_ONLY)].length === mentions;
}
