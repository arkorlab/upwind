import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';

import { ciOf, note } from '@stayingupwind/telemetry';

import { recordStage } from '../diagnostics.ts';
import { ownVersion } from '../manifest.ts';
import { setJson, toJson } from '../output.ts';
import { printable } from '../printable.ts';
import type { MigrateOptions } from './args.ts';
import type { Blocker } from './blockers.ts';
import type { FileEdit } from './edits.ts';
import { directoryIssue, readProjectFile, replaceWhole } from './files.ts';
import { changesOf, readPlan } from './plan.ts';
import { type ProjectFacts, readProject } from './project.ts';
import { checks, planning } from './steps.ts';
import { buildsWithWebpack } from './webpack.ts';
import type { WranglerReport } from './wrangler.ts';

/**
 * `upwind migrate` (`upwind init`): an existing Next.js app made ready for `upwind`, in two steps
 * with a person between them. First a diagnosis, read and never run or written — the Node.js,
 * Next.js, package manager and workspace the app has, its scripts, what it brings from Vercel,
 * OpenNext and Wrangler, each part said to be ready, manual, unsupported or not needed — and the
 * edits it would make, file by file. Then, only where the person says so — `--apply`, or `y` at the
 * question it asks on a terminal — those edits, and nothing else.
 *
 * It installs nothing, runs nothing of the project's, and reaches no account. What it cannot change
 * safely it leaves, with the step to take. A run on its own result changes nothing. An edit is
 * written only where the file is still what was read. On a failed write we attempt to undo the
 * earlier edits, leaving any subsequent changes alone.
 *
 * A build that succeeds is not a migration done: it says what is left, and how to check it.
 */

export interface MigrateIo {
  /** Asks the question, where a test answers it; nothing where none may be asked. */
  readonly ask?: ((question: string) => Promise<string>) | undefined;
}

const READINESS_ORDER = ['ready', 'manual', 'unsupported', 'not-needed'] as const;
const READINESS_TITLES: Readonly<Record<string, string>> = {
  ready: 'ready — deploy.bindings binds it as it is',
  manual: 'manual — a step of yours',
  unsupported: 'not supported by upwind deploy yet',
  'not-needed': 'not needed with upwind',
};

/** A line of the report. What it says of the project is printed with its control characters escaped. */
function say(text = ''): void {
  console.log(printable(text));
}

/** A line saying why migrate stopped, on stderr, escaped as the report is. */
function complain(text: string): void {
  console.error(printable(text));
}

/** What the project brings from Vercel, in a few words. */
function vercelOf(facts: ProjectFacts): string {
  if (!facts.vercel.config) {
    return 'a linked project';
  }
  const jobs = facts.vercel.crons === 1 ? 'job' : 'jobs';
  return `vercel.json, with ${String(facts.vercel.crons)} cron ${jobs}, kept as it is — upwind reads its crons unless there is an upwind configuration file`;
}

function sayFacts(facts: ProjectFacts): void {
  say('project');
  say(`  Node.js: ${facts.node.note}`);
  say(`  Next.js: ${facts.next.note}`);
  const { name, from, otherLockfiles } = facts.manager;
  const others =
    otherLockfiles.length === 0
      ? ''
      : `; ${otherLockfiles.join(', ')} is another manager's: check which one the project uses`;
  say(`  package manager: ${name} (${from})${others}`);
  say(
    facts.workspaceRoot === undefined || facts.workspaceRoot === '.'
      ? '  workspace: none above this app'
      : `  workspace: this app is in one rooted at ${facts.workspaceRoot}; edits stay in this app's own files`,
  );
  const { upwind = 'not listed', adapter = 'not listed' } = facts.installed;
  say(`  upwind ${upwind}, @stayingupwind/adapter ${adapter}`);
  if (facts.vercel.config || facts.vercel.linked) {
    say(
      `  Vercel: ${vercelOf(facts)}; Vercel keeps building: \`upwind build\` names no adapter there`,
    );
  }
  const { openNext } = facts;
  if (openNext.dependency || openNext.config !== undefined) {
    const calls = openNext.contextCalls.length;
    say(
      `  OpenNext: ${[openNext.dependency ? '@opennextjs/cloudflare' : '', openNext.config ?? ''].filter(Boolean).join(', ')}; getCloudflareContext in ${String(calls)} ${calls === 1 ? 'file' : 'files'}`,
    );
  }
}

