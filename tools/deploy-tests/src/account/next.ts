import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { BuildOptions, Built } from './adapter.ts';
import { applicationEnv, install, NO_NEXT_ADAPTER, run } from './run.ts';

/**
 * Next.js with no adapter: the application's own `next build`, served by `next start` on Node.js. Not
 * something to compare with, but what to compare against. A case Next.js's own server fails as well asks
 * for more than Next.js, which no adapter's result has to say: whether a case applies is read here,
 * before any adapter's result is.
 *
 * It says so of a server on Node.js. What `next start` does not do and a deployment does, such as to
 * serve a static export or to compress no response itself, is not said by a failure here alone.
 */

/** Where a build is looked for: a workspace builds one of its packages, and a fixture names `distDir`. */
const DEPTH = 5;
/** What `next build` writes last beside its `BUILD_ID`, and a copy of one among its output has not. */
const MANIFEST = 'required-server-files.json';
const NOT_A_BUILD: ReadonlySet<string> = new Set(['.git', 'node_modules', 'standalone']);

/** Where `next build` wrote what it built, nearest the application first. */
function outputs(directory: string, depth = DEPTH): string[] {
  if (existsSync(path.join(directory, 'BUILD_ID')) && existsSync(path.join(directory, MANIFEST))) {
    return [directory];
  }
  if (depth === 0) {
    return [];
  }
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !NOT_A_BUILD.has(entry.name))
    .flatMap((entry) => outputs(path.join(directory, entry.name), depth - 1))
    .toSorted((a, b) => a.split(path.sep).length - b.split(path.sep).length);
}

/**
 * Where a build is served from: the directory that holds its `.next`, where that is a project too, since
 * Nx copies one beside what it built and tells `next.config` of the output as it builds alone; or else
 * the project the build says it was of, whose configuration names the output.
 */
export function builtProject(appDir: string): { readonly dir: string; readonly buildId: string } {
  const [output] = outputs(appDir);
  if (output === undefined) {
    throw new Error('next build left no output to serve');
  }
  const buildId = readFileSync(path.join(output, 'BUILD_ID'), 'utf8').trim();
  const beside = path.dirname(output);
  if (path.basename(output) === '.next' && existsSync(path.join(beside, 'package.json'))) {
    return { dir: beside, buildId };
  }
  const { appDir: dir } = JSON.parse(readFileSync(path.join(output, MANIFEST), 'utf8')) as {
    readonly appDir?: unknown;
  };
  if (typeof dir !== 'string') {
    throw new TypeError(`${MANIFEST} does not name the project it was built from`);
  }
  return { dir, buildId };
}

/** The application's own build, `prebuild` and `postbuild` included, as the hook runs it for upwind. */
export async function buildNext(appDir: string, { deadline }: BuildOptions): Promise<Built> {
  const options = { cwd: appDir, env: applicationEnv(NO_NEXT_ADAPTER), deadline };
  await install(options);
  const { scripts } = JSON.parse(readFileSync(path.join(appDir, 'package.json'), 'utf8')) as {
    readonly scripts?: Readonly<Record<string, unknown>>;
  };
  await run(
    'pnpm',
    typeof scripts?.['build'] === 'string' ? ['run', 'build'] : ['exec', 'next', 'build'],
    options,
  );
  return { buildId: builtProject(appDir).buildId };
}

/** `next start` in the project that was built, by the Next.js it was built with. */
export function startCommand(
  appDir: string,
  port: number,
  keepAliveMs: number,
): { readonly file: string; readonly args: readonly string[]; readonly ready: string } {
  const { dir } = builtProject(appDir);
  const bins = [dir, appDir].map((base) => path.join(base, 'node_modules', '.bin', 'next'));
  return {
    file: bins.find((bin) => existsSync(bin)) ?? 'next',
    args: ['start', dir, '--port', String(port), '--keepAliveTimeout', String(keepAliveMs)],
    ready: 'Local:',
  };
}
