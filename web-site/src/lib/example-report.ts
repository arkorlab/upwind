import type { ExampleName } from './analytics/events.ts';

/**
 * What the page shows of a report of `upwind try --json`: the facts the run states, read off its
 * answer and none added. `scripts/example-report.mjs` makes the answers.
 *
 * It throws where an answer holds something the page has no words for, so a report that changed with
 * a release stops the build instead of being shown in part.
 */

/** The fields that are read here. The answer has more, and is shown whole beside them. */
export interface TryReport {
  readonly verdict: string;
  readonly stage: string;
  readonly changes: readonly { readonly file: string; readonly diff: readonly string[] }[];
  readonly manual: readonly string[];
  readonly steps: readonly {
    readonly name: string;
    readonly command: string;
    readonly ok: boolean;
  }[];
  readonly check?: { readonly judged: number; readonly passed: number };
  readonly pages: readonly {
    readonly path: string;
    readonly status?: number;
    readonly verdict: string;
  }[];
  readonly notVerified?: readonly { readonly what: string }[];
  readonly originalUnchanged?: boolean;
  readonly error?: { readonly message: string; readonly code?: string };
}

/**
 * What a run came to. `stopped` is not an answer: it did not get far enough to say whether the app
 * works, and is never shown as one that does not.
 */
export const OUTCOMES = ['works', 'fails', 'stopped'] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** The files a change is described for, by name. */
export const DESCRIBED_FILES = ['package.json', 'next.config.ts', '.gitignore'] as const;
export type DescribedFile = (typeof DESCRIBED_FILES)[number];

/** A failed request has a stage and a status, but no separate error code. */
export const REASONS = ['checks-failed', 'next-unsupported'] as const;
export type Reason = (typeof REASONS)[number];

/** The steps left to a person, each known by how the CLI's own sentence begins. */
const MANUAL_STEPS = {
  opennext_scripts: /^these scripts still run OpenNext/u,
  kv_binding: /^add to upwind\.config\.ts, [\s\S]*?\bVISITS: \{"type":"kv",/u,
  opennext_context: /^replace OpenNext's getCloudflareContext\(\)/u,
  opennext_dev: /^next\.config\.ts calls initOpenNextCloudflareForDev\(\)/u,
} as const;
export type ManualStep = keyof typeof MANUAL_STEPS;

/** What a run says it did not look at. */
const UNVERIFIED = {
  deployment: /^a deployment$/u,
  manual: /^\d+ steps? left to you$/u,
  visits: /^\/api\/visits$/u,
} as const;
export type Unverified = keyof typeof UNVERIFIED;

/** A program of the run, or what it asked the build it made. */
export type Finding =
  | {
      readonly kind: 'install' | 'build' | 'check';
      readonly ok: boolean;
      readonly command: string;
      readonly passed?: number;
      readonly judged?: number;
    }
  | {
      readonly kind: 'page';
      readonly ok: boolean;
      readonly path: string;
      readonly status: number;
    };

export interface ReportView {
  readonly name: ExampleName;
  readonly outcome: Outcome;
  readonly nextVersion: string;
  readonly findings: readonly Finding[];
  readonly reason: Reason | undefined;
  /** Only where the run looked, and found the app as it was. */
  readonly unchanged: boolean;
  readonly changes: readonly { readonly file: DescribedFile; readonly diff: readonly string[] }[];
  readonly manual: readonly ManualStep[];
  readonly unverified: readonly Unverified[];
  /** The whole answer, as text. */
  readonly output: string;
}

export function viewReport(name: ExampleName, next: string, report: TryReport): ReportView {
  function known<Name extends string>(names: readonly Name[], said: string, what: string): Name {
    const found = names.find((candidate) => candidate === said);
    if (found === undefined) {
      throw new Error(`${name}: no words for ${what} "${said}"`);
    }
    return found;
  }
  function matched<Id extends string>(
    kinds: Readonly<Record<Id, RegExp>>,
    said: string,
    what: string,
  ): Id {
    const found = (Object.keys(kinds) as Id[]).find((id) => kinds[id].test(said));
    if (found === undefined) {
      throw new Error(`${name}: no words for ${what} "${said.slice(0, 60)}"`);
    }
    return found;
  }

  const outcome = known(OUTCOMES, report.verdict, 'the verdict');
  const code =
    report.error?.code ?? (outcome === 'fails' && report.error?.message ? report.stage : undefined);
  if (outcome !== 'works' && code === undefined) {
    throw new Error(`${name}: it did not work, and does not say why`);
  }
  const ran = report.steps.map(({ name: step, command, ok }): Finding => {
    const kind = known(['install', 'build', 'check'], step, 'the step');
    return {
      kind,
      ok,
      command,
      ...(kind === 'check' && report.check !== undefined
        ? { passed: report.check.passed, judged: report.check.judged }
        : {}),
    };
  });
  // A page whose answer says nothing of whether it works, such as a redirect, is not one of these.
  const asked = report.pages.flatMap(({ path, status, verdict }): Finding[] =>
    status === undefined || verdict === 'unseen'
      ? []
      : [{ kind: 'page', ok: verdict === 'worked', path, status }],
  );
  return {
    name,
    outcome,
    nextVersion: next,
    findings: [...ran, ...asked],
    reason: code === undefined ? undefined : known(REASONS, code, 'the reason'),
    unchanged: report.originalUnchanged === true,
    changes: report.changes.map(({ file, diff }) => ({
      file: known(DESCRIBED_FILES, file, 'a change to'),
      diff,
    })),
    manual: report.manual.map((said) => matched(MANUAL_STEPS, said, 'the step')),
    unverified: (report.notVerified ?? []).map(({ what }) =>
      matched(UNVERIFIED, what, 'what was not verified,'),
    ),
    output: JSON.stringify(report, null, 2),
  };
}
