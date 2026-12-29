import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Where the application is in what a suite hands over: the directory itself, or, in a workspace, one
 * below it. The fixture says so, in the build script its suite gives it and in the `outputDirectory`
 * of its `vercel.json`, and both are read before anything is built. An adapter set up at the root of
 * such a workspace finds no application there, which says nothing of the adapter: its documentation
 * has it set up in the application's own directory, or told where that is.
 */
export interface Project {
  /** The application's own directory, relative to what the suite hands over; `.` for most. */
  readonly app: string;
  /** The directory its build leaves `.next` in, which is the application's own for most. */
  readonly output: string;
  /** Whether the application is a package, with a build of its own to run there. */
  readonly isPackage: boolean;
}

const NX_DEPTH = 3;

type Scripts = Readonly<Record<string, string | undefined>>;

function json(file: string): Readonly<Record<string, unknown>> | undefined {
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, 'utf8')) as Readonly<Record<string, unknown>>)
    : undefined;
}

function scriptsOf(directory: string): Scripts {
  return (json(path.join(directory, 'package.json'))?.['scripts'] ?? {}) as Scripts;
}

/** The directory of an Nx project, by its name. */
function nxProject(directory: string, name: string, depth = NX_DEPTH): string | undefined {
  if (json(path.join(directory, 'project.json'))?.['name'] === name) {
    return directory;
  }
  if (depth === 0) {
    return undefined;
  }
  const entries = readdirSync(directory, { withFileTypes: true });
  return entries
    .filter(
      (entry) =>
        entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.'),
    )
    .map((entry) => nxProject(path.join(directory, entry.name), name, depth - 1))
    .find((found) => found !== undefined);
}

/** The directory a build script builds, where that is not the one it runs in. */
function builtBy(root: string, scripts: Scripts, script: string | undefined): string | undefined {
  if (script === undefined) {
    return undefined;
  }
  const elsewhere =
    /\bpnpm run --dir (\S+) build\b/u.exec(script)?.[1] ??
    /\bcd (\S+) && next build\b/u.exec(script)?.[1] ??
    /\bnext build ([^\s&;-]\S*)/u.exec(script)?.[1];
  if (elsewhere !== undefined) {
    return elsewhere;
  }
  const nx = /\bnx run ([^\s:]+):build\b/u.exec(script)?.[1];
  if (nx !== undefined) {
    const found = nxProject(root, nx);
    return found === undefined ? undefined : path.relative(root, found);
  }
  const other = /\bpnpm run (\S+)/u.exec(script)?.[1];
  return other === undefined || scripts[other] === script
    ? undefined
    : builtBy(root, scripts, scripts[other]);
}

export function projectOf(root: string): Project {
  const scripts = scriptsOf(root);
  const app = path.normalize(builtBy(root, scripts, scripts['build']) ?? '.');
  const said = json(path.join(root, 'vercel.json'))?.['outputDirectory'];
  const output =
    typeof said === 'string' && path.basename(said) === '.next'
      ? path.normalize(path.dirname(said))
      : app;
  const isPackage = app === '.' || scriptsOf(path.join(root, app))['build'] !== undefined;
  return { app, output, isPackage };
}

/** Where an adapter is set up: in the application where that is a package, or else at the root. */
export function packageOf(root: string): string {
  const { app, isPackage } = projectOf(root);
  return isPackage ? path.join(root, app) : root;
}
