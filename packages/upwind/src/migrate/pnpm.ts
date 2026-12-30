import path from 'node:path';

import { parse } from 'yaml';

import { isRecord, readProjectFile } from './files.ts';
import { manifestOf, type ProjectFacts } from './project.ts'; // oxlint-disable-line import/no-cycle -- existing cycle, see CONTRIBUTING.md

/**
 * The build scripts an app installed with pnpm has to answer once it depends on upwind. pnpm runs no
 * dependency's install script it was not told it may, and from pnpm 11 it refuses to finish an
 * install while any is left asking (`ERR_PNPM_IGNORED_BUILDS`). upwind brings two that ask: esbuild,
 * whose script puts its platform binary in place for Wrangler, and workerd, whose script only copies
 * a binary Miniflare finds without it. These are create-upwind's answers, and this repository's.
 *
 * migrate does not write YAML: where the answers are missing, it names them as a step of the
 * person's, in the file pnpm reads its settings from.
 */
const ANSWERS: readonly (readonly [string, boolean])[] = [
  ['esbuild', true],
  ['workerd', false],
];

const FILE = 'pnpm-workspace.yaml';
/** From this pnpm on, `allowBuilds` alone answers: the lists pnpm 10 read are not read any more. */
const ALLOW_BUILDS_ALONE = 11;

export type Settings = Readonly<Record<string, unknown>>;

/**
 * The settings the file holds, read as pnpm reads them — pnpm 11 with this very library, where only
 * `true` and `false` are booleans, in a file that says it is YAML 1.1 as well. A file is
 * `unreadable` that is not one of the project's own (`readProjectFile`), or that pnpm stops at as
 * well: a syntax error, a key said twice, a second document, anything but a mapping at the top.
 */
export async function settingsIn(file: string): Promise<Settings | 'absent' | 'unreadable'> {
  try {
    const text = await readProjectFile(file);
    const value: unknown = parse(text, { merge: true, schema: 'core', logLevel: 'error' }) ?? {};
    return isRecord(value) ? value : 'unreadable';
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT'
      ? 'absent'
      : 'unreadable';
  }
}

/**
 * The builds of `names` the lists pnpm 10 read answer: those `onlyBuiltDependencies` or
 * `ignoredBuiltDependencies` names, and every one where there is a `neverBuiltDependencies`, beside
 * which pnpm 10 runs each build it does not name — and refuses an `allowBuilds`.
 */
function listedIn(settings: Settings, names: readonly string[]): unknown[] {
  if (Array.isArray(settings['neverBuiltDependencies'])) {
    return [...names];
  }
  return [settings['onlyBuiltDependencies'], settings['ignoredBuiltDependencies']]
    .filter((list) => Array.isArray(list))
    .flat();
}

/**
 * The packages `allowBuilds` answers. Only `true` or `false` is an answer: pnpm writes `set this to
 * true or false` beside a build nobody answered, and still stops the install at it.
 */
function allowedIn({ allowBuilds }: Settings): string[] {
  return isRecord(allowBuilds)
    ? Object.keys(allowBuilds).filter((name) => typeof allowBuilds[name] === 'boolean')
    : [];
}

/**
 * The pnpm a manifest pins: the version or the range `devEngines.packageManager` names, which pnpm
 * goes by from 11, ahead of `packageManager`.
 */
function pinnedPnpm({ devEngines, packageManager }: Settings): unknown {
  const engines: unknown[] = isRecord(devEngines) ? [devEngines['packageManager']].flat() : [];
  const engine = engines.filter((one) => isRecord(one)).find((one) => one['name'] === 'pnpm');
  return (
    engine?.['version'] ??
    (typeof packageManager === 'string' ? /^pnpm@(.+)$/u.exec(packageManager)?.[1] : undefined)
  );
}

/**
 * Whether the pnpm a manifest pins reads the lists; `undefined` for one that pins none. A range goes
 * by the first version it starts from, not one it stops short of (`<11`): one that may take either
 * (`>=10`) is pnpm 10's in an app that has the lists, as pnpm 11 would have stopped at the builds
 * they alone answer.
 */
function readsLists(manifest: Settings | undefined): boolean | undefined {
  const pinned = manifest === undefined ? undefined : pinnedPnpm(manifest);
  // `>= 11` and `< 11` are written with a space as well.
  const range = typeof pinned === 'string' ? pinned.replaceAll(/([<=>])\s+/gu, '$1') : '';
  const from = range.split(' ').find((version) => !version.startsWith('<'));
  const major = /\d+/u.exec(from ?? '')?.[0];
  return major === undefined ? undefined : Number(major) < ALLOW_BUILDS_ALONE;
}

/** `answers` as they are written in the file. */
function wordsOf(answers: typeof ANSWERS): string {
  return answers.map(([name, runs]) => `\`${name}: ${String(runs)}\``).join(' and ');
}

/**
 * The step that answers the build scripts upwind brings, for an app installed with pnpm whose
 * settings leave any of them unanswered; nothing where they are answered, or pnpm is not the manager.
 * The settings are read where pnpm reads them: the workspace's `pnpm-workspace.yaml` for an app
 * inside one, the app's own otherwise.
 */
export async function pnpmBuildsStep(
  projectDir: string,
  facts: ProjectFacts,
): Promise<string | undefined> {
  if (facts.manager.name !== 'pnpm') {
    return undefined;
  }
  const workspace = facts.workspaceRoot ?? '.';
  const file = path.join(workspace, FILE);
  const settings = await settingsIn(path.join(projectDir, file));
  if (settings === 'unreadable') {
    return `before you install: ${file} could not be read as settings, so nothing says whether it answers the build scripts upwind brings — it has to say ${wordsOf(ANSWERS)} under \`allowBuilds:\`, or pnpm 11 and later stop the install`;
  }
  const held = settings === 'absent' ? {} : settings;
  if (held['dangerouslyAllowAllBuilds'] === true) {
    return undefined;
  }
  const root = (await manifestOf(path.join(projectDir, workspace)))?.value;
  // With no pnpm pinned the lists count: an app that has them runs one that reads them.
  const reads = readsLists(root) ?? readsLists(facts.packageJson?.value) ?? true;
  // pnpm 10 read them from the root manifest's own `pnpm` too, a list there in place of the file's.
  const own = isRecord(root?.['pnpm']) ? root['pnpm'] : {};
  const names = ANSWERS.map(([name]) => name);
  const listed = new Set(reads ? listedIn({ ...held, ...own }, names) : []);
  const allowed = allowedIn(held);
  const missing = ANSWERS.filter(([name]) => !allowed.includes(name) && !listed.has(name));
  if (missing.length === 0) {
    return undefined;
  }
  const where =
    settings === 'absent'
      ? `create ${file} with \`packages: []\` and, under \`allowBuilds:\`, ${wordsOf(missing)}`
      : `set ${wordsOf(missing)} under \`allowBuilds:\` in ${file} (adding \`allowBuilds:\` only if it has none)`;
  return `before you install: pnpm 11 and later stop an install at a build script nobody answered, and upwind brings these — ${where}. esbuild's script puts its binary in place for Wrangler; workerd's only copies one Miniflare finds without it. create-upwind writes the same`;
}
