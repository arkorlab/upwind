import path from 'node:path';

import { exists, isRecord, readText, recordIn } from './files.ts';

/** The package manager a project is installed with, by what its manifest says, else its lockfile. */

export type Manager = 'bun' | 'npm' | 'pnpm' | 'yarn';

const LOCKFILES: readonly (readonly [string, Manager])[] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['yarn.lock', 'yarn'],
  ['package-lock.json', 'npm'],
];
const NAMED = /^(bun|npm|pnpm|yarn)(?:@|$)/u;

/** The manager a manifest names: in `packageManager`, else in `devEngines.packageManager`. */
function namedIn(
  manifest: Readonly<Record<string, unknown>> | undefined,
): { readonly name: Manager; readonly from: string } | undefined {
  const engines = isRecord(manifest?.['devEngines']) ? manifest['devEngines'] : {};
  // A list there names several the project takes: its lockfile says which it has.
  const engine = engines['packageManager'];
  const named = [
    ['packageManager', manifest?.['packageManager']],
    ['devEngines.packageManager', isRecord(engine) ? engine['name'] : undefined],
  ] as const;
  for (const [from, value] of named) {
    const name = typeof value === 'string' ? NAMED.exec(value)?.[1] : undefined;
    if (name !== undefined) {
      return { name: name as Manager, from };
    }
  }
  return undefined;
}

/** The manager, and the lockfiles it and any other left, the nearest first, by their paths. */
export async function managerOf(
  projectDir: string,
  manifest: Readonly<Record<string, unknown>> | undefined,
  workspaceRoot = '.',
): Promise<{
  readonly manager: {
    readonly name: Manager;
    readonly from: string;
    readonly otherLockfiles: readonly string[];
  };
  /** The manager's own lockfiles. */
  readonly lockfiles: readonly string[];
}> {
  const found: { readonly file: string; readonly name: Manager }[] = [];
  const dirs = new Set(['.', workspaceRoot]);
  for (const dir of dirs) {
    for (const [file, name] of LOCKFILES) {
      if (await exists(path.join(projectDir, dir, file))) {
        found.push({ file: path.join(dir, file), name });
      }
    }
  }
  const [first] = found;
  // An app of a workspace is installed with what the workspace's root names.
  const above =
    workspaceRoot === '.'
      ? undefined
      : recordIn(await readText(path.join(projectDir, workspaceRoot, 'package.json')));
  const workspace = path.join(workspaceRoot, 'pnpm-workspace.yaml');
  const { name, from } =
    namedIn(manifest) ??
    namedIn(above) ??
    (first === undefined && (await exists(path.join(projectDir, workspace)))
      ? { name: 'pnpm' as const, from: workspace }
      : { name: first?.name ?? 'npm', from: first?.file ?? 'no lockfile, so npm' });
  const listed = (own: boolean): string[] =>
    found.filter((each) => (each.name === name) === own).map(({ file }) => file);
  return { manager: { name, from, otherLockfiles: listed(false) }, lockfiles: listed(true) };
}
