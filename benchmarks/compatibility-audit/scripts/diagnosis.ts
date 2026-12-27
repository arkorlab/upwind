import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { named, writeCsv } from './lib/output.ts';
import { artifactsOf, casesOf, readRun } from './lib/run.ts';

/**
 * Follows the cases of a cause, or of several, into the runs that take the cause away: a line a case, a
 * column a run. A case that one of the runs did not ask is left out, and counted in what is printed. No
 * count of the comparison reads what is written.
 *
 *   node diagnosis.ts --cause ON-EDGE-BUILD-COLLATERAL --cause ON-EDGE-BUILD --causes ../results/root-causes.json \
 *     --run "opennext, as compared=<dir>:opennext" --run "opennext, Node.js routes=<dir>:opennext" \
 *     --output ../results/diagnostics/opennext-edge-routes.csv
 */
const { values } = parseArgs({
  options: {
    cause: { type: 'string', multiple: true },
    causes: { type: 'string' },
    run: { type: 'string', multiple: true },
    output: { type: 'string' },
  },
});
const { cause, causes, output } = values;
if (cause === undefined || causes === undefined || output === undefined) {
  throw new Error('diagnosis: --cause, --causes, --run and --output are required');
}

const known = new Map(
  (JSON.parse(readFileSync(causes, 'utf8')) as { id: string; affected_cases: string[] }[]).map(
    ({ id, affected_cases }) => [id, affected_cases],
  ),
);
const affected = cause.flatMap((id) => {
  const cases = known.get(id);
  if (cases === undefined) {
    throw new Error(`diagnosis: ${causes} has no cause ${id}`);
  }
  return cases.map((of) => ({ id: of, cause: id }));
});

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

const asked = affected.filter(({ id }) => runs.every(({ cases }) => cases.has(id)));
const rows = asked
  .map(({ id, cause: of }) => {
    const { suite = '', name = '' } = first.cases.get(id) ?? {};
    return {
      id,
      cause: of,
      suite,
      name,
      results: runs.map(({ cases }) => cases.get(id)?.raw ?? ''),
    };
  })
  .toSorted((a, b) => a.suite.localeCompare(b.suite) || a.name.localeCompare(b.name));
writeCsv(
  output,
  ['id', 'cause', 'suite', 'case', ...runs.map(({ name }) => name)],
  rows.map(({ id, cause: of, suite, name, results }) => [id, of, suite, name, ...results]),
);
console.log(
  `${path.basename(output)}: ${String(rows.length)} of ${String(affected.length)} cases were asked in every run`,
);
for (const of of cause) {
  const own = rows.filter((row) => row.cause === of);
  for (const [index, { name }] of runs.entries()) {
    const passed = own.filter(({ results }) => results[index] === 'passed').length;
    console.log(`  ${of}: ${name}: ${String(passed)} of ${String(own.length)}`);
  }
}
