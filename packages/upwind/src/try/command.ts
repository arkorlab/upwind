import { rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { constants } from 'node:os';
import path from 'node:path';

import { ciOf, note } from '@stayingupwind/telemetry';

import { recordStage } from '../diagnostics.ts';
import { ownVersion } from '../manifest.ts';
import type { Blocker } from '../migrate/blockers.ts';
import { changesOf, type MigrationPlan, readPlan } from '../migrate/plan.ts';
import { type ProjectFacts, readProject } from '../migrate/project.ts';
import { shellPath } from '../migrate/shell.ts';
import { checksInApp } from '../migrate/steps.ts';
import { setJson, toJson } from '../output.ts';
import { drawsInPlace, type Progress, startProgress } from '../preview/progress.ts';
import type { TryOptions } from './args.ts';
import { childEnvironment, type Environment, variablesOf } from './environment.ts';
import { installOf, knownBuildFailure, knownFailure, uninstalled } from './install.ts';
import { askPage, errorIn, resultIn } from './pages.ts';
import { type Ended, endPrograms, run } from './programs.ts';
import { type Report, sayReport, setReport, type Step, type Stop } from './report.ts';
import { keepScratch, makeScratch, removeScratch, type Scratch } from './scratch.ts';
import { copySource, fingerprint, type Source } from './source.ts';

/**
 * `upwind try`: whether an app works with upwind, found out on a copy of it. The copy is of the
 * current commit, in a directory of the run's own; there it makes the changes `upwind migrate` would,
 * installs, builds, checks the build as `upwind preview --check` does and asks pages of it. The
 * project itself is only read, no account is reached, and the copy is gone when the run ends.
 *
 * It stops at the first thing that fails, says what and what is known to follow, and tries nothing
 * else: no other version, no other setting, no second time. Which app of several, an upgrade, and
 * making the changes in the project are the owner's to decide, and are said to be.
 */

const MINUTE = 60_000;
/** How long each step may take, in minutes. */
const INSTALL_MINUTES = 15;
const BUILD_MINUTES = 20;
const CHECK_MINUTES = 20;
/** As much of a log as a report shows. */
const LOG_LINES = 40;
/** What a process a signal ends exits with, as a shell reports it: this, and the signal's number. */
const SIGNAL_EXIT_BASE = 128;
/** The stage of an install that failed, whose log is read for what installs fail of. */
const INSTALL_FAILED = 'install-failed';
const SIGNALS: readonly NodeJS.Signals[] = ['SIGHUP', 'SIGINT', 'SIGTERM'];
/** A value shorter than this is left in a log: `1` and `true` are in every one. */
const SHORTEST_SECRET = 6;

/** The run, as its steps share it. */
interface Trial {
  readonly options: TryOptions;
  readonly cli: readonly [string, ...string[]];
  readonly version: string;
  readonly env: Environment;
  readonly variables: Environment;
  readonly signal: AbortSignal;
  readonly progress: Progress;
  readonly report: Report;
}

/** The app in the copy, and what is around it. */
interface Copied {
  readonly scratch: Scratch;
  readonly source: Source;
  readonly app: string;
  readonly facts: ProjectFacts;
}

/** A failure of the run that is known for what it is. */
class StoppedError extends Error {
  override readonly name = 'StoppedError';
  readonly stop: Stop;
  constructor(stop: Stop, options?: ErrorOptions) {
    super(stop.message, options);
    this.stop = stop;
  }
}

/* eslint-disable no-control-regex -- a program's colours begin with the escape character. */
const COLOURS = /\u{1B}\[[\d;?]*[A-Za-z]/gu;
/* eslint-enable no-control-regex */

/** The last lines of a log, without colours, the run's directory or a value of an env file. */
function excerpt(trial: Trial, scratch: Scratch, tail: string): string {
  let text = tail.replaceAll(COLOURS, '').replaceAll('\r', '\n').replaceAll(scratch.copy, '.');
  for (const [name, value] of Object.entries(trial.variables)) {
    if (value.length >= SHORTEST_SECRET) {
      text = text.replaceAll(value, () => `<${name}>`);
    }
  }
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  return lines.slice(-LOG_LINES).join('\n');
}

/** What a program that did not end well stops the run with. */
function failureOf(
  trial: Trial,
  scratch: Scratch,
  failed: { readonly stage: string; readonly command: string; readonly minutes: number },
  ended: Ended,
): StoppedError {
  trial.signal.throwIfAborted();
  const log = excerpt(trial, scratch, ended.tail);
  if (ended.stopped === 'timed-out') {
    return new StoppedError({
      stage: failed.stage,
      code: 'timed-out',
      message: `\`${failed.command}\` had not ended after ${String(failed.minutes)} minutes, and was stopped`,
      needsDecision: false,
      retryable: true,
      log,
    });
  }
  const known =
    failed.stage === INSTALL_FAILED ? knownFailure(ended.tail) : knownBuildFailure(ended.tail);
  const how =
    ended.stopped === 'unstarted'
      ? 'could not be run: it is not on this machine’s PATH'
      : `exited ${String(ended.exitCode)}`;
  return new StoppedError({
    stage: failed.stage,
    message: `\`${failed.command}\` ${how}`,
    needsDecision: false,
    retryable: false,
    ...known,
    log,
  });
}

/** What the blockers stop the run with. */
function blocked(trial: Trial, blockers: readonly Blocker[], of: string): StoppedError {
  setJson({ blockers: toJson(blockers) });
  note({ blocker_codes: [...new Set(blockers.map(({ code }) => code))] });
  const next = blockers.flatMap((blocker) => (blocker.next === undefined ? [] : [blocker.next]));
  trial.report.next = next;
  return new StoppedError({
    stage: 'not-migratable',
    code: blockers[0]?.code,
    message: `${of}${blockers.map(({ message }) => message).join('; ')}`,
    needsDecision: blockers.some((blocker) => blocker.needsDecision),
    retryable: false,
  });
}

/** The app: the directory given, or the one app below it where there is one alone. */
async function chosenApp(trial: Trial): Promise<{ dir: string; facts: ProjectFacts }> {
  const asking = { command: 'try', version: trial.version };
  let dir = trial.options.projectDir;
  let facts = await readProject(dir);
  const [only, ...others] = facts.workspaceApps;
  if (only !== undefined && others.length === 0) {
    dir = path.join(dir, only);
    facts = await readProject(dir);
  }
  const { blockers } = await readPlan(dir, facts, asking);
  if (blockers.length > 0) {
    throw blocked(trial, blockers, '');
  }
  trial.report.app = path.relative(process.cwd(), dir) || '.';
  return { dir, facts };
}

/** The copy, with the changes `upwind migrate` would make in it. */
async function copied(trial: Trial, scratch: Scratch): Promise<Copied> {
  const { report, env, signal, progress } = trial;
  progress.phase('reading the project');
  const { dir, facts } = await chosenApp(trial);
  progress.phase('copying the project');
  const workspace = path.resolve(dir, facts.workspaceRoot ?? '.');
  const to = { copy: scratch.copy, index: path.join(scratch.root, 'index') };
  const source = await copySource(dir, workspace, to, { env, signal });
  report.source = source;
  const app = path.join(scratch.copy, source.within);
  // Read again of the copy: what the commit has is what is tried, whatever the files say by now.
  const inCopy = await readProject(app);
  const planned: MigrationPlan = await readPlan(app, inCopy, {
    command: 'try',
    version: trial.version,
  });
  if (planned.blockers.length > 0) {
    throw blocked(trial, planned.blockers, 'in the current commit, ');
  }
  for (const edit of planned.plan.edits) {
    await writeFile(path.join(app, edit.file), edit.after);
  }
  report.changes = changesOf(planned.plan);
  report.manual = [...planned.left, ...besideBuild(inCopy)];
  return { scratch, source, app, facts: inCopy };
}

/** A build script that does more than `next build`, whose other parts the run leaves alone. */
function besideBuild({ scripts }: ProjectFacts): string[] {
  return Object.entries(scripts)
    .filter(([name]) => name === 'prebuild' || name === 'postbuild')
    .map(
      ([name, script]) =>
        `the ${name} script, \`${script}\`, was not run in the copy: only \`upwind build\` was`,
    );
}

/** Run one of the steps, and keep how it ended. */
async function step(
  trial: Trial,
  { scratch }: Copied,
  what: {
    readonly name: Step['name'];
    readonly shown: string;
    readonly command: string;
    readonly args: readonly string[];
    readonly cwd: string;
    readonly env: Environment;
    readonly timeoutMs: number;
    readonly launcher?: boolean;
  },
): Promise<Ended> {
  trial.progress.phase(`running ${what.shown} in the copy`);
  const ended = await run({
    ...what,
    signal: trial.signal,
    logFile: path.join(scratch.logs, `${what.name}.log`),
  });
  const ok = ended.exitCode === 0;
  trial.report.steps.push({ name: what.name, command: what.shown, ok, ms: ended.ms });
  return ended;
}

async function installed(trial: Trial, copy: Copied): Promise<void> {
  const { env, signal } = trial;
  const { scratch, facts } = copy;
  // At the workspace's root, where its lockfile is.
  const root = path.resolve(copy.app, facts.workspaceRoot ?? '.');
  trial.progress.phase('finding the package manager');
  const within = path.relative(root, copy.app);
  const install = await installOf(facts.manager.name, { root, within }, { env, signal });
  const [shown] = checksInApp(facts.manager.name);
  const ended = await step(trial, copy, {
    name: 'install',
    shown,
    ...install,
    cwd: root,
    env,
    timeoutMs: INSTALL_MINUTES * MINUTE,
    launcher: true,
  });
  const failed = { stage: INSTALL_FAILED, command: shown, minutes: INSTALL_MINUTES };
  if (ended.exitCode !== 0) {
    throw failureOf(trial, scratch, failed, ended);
  }
  const without = await uninstalled(root, within);
  if (without !== undefined) {
    const { hint, ...rest } = without;
    throw new StoppedError({ stage: INSTALL_FAILED, message: hint, ...rest });
  }
}

async function built(trial: Trial, copy: Copied): Promise<void> {
  const [command, ...before] = trial.cli;
  const [, shown] = checksInApp(copy.facts.manager.name);
  const ended = await step(trial, copy, {
    name: 'build',
    shown,
    command,
    args: [...before, 'build', copy.app],
    cwd: copy.app,
    env: { ...trial.variables, ...trial.env },
    timeoutMs: BUILD_MINUTES * MINUTE,
  });
  if (ended.exitCode === 0) {
    return;
  }
  const failed = { stage: 'build-failed', command: shown, minutes: BUILD_MINUTES };
  const { stop } = failureOf(trial, copy.scratch, failed, ended);
  throw new StoppedError({ ...stop, ...(stop.hint === undefined && likely(trial, copy)) });
}

/**
 * What may have failed a build that says nothing this knows: a possibility, and said as one, since
 * the log is what says why.
 */
function likely(trial: Trial, copy: Copied): Partial<Stop> {
  const { contextCalls } = copy.facts.openNext;
  if (contextCalls.length > 0) {
    return {
      code: 'opennext-context',
      hint: `${contextCalls.join(', ')} ${contextCalls.length === 1 ? 'calls' : 'call'} OpenNext's getCloudflareContext(), which upwind has not: this may be why, and the steps left to you say what takes its place`,
      needsDecision: true,
    };
  }
  const { envFiles } = copy.source;
  if (envFiles.length > 0 && trial.options.envFiles.length === 0) {
    return {
      code: 'without-values',
      hint: `it ran without the values of ${envFiles.join(', ')}: if the log asks for one of them, give a file of values made for a test with --env-file`,
    };
  }
  return {};
}

interface CheckJson {
  readonly build?: { readonly judged: number; readonly passed: number };
  readonly failures?: { path: string; reason: string }[];
  readonly notJudged?: { path: string; reason: string }[];
  readonly deployChecks?: { path: string; ok: boolean; reason?: string }[];
  readonly warnings?: string[];
}

async function checked(trial: Trial, copy: Copied): Promise<void> {
  const [command, ...before] = trial.cli;
  const shown = checksInApp(copy.facts.manager.name)[2];
  const ended = await step(trial, copy, {
    name: 'check',
    shown,
    command,
    args: [...before, 'preview', copy.app, '--check', '--json', ...envFileArgs(trial)],
    cwd: copy.app,
    env: trial.env,
    timeoutMs: CHECK_MINUTES * MINUTE,
  });
  const result = resultIn(ended.stdout);
  const { build, failures, notJudged, deployChecks, warnings } = (result ?? {}) as CheckJson;
  if (build === undefined) {
    // It judged nothing: the build is there, and could not be served here.
    const failed = { stage: 'check-unfinished', command: shown, minutes: CHECK_MINUTES };
    const { stop } = failureOf(trial, copy.scratch, failed, ended);
    throw new StoppedError({ ...stop, message: errorIn(result) ?? stop.message });
  }
  const paths = (deployChecks ?? []).filter(({ ok }) => !ok);
  const failed = [
    ...(failures ?? []),
    ...paths.map(({ path: asked, reason = 'failed' }) => ({ path: asked, reason })),
  ];
  if (ended.exitCode !== 0 && failed.length === 0) {
    // It failed at something it lists no path for, which is never taken for a pass.
    failed.push({ path: shown, reason: errorIn(result) ?? `exited ${String(ended.exitCode)}` });
  }
  trial.report.checked = {
    judged: build.judged,
    passed: build.passed,
    failures: failed,
    notJudged: notJudged ?? [],
    warnings: warnings ?? [],
  };
}

function envFileArgs({ options }: Trial): string[] {
  return options.envFiles.flatMap((file) => ['--env-file', file]);
}

async function pagesAsked(trial: Trial, copy: Copied): Promise<void> {
  const paths = new Set(['/', ...trial.options.paths]);
  for (const asked of paths) {
    trial.progress.phase(`asking ${asked} of the build`);
    const page = await askPage({
      path: asked,
      asked: trial.options.paths.includes(asked),
      cli: trial.cli,
      app: copy.app,
      envFiles: envFileArgs(trial),
      env: trial.env,
      signal: trial.signal,
    });
    trial.signal.throwIfAborted();
    trial.report.pages.push(page);
  }
}

/** What the run comes to, once it got to its end. */
function concludedWith(trial: Trial): void {
  const { report, version } = trial;
  const failures = report.checked?.failures ?? [];
  const failed = report.pages.filter(({ verdict }) => verdict === 'failed');
  if (failures.length > 0 || failed.length > 0) {
    report.verdict = 'fails';
    report.stop = {
      stage: 'checks-failed',
      message: `the build is made, and ${String(failures.length + failed.length)} of what was asked of it is not answered as it should be`,
      needsDecision: false,
      retryable: false,
    };
    return;
  }
  const seen =
    (report.checked?.passed ?? 0) +
    report.pages.filter(({ verdict }) => verdict === 'worked').length;
  if (seen === 0) {
    report.verdict = 'stopped';
    report.stop = {
      stage: 'nothing-judged',
      message:
        'the build is made, and nothing asked of it says whether the app works: name a page with --path',
      needsDecision: false,
      retryable: false,
    };
    return;
  }
  report.verdict = 'works';
  if (report.changes.length === 0 && report.manual.length === 0) {
    return;
  }
  const where = report.app === '.' ? '' : ` ${shellPath(report.app)}`;
  report.decision = 'whether to make these changes in the project itself';
  report.next = [`npx upwind@${version} migrate${where} --apply`];
}

/** The signals that end the run: the first stops what is running and cleans up, a second ends it now. */
function interrupts(scratch: () => Scratch | undefined): {
  readonly signal: AbortSignal;
  readonly by: () => NodeJS.Signals | undefined;
  readonly release: () => void;
} {
  const controller = new AbortController();
  let by: NodeJS.Signals | undefined;
  const handlers = SIGNALS.map((name) => {
    const handler = (): void => {
      if (by !== undefined) {
        endPrograms();
        const made = scratch();
        if (made !== undefined) {
          rmSync(made.root, { recursive: true, force: true });
        }
        process.exit(SIGNAL_EXIT_BASE + constants.signals[name]);
      }
      by = name;
      controller.abort(new Error(`stopped by ${name}`));
    };
    process.on(name, handler);
    return [name, handler] as const;
  });
  return {
    signal: controller.signal,
    by: () => by,
    release: () => {
      for (const [name, handler] of handlers) {
        process.off(name, handler);
      }
    },
  };
}

/** What stopped the run, whatever threw it. */
function stopOf(error: unknown, interrupted: boolean): Stop {
  if (interrupted) {
    return {
      stage: 'interrupted',
      message: 'the run was interrupted, and what it had made is removed',
      needsDecision: false,
      retryable: true,
    };
  }
  if (error instanceof StoppedError) {
    return error.stop;
  }
  const message = error instanceof Error ? error.message : String(error);
  return {
    stage: 'copy-failed',
    message: `the project could not be tried in a copy: ${message}`,
    needsDecision: false,
    retryable: false,
    ...knownFailure(message),
  };
}

/** The steps, in order, each only where the one before ended well. */
async function trialRun(trial: Trial, scratch: Scratch): Promise<void> {
  const { env, signal, report } = trial;
  const copy = await copied(trial, scratch);
  const before = await fingerprint(copy.source, { env, signal });
  try {
    await installed(trial, copy);
    await built(trial, copy);
    await checked(trial, copy);
    await pagesAsked(trial, copy);
    concludedWith(trial);
  } finally {
    trial.progress.phase('looking at the project again');
    const asking = { env, signal: new AbortController().signal };
    report.originalUnchanged = (await fingerprint(copy.source, asking)) === before;
  }
}

function progressOf(): Progress {
  return startProgress({
    isTTY: drawsInPlace(process.stderr, ciOf(process.env).isCi),
    write: (text) => {
      process.stderr.write(text);
    },
  });
}

/** What `upwind try` exits with. `cli` is this CLI, as a program and what comes before its arguments. */
export async function runTry(
  options: TryOptions,
  cli: readonly [string, ...string[]],
): Promise<number> {
  let scratch: Scratch | undefined;
  const stopping = interrupts(() => scratch);
  const progress = progressOf();
  const report: Report = {
    verdict: 'stopped',
    app: path.relative(process.cwd(), options.projectDir) || '.',
    source: undefined,
    changes: [],
    manual: [],
    steps: [],
    checked: undefined,
    pages: [],
    stop: undefined,
    originalUnchanged: undefined,
    copy: undefined,
    next: [],
    decision: undefined,
  };
  try {
    const variables = await variablesOf(options.envFiles);
    scratch = await makeScratch();
    const trial: Trial = {
      options,
      cli,
      version: (await ownVersion()) ?? 'latest',
      env: childEnvironment(process.env),
      variables,
      signal: stopping.signal,
      progress,
      report,
    };
    await trialRun(trial, scratch);
  } catch (error) {
    report.stop = stopOf(error, stopping.by() !== undefined);
    report.verdict = report.stop.stage === 'build-failed' ? 'fails' : 'stopped';
    if (report.stop.needsDecision) {
      report.decision = report.stop.hint ?? report.stop.message;
    }
  } finally {
    if (scratch !== undefined) {
      progress.phase(options.keep ? 'noting where the copy is' : 'removing the copy');
      if (options.keep) {
        await keepScratch(scratch.root);
        report.copy = scratch.copy;
      } else {
        await removeScratch(scratch.root);
      }
    }
    progress.stop();
    stopping.release();
  }
  recordStage(report.stop?.stage ?? 'finished');
  note({ try_stage: report.stop?.stage ?? 'finished', try_result: report.verdict });
  setReport(report);
  sayReport(report);
  const signal = stopping.by();
  if (signal !== undefined) {
    return SIGNAL_EXIT_BASE + constants.signals[signal];
  }
  return report.verdict === 'works' ? 0 : 1;
}
