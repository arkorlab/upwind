import type { Environment } from './environment.ts';

/** As much of a log as a report shows. */
const LOG_LINES = 40;
/** A value shorter than this is left in a log: `1` and `true` are in every one. */
const SHORTEST_SECRET = 6;

/* eslint-disable no-control-regex -- a program's colours begin with the escape character. */
const COLOURS = /\u{1B}\[[\d;?]*[A-Za-z]/gu;
/* eslint-enable no-control-regex */

/** The last lines of a log, without colours, the run's directory or a value of an env file. */
export function excerptOf(tail: string, copy: string, variables: Environment): string {
  let text = tail.replaceAll(COLOURS, '').replaceAll('\r', '\n').replaceAll(copy, '.');
  for (const [name, value] of Object.entries(variables)) {
    if (value.length >= SHORTEST_SECRET) {
      text = text.replaceAll(value, () => `<${name}>`);
    }
  }
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  return lines.slice(-LOG_LINES).join('\n');
}

interface Found {
  readonly path: string;
  readonly reason: string;
}

/** What was found, each reason shown as a log is: it may quote what a Function logged. */
export function excerptsOf(found: readonly Found[], copy: string, variables: Environment): Found[] {
  return found.map(({ path, reason }) => ({ path, reason: excerptOf(reason, copy, variables) }));
}
