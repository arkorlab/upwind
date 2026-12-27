import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { named, writeCsv, writeJson } from './lib/output.ts';
import { difference } from './lib/resample.ts';
import { artifactsOf, type Case, casesOf, readRun, type Run } from './lib/run.ts';

/**
 * Puts the published runs, the corrected ones and the cause of every failure side by side, a line a
 * case, and counts them in the ways the report gives.
 *
 *   node results.ts --original upwind=<dir> --original opennext=<dir> --original vinext=<dir> \
 *     --reference <dir> [--reference <dir>]... --corrected <dir> --without-adapter <dir> \
 *     --classification ../classification --output ../results
 *
 * `--corrected` holds the artifacts of one `compare` run, every target of it. The two sets of runs are
 * columns of one table and are never added up. `--classification` holds, for each adapter,
 * `<adapter>-groups.json` (what each cause is) and `<adapter>-cases.json` (which one each failed case
 * is of). A failure with no cause there stops this: it is to be looked into, and not to be filed. So
 * does one filed as ours, which the corrected run was to have no more of.
 *
 * `--without-adapter` holds a run whose suites were told that no adapter of Next.js made the deployment
 * (`nextAdapter=0`); its reference is read, and its other targets are not. A case that runs only when
 * they are told one did is marked, and the comparable cases are counted without those as well.
 */
const { values } = parseArgs({
  options: {
    original: { type: 'string', multiple: true },
    reference: { type: 'string', multiple: true },
    corrected: { type: 'string' },
    'without-adapter': { type: 'string' },
    classification: { type: 'string' },
    output: { type: 'string' },
    unclassified: { type: 'string', default: 'stop' },
  },
});
const { corrected, classification, output } = values;
if (
  corrected === undefined ||
  values['without-adapter'] === undefined ||
  classification === undefined ||
  output === undefined ||
  values.reference === undefined
) {
  throw new Error(
    'results: --original, --reference, --corrected, --without-adapter, --classification and --output are required',
  );
}

const ADAPTERS = ['upwind', 'opennext', 'vinext'] as const;
type Adapter = (typeof ADAPTERS)[number];
/** What the harness calls each of them. */
const TARGETS: Readonly<Record<Adapter, string>> = {
  upwind: 'cloudflare',
  opennext: 'opennext',
  vinext: 'vinext',
};

interface Group {
  readonly id: string;
  readonly classification: string;
  readonly execution_phase: string;
  readonly confidence: string;
  readonly title: string;
  /** The group this one has its cause in common with, where it is listed apart for what it stopped. */
  readonly counted_with?: string;
  readonly [field: string]: unknown;
}

function json<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

const originals = new Map(
  named(values.original, 'original').map(([n, dir]) => [n, readRun(n, dir)]),
);
const correctedRuns = new Map<string, Run>(
  [...Object.values(TARGETS), 'next'].map((target) => [
    target,
    readRun(target, corrected, artifactsOf(corrected, target)),
  ]),
);
const references = [
  ...values.reference.map((dir, index) => readRun(`next ${String(index + 1)}`, dir)),
  correctedRuns.get('next') as Run,
];

const byId = (run: Run): ReadonlyMap<string, Case> =>
  new Map(casesOf(run).map((entry) => [entry.id, entry]));
const stoppedOf = (run: Run): ReadonlyMap<string, string> =>
  new Map(
    [...run.suites.values()].flatMap(({ path: suite, stopped }) =>
      stopped === undefined ? [] : [[suite, stopped] as const],
    ),
  );

const groups = new Map<string, Group>();
const causes = new Map<Adapter, ReadonlyMap<string, string>>();
for (const adapter of ADAPTERS) {
  const at = (what: string): string => path.join(classification, `${adapter}-${what}.json`);
  for (const group of json<readonly Group[]>(at('groups'))) {
    groups.set(group.id, group);
  }
  causes.set(adapter, new Map(Object.entries(json<Record<string, string>>(at('cases')))));
}

const reference = references.map((run) => byId(run));
const [first] = reference;
if (first === undefined) {
  throw new Error('results: a run of the reference is needed');
}
const ran = [...first.values()].filter(({ raw }) => raw !== 'not-run');

const withoutAdapter = readRun(
  'next, without an adapter',
  values['without-adapter'],
  artifactsOf(values['without-adapter'], 'next'),
);
const ranWithoutAdapter = new Set(
  casesOf(withoutAdapter)
    .filter(({ raw }) => raw !== 'not-run')
    .map(({ id }) => id),
);
/** Whether upstream runs the case only against a deployment that an adapter of Next.js made. */
const askedOfAnAdapterOnly = ({ id, suite }: Case): boolean =>
  withoutAdapter.suites.has(suite) && !ranWithoutAdapter.has(id);

