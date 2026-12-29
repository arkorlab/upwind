import { blockedByApi, type KeptSuite } from '../results.ts';
import { type AdapterName, ADAPTERS } from './adapter.ts';
import type { RelayReport } from './relay.ts';

/**
 * What a run on a Cloudflare account came to, for its summary: how each adapter did on the same
 * suites, and whether the run itself worked.
 *
 * It is an inventory and no gate. A suite that fails, or an application an adapter does not build,
 * is a result. What fails the run is what makes its results say less than they seem to: a suite
 * that left none, a case blocked by an API wait, a refused operation or something left on the account.
 */

/** Where an application stopped that was never served. */
export type Stopped = 'build' | 'deploy';

/** What `keep.ts` writes of a shard, beside its results. */
export interface AccountShard {
  readonly adapter: AdapterName;
  /** How many applications the shard's suites had. */
  readonly deployments: number;
  readonly stopped: Readonly<Record<string, Stopped>>;
  /** Across how many Functions the application of a suite was split, where one was. */
  readonly split: Readonly<Record<string, number>>;
  /** Nothing where the relay left no report: it was cut off, and what it did is unknown. */
  readonly relay: RelayReport | undefined;
}

/** A shard as it was read back from what was kept of it. */
export interface ShardResults extends AccountShard {
  readonly shard: number;
  readonly listed: readonly string[];
  readonly suites: readonly KeptSuite[];
}

export interface Expected {
  readonly adapter: string;
  readonly shard: number;
}

export type Outcome =
  | 'passed'
  | 'failed'
  | 'skipped'
  | 'not built'
  | 'not deployed'
  | 'no result'
  | 'API blocked';

const LABELS: Readonly<Record<AdapterName, string>> = {
  upwind: 'upwind',
  opennext: 'OpenNext',
  vinext: 'vinext',
};
const OUTCOMES = [
  'passed',
  'failed',
  'not built',
  'not deployed',
  'skipped',
  'no result',
  'API blocked',
] as const satisfies readonly Outcome[];
/** More rows than this say less, and a job's summary holds a mebibyte. */
const MAX_ROWS = 1500;

export function outcomeOf(suite: KeptSuite | undefined, stopped: Stopped | undefined): Outcome {
  if (suite !== undefined && (suite.interrupted || suite.runtimeError)) {
    return 'failed';
  }
  if (
    suite !== undefined &&
    suite.cases.some((entry) => blockedByApi(entry)) &&
    suite.cases.every((entry) => entry.status !== 'failed' || blockedByApi(entry))
  ) {
    return 'API blocked';
  }
  if (stopped !== undefined) {
    return stopped === 'build' ? 'not built' : 'not deployed';
  }
  if (suite === undefined) {
    return 'no result';
  }
  if (suite.status !== 'passed' || suite.cases.some(({ status }) => status === 'failed')) {
    return 'failed';
  }
  return suite.cases.some(({ status }) => status === 'passed') ? 'passed' : 'skipped';
}

/** Every suite of an adapter's shards, and how it did. */
function outcomesOf(shards: readonly ShardResults[]): Map<string, Outcome> {
  const outcomes = new Map<string, Outcome>();
  for (const { listed, suites, stopped } of shards) {
    const byPath = new Map(suites.map((suite) => [suite.path, suite]));
    for (const path of listed) {
      outcomes.set(path, outcomeOf(byPath.get(path), stopped[path]));
    }
  }
  return outcomes;
}

function row(cells: readonly (number | string)[]): string {
  return `| ${cells.join(' | ')} |`;
}

function table(head: readonly string[], rows: readonly (readonly (number | string)[])[]): string[] {
  return [row(head), row(head.map(() => '---')), ...rows.map((cells) => row(cells))];
}

/** What went wrong with the run itself, a line each. */
export function problemsOf(
  shards: readonly ShardResults[],
  expected: readonly Expected[],
): string[] {
  const left = new Set(shards.map(({ adapter, shard }) => `${adapter} ${String(shard)}`));
  const missing = expected
    .map(({ adapter, shard }) => `${adapter} ${String(shard)}`)
    .filter((shard) => !left.has(shard))
    .map((shard) => `${shard}: the shard left no results`);
  const found = shards.flatMap(({ adapter, shard, listed, suites, relay }) => {
    const paths = new Set(suites.map(({ path }) => path));
    // One whose application was never served too: the harness fails its cases, and Jest says so.
    const none = listed.filter((path) => !paths.has(path));
    return [
      ...none.map((path) => `\`${path}\` left no result`),
      ...suites.flatMap(({ path, cases }) => {
        const blocked = cases.filter(blockedByApi);
        if (blocked.length === 0) return [];
        const reasons = [...new Set(blocked.map((entry) => entry.failure))].join(', ');
        return [`\`${path}\` left ${String(blocked.length)} case(s) unmeasured (${reasons})`];
      }),
      ...(relay === undefined
        ? ['the relay left no report']
        : [
            ...relay.forbidden.map((what) => `the token may not do \`${what}\``),
            ...relay.refused.map((what) => `the relay does not let through \`${what}\``),
            ...relay.left.map((what) => `\`${what}\` was still on the account as the shard ended`),
          ]),
    ].map((problem) => `${adapter} ${String(shard)}: ${problem}`);
  });
  return [...missing, ...found];
}

