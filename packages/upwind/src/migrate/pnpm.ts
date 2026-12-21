import path from 'node:path';

import { parse as parseYaml } from 'yaml';

import { readProjectFile } from './files.ts';
import type { ProjectFacts } from './project.ts';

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
/** Bound YAML alias expansion when reading an untrusted checkout's `pnpm-workspace.yaml`. */
const MAX_ALIAS_COUNT = 25;

/** Parse `pnpm-workspace.yaml` into a `Map` (avoiding prototype-key issues), or nothing if unreadable. */
function readWorkspaceMap(yaml: string): Map<unknown, unknown> | undefined {
  try {
    const parsed: unknown = parseYaml(yaml, {
      logLevel: 'silent',
      mapAsMap: true,
      maxAliasCount: MAX_ALIAS_COUNT,
      uniqueKeys: false,
    });
    return parsed instanceof Map ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Record package names from `allowBuilds` where each entry holds a boolean or string decision. */
function addAllowBuilds(allowBuilds: unknown, names: Set<string>): void {
  if (!(allowBuilds instanceof Map)) {
    return;
  }
  for (const [key, value] of allowBuilds) {
    if (typeof key === 'string' && (typeof value === 'boolean' || typeof value === 'string')) {
      names.add(key);
    }
  }
}

/** Record package names from pnpm 10's `*BuiltDependencies` lists. */
function addBuiltLists(workspace: Map<unknown, unknown>, names: Set<string>): void {
  for (const [key, value] of workspace) {
    if (typeof key !== 'string' || !key.endsWith('BuiltDependencies') || !Array.isArray(value)) {
      continue;
    }
    for (const item of value) {
      if (typeof item === 'string') {
        names.add(item);
      }
    }
  }
}

/** The packages a `pnpm-workspace.yaml` answers: `allowBuilds` keys and `*BuiltDependencies` items. */
function answeredIn(workspace: Map<unknown, unknown> | undefined): Set<string> {
  const names = new Set<string>();
  if (workspace === undefined) {
    return names;
  }
  addAllowBuilds(workspace.get('allowBuilds'), names);
  addBuiltLists(workspace, names);
  return names;
}

/** The packages a manifest's `pnpm` field answers, in the lists pnpm 10 read from there. */
function answeredInManifest(facts: ProjectFacts): string[] {
  const settings = facts.packageJson?.value['pnpm'];
  if (typeof settings !== 'object' || settings === null) {
    return [];
  }
  return Object.entries(settings).flatMap(([key, value]) => {
    return key.endsWith('BuiltDependencies') && Array.isArray(value)
      ? value.filter((name): name is string => typeof name === 'string')
      : [];
  });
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
  let yaml = '';
  let present = true;
  try {
    yaml = await readProjectFile(path.join(projectDir, file));
  } catch (error) {
    // Only a file that is not there is one to create: one there and unread is added to, as it is.
    present = !(error instanceof Error && 'code' in error && error.code === 'ENOENT');
  }
  const workspaceMap = readWorkspaceMap(yaml);
  if (workspaceMap?.get('dangerouslyAllowAllBuilds') === true) {
    return undefined;
  }
  const answered = answeredIn(workspaceMap);
  for (const name of answeredInManifest(facts)) {
    answered.add(name);
  }
  const missing = ANSWERS.filter(([name]) => !answered.has(name));
  if (missing.length === 0) {
    return undefined;
  }
  const entries = missing.map(([name, runs]) => `\`${name}: ${String(runs)}\``).join(' and ');
  const where = present
    ? `add ${entries} under \`allowBuilds:\` in ${file} (adding \`allowBuilds:\` only if it has none)`
    : `create ${file} with \`packages: []\` and, under \`allowBuilds:\`, ${entries}`;
  return `before you install: pnpm 11 and later stop an install at a build script nobody answered, and upwind brings these — ${where}. esbuild's script puts its binary in place for Wrangler; workerd's only copies one Miniflare finds without it. create-upwind writes the same`;
}
