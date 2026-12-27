import path from 'node:path';
import { parseArgs } from 'node:util';

import { readLogs, type SuiteLog, suiteLogs } from './lib/logs.ts';
import { named, writeCsv } from './lib/output.ts';
import { readRun } from './lib/run.ts';

/**
 * Every suite whose application the deploy hook recorded as not built, or not served, with the cases
 * that failed for it and the error its log gives: many suites end on one error, and a count of cases
 * has it once for each case of each.
 *
 *   node stopped.ts --run opennext=<dir> --logs opennext=<dir> ... --output <dir> [--prefix original-]
 */
const { values } = parseArgs({
  options: {
    run: { type: 'string', multiple: true },
    logs: { type: 'string', multiple: true },
    output: { type: 'string' },
    prefix: { type: 'string', default: '' },
  },
});
const { output } = values;
if (output === undefined || values.run === undefined || values.logs === undefined) {
  throw new Error('stopped: --run <name>=<dir>, --logs <name>=<dir> and --output are required');
}

const ERROR = /✘ \[ERROR\]|^\s*(?:\w*Error): |error during build/u;
/** What the harness says of the hook, whatever ended it. */
const OF_THE_HARNESS = /Custom deploy script|Failed to create next/u;
const DETAIL_LINES = 6;

/** The first error of a suite's log, and for Vite's, which begins with a heading, what is below it. */
function errorOf(log: SuiteLog | undefined): string {
  const lines = log?.output ?? [];
  const at = lines.findIndex((line) => ERROR.test(line) && !OF_THE_HARNESS.test(line));
  if (at === -1) {
    // The runner prints nothing of a suite that passed, as one does that expects no build.
    return lines.length === 0 ? '(the suite passed)' : '(none found)';
  }
  const own = lines[at]?.trim() ?? '';
  const below = /error during build|^Error:$/u.test(own)
    ? lines.slice(at + 1, at + 1 + DETAIL_LINES).map((line) => line.trim())
    : [];
  return [own, ...below].filter((line) => line !== '').join(' / ');
}

/** The same for an error met in two applications: without their paths, pages, hashes and numbers. */
function family(error: string): string {
  if (error.includes('cannot use the edge runtime')) {
    return 'a page cannot use the edge runtime';
  }
  const missing = /\[MISSING_EXPORT\] "\w+" is not exported by "(?<file>[^"]+)"/u.exec(error);
  const inPackage =
    /node_modules\/(?<name>(?:@[\w.-]+\/)?\w[\w.-]*)\/(?!.*node_modules\/)(?<file>.+)$/u.exec(
      missing?.groups?.['file'] ?? '',
    )?.groups;
  if (inPackage !== undefined) {
    return `an export missing from ${String(inPackage['name'])}, ${String(inPackage['file'])}`;
  }
  return error
    .replaceAll(/[^\s"'(]*\/next-test-\d+-\d+/gu, '<app>')
    .replaceAll(/chunks\/[^"\s]+/gu, 'chunks/<chunk>')
    .replaceAll(/\d+/gu, 'N');
}

const logDirs = new Map(named(values.logs, 'logs'));
const rows = named(values.run, 'run').flatMap(([name, dir]) => {
  const run = readRun(name, dir);
  const logDir = logDirs.get(name);
  const logs = logDir === undefined ? undefined : suiteLogs(readLogs(logDir));
  const stopped = [...run.suites.values()].flatMap((suite) => {
    const failed = suite.cases.filter(({ verdict }) => verdict === 'failed').length;
    return suite.stopped === undefined
      ? []
      : [{ suite, failed, error: errorOf(logs?.get(suite.path)) }];
  });
  const families = Map.groupBy(stopped, ({ error }) => family(error));
  const counted = [...families]
    .map(([error, of]) => ({
      error,
      suites: of.length,
      failed: of.reduce((sum, { failed }) => sum + failed, 0),
    }))
    .toSorted((a, b) => b.failed - a.failed);
  console.log(`${name}: ${String(stopped.length)} suites, ${String(counted.length)} errors`);
  for (const { error, suites, failed } of counted) {
    console.log(`  ${String(failed)} cases of ${String(suites)} suites: ${error.slice(0, 200)}`);
  }
  return stopped.map(({ suite, failed, error }) => [
    name,
    suite.path,
    suite.stopped,
    failed,
    families.get(family(error))?.length,
    error.slice(0, 500),
  ]);
});
writeCsv(
  path.join(output, `${values.prefix}stopped-suites.csv`),
  ['run', 'suite', 'step', 'failed cases', 'suites with this error', 'error'],
  rows,
);
