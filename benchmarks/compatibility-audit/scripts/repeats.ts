import path from 'node:path';
import { parseArgs } from 'node:util';

import { writeCsv } from './lib/output.ts';
import { artifactsOf, type Case, casesOf, readRun } from './lib/run.ts';

/**
 * Puts repeats of the same suites side by side, and writes every case whose result was not the same
 * for some target in all of them, or that is asked for by its ID.
 *
 *   node repeats.ts --run <dir of a compare run> --run <dir> ... [--case <id>]... --output ../results
 *
 * Every repeat is given, and none is left out for how it ended: a case that passes in one of them has
 * not passed for it.
 */
const { values } = parseArgs({
  options: {
    run: { type: 'string', multiple: true },
    case: { type: 'string', multiple: true, default: [] },
    output: { type: 'string' },
  },
});
const { output, run: dirs } = values;
if (output === undefined || dirs === undefined || dirs.length < 2) {
  throw new Error('repeats: --run <dir>, at least twice, and --output are required');
}

const TARGETS = {
  'next start': 'next',
  upwind: 'cloudflare',
  opennext: 'opennext',
  vinext: 'vinext',
};
const names = Object.keys(TARGETS) as (keyof typeof TARGETS)[];

const results = new Map(
  names.map((name) => [
    name,
    dirs.map((dir) => {
      const run = readRun(name, dir, artifactsOf(dir, TARGETS[name]));
      return { id: run.identity.run.id, cases: new Map(casesOf(run).map((c) => [c.id, c])) };
    }),
  ]),
);

const cases = new Map<string, Case>();
for (const runs of results.values()) {
  for (const { cases: of } of runs) {
    for (const entry of of.values()) {
      if (entry.raw !== 'not-run') {
        cases.set(entry.id, entry);
      }
    }
  }
}

const asked = new Set(values.case);
const resultsOf = (name: (typeof names)[number], id: string): string[] =>
  (results.get(name) ?? []).map(({ cases: of }) => of.get(id)?.raw ?? 'missing');
const moved = [...cases.values()].filter(
  ({ id }) => asked.has(id) || names.some((name) => new Set(resultsOf(name, id)).size > 1),
);
for (const id of asked) {
  if (!cases.has(id)) {
    throw new Error(`repeats: no repeat ran ${id}`);
  }
}

const ids = (results.get('next start') ?? []).map(({ id }) => String(id));
writeCsv(
  path.join(output, 'repeats.csv'),
  ['id', 'suite', 'case', 'target', `passed of ${String(dirs.length)}`, ...ids],
  moved
    .toSorted((a, b) => a.suite.localeCompare(b.suite) || a.name.localeCompare(b.name))
    .flatMap(({ id, suite, name }) =>
      names.map((target) => {
        const each = resultsOf(target, id);
        return [id, suite, name, target, each.filter((raw) => raw === 'passed').length, ...each];
      }),
    ),
);
console.log(
  `${String(cases.size)} cases ran in ${String(dirs.length)} repeats; ${String(moved.length)} written`,
);