function sayWrangler(report: WranglerReport): void {
  say(`${report.file} (read, never run or changed; values are not shown)`);
  for (const readiness of READINESS_ORDER) {
    const items = report.items.filter((item) => item.readiness === readiness);
    if (items.length === 0) {
      continue;
    }
    say(`  ${READINESS_TITLES[readiness] ?? readiness}:`);
    for (const item of items) {
      const name = item.name === undefined ? '' : ` ${item.name}`;
      say(`    - ${item.at}${name} (${item.kind}): ${item.note}`);
    }
  }
}

function sayEdits(edits: ReturnType<typeof changesOf>): void {
  if (edits.length === 0) {
    say('changes: none — the files are as upwind needs them');
    return;
  }
  say(`changes (${String(edits.length)} ${edits.length === 1 ? 'file' : 'files'})`);
  for (const edit of edits) {
    say(`  ${edit.file}${edit.created ? ' (new)' : ''}`);
    for (const what of edit.what) {
      say(`    · ${what}`);
    }
    for (const line of edit.diff) {
      say(`    ${line}`);
    }
  }
}

/** A file as it is now: its text, nothing where it is not there, or why it could not be read. */
async function textNow(
  file: string,
): Promise<string | undefined | { readonly unreadable: string }> {
  try {
    return await readProjectFile(file);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }
    return { unreadable: error instanceof Error ? error.message : String(error) };
  }
}

/** Why an edit is not to be written now: its file changed since it was read, or cannot be read. */
async function staleness(projectDir: string, edit: FileEdit): Promise<string | undefined> {
  const problem = await directoryIssue(projectDir, path.posix.dirname(edit.file));
  if (problem !== undefined) return `${edit.file} could not be read (${problem})`;
  const now = await textNow(path.join(projectDir, edit.file));
  if (typeof now === 'object') {
    // A file that cannot be read is not one this replaces: what it holds was never seen.
    return `${edit.file} could not be read (${now.unreadable})`;
  }
  return now === edit.before ? undefined : `${edit.file} changed since it was read`;
}

/**
 * Work backwards through the writes when a later file cannot be replaced. A file someone edited
 * meanwhile is theirs: report it along with any other file we could not restore.
 */
async function restore(projectDir: string, completed: readonly FileEdit[]): Promise<string[]> {
  const remaining: string[] = [];
  for (const edit of completed.toReversed()) {
    try {
      const changed = await staleness(projectDir, { ...edit, before: edit.after });
      if (changed !== undefined) {
        remaining.push(edit.file);
        continue;
      }
      const file = path.join(projectDir, edit.file);
      if (edit.before === undefined) {
        await unlink(file);
      } else {
        await replaceWhole(file, edit.before);
      }
    } catch {
      remaining.push(edit.file);
    }
  }
  return remaining.toReversed();
}

/** Check every file before the first write, and again before each replacement. */
async function applyEdits(projectDir: string, edits: readonly FileEdit[]): Promise<number> {
  for (const edit of edits) {
    const stale = await staleness(projectDir, edit);
    if (stale !== undefined) {
      recordStage('changed-meanwhile');
      complain(`upwind: ${stale}, so nothing was written; run upwind migrate again`);
      return 1;
    }
  }
  const completed: FileEdit[] = [];
  const stopped = async (why: string): Promise<number> => {
    const written = await restore(projectDir, completed);
    const done = completed.length === 0 ? 'nothing was written' : 'earlier changes were undone';
    const details =
      written.length === 0
        ? done
        : `could not restore ${written.join(', ')}. Review those files before continuing`;
    complain(`upwind: ${why}; ${details}. Run upwind migrate again once the problem is resolved`);
    setJson({ applied: false, written });
    note({ written_count: written.length });
    return 1;
  };
  for (const edit of edits) {
    const stale = await staleness(projectDir, edit);
    if (stale !== undefined) {
      recordStage('changed-meanwhile');
      return await stopped(stale);
    }
    try {
      await replaceWhole(path.join(projectDir, edit.file), edit.after);
    } catch (error) {
      recordStage('write-failed');
      const why = error instanceof Error ? error.message : String(error);
      return await stopped(`${edit.file} could not be written (${why})`);
    }
    completed.push(edit);
  }
  const written = completed.map(({ file }) => file);
  setJson({ applied: true, written });
  note({ applied: true, written_count: written.length });
  say(`upwind: wrote ${written.join(', ')}`);
  return 0;
}

