import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { named, writeCsv, writeJson } from './lib/output.ts';
import { type Case, caseId, casesOf, readRun } from './lib/run.ts';

/**
 * Which cases of the runs would have passed with no adapter at all, from the control runs of
 * `control/`: one whose deploy hook refuses every application, and one whose deployments answer every
 * request 404 with an empty body. A pass there is in every adapter's count and tells none from another.
 *
 *   node control.ts --run upwind=<dir> --run opennext=<dir> ... --refuse <dir> --empty <dir> \
 *     --output <dir> [--prefix original-]
 *
 * A control's directory holds `records.jsonl`, of the probe, and Jest's own result a suite in
 * `results/<suite>.results.json`.
 */
const { values } = parseArgs({
  options: {
    run: { type: 'string', multiple: true },
    refuse: { type: 'string' },
    empty: { type: 'string' },
    output: { type: 'string' },
    prefix: { type: 'string', default: '' },
  },
});
const { output, refuse, empty } = values;
if (
  output === undefined ||
  values.run === undefined ||
  refuse === undefined ||
  empty === undefined
) {
  throw new Error('control: --run <name>=<dir>, --refuse, --empty and --output are required');
}

interface Outcome {
  readonly status: string;
  readonly assertions?: number;
  readonly requests?: number;
  readonly gate?: string;
}

interface JestResult {
  readonly testResults: readonly {
    readonly assertionResults: readonly { readonly fullName: string; readonly status: string }[];
  }[];
}

interface ProbeRecord {
  readonly testPath: string;
  readonly name: string;
  readonly assertions: number;
  readonly requests: number;
  readonly gate?: string;
}

/** The probe's records of a control, by suite and name, in the order Jest ran the cases. */
function probed(dir: string): Map<string, ProbeRecord[]> {
  const records = new Map<string, ProbeRecord[]>();
  for (const line of readFileSync(path.join(dir, 'records.jsonl'), 'utf8').split('\n')) {
    if (line === '') {
      continue;
    }
    const record = JSON.parse(line) as ProbeRecord;
    const suite = record.testPath.slice(record.testPath.lastIndexOf('/test/e2e/') + 1);
    const key = `${suite}\0${record.name}`;
    const held = records.get(key);
    if (held === undefined) {
      records.set(key, [record]);
    } else {
      held.push(record);
    }
  }
  return records;
}

function suitesBelow(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.results.json'))
    .map((file) => file.slice(0, -'.results.json'.length));
}

function outcomes(dir: string): Map<string, Outcome> {
  const records = probed(dir);
  const results = path.join(dir, 'results');
  const found = new Map<string, Outcome>();
  for (const suite of existsSync(results) ? suitesBelow(results) : []) {
    const file = path.join(results, `${suite}.results.json`);
    const { testResults } = JSON.parse(readFileSync(file, 'utf8')) as JestResult;
    const cases = testResults.flatMap((result) => result.assertionResults);
    const all = new Map<string, number>();
    const ran = new Map<string, number>();
    for (const { fullName, status } of cases) {
      const nth = (all.get(fullName) ?? 0) + 1;
      all.set(fullName, nth);
      if (status !== 'passed' && status !== 'failed') {
        continue;
      }
      // The probe has the cases that ran alone, so a repeated name is looked up by its place in those.
      const at = ran.get(fullName) ?? 0;
      ran.set(fullName, at + 1);
      const record = records.get(`${suite}\0${fullName}`)?.[at];
      found.set(caseId(suite, fullName, nth), {
        status,
        ...(record !== undefined && {
          assertions: record.assertions,
          requests: record.requests,
          ...(record.gate !== undefined && { gate: record.gate }),
        }),
      });
    }
  }
  return found;
}

/** What a pass with no adapter comes of, the first that holds. */
function classOf(refused: Outcome | undefined, answered: Outcome | undefined): string {
  if (answered === undefined && refused === undefined) {
    return 'no control';
  }
  const passed = [answered, refused].find((outcome) => outcome?.status === 'passed');
  if (passed === undefined) {
    return 'needs an adapter';
  }
  if (passed.gate === 'not run') {
    return 'passed by its gate, not run';
  }
  if (passed.gate !== undefined) {
    return 'expected to fail';
  }
  if (answered?.status !== 'passed') {
    return 'holds when no application is built';
  }
  if (answered.assertions === 0) {
    return answered.requests === 0 ? 'does nothing' : 'asks the application and asserts nothing';
  }
  return answered.requests === 0 ? 'asks the application nothing' : 'holds for an empty 404';
}

const runs = named(values.run, 'run').map(([name, dir]) => readRun(name, dir));
const refused = outcomes(refuse);
const answered = outcomes(empty);

const cases = new Map<string, Case>();
const verdicts = new Map<string, Map<string, string>>();
for (const run of runs) {
  for (const entry of casesOf(run)) {
    if (entry.raw !== 'not-run') {
      cases.set(entry.id, entry);
      const held = verdicts.get(entry.id) ?? new Map<string, string>();
      held.set(run.name, entry.verdict);
      verdicts.set(entry.id, held);
    }
  }
}

const rows = [...cases.values()].map((entry) => {
  const without = refused.get(entry.id);
  const nothing = answered.get(entry.id);
  return {
    entry,
    without,
    nothing,
    kind: classOf(without, nothing),
    verdicts: runs.map(({ name }) => verdicts.get(entry.id)?.get(name) ?? ''),
  };
});

const kinds = [...new Set(rows.map(({ kind }) => kind))].toSorted();
/** Of some cases, how many each run's verdicts have as `held`, by the name of the run. */
function perRun(of: readonly (typeof rows)[number][], held: string): Record<string, number> {
  return Object.fromEntries(
    runs.map(({ name }, at) => [name, of.filter(({ verdicts: v }) => v[at] === held).length]),
  );
}
const summary = {
  ran: rows.length,
  controls: {
    refuse: {
      cases: refused.size,
      passed: rows.filter((r) => r.without?.status === 'passed').length,
    },
    empty: {
      cases: answered.size,
      passed: rows.filter((r) => r.nothing?.status === 'passed').length,
    },
  },
  kinds: Object.fromEntries(
    kinds.map((kind) => {
      const of = rows.filter((row) => row.kind === kind);
      return [
        kind,
        {
          cases: of.length,
          suites: new Set(of.map(({ entry }) => entry.suite)).size,
          // A `gate` is Jest's refusal of a case that was to fail and whose body completed: it held.
          passed: perRun(of, 'passed'),
          gate: perRun(of, 'gate'),
          failed: perRun(of, 'failed'),
        },
      ];
    }),
  ),
};
writeJson(path.join(output, `${values.prefix}control.json`), summary);
writeCsv(
  path.join(output, `${values.prefix}control-cases.csv`),
  [
    'id',
    'suite',
    'case',
    'nth',
    'kind',
    'refuse',
    'empty',
    'assertions',
    'requests',
    ...runs.map(({ name }) => name),
  ],
  rows
    .filter(({ kind }) => kind !== 'needs an adapter')
    .map(({ entry, kind, without, nothing, verdicts: held }) => [
      entry.id,
      entry.suite,
      entry.name,
      String(entry.nth),
      kind,
      without?.status ?? '',
      nothing?.status ?? '',
      String(nothing?.assertions ?? ''),
      String(nothing?.requests ?? ''),
      ...held,
    ]),
);
console.log(JSON.stringify(summary, undefined, 1));
