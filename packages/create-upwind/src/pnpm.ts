import { access, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * What a project installed with pnpm needs from pnpm's own settings to install at all.
 *
 * pnpm runs no dependency's install script it was not told it may, and from pnpm 11 it refuses to
 * finish an install while any dependency is left asking (`ERR_PNPM_IGNORED_BUILDS`). An application
 * this writes asks twice, through `upwind`: esbuild's script, which puts its platform binary in place
 * for Wrangler, and workerd's, which only copies a binary Miniflare already finds without it. So
 * `pnpm create upwind` failed at its own install on every pnpm since 11, with the application
 * written and nothing to run it with.
 *
 * The answer is the one this repository gives itself, and the site it builds with create-upwind:
 * esbuild's script yes, workerd's no (`pnpm-workspace.yaml` at the root says why at length).
 * `packages: []` says the directory is one project and not a workspace of several, and is what
 * pnpm 9 asks of any `pnpm-workspace.yaml` before it reads the rest.
 */

const FILE_NAME = 'pnpm-workspace.yaml';

export const PNPM_SETTINGS = `# This application is one project, not a workspace of several; pnpm reads its settings here.
packages: []

# Only these dependencies may run install scripts, and pnpm 11 and later refuse to install while
# any other dependency asks to. esbuild's puts its platform binary in place for Wrangler, which
# upwind brings. workerd's only copies a binary that Miniflare finds without it.
allowBuilds:
  esbuild: true
  workerd: false
`;

/** What to add to a workspace's own settings, for a project inside one. */
export const ALLOW_BUILDS_HINT = '`allowBuilds: { esbuild: true, workerd: false }`';

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * The pnpm workspace a new project would be inside, if any: the nearest directory above it with a
 * `pnpm-workspace.yaml`. pnpm installs a project there as part of that workspace, under that file's
 * settings, which are the workspace's to decide and not this program's.
 */
export async function enclosingWorkspace(target: string): Promise<string | undefined> {
  let at = path.dirname(path.resolve(target));
  for (;;) {
    if (await exists(path.join(at, FILE_NAME))) {
      return at;
    }
    const up = path.dirname(at);
    if (up === at) {
      return undefined;
    }
    at = up;
  }
}

export async function writePnpmSettings(target: string): Promise<void> {
  await writeFile(path.join(target, FILE_NAME), PNPM_SETTINGS);
}

/** Where the settings a workspace's install reads are kept. */
export function workspaceSettings(workspace: string): string {
  return path.join(workspace, FILE_NAME);
}
