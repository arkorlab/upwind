import path from 'node:path';
import { styleText } from 'node:util';

import { activeTelemetry, ciOf, note } from '@stayingupwind/telemetry';

import { refreshAgentRules, writeAgentRules } from './agents.ts';
import type { CreateRequest } from './args.ts';
import {
  commitAll,
  type CommitResult,
  describeGit,
  FIRST_COMMIT,
  initRepository,
  type InitResult,
} from './git.ts';
import { writeManifest } from './manifest.ts';
import { nameProblem } from './name.ts';
import {
  detectPackageManager,
  install,
  type PackageManager,
  runCommand,
} from './package-manager.ts';
import {
  ALLOW_BUILDS_HINT,
  enclosingWorkspace,
  FILE_NAME,
  workspaceSettings,
  writePnpmSettings,
} from './pnpm.ts';
import { askDirectory } from './prompt.ts';
import { conflictsIn, copyTemplate, retellReadme } from './template.ts';

/**
 * One run: a directory with a Next.js application in it that upwind can run.
 *
 * The order is the order a developer would do it in. Everything that can be refused is refused
 * before anything is written — a name npm would not take, a directory with something in it — so a
 * run either leaves an application or leaves nothing.
 *
 * The repository is started once the files are written, before the install, so that an install
 * that fails leaves a repository to commit to rather than none (`git.ts`). The first commit comes
 * after the install so the lockfile is in it: the point of a lockfile is the install somebody else
 * does from it, and one that arrives a commit late is one that arrives after the first person
 * cloned it. The agent rules are between the two for the same reason and the other way round —
 * written from what this release knows, corrected by the Next.js that actually arrived, and only
 * then committed.
 */

const DEFAULT_DIRECTORY = 'my-upwind-app';
/** How many of the things in the way to name before saying "and others". */
const CONFLICTS_SHOWN = 5;

function refuseConflicts(target: string, conflicts: readonly string[]): never {
  const shown = conflicts.slice(0, CONFLICTS_SHOWN).join(', ');
  const rest =
    conflicts.length > CONFLICTS_SHOWN ? `, and ${conflicts.length - CONFLICTS_SHOWN} more` : '';
  const advice = ['Choose an empty directory for a new app. No files were changed.'];
  if (conflicts.includes('package.json')) {
    advice.push(
      'If the last install failed, fix the error and rerun just the install in that directory with the same package manager.',
      'To add Upwind to an existing Next.js app, see https://upwind.surf/docs/get-started/existing-app',
    );
  }
  throw new Error(
    [`${target} already has something in it (${shown}${rest})`, ...advice].join('\n'),
  );
}

/** The POSIX word formatter keeps paths beginning with a dash out of option parsing. */
const ESCAPED_QUOTE = String.raw`'\''`;
const PLAIN = /^[\w+,./:=@-]+$/u;

