/**
 * Sets two runs of the benchmark side by side.
 *
 *   node src/compare.ts <results-directory> <results-directory>
 *
 * For every fixture, scenario and target that both runs counted, the median total build time and
 * the median peak memory of each, and how far the second is from the first. It is the quickest
 * answer to "would I get the same numbers again?": a difference between two targets that is
 * smaller than the difference between two runs of one target is not a difference.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { Summary, TimingSummary } from './report.ts';

const MS_PER_S = 1000;
const MIB = 1024 * 1024;
const PERCENT = 100;

async function load(directory: string): Promise<Summary> {
  return JSON.parse(await readFile(path.join(directory, 'summary.json'), 'utf8')) as Summary;
}

function change(first: number, second: number): string {
  const percent = ((second - first) / first) * PERCENT;
  return `${percent >= 0 ? '+' : '−'}${Math.abs(percent).toFixed(1)}%`;
}

function keyOf(entry: TimingSummary): string {
  return `${entry.fixture}/${entry.scenario}/${entry.target}`;
}

const [first, second] = process.argv.slice(2);
if (first === undefined || second === undefined) {
  process.stderr.write('usage: node src/compare.ts <results-directory> <results-directory>\n');
  process.exit(2);
}
const [a, b] = await Promise.all([load(first), load(second)]);
// A route profile retains the core fixture name in the raw results. Keep it distinct here.
function profile(summary: Summary): string | undefined {
  for (const row of summary.features) {
    const kind = Object.keys(row.features).find((name) => name.startsWith('routes-'));
    if (kind !== undefined) return kind;
  }
  return undefined;
}
if (profile(a) !== profile(b)) {
  throw new Error('The runs used different route profiles. Compare the same workloads.');
}
const later = new Map(b.timings.map((entry) => [keyOf(entry), entry]));
const lines = [
  `| Fixture | Scenario | Target | Total, ${path.basename(first)} | Total, ${path.basename(second)} | Change | Peak RSS, first | Peak RSS, second | Change |`,
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
];
for (const entry of a.timings) {
  const other = later.get(keyOf(entry));
  if (
    other === undefined ||
    entry.totalMs === null ||
    other.totalMs === null ||
    entry.peakTreeRssBytes === null ||
    other.peakTreeRssBytes === null
  ) {
    continue;
  }
  lines.push(
    `| ${profile(a) ?? entry.fixture} | ${entry.scenario} | ${entry.target} | ${(entry.totalMs.median / MS_PER_S).toFixed(2)} s | ${(other.totalMs.median / MS_PER_S).toFixed(2)} s | ${change(entry.totalMs.median, other.totalMs.median)} | ${Math.round(entry.peakTreeRssBytes.median / MIB)} MiB | ${Math.round(other.peakTreeRssBytes.median / MIB)} MiB | ${change(entry.peakTreeRssBytes.median, other.peakTreeRssBytes.median)} |`,
  );
}
process.stdout.write(`${lines.join('\n')}\n`);
