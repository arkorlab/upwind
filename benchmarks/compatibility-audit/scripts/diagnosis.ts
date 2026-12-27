import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { named, writeCsv } from './lib/output.ts';
import { artifactsOf, casesOf, readRun } from './lib/run.ts';

/**
 * Follows the cases of one cause into the runs that take the cause away: a line a case, a column a
 * run. No count of the comparison reads what it writes.
 *
 *   node diagnosis.ts --cause ON-EDGE-BUILD-COLLATERAL --causes ../results/root-causes.json \
 *     --run "opennext, as compared=<dir>:opennext" --run "opennext, Node.js routes=<dir>:opennext" \
 *     --output ../results/diagnostics/opennext-edge-routes.csv
 */
const { values } = parseArgs({
  options: {
    cause: { type: 'string' },
    causes: { type: 'string' },
    run: { type: 'string', multiple: true },
    output: { type: 'string' },
  },
});
const { cause, causes, output } = values;
if (cause === undefined || causes === undefined || output === undefined) {
  throw new Error('diagnosis: --cause, --causes, --run and --output are required');
}

const found = (
  JSON.parse(readFileSync(causes, 'utf8')) as { id: string; affected_cases: string[] }[]
).find(({ id }) => id === cause);
if (found === undefined) {
  throw new Error(`diagnosis: ${causes} has no cause ${cause}`);
}

const runs = named(values.run, 'run').map(([name, where]) => {
  const at = where.lastIndexOf(':');
  if (at < 1) {
    throw new Error(`--run takes <name>=<directory>:<target>, not ${where}`);
  }
  const dir = where.slice(0, at);
  const run = readRun(name, dir, artifactsOf(dir, where.slice(at + 1)));
  const errors = run.problems.filter(({ severity }) => severity === 'error');
  if (errors.length > 0) {
    throw new Error(`diagnosis: ${name}: ${JSON.stringify(errors[0])}`);
  }
  return { name, cases: new Map(casesOf(run).map((entry) => [entry.id, entry])) };
});
const [first] = runs;
if (first === undefined) {
  throw new Error('diagnosis: --run is required');
}

const rows = found.affected_cases
  .map((id) => {
    const entry = first.cases.get(id);
    if (entry === undefined) {
      throw new Error(`diagnosis: ${first.name} has no case ${id}`);
    }
    const results = runs.map(({ cases }) => cases.get(id)?.raw ?? 'not asked');
    return { id, suite: entry.suite, name: entry.name, results };
  })
  .toSorted((a, b) => a.suite.localeCompare(b.suite) || a.name.localeCompare(b.name));
writeCsv(
  output,
  ['id', 'suite', 'case', ...runs.map(({ name }) => name)],
  rows.map(({ id, suite, name, results }) => [id, suite, name, ...results]),
);
for (const [index, { name }] of runs.entries()) {
  const passed = rows.filter(({ results }) => results[index] === 'passed').length;
  console.log(`${path.basename(output)}: ${name}: ${String(passed)} of ${String(rows.length)}`);
}