/** Each adapter's suites counted, with its cases and what its deployments asked of the API. */
function counts(
  adapters: readonly AdapterName[],
  shards: readonly ShardResults[],
  outcomes: ReadonlyMap<AdapterName, ReadonlyMap<string, Outcome>>,
): string[] {
  const rows = adapters.map((adapter) => {
    const own = shards.filter((shard) => shard.adapter === adapter);
    const all = [...(outcomes.get(adapter)?.values() ?? [])];
    const cases = own.flatMap(({ suites }) => suites.flatMap((suite) => suite.cases));
    const passed = cases.filter(({ status }) => status === 'passed').length;
    const blocked = cases.filter(blockedByApi).length;
    const failed = cases.filter(({ status }) => status === 'failed').length - blocked;
    const sum = (of: (shard: ShardResults) => number): number =>
      own.reduce((total, shard) => total + of(shard), 0);
    return [
      LABELS[adapter],
      all.length,
      ...OUTCOMES.map((outcome) => all.filter((entry) => entry === outcome).length),
      `${String(passed)} / ${String(failed)}`,
      blocked,
      sum(({ deployments }) => deployments),
      sum(({ relay }) => relay?.requests ?? 0),
      sum(({ relay }) => relay?.throttled ?? 0),
    ];
  });
  return table(
    [
      'Adapter',
      'Suites',
      ...OUTCOMES,
      'Cases passed / failed',
      'Cases unmeasured (API)',
      'Applications',
      'API requests',
      'Put off (429)',
    ],
    rows,
  );
}

/** The suites the adapters did not do alike on, and those none of them passed. */
function comparison(
  adapters: readonly AdapterName[],
  outcomes: ReadonlyMap<AdapterName, ReadonlyMap<string, Outcome>>,
): string[] {
  const paths = [
    ...new Set(adapters.flatMap((adapter) => [...(outcomes.get(adapter)?.keys() ?? [])])),
  ].toSorted((a, b) => a.localeCompare(b));
  const rows = paths.map((path) => {
    return {
      path,
      each: adapters.map((adapter) => outcomes.get(adapter)?.get(path) ?? 'not run'),
    };
  });
  const list = (title: string, chosen: typeof rows): string[] => {
    return chosen.length === 0
      ? []
      : [
          '',
          `<details><summary>${title}: ${String(chosen.length)}</summary>`,
          '',
          ...table(
            ['Suite', ...adapters.map((adapter) => LABELS[adapter])],
            chosen.slice(0, MAX_ROWS).map(({ path, each }) => [`\`${path}\``, ...each]),
          ),
          '',
          '</details>',
        ];
  };
  const isAlike = (each: readonly string[]): boolean => new Set(each).size === 1;
  return [
    ...list(
      'Suites the adapters did not do alike on',
      rows.filter(({ each }) => !isAlike(each)),
    ),
    ...list(
      adapters.length > 1 ? 'Suites none of them passed, each the same way' : 'Suites not passed',
      rows.filter(({ each }) => isAlike(each) && !['passed', 'skipped'].includes(each[0] ?? '')),
    ),
  ];
}

/**
 * The suites whose application was split across Functions, and how each did: a suite says nothing
 * of it itself, and passes the same where every route is in one.
 */
function splits(
  shards: readonly ShardResults[],
  outcomes: ReadonlyMap<AdapterName, ReadonlyMap<string, Outcome>>,
): string[] {
  const rows: (readonly [string, number, Outcome])[] = [];
  for (const { adapter, split } of shards) {
    for (const [path, functions] of Object.entries(split)) {
      rows.push([`\`${path}\``, functions, outcomes.get(adapter)?.get(path) ?? 'no result']);
    }
  }
  if (rows.length === 0) {
    return [];
  }
  return [
    '',
    `<details><summary>Suites whose application was split across Functions: ${String(rows.length)}</summary>`,
    '',
    ...table(
      ['Suite', 'Functions', 'Outcome'],
      rows.toSorted(([a], [b]) => a.localeCompare(b)).slice(0, MAX_ROWS),
    ),
    '',
    '</details>',
  ];
}

export interface Summary {
  readonly text: string;
  readonly problems: readonly string[];
}

/** A run's summary in Markdown; `versions` says what each adapter was, and how it was set up. */
export function summarize(
  shards: readonly ShardResults[],
  expected: readonly Expected[],
  versions: Readonly<Record<AdapterName, string>>,
): Summary {
  const adapters = ADAPTERS.filter((name) => expected.some(({ adapter }) => adapter === name));
  const outcomes = new Map(
    adapters.map((name) => [name, outcomesOf(shards.filter(({ adapter }) => adapter === name))]),
  );
  const problems = problemsOf(shards, expected);
  const text = [
    '## Next.js’s deploy-mode suite on Cloudflare',
    '',
    ...counts(adapters, shards, outcomes),
    '',
    ...adapters.map((adapter) => `- **${LABELS[adapter]}**: ${versions[adapter]}`),
    ...comparison(adapters, outcomes),
    ...splits(shards, outcomes),
    '',
    ...(problems.length === 0
      ? ['Every suite listed left a result, and nothing was refused or left on the account.']
      : [
          '### What the run itself did not do',
          '',
          ...problems.slice(0, MAX_ROWS).map((problem) => `- ${problem}`),
        ]),
    '',
  ].join('\n');
  return { text, problems };
}
