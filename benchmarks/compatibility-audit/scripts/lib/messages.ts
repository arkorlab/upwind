import type { SuiteLog } from './logs.ts';

/**
 * What each failed case of a suite failed with, from what Jest printed. The kept results name the
 * failure and leave its message out, and the runner's own JSON is cut short in the log where a line
 * passes its limit, so the report Jest prints under each case's name is what there is to read.
 */

/** `● describe › nested › case`, which opens a case's report; two spaces in, unlike a console line's. */
const REPORT = /^ {2}● (?<titles>.+)$/u;
/** What Jest prints after the last report. */
const END = /^Test Suites: /u;

/** The report of every failed case by its full name; a name that repeats has each of its reports. */
export function reportsOf(log: SuiteLog): Map<string, string[]> {
  const reports = new Map<string, string[]>();
  let lines: string[] | undefined;
  let name = '';
  const close = (): void => {
    if (lines !== undefined) {
      reports.set(name, [...(reports.get(name) ?? []), lines.join('\n').trim()]);
    }
    lines = undefined;
  };
  for (const line of log.output) {
    const titles = REPORT.exec(line)?.groups?.['titles'];
    if (titles !== undefined && !titles.startsWith('Console')) {
      close();
      // Jest joins the titles with an arrow here and with a space in a case's full name.
      name = titles.replaceAll(' › ', ' ');
      lines = [];
    } else if (END.test(line)) {
      close();
    } else {
      lines?.push(line);
    }
  }
  close();
  return reports;
}
