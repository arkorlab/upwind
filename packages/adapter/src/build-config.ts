import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { UPWIND_LOCAL_RESOURCES_ENV } from '@stayingupwind/core/paas';
import type { NextAdapter } from 'next';

import { refusePublicDistDir } from './build-paths.ts';
import { orDefault } from './collect.ts';
import { keepMapsThrough } from './kept-maps.ts';
import { carriesMaps, type SourceMapsOption } from './source-maps.ts';

/** The config `modifyConfig` is handed, as Next.js declares it. */
export type BuildConfig = Parameters<NonNullable<NextAdapter['modifyConfig']>>[0];

export function configureBunWorkers(config: BuildConfig, projectDir: string): void {
  if (process.versions['bun'] === undefined) return;
  // Bun's forked Next workers can hang while collecting page data.
  config.experimental.workerThreads = true;
  // Next can receive empty stdout from a detached tsc --showConfig under Bun.
  // Keep type checking in-process when the project has the compiler API (TS 5/6).
  try {
    createRequire(path.join(projectDir, 'package.json')).resolve('typescript/lib/typescript.js');
  } catch {
    return;
  }
  config.experimental.useTypeScriptCli = false;
}

/**
 * That the line below has been said already, where the next process to say it can see.
 *
 * A build loads its config more than once and in more than one process, and that is a line worth
 * reading exactly once. The environment is what those processes share.
 */
const SAID_ENV = 'UPWIND_LOCAL_RESOURCES_SAID';

/**
 * What Next.js may have filled `experimental.cpus` in with, which is always set by the time a config
 * is handed over — so "the project chose this" means "none of these".
 *
 * The same expression `defaultConfig` uses (`server/config-shared`), and the same test Next.js makes
 * of it when it decides whether a count is a user override (`getNumberOfWorkers` in `build/index`).
 * It counted the machine's CPUs until 16.5.0, and since then those the build may use, which are fewer
 * in a container with a limit. Both are taken here, whichever Next.js this is: one of them alone took
 * the other for the project's choice there, and left the build with a process for each.
 *
 * Read out of a copy of Next.js it would be an import into internals; written here it is two lines
 * that are wrong only if Next.js changes its default again, and then the worst of it is a build that
 * leaves the count alone.
 */
function defaultCpus(): number[] {
  const declared = Number(process.env['CIRCLE_NODE_TOTAL']);
  const counts = declared ? [declared] : [os.cpus().length, os.availableParallelism()];
  return counts.map((count) => Math.max(1, count - 1));
}

/**
 * Local storage has one owner. Node workers have distinct process IDs, so the
 * owner check can enforce this even when a project overrides the worker count.
 */
export function renderInOneProcessForStorage(config: BuildConfig): void {
  if (process.env[UPWIND_LOCAL_RESOURCES_ENV] !== '1') return;
  const chosen = config.experimental.cpus;
  // Bun threads share a PID, so the local storage owner's PID lock cannot
  // distinguish two renderers. Keep all access in a single worker.
  const threads = process.versions['bun'] !== undefined;
  if (!threads && chosen !== undefined && !defaultCpus().includes(chosen)) return;
  config.experimental.cpus = 1;
  // When one CPU is also Next's default, its memory heuristic can still pick four.
  config.experimental.memoryBasedWorkersCount = false;
  if (threads || process.env[SAID_ENV] === '1') return;
  process.env[SAID_ENV] = '1';
  console.log(
    "@stayingupwind/adapter: this build has the project's local storage in it, so its pages are rendered in one process. Set `experimental.cpus` yourself to decide otherwise — a page that reads storage while it prerenders then fails in every process but one.",
  );
}

/** Ask Next.js to emit and retain both the browser and server maps the host carries. */
export function configureBuildSourceMaps(config: BuildConfig, sourceMaps: SourceMapsOption): void {
  if (!carriesMaps(sourceMaps)) return;
  // Both halves, because a stack has both in it: a page's frames are in the browser
  // chunks, and a render's are in the server ones. What keeps the browser maps from being
  // served is `onBuildComplete`, which takes them out of the static files.
  config.productionBrowserSourceMaps = true;
  config.experimental.serverSourceMaps = true;
  // And what keeps them at all, where the project's own hook would take them away first.
  // `compiler` is `{}` among Next.js's defaults, but asked of rather than assumed: this
  // adapter takes a Next.js as old as 16.2, and an absent one has no hook to wrap anyway.
  const compiler = config.compiler as BuildConfig['compiler'] | undefined;
  const kept = keepMapsThrough(compiler?.runAfterProductionCompile);
  if (compiler !== undefined && kept !== undefined) {
    compiler.runAfterProductionCompile = kept;
  }
}

/**
 * Refuse a `distDir` in the served `public/` (`refusePublicDistDir`) before the build empties the
 * directory and writes to it. Not a static export's, which is where the finished site goes: its
 * build is written to `.next`.
 */
export function refusePublicBuild(config: BuildConfig, projectDir: string): void {
  if (config.output !== 'export') {
    refusePublicDistDir(projectDir, orDefault(config.distDir, '.next'));
  }
}
