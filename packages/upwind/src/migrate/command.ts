import { randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';

import { ciOf, note } from '@stayingupwind/telemetry';

import { recordStage } from '../diagnostics.ts';
import { ownVersion } from '../manifest.ts';
import { setJson, toJson } from '../output.ts';
import { printable } from '../printable.ts';
import type { MigrateOptions } from './args.ts';
import { type EditPlan, type FileEdit, lineDiff, planEdits } from './edits.ts';
import { readProjectFile } from './files.ts';
import { pnpmBuildsStep } from './pnpm.ts';
import { type Manager, type ProjectFacts, readProject } from './project.ts';
import { readWrangler, type WranglerItem, type WranglerReport } from './wrangler.ts';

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
 * written only where the file is still what was read, and each file is replaced whole, so a run
 * stopped part way leaves every file either as it was or as planned — and the person's own changes
 * to any of them as they made them.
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

/** How a package manager runs a package's binary, as a project installed with it does. */
function exec(manager: Manager, command: string): string {
  switch (manager) {
    case 'npm': {
      return `npx ${command}`;
    }
    case 'bun': {
      return `bunx ${command}`;
    }
    case 'pnpm':
    case 'yarn': {
      return `${manager} ${command}`;
    }
  }
}

/** Why there is nothing to migrate here, where there is not; nothing where there is. */
function blockerOf(facts: ProjectFacts): string | undefined {
  if (facts.packageJson === undefined) {
    return 'there is no package.json here that can be read: run upwind migrate in the Next.js app';
  }
  if (facts.workspaceRoot === '.' && facts.next.declared === undefined) {
    // A workspace's root that declares no Next.js is not the app, whether or not the app is found.
    const apps = facts.workspaceApps.map((app) => `\`upwind migrate ${app}\``).join(', ');
    const where = apps === '' ? 'in the app' : `in the app instead: ${apps}`;
    return `this is the root of a workspace, which declares no Next.js of its own; run it ${where}`;
  }
  if (facts.next.support === 'unsupported') {
    return facts.next.note;
  }
  return facts.node.support === 'unsupported' ? facts.node.note : undefined;
}

/** What the project brings from Vercel, in a few words. */
function vercelOf(facts: ProjectFacts): string {
  if (!facts.vercel.config) {
    return 'a linked project';
  }
  const jobs = facts.vercel.crons === 1 ? 'job' : 'jobs';
  return `vercel.json, with ${String(facts.vercel.crons)} cron ${jobs}, kept as it is — upwind reads its crons`;
}

function sayFacts(facts: ProjectFacts): void {
  say('project');
  say(`  Node.js: ${facts.node.note}`);
  say(`  Next.js: ${facts.next.note}`);
  say(`  package manager: ${facts.manager.name} (${facts.manager.from})`);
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

/** The `deploy.bindings` entries the ready items would be, as they are written in upwind.config.ts. */
function bindingsSnippet(items: readonly WranglerItem[]): string[] {
  const ready = items.filter((item) => item.readiness === 'ready' && item.binding !== undefined);
  if (ready.length === 0) {
    return [];
  }
  return [
    'add to upwind.config.ts, with each id from where it says:',
    '  export default {',
    '    deploy: {',
    '      bindings: {',
    ...ready.map((item) => `        ${item.name ?? 'BINDING'}: ${JSON.stringify(item.binding)},`),
    '      },',
    '    },',
    '  };',
  ];
}

function sayEdits(edits: readonly FileEdit[]): void {
  if (edits.length === 0) {
    say('changes: none — the files are as upwind needs them');
    return;
  }
  say(`changes (${String(edits.length)} ${edits.length === 1 ? 'file' : 'files'})`);
  for (const edit of edits) {
    say(`  ${edit.file}${edit.before === undefined ? ' (new)' : ''}`);
    for (const what of edit.what) {
      say(`    · ${what}`);
    }
    for (const line of lineDiff(edit.before, edit.after)) {
      say(`    ${line}`);
    }
  }
}

/** What is left once the edits are made: the person's steps, and the checks that say it is done. */
function remaining(
  facts: ProjectFacts,
  plan: EditPlan,
  wrangler: WranglerReport | undefined,
): string[] {
  const steps = [...plan.manual];
  const items = wrangler?.items ?? [];
  const snippet = bindingsSnippet(items);
  if (snippet.length > 0) {
    steps.push(snippet.join('\n     '));
  }
  const file = wrangler?.file ?? '';
  for (const item of items) {
    if (item.readiness === 'manual' || item.readiness === 'unsupported') {
      const named = item.name === undefined ? item.at : `${item.at} ${item.name}`;
      steps.push(`${file} ${named}: ${item.note}`);
    }
  }
  if (facts.openNext.contextCalls.length > 0) {
    steps.push(
      `replace OpenNext's getCloudflareContext() in ${facts.openNext.contextCalls.join(', ')} with \`import { env } from 'cloudflare:workers'\`, which a Function's bindings are read from`,
    );
  }
  return steps;
}

function checks(manager: Manager): string[] {
  return [
    `${manager} install`,
    exec(manager, 'upwind build'),
    exec(manager, 'upwind preview --check'),
    exec(manager, 'upwind deploy --dry-run'),
  ];
}

/**
 * Replace a file whole: a new file written beside it, then renamed over it. The new file's name is
 * random and it is made exclusively — never opened where something of that name is there already,
 * a link someone else put there among them — so what is written goes nowhere but the new file.
 */
async function replaceWhole(file: string, text: string): Promise<void> {
  const temporary = `${file}.upwind-migrate-${randomUUID()}`;
  try {
    await writeFile(temporary, text, { flag: 'wx' });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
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
  const now = await textNow(path.join(projectDir, edit.file));
  if (typeof now === 'object') {
    // A file that cannot be read is not one this replaces: what it holds was never seen.
    return `${edit.file} could not be read (${now.unreadable})`;
  }
  return now === edit.before ? undefined : `${edit.file} changed since it was read`;
}

/**
 * Write the edits, each only where its file is still as it was read: all are checked before any is
 * written, and each again just before it is. What was written before a write stopped is said, and
 * the rest are left as they are.
 */
async function applyEdits(projectDir: string, edits: readonly FileEdit[]): Promise<number> {
  for (const edit of edits) {
    const stale = await staleness(projectDir, edit);
    if (stale !== undefined) {
      recordStage('changed-meanwhile');
      complain(`upwind: ${stale}, so nothing was written; run upwind migrate again`);
      return 1;
    }
  }
  const written: string[] = [];
  const stopped = (why: string): number => {
    const done = written.length === 0 ? 'nothing was written' : `written: ${written.join(', ')}`;
    complain(
      `upwind: ${why}; ${done}, and the rest is as it was — run upwind migrate again once it can be`,
    );
    setJson({ applied: false, written });
    note({ written_count: written.length });
    return 1;
  };
  for (const edit of edits) {
    const stale = await staleness(projectDir, edit);
    if (stale !== undefined) {
      recordStage('changed-meanwhile');
      return stopped(stale);
    }
    try {
      await replaceWhole(path.join(projectDir, edit.file), edit.after);
    } catch (error) {
      recordStage('write-failed');
      const why = error instanceof Error ? error.message : String(error);
      return stopped(`${edit.file} could not be written (${why})`);
    }
    written.push(edit.file);
  }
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
  const blocked = blockerOf(facts);
  if (blocked !== undefined) {
    recordStage('not-migratable');
    setJson({ blocked });
    complain(`upwind: ${blocked}; nothing was changed`);
    return 1;
  }
  const wranglerRead = await readWrangler(options.projectDir);
  if (wranglerRead !== undefined && 'why' in wranglerRead) {
    recordStage('wrangler-unread');
    setJson({ blocked: wranglerRead.why });
    complain(`upwind: ${wranglerRead.why}; nothing was changed`);
    return 1;
  }
  const wrangler = wranglerRead?.report;
  if (wrangler !== undefined) {
    say();
    sayWrangler(wrangler);
  }
  const version = (await ownVersion()) ?? '';
  const plan = planEdits(facts, version);
  say();
  sayEdits(plan.edits);
  // Answered before the install the next steps start with: pnpm 11 and later stop it otherwise.
  const builds = await pnpmBuildsStep(options.projectDir, facts);
  const left = [...(builds === undefined ? [] : [builds]), ...remaining(facts, plan, wrangler)];
  const manager = facts.manager.name;
  note({ change_count: plan.edits.length, manual_count: left.length });
  setJson({
    wrangler: toJson(wrangler ?? null),
    changes: toJson(
      plan.edits.map((edit) => {
        return {
          file: edit.file,
          created: edit.before === undefined,
          what: edit.what,
          diff: lineDiff(edit.before, edit.after),
        };
      }),
    ),
    manual: left,
    next: checks(manager),
    applied: false,
  });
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
  for (const command of checks(manager)) {
    say(`  ${command}`);
  }
  say(
    'A build that succeeds is not a migration done: preview --check and deploy --dry-run are what say so.',
  );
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
