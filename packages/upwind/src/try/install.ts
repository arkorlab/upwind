import path from 'node:path';

import { exists, readText } from '../migrate/files.ts';
import { lineDiff } from '../migrate/line-diff.ts';
import type { Manager } from '../migrate/manager.ts';
import { manifestOf } from '../migrate/project.ts';
import type { Environment } from './environment.ts';
import { run } from './programs.ts';
import type { Change, Step } from './report.ts';

/**
 * The install of the copy, with the project's own package manager at the version it pins: the one on
 * this machine where it can be run in the project, else the same one through `npx`. The lockfile is
 * the project's, taking in the two packages the edits add, and nothing else is asked to change.
 */

const PROBE_MS = 60_000;

const LEAVE_BUILDS = '--config.strictDepBuilds=false';

/** The install itself, by manager: none stops at the lockfile having to take the two packages. */
const INSTALL: Readonly<Record<Manager, readonly string[]>> = {
  bun: ['install'],
  npm: ['install', '--no-audit', '--no-fund'],
  // A build script nobody has answered for is left unrun, rather than stopping the install: which
  // to allow is a step of the migration, and none that upwind brings has to run for it to work.
  pnpm: ['install', '--no-frozen-lockfile', LEAVE_BUILDS],
  yarn: ['install'],
};

/** The version of the manager a manifest pins in `packageManager`: exact, as that field has it. */
function pinnedIn(
  manifest: Readonly<Record<string, unknown>> | undefined,
  manager: Manager,
): string | undefined {
  const pinned = manifest?.['packageManager'];
  const [, name, version] =
    typeof pinned === 'string' ? (/^(\w+)@(\d[\w.-]*)/u.exec(pinned) ?? []) : [];
  return name === manager ? version : undefined;
}

/** How a manager of a version is run where this machine has none that will: from the registry. */
function throughNpx(manager: Manager, version: string | undefined): string[] {
  // Yarn is another package from its second version on.
  const modern = manager === 'yarn' && version !== undefined && !version.startsWith('1.');
  const name = modern ? '@yarnpkg/cli-dist' : manager;
  return ['--yes', '--package', `${name}@${version ?? 'latest'}`, '--', manager];
}

export interface Install {
  readonly command: string;
  readonly args: readonly string[];
}

/** The command that installs `root`, where the app at `within` is. */
export async function installOf(
  manager: Manager,
  at: { readonly root: string; readonly within: string },
  asking: { readonly env: Environment; readonly signal: AbortSignal },
): Promise<Install> {
  const args = INSTALL[manager];
  const probe = await run({
    command: manager,
    args: ['--version'],
    cwd: at.root,
    timeoutMs: PROBE_MS,
    launcher: true,
    ...asking,
  });
  const manifests = [
    await manifestOf(at.root),
    await manifestOf(path.join(at.root, at.within)),
  ].map((manifest) => pinnedIn(manifest?.value, manager));
  const version = manifests.find((pinned) => pinned !== undefined);
  // Asked in the project, pnpm, Yarn and Corepack say the version it pins, which they switch to.
  const here = probe.exitCode === 0 ? probe.stdout.trim() : undefined;
  if (here !== undefined && (version === undefined || version === here)) {
    return { command: manager, args };
  }
  return { command: 'npx', args: [...throughNpx(manager, version), ...args] };
}

/** A failure of one of the run's programs this can name, by what the program wrote. */
export interface Known {
  readonly code: string;
  readonly hint: string;
  /** Whether the owner has to decide before another run can end otherwise. */
  readonly needsDecision: boolean;
  /** Whether the same run may pass at another time, with nothing changed. */
  readonly retryable: boolean;
}

