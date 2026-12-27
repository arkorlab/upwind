import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** How the audit's scripts write what they find: JSON to read and diff, and CSV for a spreadsheet. */

export function writeJson(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, undefined, 2)}\n`);
}

function cell(value: number | string | undefined): string {
  const text = value === undefined ? '' : String(value);
  return /[",\n\r]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function writeCsv(
  file: string,
  header: readonly string[],
  rows: Iterable<readonly (number | string | undefined)[]>,
): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const lines = [header, ...rows].map((row) => row.map((value) => cell(value)).join(','));
  writeFileSync(file, `${lines.join('\n')}\n`);
}

/**
 * The runs a command was given, as `--run upwind=<dir>`: the name a column gets, and the directory
 * its artifacts, or its logs, are in.
 */
export function named(values: readonly string[] | undefined, flag: string): [string, string][] {
  return (values ?? []).map((value) => {
    const at = value.indexOf('=');
    if (at < 1 || at === value.length - 1) {
      throw new Error(`--${flag} takes <name>=<directory>, not ${value}`);
    }
    return [value.slice(0, at), value.slice(at + 1)];
  });
}