type Standing = 'comparable' | 'beyond-nextjs' | 'unsteady';
const passes = (id: string): number =>
  reference.filter((run) => run.get(id)?.raw === 'passed').length;
function standingOf(id: string): Standing {
  const passed = passes(id);
  if (passed === reference.length) {
    return 'comparable';
  }
  return passed === 0 ? 'beyond-nextjs' : 'unsteady';
}

interface Row {
  readonly entry: Case;
  readonly standing: Standing;
  readonly ofAnAdapterOnly: boolean;
  readonly adapters: Readonly<
    Record<
      Adapter,
      {
        readonly published: string;
        readonly before: string;
        readonly after: string;
        /** The cause of a failure in either run. */
        readonly group: Group | undefined;
        readonly stoppedAfter: string | undefined;
      }
    >
  >;
}

/** What the corrected run was to have none of: failures that our own set-up caused. */
const OURS = new Set([
  'BENCHMARK_CONFIGURATION_ERROR',
  'MISSING_REQUIRED_SETUP',
  'TEST_HARNESS_BUG',
]);
const missing: string[] = [];
const before = new Map(ADAPTERS.map((a) => [a, byId(originals.get(a) as Run)]));
const after = new Map(ADAPTERS.map((a) => [a, byId(correctedRuns.get(TARGETS[a]) as Run)]));
const stopped = new Map(ADAPTERS.map((a) => [a, stoppedOf(correctedRuns.get(TARGETS[a]) as Run)]));

const rows = ran.map((entry): Row => {
  const standing = standingOf(entry.id);
  const of = (adapter: Adapter): Row['adapters'][Adapter] => {
    const original = before.get(adapter)?.get(entry.id);
    const again = after.get(adapter)?.get(entry.id);
    if (original === undefined || again === undefined) {
      throw new Error(`results: ${adapter} has no result of ${entry.suite}: ${entry.name}`);
    }
    const cause = causes.get(adapter)?.get(entry.id);
    const group = cause === undefined ? undefined : groups.get(cause);
    if (cause !== undefined && group === undefined) {
      throw new Error(`results: ${adapter} files ${entry.id} under ${cause}, which is no group`);
    }
    // Refused by Jest because the body did what upstream marks a deployment as failing to: no failure.
    if (
      again.raw === 'failed' &&
      !again.refused &&
      (group === undefined || OURS.has(group.classification))
    ) {
      const filed = group?.id ?? 'no cause';
      missing.push([adapter, standing, filed, entry.id, entry.suite, entry.name].join('\t'));
    }
    return {
      published: original.verdict,
      before: original.raw,
      after: again.raw,
      group: original.raw === 'failed' || again.raw === 'failed' ? group : undefined,
      stoppedAfter: stopped.get(adapter)?.get(entry.suite),
    };
  };
  return {
    entry,
    standing,
    ofAnAdapterOnly: askedOfAnAdapterOnly(entry),
    adapters: { upwind: of('upwind'), opennext: of('opennext'), vinext: of('vinext') },
  };
});
if (missing.length > 0) {
  console.error(
    `${String(missing.length)} failures of the corrected runs have no cause, or one that was corrected:`,
  );
  console.error(missing.join('\n'));
  if (values.unclassified === 'stop') {
    process.exit(1);
  }
}

/** A failure's place in the table where every case has exactly one. */
const PLACES: Readonly<Record<string, string>> = {
  BENCHMARK_CONFIGURATION_ERROR: 'configurationError',
  MISSING_REQUIRED_SETUP: 'configurationError',
  TEST_HARNESS_BUG: 'harnessError',
  NEXTJS_IMPLEMENTATION_SPECIFIC: 'nextjsImplementationSpecific',
  VERCEL_INFRASTRUCTURE_SPECIFIC: 'vercelInfrastructure',
  UPSTREAM_TEST_BUG: 'upstreamTestBug',
  LOCAL_PREVIEW_LIMITATION: 'localPreviewLimitation',
  ENVIRONMENT_OR_RESOURCE_FAILURE: 'environment',
  FLAKY_OR_NONDETERMINISTIC: 'flaky',
  DOCUMENTED_UNSUPPORTED_FEATURE: 'documentedUnsupported',
  CONFIRMED_BEHAVIORAL_INCOMPATIBILITY: 'confirmedIncompatibility',
  CONFIRMED_ADAPTER_BUG: 'confirmedIncompatibility',
  UNRESOLVED: 'unresolved',
};

