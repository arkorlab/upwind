import { rm } from 'node:fs/promises';
import path from 'node:path';

import { ciOf, note } from '@stayingupwind/telemetry';

import { recordStage } from '../diagnostics.ts';
import { ownVersion } from '../manifest.ts';
import type { Blocker } from '../migrate/blockers.ts';
import { buildDirectory } from '../migrate/edits.ts';
import { replaceWhole } from '../migrate/files.ts';
import { changesOf, type MigrationPlan, readPlan } from '../migrate/plan.ts';
import { type ProjectFacts, readProject } from '../migrate/project.ts';
import { shellPath } from '../migrate/shell.ts';
import { checksInApp } from '../migrate/steps.ts';
import { buildsWithWebpack } from '../migrate/webpack.ts';
import { setJson, toJson } from '../output.ts';
import { drawsInPlace, type Progress, startProgress } from '../preview/progress.ts';
import type { TryOptions } from './args.ts';
import { childEnvironment, type Environment, variablesOf, writeVariables } from './environment.ts';
import { excerptOf, excerptsOf } from './excerpt.ts';
import {
  asRun,
  installOf,
  knownBuildFailure,
  knownFailure,
  settingsOf,
  uninstalled,
  writtenBy,
} from './install.ts';
import { exitCodeOf, interrupts } from './interrupts.ts';
import { askPage, errorIn, resultIn } from './pages.ts';
import { type Ended, run } from './programs.ts';
import { type Report, sayReport, setReport, type Step, type Stop } from './report.ts';
import { keepScratch, makeScratch, removeScratch, type Scratch } from './scratch.ts';
import { type Chosen, copySource, fingerprint, isInside, type Source } from './source.ts';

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
/** The stage of an install that failed, whose log is read for what installs fail of. */
const INSTALL_FAILED = 'install-failed';

/** The run, as its steps share it. */
interface Trial {
  readonly options: TryOptions;
  readonly cli: readonly [string, ...string[]];
  readonly version: string;
  readonly env: Environment;
  readonly variables: Environment;
  /** The file the variables are in, for the programs that read them from one; none where none is given. */
  readonly variablesFile: string | undefined;
  readonly signal: AbortSignal;
  readonly progress: Progress;
  readonly report: Report;
}