const KNOWN: readonly (Known & { readonly wrote: RegExp })[] = [
  {
    code: 'release-too-new',
    wrote: /NO_MATURE_MATCHING_VERSION|minimumReleaseAge|npmMinimalAgeGate|quarantine/iu,
    hint: 'the project installs no release younger than an age it sets, and upwind or a package it needs is younger: wait until it is old enough, or have the owner exempt it',
    needsDecision: true,
    retryable: false,
  },
  {
    code: 'registry-refused',
    wrote: /\b(?:E401|E403|ERR_PNPM_FETCH_40[13]|YN0041)\b|Failed to replace env in config/u,
    hint: 'a registry asks for a login this run was not given: it passes no token of the shell on. A login kept in ~/.npmrc is used',
    needsDecision: true,
    retryable: false,
  },
  {
    code: 'network',
    wrote: /\b(?:ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ERR_SOCKET_TIMEOUT)\b/u,
    hint: 'the network did not answer: run it again once it does',
    needsDecision: false,
    retryable: true,
  },
  {
    code: 'peer-conflict',
    wrote: /\b(?:ERESOLVE|ERR_PNPM_PEER_DEP_ISSUES)\b/u,
    hint: 'two packages ask for versions of a third that do not go together, which the log names: the owner decides which to change',
    needsDecision: true,
    retryable: false,
  },
  {
    code: 'engine',
    wrote: /\b(?:EBADENGINE|ERR_PNPM_UNSUPPORTED_ENGINE)\b|engine "node" is incompatible/u,
    hint: 'a package, or the project itself, asks for another version of Node.js or of the package manager than this run has, which the log names',
    needsDecision: false,
    retryable: false,
  },
  {
    code: 'disk-full',
    wrote: /\bENOSPC\b/u,
    hint: 'the disk is full: the copy, its dependencies and its build need room in the temporary directory (TMPDIR names another)',
    needsDecision: false,
    retryable: false,
  },
];

/** What an install or a copy wrote went wrong, where this can tell. */
export function knownFailure(log: string): Known | undefined {
  return knownIn(log, KNOWN);
}

/**
 * The same of a build or a check, which run the app's own code: of what fails an install only a full
 * disk means the same there. A connection refused, say, is a database that is not running.
 */
export function knownBuildFailure(log: string): Known | undefined {
  return knownIn(
    log,
    KNOWN.filter(({ code }) => code === 'disk-full'),
  );
}

function knownIn(
  log: string,
  failures: readonly (Known & { readonly wrote: RegExp })[],
): Known | undefined {
  const known = failures.find(({ wrote }) => wrote.test(log));
  if (known === undefined) {
    return undefined;
  }
  const { code, hint, needsDecision, retryable } = known;
  return { code, hint, needsDecision, retryable };
}

/** Why an install that ended well left nothing `upwind` can build with, where it did. */
export async function uninstalled(root: string, within: string): Promise<Known | undefined> {
  const dirs = new Set([path.join(root, within), root]);
  for (const dir of dirs) {
    if (await exists(path.join(dir, 'node_modules'))) {
      return undefined;
    }
  }
  const plugged = await exists(path.join(root, '.pnp.cjs'));
  return {
    code: 'no-node-modules',
    hint: plugged
      ? 'Yarn installs this project without a node_modules (Plug’n’Play), which upwind needs: `nodeLinker: node-modules` in .yarnrc.yml gives it one, and is the owner’s to choose'
      : 'the install left no node_modules, which upwind needs',
    needsDecision: true,
    retryable: false,
  };
}

/**
 * An install that left build scripts unrun, as what it was: the project's own `pnpm install` stops
 * where this one went on, and a report that called that one well would be wrong.
 */
export function asRun(step: Step, log: string): Step {
  return /^.*Ignored build scripts:/mu.test(log)
    ? {
        ...step,
        command: `${step.command} ${LEAVE_BUILDS}`,
        note: `without that setting, pnpm 11 and later stop it until \`allowBuilds\` answers for the build scripts it left unrun`,
      }
    : step;
}

/** Where a manager keeps settings of its own, which an install may add to. */
const SETTINGS = ['.yarnrc.yml', 'package.json', 'pnpm-workspace.yaml'];

/** The settings of the copy as they are now. */
export async function settingsOf(root: string): Promise<ReadonlyMap<string, string | undefined>> {
  const texts = new Map<string, string | undefined>();
  for (const file of SETTINGS) {
    texts.set(file, await readText(path.join(root, file)));
  }
  return texts;
}

/** What the install wrote into them, as it would into the project's: files relative to the app. */
export async function writtenBy(
  command: string,
  before: ReadonlyMap<string, string | undefined>,
  at: { readonly root: string; readonly app: string },
): Promise<Change[]> {
  const after = await settingsOf(at.root);
  return [...after].flatMap(([file, text]) => {
    const old = before.get(file);
    if (text === undefined || text === old) {
      return [];
    }
    const diff = lineDiff(old, text);
    const lines = diff
      .filter((line) => /^[+-]/u.test(line))
      .map((line) => line.replaceAll(/\s+/gu, ' '));
    const what = `written by \`${command}\` itself, as it would be in the project: ${lines.join(' ')}`;
    const created = old === undefined;
    return [{ file: path.relative(at.app, path.join(at.root, file)), created, what: [what], diff }];
  });
}
