import path from 'node:path';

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
/** Where an `allowBuilds` block opens. */
const ALLOW_BUILDS = /^allowBuilds:[\t ]*$/u;
/** A key under it, quoted or not: `  esbuild: true`, `  '@scope/name': false`. */
const ENTRY = /^\s+['"]?([\w@./-]+)['"]?:/u;
/** An item of a list, quoted or not, as pnpm 10's `onlyBuiltDependencies` and its kin are written. */
const ITEM = /^\s*-\s+['"]?([\w@./-]+)['"]?\s*$/u;

/** The packages a `pnpm-workspace.yaml` answers: `allowBuilds` keys and the items of its lists. */
function answeredIn(yaml: string): Set<string> {
  const names = new Set<string>();
  let inAllowBuilds = false;
  for (const line of yaml.split('\n')) {
    if (/^\S/u.test(line)) {
      inAllowBuilds = ALLOW_BUILDS.test(line);
      continue;
    }
    const name = (inAllowBuilds ? ENTRY.exec(line) : undefined)?.[1] ?? ITEM.exec(line)?.[1];
    if (name !== undefined) {
      names.add(name);
    }
  }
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
  if (/^dangerouslyAllowAllBuilds:\s*true\b/mu.test(yaml)) {
    return undefined;
  }
  const answered = answeredIn(yaml);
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
