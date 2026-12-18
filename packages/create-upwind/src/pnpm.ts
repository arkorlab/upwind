import { access, realpath, writeFile } from 'node:fs/promises';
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

export const FILE_NAME = 'pnpm-workspace.yaml';

export const PNPM_SETTINGS = `# This application is one project, not a workspace of several; pnpm reads its settings here.
packages: []

# Only these dependencies may run install scripts, and pnpm 11 and later refuse to install while
# any other dependency asks to. esbuild's puts its platform binary in place for Wrangler, which
# upwind brings. workerd's only copies a binary that Miniflare finds without it.
allowBuilds:
  esbuild: true
  workerd: false
`;

/**
 * What to add to a workspace's own settings, for a project inside one: entries, which go into an
 * `allowBuilds` the file already has — a second `allowBuilds` key is a file pnpm refuses.
 */
export const ALLOW_BUILDS_HINT =
  '`esbuild: true` and `workerd: false` under its `allowBuilds` (adding `allowBuilds:` only if it has none)';

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

/** The nearest directory from `start` up that has a `pnpm-workspace.yaml`, or nothing. */
async function workspaceAbove(start: string): Promise<string | undefined> {
  let at = start;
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

/** Where a directory really is: the nearest part of it that exists, with its links resolved. */
async function realDirectory(directory: string): Promise<string> {
  let at = directory;
  for (;;) {
    try {
      return await realpath(at);
    } catch {
      const up = path.dirname(at);
      if (up === at) {
        return directory;
      }
      at = up;
    }
  }
}

/**
 * The pnpm workspace a new project would be inside, if any: the nearest directory above it with a
 * `pnpm-workspace.yaml`. pnpm installs a project there as part of that workspace, under that file's
 * settings, which are the workspace's to decide and not this program's.
 *
 * Looked for both along the path as written and along the path the files will really land on, since
 * a directory reached through a link can be inside a workspace its spelling does not show — and a
 * settings file written there would stand between the project and the workspace's own decisions.
 */
export async function enclosingWorkspace(target: string): Promise<string | undefined> {
  const parent = path.dirname(path.resolve(target));
  return (await workspaceAbove(parent)) ?? (await workspaceAbove(await realDirectory(parent)));
}

export async function writePnpmSettings(target: string): Promise<void> {
  await writeFile(path.join(target, FILE_NAME), PNPM_SETTINGS);
}

/** Where the settings a workspace's install reads are kept. */
export function workspaceSettings(workspace: string): string {
  return path.join(workspace, FILE_NAME);
}