/** Whether the person said yes: `y` or `yes`, and nothing else. */
async function confirmed(io: MigrateIo, count: number): Promise<boolean> {
  const question = `Apply these changes to ${String(count)} ${count === 1 ? 'file' : 'files'}? [y/N] `;
  if (io.ask !== undefined) {
    return /^y(?:es)?$/iu.test((await io.ask(question)).trim());
  }
  using reader = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(?:es)?$/iu.test((await reader.question(question)).trim());
  } catch {
    // Closed before an answer — EOF, Ctrl+C: no.
    return false;
  }
}

/** Whether a question may be asked: a person at a terminal, not CI and not `--json`. */
function mayAsk(options: MigrateOptions, io: MigrateIo): boolean {
  if (options.json || options.dryRun || options.apply) {
    return false;
  }
  if (io.ask !== undefined) {
    return true;
  }
  return process.stdin.isTTY && process.stdout.isTTY && !ciOf(process.env).isCi;
}

/** What stops the migration, said: each reason, and what to run next where something follows. */
function stoppedBy(blockers: readonly Blocker[]): number {
  const unread = blockers.every(({ code }) => code === 'wrangler-unreadable');
  recordStage(unread ? 'wrangler-unread' : 'not-migratable');
  note({ blocker_codes: [...new Set(blockers.map(({ code }) => code))] });
  const [first] = blockers;
  setJson({
    // The first alone, as it was before there was a list of them.
    blocked: first?.message,
    blockers: toJson(blockers),
    next: blockers.flatMap(({ next }) => (next === undefined ? [] : [next])),
    applied: false,
  });
  for (const { message } of blockers) {
    complain(`upwind: ${message}; nothing was changed`);
  }
  return 1;
}

/** What is left to do, and what has to pass before the migration is done. */
function sayWhatFollows(
  left: readonly string[],
  next: readonly string[],
  deployPlan: ReturnType<typeof planning>,
): void {
  if (left.length > 0) {
    say();
    say('left for you');
    for (const [index, step] of left.entries()) {
      say(`  ${String(index + 1)}. ${step}`);
    }
  }
  say();
  say(
    `not done until these pass${left.length > 0 ? ', after the changes and the steps above' : ', after the changes'}:`,
  );
  for (const command of next) {
    say(`  ${command}`);
  }
  say('A build that succeeds is not a migration done: preview --check is what says so.');
  say(`before a first deploy, and only then: ${deployPlan.command} — ${deployPlan.note}`);
}

/** What `upwind migrate` exits with. */
export async function runMigrate(options: MigrateOptions, io: MigrateIo = {}): Promise<number> {
  const facts = await readProject(options.projectDir);
  const name = path.basename(options.projectDir);
  say(`upwind migrate: ${name} — read so far, and nothing written`);
  say();
  sayFacts(facts);
  setJson({
    project: toJson({
      ...facts,
      packageJson: undefined,
      nextConfig: undefined,
      gitignore: undefined,
    }),
  });
  // What was found and what was done, not only which flags asked for it: `--apply` on an app that
  // needs no change applies nothing, and one that is blocked neither.
  note({
    applied: false,
    next_support: facts.next.support,
    node_support: facts.node.support,
    has_open_next: facts.openNext.dependency || facts.openNext.config !== undefined,
  });
  const version = (await ownVersion()) ?? 'latest';
  const read = await readPlan(options.projectDir, facts, { command: 'migrate', version });
  if (read.blockers.length > 0) {
    return stoppedBy(read.blockers);
  }
  const { wrangler, plan, left } = read;
  if (wrangler !== undefined) {
    say();
    sayWrangler(wrangler);
  }
  say();
  const changes = changesOf(plan);
  sayEdits(changes);
  const webpack = buildsWithWebpack(facts.scripts['build']);
  const next = checks(facts.manager.name, options.projectDir, facts.buildDirectory, webpack);
  const deployPlan = planning(facts.manager.name, facts.buildDirectory, webpack);
  note({ change_count: plan.edits.length, manual_count: left.length });
  setJson({
    wrangler: toJson(wrangler ?? null),
    changes: toJson(changes),
    manual: toJson(left),
    next,
    deployPlan,
    applied: false,
  });
  sayWhatFollows(left, next, deployPlan);
  if (plan.edits.length === 0) {
    return 0;
  }
  say();
  if (options.apply) {
    return applyEdits(options.projectDir, plan.edits);
  }
  if (mayAsk(options, io) && (await confirmed(io, plan.edits.length))) {
    return applyEdits(options.projectDir, plan.edits);
  }
  say(
    options.dryRun
      ? 'upwind: a dry run: nothing was written'
      : 'upwind: nothing was written; `upwind migrate --apply` writes these changes',
  );
  return 0;
}
