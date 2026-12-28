import { ciOf } from '@stayingupwind/telemetry';

import { listed } from '../listed.ts';
import { setJson, toJson } from '../output.ts';
import { drawsInPlace, type Progress, startProgress } from '../preview/progress.ts';
import { printable } from '../printable.ts';
import type { TryOptions } from './args.ts';
import type { AskedPage } from './pages.ts';
import type { Source } from './source.ts';

/**
 * What a run of `upwind try` found, as it is said and as `--json` has it: what was seen to work, what
 * was not looked at or could not be, and what follows. What was not verified is a part of every
 * report, one of a run that went well above all: a deployment is never among what was seen.
 */

/** A program of the run, as it ended. */
export interface Step {
  readonly name: 'build' | 'check' | 'install';
  /** As the person would run it in the project. */
  readonly command: string;
  readonly ok: boolean;
  readonly ms: number;
  /** What the command as the project has it would do otherwise. */
  readonly note?: string | undefined;
}

export function progressOf(): Progress {
  return startProgress({
    isTTY: drawsInPlace(process.stderr, ciOf(process.env).isCi),
    write: (text) => {
      process.stderr.write(text);
    },
  });
}

export const STEP_LABELS: Readonly<Record<Step['name'], string>> = {
  install: 'Installing dependencies in the copy',
  build: 'Building for Workers',
  check: 'Checking the build on local Workers',
};

/** A trial runs the project's own code, even when the copy is temporary. */
export function sayPlan(progress: Progress, options: TryOptions): void {
  if (options.json) return;
  progress.log("Let's see how your Next.js app runs on Workers locally. Nothing gets deployed.");
  progress.log(
    "We'll install dependencies and run your code in a temporary copy. This can take a few minutes.",
  );
  if (options.keep) {
    progress.log("With --keep, we'll leave the copy on disk and show you where it is.");
  }
}

/** A file the copy has otherwise than the project. */
export interface Change {
  readonly file: string;
  readonly created: boolean;
  readonly what: readonly string[];
  readonly diff: readonly string[];
}

/** What `upwind preview --check` made of the build. */
export interface Checked {
  readonly judged: number;
  readonly passed: number;
  readonly failures: readonly { readonly path: string; readonly reason: string }[];
  readonly notJudged: readonly { readonly path: string; readonly reason: string }[];
  /** The routes that run for each request, whose answers the check does not ask for. */
  readonly notAsked: readonly { readonly path: string; readonly reason: string }[];
  readonly warnings: readonly string[];
}

/** Why the run did not get to its end, or what of it failed. */
export interface Stop {
  /** Where: a word of this CLI's own. */
  readonly stage: string;
  readonly message: string;
  /** A failure this can name, and what is known to go on from it. */
  readonly code?: string | undefined;
  readonly hint?: string | undefined;
  /** Whether the project's owner has to decide before another run can end otherwise. */
  readonly needsDecision: boolean;
  /** Whether the same run may end otherwise at another time, with nothing changed. */
  readonly retryable: boolean;
  /** The last of the program's log. */
  readonly log?: string | undefined;
}

export interface Report {
  /**
   * `works`: all that was asked of the copy was answered as it should be. `fails`: something of it
   * was not. `stopped`: the run did not get far enough to say either.
   */
  verdict: 'fails' | 'stopped' | 'works';
  /** The app, relative to where the person is. */
  app: string;
  source: Source | undefined;
  /** What `upwind migrate` would change. */
  changes: readonly Change[];
  /** What the install then wrote into the package manager's settings. */
  written: readonly Change[];
  manual: readonly string[];
  steps: Step[];
  checked: Checked | undefined;
  pages: AskedPage[];
  stop: Stop | undefined;
  /** Whether the project is as it was before the run; nothing where it was not looked at. */
  originalUnchanged: boolean | undefined;
  /** Where the copy is, where it was kept. */
  copy: string | undefined;
  /** The commands that follow, in order. */
  next: readonly string[];
  /** What the owner is to decide, where something is. */
  decision: string | undefined;
}

export interface Unverified {
  readonly what: string;
  readonly why: string;
}

/** How many of what was not verified a person is shown. */
const SHOWN = 20;
const MS_PER_SECOND = 1000;