/** The app in the copy, and what is around it. */
interface Copied {
  readonly scratch: Scratch;
  readonly source: Source;
  readonly app: string;
  /** What is built: the app, or the directory in it that its build script names. */
  readonly built: string;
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

/** What a program that did not end well stops the run with. */
function failureOf(
  trial: Trial,
  scratch: Scratch,
  failed: { readonly stage: string; readonly command: string; readonly minutes: number },
  ended: Ended,
): StoppedError {
  trial.signal.throwIfAborted();
  const log = excerptOf(ended.tail, scratch.copy, trial.variables);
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

/** The app at `given`, or the one app below it where there is one alone, and what says it is none. */
async function appAt(
  trial: Trial,
  given: string,
): Promise<{ dir: string; facts: ProjectFacts; blockers: readonly Blocker[] }> {
  let dir = given;
  let facts = await readProject(dir);
  const [only, ...others] = facts.workspaceApps;
  if (only !== undefined && others.length === 0) {
    dir = path.join(dir, only);
    facts = await readProject(dir);
  }
  // Only whether it is an app: what is installed here may be of another commit than the one tried,
  // and what can be migrated is read of the copy.
  const { blockers } = await readPlan(dir, facts, { command: 'try', version: trial.version });
  return { dir, facts, blockers: blockers.filter(({ code }) => code === 'not-an-app') };
}

/**
 * The app to copy. Where the files do not have one alone, the commit may, without what was added
 * since: `appIn` finds it there, and stops the run where the commit has none either.
 */
async function chosenApp(trial: Trial): Promise<Chosen> {
  const { projectDir } = trial.options;
  const { dir, facts, blockers } = await appAt(trial, projectDir);
  const name = (app: string): void => {
    trial.report.app = path.relative(process.cwd(), app) || '.';
  };
  const chosen = { dir, workspace: path.resolve(dir, facts.workspaceRoot ?? '.') };
  if (blockers.length === 0) {
    name(dir);
    return chosen;
  }
  const appIn = async (copy: string | undefined): Promise<string> => {
    const found = copy === undefined ? undefined : await appAt(trial, copy);
    if (copy === undefined || found === undefined || found.blockers.length > 0) {
      throw blocked(trial, blockers, '');
    }
    name(path.join(projectDir, path.relative(copy, found.dir)));
    return found.dir;
  };
  return { ...chosen, dir: projectDir, appIn };
}

/** The copy, with the changes `upwind migrate` would make in it. */
async function copied(trial: Trial, scratch: Scratch): Promise<Copied> {
  const { report, env, signal, progress } = trial;
  progress.phase('reading the project');
  const chosen = await chosenApp(trial);
  progress.phase('copying the project');
  const to = {
    copy: scratch.copy,
    index: path.join(scratch.root, 'index'),
    repository: path.join(scratch.root, 'repository'),
  };
  const source = await copySource(chosen, to, { env, signal });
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
    // In place of what is there, which may be a link: what it leads to is not this edit's.
    await replaceWhole(path.join(app, edit.file), edit.after);
  }
  report.changes = changesOf(planned.plan);
  report.manual = [...planned.left, ...besideBuild(inCopy)];
  const site = path.resolve(app, buildDirectory(inCopy.scripts['build'] ?? '') ?? '.');
  if (!isInside(path.relative(scratch.copy, site))) {
    throw new Error(`the build script, \`${inCopy.scripts['build'] ?? ''}\`, builds outside it`);
  }
  return { scratch, source, app, built: site, facts: inCopy };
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
  const { env, signal, report } = trial;
  const { scratch, facts } = copy;
  // At the workspace's root, where its lockfile is.
  const root = path.resolve(copy.app, facts.workspaceRoot ?? '.');
  trial.progress.phase('finding the package manager');
  const within = path.relative(root, copy.app);
  const install = await installOf(facts.manager.name, { root, within }, { env, signal });
  const [shown] = checksInApp(facts.manager.name);
  const before = await settingsOf(root);
  const ended = await step(trial, copy, {
    name: 'install',
    shown,
    ...install,
    cwd: root,
    env,
    timeoutMs: INSTALL_MINUTES * MINUTE,
    launcher: true,
  });
  // One that failed may have written them, too.
  report.written = await writtenBy(shown, before, { root, app: copy.app });
  const failed = { stage: INSTALL_FAILED, command: shown, minutes: INSTALL_MINUTES };
  if (ended.exitCode !== 0) {
    throw failureOf(trial, scratch, failed, ended);
  }
  report.steps = report.steps.map((each) => asRun(each, ended.tail));
  const without = await uninstalled(root, within);
  if (without !== undefined) {
    const { hint, ...rest } = without;
    throw new StoppedError({ stage: INSTALL_FAILED, message: hint, ...rest });
  }
}

/** A command of the app's, with the directory it is of where that is not the app's own. */
function ofBuilt({ app, built: dir }: Copied, command: string): string {
  return dir === app ? command : `${command} ${shellPath(path.relative(app, dir))}`;
}

async function built(trial: Trial, copy: Copied): Promise<void> {
  const [command, ...before] = trial.cli;
  // By the bundler the app's own build script names: a Turbopack build says nothing of an app that
  // is built with webpack, and Next.js stops one where `next.config` has a `webpack` function.
  const webpack = buildsWithWebpack(copy.facts.scripts['build']);
  const shown = ofBuilt(copy, checksInApp(copy.facts.manager.name, webpack)[1]);
  const ended = await step(trial, copy, {
    name: 'build',
    shown,
    command,
    args: [...before, 'build', ...(webpack ? ['--webpack'] : []), copy.built],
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
  return withoutValues(trial, 'the log asks for');
}

/** The same of a run that had none of the project's own values, where `asks` one of them. */
function withoutValues({ options, report }: Trial, asks: string): Partial<Stop> {
  const envFiles = report.source?.envFiles ?? [];
  return envFiles.length === 0 || options.envFiles.length > 0
    ? {}
    : {
        code: 'without-values',
        hint: `it ran without the values of ${envFiles.join(', ')}: if ${asks} one of them, give a file of values made for a test with --env-file`,
      };
}

interface CheckJson {
  readonly build?: { readonly judged: number; readonly passed: number };
  readonly failures?: { path: string; reason: string }[];
  readonly notJudged?: { path: string; reason: string }[];
  readonly notAsked?: { path: string; reason: string }[];
  readonly deployChecks?: { path: string; ok: boolean; reason?: string }[];
  readonly warnings?: string[];
}

async function checked(trial: Trial, copy: Copied): Promise<void> {
  const [command, ...before] = trial.cli;
  const shown = ofBuilt(copy, checksInApp(copy.facts.manager.name)[2]);
  const ended = await step(trial, copy, {
    name: 'check',
    shown,
    command,
    args: [...before, 'preview', copy.built, '--check', '--json', ...envFileArgs(trial)],
    cwd: copy.app,
    env: trial.env,
    timeoutMs: CHECK_MINUTES * MINUTE,
  });
  const result = resultIn(ended.stdout);
  const { build, failures, deployChecks, ...rest } = (result ?? {}) as CheckJson;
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
  const { copy: root } = copy.scratch;
  trial.report.checked = {
    judged: build.judged,
    passed: build.passed,
    failures: excerptsOf(failed, root, trial.variables),
    notJudged: excerptsOf(rest.notJudged ?? [], root, trial.variables),
    notAsked: rest.notAsked ?? [],
    warnings: rest.warnings ?? [],
  };
}

function envFileArgs({ variablesFile }: Trial): string[] {
  return variablesFile === undefined ? [] : ['--env-file', variablesFile];
}

async function pagesAsked(trial: Trial, copy: Copied): Promise<void> {
  const paths = new Set(['/', ...trial.options.paths]);
  for (const asked of paths) {
    trial.progress.phase(`asking ${asked} of the build`);
    const page = await askPage({
      path: asked,
      asked: trial.options.paths.includes(asked),
      cli: trial.cli,
      app: copy.built,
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
      ...withoutValues(trial, 'what failed is for want of'),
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

/** What stopped the run, whatever threw it. */
function stopOf(error: unknown, interrupted: boolean, kept: boolean): Stop {
  if (interrupted) {
    return {
      stage: 'interrupted',
      message: `the run was interrupted, and what it had made is ${kept ? 'kept' : 'removed'}`,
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
  const stopping = interrupts(() => scratch?.root);
  const progress = progressOf();
  const report: Report = {
    verdict: 'stopped',
    app: path.relative(process.cwd(), options.projectDir) || '.',
    source: undefined,
    changes: [],
    written: [],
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
    if (options.envFiles.length > 0) {
      await writeVariables(scratch.variables, variables);
    }
    const trial: Trial = {
      options,
      cli,
      version: (await ownVersion()) ?? 'latest',
      env: childEnvironment(process.env),
      variables,
      variablesFile: options.envFiles.length > 0 ? scratch.variables : undefined,
      signal: stopping.signal,
      progress,
      report,
    };
    await trialRun(trial, scratch);
  } catch (error) {
    report.stop = stopOf(error, stopping.by() !== undefined, options.keep);
    report.verdict = report.stop.stage === 'build-failed' ? 'fails' : 'stopped';
    if (report.stop.needsDecision) {
      report.decision = report.stop.hint ?? report.stop.message;
    }
  } finally {
    if (scratch !== undefined) {
      progress.phase(options.keep ? 'noting where the copy is' : 'removing the copy');
      if (options.keep) {
        await rm(scratch.variables, { force: true });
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
    return exitCodeOf(signal);
  }
  return report.verdict === 'works' ? 0 : 1;
}