function tally(names: Iterable<string>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const name of names) {
    counts[name] = (counts[name] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).toSorted(([, a], [, b]) => b - a));
}

const comparable = rows.filter(({ standing }) => standing === 'comparable');
/** Failed for a reason that is not the adapter's. */
const NOT_THE_ADAPTERS = new Set([
  'nextjsImplementationSpecific',
  'vercelInfrastructure',
  'upstreamTestBug',
  'localPreviewLimitation',
  'environment',
  'flaky',
]);
const place = (row: Row, adapter: Adapter): string => {
  const { group } = row.adapters[adapter];
  return group === undefined ? 'unclassified' : (PLACES[group.classification] ?? 'unclassified');
};

/** The comparable cases that upstream asks of any deployment, whatever made it. */
const ofAny = comparable.filter(({ ofAnAdapterOnly }) => !ofAnAdapterOnly);

function count(of: readonly Row[], adapter: Adapter): { passed: number; failed: number } {
  const passed = of.filter((row) => row.adapters[adapter].after === 'passed').length;
  return { passed, failed: of.length - passed };
}

function suitesOf(of: readonly Row[], adapter: Adapter): Record<string, number> {
  const bySuite = Map.groupBy(of, ({ entry }) => entry.suite);
  return tally(
    [...bySuite.values()].map((suite) => {
      const { passed, failed } = count(suite, adapter);
      if (failed === 0) {
        return 'everyCasePassed';
      }
      return passed === 0 ? 'everyCaseFailed' : 'someCasesFailed';
    }),
  );
}

function summaryOf(adapter: Adapter): unknown {
  const failures = comparable.filter((row) => row.adapters[adapter].after !== 'passed');
  const own = failures.filter((row) => !NOT_THE_ADAPTERS.has(place(row, adapter)));
  const phase = (row: Row): string => {
    const { stoppedAfter, group } = row.adapters[adapter];
    // The hook of Upwind's own lane keeps no record of an application that was never served, as those
    // of the others do, so what its cause says stands in: without it such a case read as an assertion.
    const at =
      stoppedAfter ??
      (adapter === 'upwind' && group?.execution_phase === 'startup' ? 'deploy' : undefined);
    if (at === 'build') {
      return 'blockedByBuild';
    }
    return at === undefined ? 'failedAssertion' : 'blockedByStartup';
  };
  const changed = rows.filter((row) => {
    const { before: was, after: is } = row.adapters[adapter];
    return was !== is;
  });
  return {
    run: correctedRuns.get(TARGETS[adapter])?.identity,
    A_rawUpstream: { cases: rows.length, ...count(rows, adapter) },
    B_comparable: { cases: comparable.length, ...count(comparable, adapter) },
    B_withoutWhatIsAskedOfAnAdapterOnly: { cases: ofAny.length, ...count(ofAny, adapter) },
    C_failuresOfBThatAreItsOwn: {
      unsupportedAsDocumented: own.filter((row) => place(row, adapter) === 'documentedUnsupported')
        .length,
      other: own.filter((row) => place(row, adapter) !== 'documentedUnsupported').length,
    },
    suitesOfB: suitesOf(comparable, adapter),
    everyCaseOnce: {
      notApplicable: rows.length - comparable.length,
      passed: comparable.length - failures.length,
      ...tally(failures.map((row) => place(row, adapter))),
    },
    failuresOfBByPhase: tally(failures.map((row) => phase(row))),
    failuresOfBByClassification: tally(
      failures.map((row) => row.adapters[adapter].group?.classification ?? 'none'),
    ),
    failuresOfBByGroup: tally(failures.map((row) => row.adapters[adapter].group?.id ?? 'none')),
    // Groups that differ in what they stopped, and not in why, count once (`counted_with`).
    causesOfB: new Set(
      failures.map(
        ({ adapters }) => adapters[adapter].group?.counted_with ?? adapters[adapter].group?.id,
      ),
    ).size,
    fromTheOriginalRun: {
      failedThenPassed: tally(
        changed
          .filter((row) => row.adapters[adapter].after === 'passed')
          .map((row) => row.adapters[adapter].group?.id ?? 'none'),
      ),
      passedThenFailed: tally(
        changed
          .filter((row) => row.adapters[adapter].after !== 'passed')
          .map((row) => row.adapters[adapter].group?.id ?? 'none'),
      ),
    },
  };
}

/** By how much the second fails more than the first, and how much of it hangs on the choice of files. */
function between(first: Adapter, second: Adapter): unknown {
  const failed = (of: readonly Row[], adapter: Adapter): number => count(of, adapter).failed;
  return difference(
    [...Map.groupBy(comparable, ({ entry }) => entry.suite).values()].map((suite) => ({
      failedByFirst: failed(suite, first),
      failedBySecond: failed(suite, second),
    })),
  );
}