/** Windows next steps explicitly target PowerShell, including its smart single-quote delimiters. */
export function directoryCommand(
  value: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === 'win32') {
    const literal = value.replaceAll(/['\u{2018}-\u{201B}]/gu, (quote) => quote + quote);
    return `Set-Location -LiteralPath '${literal}'`;
  }
  const safe = value.startsWith('-') ? `./${value}` : value;
  const word = PLAIN.test(safe) ? safe : `'${safe.replaceAll("'", () => ESCAPED_QUOTE)}'`;
  return `cd ${word}`;
}

/** A terminal with an explicitly non-Unicode locale can't display the dolphin. */
function supportsDolphin(env: NodeJS.ProcessEnv): boolean {
  const locale = [env['LC_ALL'], env['LC_CTYPE'], env['LANG']].find(Boolean) ?? '';
  return (
    !/^(?:C|POSIX)$/iu.test(locale) && (!locale.includes('.') || /\.utf-?8(?:@|$)/iu.test(locale))
  );
}

function printNextSteps(options: {
  readonly target: string;
  readonly manager: PackageManager;
  readonly installed: boolean;
  readonly init: InitResult;
  readonly commit: CommitResult;
}): void {
  const { manager, target } = options;
  const env = process.env;
  const terminal = process.stdout.isTTY && env['TERM'] !== 'dumb' && !ciOf(env).isCi;
  const mark = terminal && supportsDolphin(env) ? '🐬 ' : '';
  const color = terminal && (env['NO_COLOR'] ?? '') === '';
  const heading = (text: string): void => {
    console.log(color ? styleText('bold', text) : text);
  };
  const command = (text: string): void => {
    console.log(`  ${color ? styleText('cyan', text) : text}`);
  };
  console.log('');
  heading(`${mark}Created ${path.basename(target)}.`);
  if (!terminal) console.log('');
  for (const line of describeGit(options.init, options.commit)) {
    console.log(line);
  }
  console.log('');
  heading(terminal ? 'Start your Next.js dev server' : 'Next:');
  const where = path.relative(process.cwd(), target);
  if (where !== '') {
    if (process.platform === 'win32') console.log('  # PowerShell');
    command(directoryCommand(where));
  }
  if (!options.installed) {
    // Nothing was installed, so `dev` would be a command that is not there yet.
    command(`${manager} install`);
  }
  command(runCommand(manager, 'dev'));
  if (terminal) {
    console.log('Open /__upwind on the same port to check Upwind.');
    console.log('');
    heading('Try Workers locally');
    console.log('Stop dev with Ctrl-C first. No login needed.');
  } else {
    console.log('');
    console.log(
      'That starts your usual Next.js dev server. Open /__upwind on the same port to check Upwind.',
    );
    console.log('');
    console.log(
      'Want to try it on Workers? Stop dev with Ctrl-C and run these locally. No login needed.',
    );
  }
  command(runCommand(manager, 'build'));
  command(runCommand(manager, 'preview'));
  const check = runCommand(manager, 'preview', '--check');
  console.log(
    terminal
      ? `Quick check? After the build, run \`${check}\`.`
      : `For a quick check without a browser, run \`${check}\` after the build.`,
  );
}

/**
 * pnpm's settings, so that its install runs (`pnpm.ts`) — except inside a pnpm workspace, whose own
 * settings govern the install and are not this program's to write. The workspace, where there is one.
 */
async function preparePnpm(manager: PackageManager, target: string): Promise<string | undefined> {
  if (manager !== 'pnpm') {
    return undefined;
  }
  const workspace = await enclosingWorkspace(target);
  if (workspace === undefined) {
    await writePnpmSettings(target);
  }
  note({ in_pnpm_workspace: workspace !== undefined });
  return workspace;
}

async function installProject(
  manager: PackageManager,
  target: string,
  workspace: string | undefined,
): Promise<void> {
  console.log('');
  console.log(`Installing dependencies with ${manager}. The first install can take a minute.`);
  note({ stage: 'installing' });
  const installStartedAt = Date.now();
  try {
    await install(manager, target);
  } catch (error) {
    if (manager !== 'pnpm' || !(error instanceof Error)) {
      throw error;
    }
    // The likeliest reason, and one fixed in a line: an answer for each package pnpm names, never
    // one that lets every dependency run its scripts.
    const hint =
      workspace === undefined
        ? `If pnpm stopped at ERR_PNPM_IGNORED_BUILDS, answer each package it names under \`allowBuilds\` in ${FILE_NAME}: true to run its build script, false to skip it.`
        : `If pnpm refused to run dependencies' build scripts, put ${ALLOW_BUILDS_HINT} in ${workspaceSettings(workspace)}.`;
    throw new Error(`${error.message} ${hint}`, { cause: error });
  }
  note({ install_ms: Date.now() - installStartedAt });
}

/**
 * The Next.js that just arrived may word its agent rules differently from the one this release was
 * built against, and from 16.5 keeps the upgrade-reminder block beside them, which this release's
 * text does not carry. It is the one the project will run, so it writes both (`agents.ts`).
 */
async function refreshRules(target: string): Promise<void> {
  const asked = await refreshAgentRules(target);
  note({ agent_rules_refreshed: asked });
  if (!asked) {
    // Said rather than swallowed, because the commonest reason is a whole package manager — a Yarn
    // Plug'n'Play install keeps its packages zipped where this process cannot read them — and a
    // scaffolder that quietly kept its own copy of somebody else's text would be found out by a
    // diff, months later, in a project nobody had touched.
    console.log('');
    console.log(
      "AGENTS.md holds create-upwind's own copy of Next.js's agent rules: this project's",
    );
    console.log(
      'Next.js could not be reached to write its own. The first `upwind dev` brings it up to date.',
    );
  }
}

export async function create(request: CreateRequest): Promise<void> {
  note({
    directory_given: request.directory !== undefined,
    install: request.install,
    git: request.git,
    agents_md: request.agentsMd,
    package_manager_asked: request.packageManager,
  });
  const directory = request.directory ?? (await askDirectory(DEFAULT_DIRECTORY));
  note({ directory_is_default: directory === DEFAULT_DIRECTORY });
  const target = path.resolve(directory);
  const name = path.basename(target);
  const problem = nameProblem(name);
  if (problem !== undefined) {
    note({ stage: 'refused-name' });
    throw new Error(`\`${name}\` ${problem}`);
  }
  const conflicts = await conflictsIn(target);
  if (conflicts.length > 0) {
    note({ stage: 'conflicts', conflict_count: conflicts.length });
    refuseConflicts(target, conflicts);
  }
  const manager = request.packageManager ?? detectPackageManager();
  note({ package_manager_used: manager, stage: 'writing' });
  console.log(`Let's set up a Next.js app with Upwind in ${target}.`);
  if (request.git) {
    console.log(
      "If you're outside a Git repo, we'll start one here and try to make the first commit.",
    );
  }
  await copyTemplate(target);
  await retellReadme(target, manager);
  await writeManifest(target, name);
  if (request.agentsMd) {
    await writeAgentRules(target);
  }
  const workspace = await preparePnpm(manager, target);
  const init: InitResult = request.git
    ? await initRepository(target)
    : { kind: 'skipped', reason: 'disabled' };
  note({ git_init: init.kind === 'initialized' ? init.kind : init.reason });
  if (request.install) {
    try {
      await installProject(manager, target, workspace);
    } catch (error) {
      // The files and the repository stay: what is left is the install and the commit, said here.
      note({ stage: 'install-failed' });
      printUnfinished({ target, manager, init });
      throw error;
    }
    if (request.agentsMd) {
      await refreshRules(target);
    }
  }
  const commit: CommitResult =
    init.kind === 'initialized'
      ? await commitAll(target)
      : { kind: 'skipped', reason: 'no-repository' };
  // The application as it was written — its Next.js, its manager's lockfile — on what is reported.
  activeTelemetry()?.project(target);
  note({
    stage: 'created',
    committed: commit.kind === 'committed',
    git_commit: commit.kind === 'failed' ? commit.reason : commit.kind,
  });
  printNextSteps({ target, manager, installed: request.install, init, commit });
}

/**
 * What a run whose install failed says before its error: that the files are written and what became
 * of the repository, and the commands that finish what it did not — never that it succeeded.
 */
function printUnfinished(options: {
  readonly target: string;
  readonly manager: PackageManager;
  readonly init: InitResult;
}): void {
  const { manager, target, init } = options;
  console.error('');
  console.error(`${path.basename(target)} was written, but the install did not finish.`);
  const git = describeGit(init, { kind: 'skipped', reason: 'install-failed' });
  for (const line of git) {
    console.error(line);
  }
  console.error('');
  console.error(
    'Fix the install error above, then resume here without running create-upwind again:',
  );
  const where = path.relative(process.cwd(), target);
  if (where !== '') {
    console.error(`  ${directoryCommand(where)}`);
  }
  console.error(`  ${manager} install`);
  if (init.kind === 'initialized') {
    console.error(`  git add -A && git commit -m "${FIRST_COMMIT}"`);
  }
  console.error(`  ${runCommand(manager, 'dev')}`);
  console.error('');
}