/** What was seen to work. */
export function verifiedOf(report: Report): string[] {
  const { steps, checked, pages } = report;
  const done = steps.filter(({ ok, name }) => ok && name !== 'check');
  return [
    ...done.map(({ command, note }) =>
      note === undefined ? `\`${command}\` ends well` : `\`${command}\` ends well — ${note}`,
    ),
    ...(checked === undefined || checked.passed === 0
      ? []
      : [
          `${String(checked.passed)} of ${String(checked.judged)} requests for the build's routes, files and Functions are answered as deployed`,
        ]),
    ...pages
      .filter(({ verdict }) => verdict === 'worked')
      .map(({ path, status }) => `${path} is answered ${String(status)}, whole`),
  ];
}

/** Why a page the run asked says nothing of whether it works. */
function unseen(page: AskedPage): Unverified {
  const status = String(page.status);
  const whys: Readonly<Record<string, string>> = {
    redirect: `it is answered ${status}, a redirect to ${page.location ?? 'elsewhere'}: ask that page with --path`,
    refused: `it is answered ${status}: what is behind the sign-in was not seen`,
  };
  return {
    what: page.path,
    why:
      whys[page.outcome] ??
      `it is answered ${status}: the app may have no page here — ask one with --path`,
  };
}

/** Only inspect's attribution of a successful pair of requests can retire a route. */
function neverAsked({ checked, pages }: Report): Unverified[] {
  const verified = new Set(
    pages.filter(({ verdict }) => verdict === 'worked').map(({ matchedRoute }) => matchedRoute),
  );
  const routes = (checked?.notAsked ?? [])
    .map(({ path }) => path)
    .filter((route) => !verified.has(route));
  if (routes.length === 0) {
    return [];
  }
  const why =
    routes.length === 1
      ? 'no successful request could be attributed to it: check a direct URL with --path'
      : 'no successful request could be attributed to these routes: check direct URLs with --path';
  return [{ what: listed(routes), why }];
}

/** What the run says nothing of. */
export function unverifiedOf(report: Report): Unverified[] {
  const { source, manual, checked, pages } = report;
  const uncommitted = source?.uncommitted ?? [];
  const envFiles = source?.envFiles ?? [];
  const submodules = source?.submodules ?? [];
  const links = source?.links ?? [];
  return [
    ...(uncommitted.length === 0
      ? []
      : [
          {
            what: `${String(uncommitted.length)} uncommitted ${uncommitted.length === 1 ? 'file' : 'files'}: ${listed(uncommitted)}`,
            why: 'the copy is of the current commit: commit them to have them tried',
          },
        ]),
    ...(envFiles.length === 0
      ? []
      : [
          {
            what: `the values in ${listed(envFiles)}`,
            why: 'no file of variables is copied, and what ran had only the values --env-file gives it',
          },
        ]),
    ...(submodules.length === 0
      ? []
      : [
          {
            what: `what is in the Git submodules: ${listed(submodules)}`,
            why: 'the copy has none of them, and a build that needs one fails',
          },
        ]),
    ...(links.length === 0
      ? []
      : [
          {
            what: `what is behind links that lead out of the project: ${listed(links)}`,
            why: 'the copy has none of them, so that nothing is written through one',
          },
        ]),
    ...(manual.length === 0
      ? []
      : [
          {
            what: `${String(manual.length)} ${manual.length === 1 ? 'step' : 'steps'} left to you`,
            why: 'none was done in the copy',
          },
        ]),
    ...(checked?.notJudged ?? []).map(({ path, reason }) => ({ what: path, why: reason })),
    ...neverAsked(report),
    ...(checked?.warnings ?? []).map((warning) => ({ what: 'the preview', why: warning })),
    ...pages.filter(({ verdict }) => verdict === 'unseen').map((page) => unseen(page)),
    {
      what: 'a deployment',
      why: 'nothing was deployed, and no Cloudflare account was read or asked for',
    },
  ];
}

function say(text: string): void {
  console.log(printable(text));
}

/** A heading, and each line under it; nothing where there is none. */
function sayList(title: string, lines: readonly string[]): void {
  if (lines.length === 0) {
    return;
  }
  say(title);
  for (const line of lines) {
    say(`  ${line}`);
  }
}

/** What failed, a line each. */
function failuresOf({ checked, pages }: Report): string[] {
  const failures = checked?.failures.map(({ path, reason }) => `${path}: ${reason}`) ?? [];
  const failed = pages.filter(({ verdict }) => verdict === 'failed');
  const asked = failed.map(({ path, status, outcome, why }) => {
    const answered = `${path}: ${String(status ?? 'no answer')}, ${outcome}`;
    return why === undefined ? answered : `${answered} — ${why}`;
  });
  return [...failures, ...asked];
}