writeJson(path.join(output, 'corrected-summary.json'), {
  references: references.map(({ identity }) => identity),
  withoutAdapter: withoutAdapter.identity,
  cases: {
    ran: rows.length,
    ...tally(rows.map(({ standing }) => standing)),
    comparableAndAskedOfAnAdapterOnly: comparable.length - ofAny.length,
  },
  adapters: Object.fromEntries(ADAPTERS.map((adapter) => [adapter, summaryOf(adapter)])),
  failuresOfBMoreThan: {
    'opennext than upwind': between('upwind', 'opennext'),
    'vinext than upwind': between('upwind', 'vinext'),
    'vinext than opennext': between('opennext', 'vinext'),
  },
});

const each = <T>(of: (adapter: Adapter) => readonly T[]): T[] => ADAPTERS.flatMap((a) => of(a));
writeCsv(
  path.join(output, 'case-matrix.csv'),
  [
    'id',
    'suite',
    'case',
    'nth',
    'standing',
    'passed by next start',
    'asked of an adapter only',
    ...each((a) => [
      `${a} published`,
      `${a} jest then`,
      `${a} jest now`,
      `${a} cause`,
      `${a} classification`,
    ]),
  ],
  rows.map(({ entry, standing, ofAnAdapterOnly, adapters }) => [
    entry.id,
    entry.suite,
    entry.name,
    entry.nth,
    standing,
    `${String(passes(entry.id))} of ${String(reference.length)}`,
    ofAnAdapterOnly ? 'yes' : 'no',
    ...each((a) => [
      adapters[a].published,
      adapters[a].before,
      adapters[a].after,
      adapters[a].group?.id,
      adapters[a].group?.classification,
    ]),
  ]),
);

const reasons = json<Record<string, string>>(path.join(classification, 'not-applicable.json'));
writeCsv(
  path.join(output, 'excluded-cases.csv'),
  ['id', 'suite', 'case', 'nth', 'standing', 'why', ...each((a) => [`${a} then`, `${a} now`])],
  rows
    .filter(({ standing }) => standing !== 'comparable')
    .map(({ entry, standing, adapters }) => [
      entry.id,
      entry.suite,
      entry.name,
      entry.nth,
      standing,
      reasons[entry.id] ??
        'next start does not pass it in every run; the cause was not looked into',
      ...each((a) => [adapters[a].before, adapters[a].after]),
    ]),
);

writeCsv(
  path.join(output, 'unresolved-cases.csv'),
  ['adapter', 'id', 'suite', 'case', 'nth', 'cause', 'title', 'confidence', 'then', 'now'],
  each((a) =>
    rows
      .filter(({ adapters }) => adapters[a].group?.classification === 'UNRESOLVED')
      .map(({ entry, adapters }) => [
        a,
        entry.id,
        entry.suite,
        entry.name,
        entry.nth,
        adapters[a].group?.id,
        adapters[a].group?.title,
        adapters[a].group?.confidence,
        adapters[a].before,
        adapters[a].after,
      ]),
  ),
);

writeJson(
  path.join(output, 'root-causes.json'),
  each((adapter) => {
    const filed = Map.groupBy([...(causes.get(adapter) ?? [])], ([, group]) => group);
    return json<readonly Group[]>(path.join(classification, `${adapter}-groups.json`)).map(
      (group) => {
        const ids = new Set((filed.get(group.id) ?? []).map(([id]) => id));
        const own = rows.filter(({ entry }) => ids.has(entry.id));
        const failing = (when: 'after' | 'before'): string[] =>
          own.filter(({ adapters }) => adapters[adapter][when] === 'failed').map((r) => r.entry.id);
        const [suite] = Object.keys(tally(own.map(({ entry }) => entry.suite)));
        return {
          ...group,
          adapter,
          reproduction:
            group['reproduction'] ??
            `gh workflow run deploy-tests.yaml -f target=${TARGETS[adapter]} -f tests='${String(suite)}'`,
          affected_suites: tally(own.map(({ entry }) => entry.suite)),
          failed_in_the_original_run: failing('before').length,
          failed_in_the_corrected_run: failing('after').length,
          failed_in_the_corrected_run_and_comparable: own.filter(
            ({ standing, adapters }) =>
              standing === 'comparable' && adapters[adapter].after === 'failed',
          ).length,
          affected_cases: own.map(({ entry }) => entry.id),
        };
      },
    );
  }),
);
