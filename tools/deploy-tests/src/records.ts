import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { disagreements, listedCases, type LoggedComparison } from './comparison-record.ts';
import type { StoppedCount } from './comparison.ts';

/**
 * The records of comparisons (`benchmarks/deployment-tests/records`): what was measured of what, and
 * whether it still stands. A published count comes from the current one, or from none.
 */

/** Whose a failure is, and what it says. The letters are the ones the records are read by. */
export const CLASSES = {
  mismatch: ['A', 'Behaves otherwise than Next.js', 'Next.jsと動作が異なる'],
  unsupported: [
    'B',
    'Documented as unsupported or incomplete',
    '公式に未対応または未完成と案内されている',
  ],
  build: ['C', 'The application was not built', 'アプリをビルドできなかった'],
  start: ['D', 'The application was built and did not start', 'ビルド後に起動しなかった'],
  setup: ['E', 'Follows from the setup we chose', 'こちらが選んだ設定による'],
  harness: ['F', 'A fault of our harness', 'こちらの検証基盤の問題'],
  'not-applicable': [
    'G',
    "Asks for Next.js's own internals or wording",
    'Next.js自身の内部実装や文言を確かめている',
  ],
  environment: [
    'H',
    'A limit of the local preview, not of a deployment',
    'ローカル環境の制約で、デプロイ先の問題ではない',
  ],
  unsteady: ['I', 'Differs from run to run', '実行のたびに結果が変わる'],
  undetermined: ['J', 'Cause not determined', '原因を特定できていない'],
} as const satisfies Readonly<Record<string, readonly [string, string, string]>>;

export type FailureClass = keyof typeof CLASSES;

export interface Cause {
  readonly target: string;
  readonly class: FailureClass;
  readonly title: string;
  /** For the causes a table names. */
  readonly titleJa?: string;
  /** `shown` by a reproduction or a change that ended it, `read` from the error and the source. */
  readonly certainty: 'shown' | 'read' | 'several' | 'none';
  /** What it is known from. */
  readonly evidence: string;
}

export interface Causes {
  readonly causes: Readonly<Record<string, Cause>>;
  /** By target, the cause of each comparable failure, by the id of the case. */
  readonly cases: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

export interface MeasurementRecord {
  readonly id: string;
  /**
   * `current` is what may be published, and there is one at the most. `corrected` measures the
   * releases of a withdrawn record again, and is history. `withdrawn` is known to be wrong.
   */
  readonly status: 'current' | 'corrected' | 'superseded' | 'withdrawn';
  readonly measuredAt: string;
  readonly versions: Readonly<Record<string, string>>;
  readonly runs: readonly string[];
  /** Why it does not stand, or how it differs from the one before. */
  readonly notes: readonly string[];
  /** Counts as they were given, of a record with no comparison of its own. */
  readonly published?: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

export interface StoredRecord extends MeasurementRecord {
  readonly comparison?: StoredComparison;
  readonly listing?: string;
  readonly causes?: Causes;
}

export type StoredComparison = LoggedComparison & {
  readonly stopped?: Readonly<
    Record<string, { readonly build: StoppedCount; readonly deploy: StoppedCount }>
  >;
};

function json(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** Every record below a directory, from the oldest. */
export function readRecords(directory: string): StoredRecord[] {
  return readdirSync(directory)
    .toSorted((a, b) => a.localeCompare(b))
    .map((id) => {
      const at = (name: string): string => path.join(directory, id, name);
      return {
        ...(json(at('record.json')) as MeasurementRecord),
        ...(existsSync(at('comparison.json')) && {
          comparison: json(at('comparison.json')) as StoredComparison,
          listing: readFileSync(at('cases.txt'), 'utf8').trimEnd(),
        }),
        ...(existsSync(at('causes.json')) && { causes: json(at('causes.json')) as Causes }),
      };
    });
}

/** What does not hold of a record; nothing where it may be read. */
export function faultsOf(record: StoredRecord): string[] {
  const { causes, comparison, listing, status } = record;
  if (comparison === undefined || listing === undefined) {
    return status === 'withdrawn' ? [] : ['only a withdrawn record may have no comparison'];
  }
  const faults = disagreements({ comparison, listing });
  if (causes === undefined) {
    return status === 'current' ? [...faults, 'the current record says no cause'] : faults;
  }
  const comparable = listedCases(listing).filter(({ standing }) => standing === 'comparable');
  for (const target of Object.keys(comparison.targets)) {
    const failed = new Set(
      comparable.filter((entry) => entry.failed.includes(target)).map(({ id }) => id),
    );
    const read = Object.entries(causes.cases[target] ?? {});
    const unread = failed.size - read.filter(([id]) => failed.has(id)).length;
    const passed = read.filter(([id]) => !failed.has(id)).length;
    const unknown = read.filter(([, cause]) => causes.causes[cause]?.target !== target).length;
    if (unread + passed + unknown > 0) {
      faults.push(
        `${target}: ${String(unread)} failures have no cause, ${String(passed)} cases with one did not fail, and ${String(unknown)} name a cause there is not`,
      );
    }
  }
  return faults;
}

export interface ClassCount {
  readonly class: FailureClass;
  readonly cases: number;
  /** How many causes they come from. A heading over unlike cases counts once: there are at least so many. */
  readonly causes: number;
}

/** A target's comparable failures by class, in the classes' own order. */
export function countsByClass(causes: Causes, target: string): ClassCount[] {
  const read = Object.values(causes.cases[target] ?? {});
  return (Object.keys(CLASSES) as FailureClass[]).map((name) => {
    const own = read.filter((cause) => causes.causes[cause]?.class === name);
    return { class: name, cases: own.length, causes: new Set(own).size };
  });
}

/** A smaller number is written of anything, and says nothing of where it is from. */
const SMALLEST_FIGURE = 500;

/** Every count a record gave of a target, as a reader would see it written. */
export function figuresOf(record: StoredRecord): Set<string> {
  const given = Object.values(record.published ?? {}).flatMap((counts) => Object.values(counts));
  const measured = Object.values(record.comparison?.targets ?? {}).flatMap(
    ({ comparable, raw }) => [comparable.passed, comparable.failed, raw.passed, raw.failed],
  );
  const counts = [...given, ...measured];
  const figures = new Set<string>();
  for (const count of counts) {
    if (count >= SMALLEST_FIGURE) {
      figures.add(count.toLocaleString('en-US')).add(String(count));
    }
  }
  return figures;
}