function sayStop({ message, hint, log = '' }: Stop): void {
  sayList('Last lines from the log', log === '' ? [] : log.split('\n'));
  console.error(printable(`upwind: ${message}`));
  if (hint !== undefined) {
    console.error(printable(`upwind: ${hint}`));
  }
}

/** What was not verified, as many as a person reads. */
function unverifiedLines(report: Report): string[] {
  if (report.source === undefined) {
    return [];
  }
  // We already explain that nothing gets deployed before running the app.
  const all = unverifiedOf(report).slice(0, -1);
  const shown = all.slice(0, SHOWN);
  const more = all.length - shown.length;
  return [
    ...shown.map(({ what, why }) => `${what}: ${why}`),
    ...(more > 0 ? [`and ${String(more)} more, which --json lists`] : []),
  ];
}

const VERDICTS: Readonly<Record<Report['verdict'], string>> = {
  works: 'Your app passed the checks we ran on local Workers.',
  fails: 'The trial failed. See what went wrong above.',
  stopped: 'We stopped before we could tell if your app works with Upwind.',
};

/** The report, for a person. */
export function sayReport(report: Report): void {
  sayList(
    'What changed in the copy',
    [...report.changes, ...report.written].map(({ file, what }) => `${file}: ${what.join('; ')}`),
  );
  sayList(
    'What we ran in the copy',
    report.steps.map(({ command, ok, ms, note }) => {
      const duration = String(Math.round(ms / MS_PER_SECOND));
      const suffix = note === undefined ? '' : ` — ${note}`;
      return `${ok ? '✓' : '✗'} ${command} (${duration} s)${suffix}`;
    }),
  );
  sayList('What failed', failuresOf(report));
  if (report.stop !== undefined) {
    sayStop(report.stop);
  }
  const { checked } = report;
  sayList('Local Workers checks', [
    ...(checked === undefined
      ? []
      : [`${String(checked.passed)} of ${String(checked.judged)} build checks passed`]),
    ...report.pages
      .filter(({ verdict }) => verdict === 'worked')
      .map(({ path, status }) => `${path} returned HTTP ${String(status)}`),
  ]);
  sayList("What we couldn't verify", unverifiedLines(report));
  sayList(
    "What you'll need to do yourself",
    report.manual.map((step, index) => `${String(index + 1)}. ${step}`),
  );
  if (report.originalUnchanged === true) {
    say('We found no changes to your original project.');
  } else if (report.originalUnchanged === false) {
    say(
      'Your original project changed during the trial. Review those changes before you continue.',
    );
  }
  if (report.copy !== undefined) {
    say(`We kept the copy at ${report.copy}. Delete it when you're done.`);
  }
  say(`upwind: ${VERDICTS[report.verdict]}`);
  if (report.verdict === 'works') {
    sayList(
      'Want to apply these changes to your project? This command edits your files.',
      report.next,
    );
  } else {
    // The stop message and its hint already explain what needs the user's decision.
    sayList('What to try next', report.next);
  }
}

/** The report, for a program. */
export function setReport(report: Report): void {
  const { source, stop, checked } = report;
  setJson({
    verdict: report.verdict,
    stage: stop?.stage ?? 'finished',
    app: report.app,
    source:
      source === undefined
        ? undefined
        : toJson({
            from: source.from,
            commit: source.commit,
            uncommitted: source.uncommitted,
            envFilesLeftOut: source.envFiles,
          }),
    changes: toJson(report.changes),
    writtenByInstall: toJson(report.written),
    manual: toJson(report.manual),
    steps: toJson(report.steps),
    check: checked === undefined ? undefined : toJson(checked),
    pages: toJson(report.pages),
    verified: verifiedOf(report),
    notVerified: source === undefined ? undefined : toJson(unverifiedOf(report)),
    originalUnchanged: report.originalUnchanged,
    copy: report.copy,
    next: toJson(report.next),
    needsDecision: report.decision !== undefined,
    decision: report.decision,
    retryable: stop?.retryable ?? false,
    ...(stop !== undefined && {
      error: toJson({ message: stop.message, code: stop.code, hint: stop.hint, log: stop.log }),
    }),
  });
}
