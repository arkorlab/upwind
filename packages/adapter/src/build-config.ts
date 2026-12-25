import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { NEXT_INFINITE_SECONDS } from '@stayingupwind/core/cache';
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
 * Next.js's own default for `experimental.cpus`, which is always set by the time a config is handed
 * over — so "the project chose this" means "not this".
 *
 * The same expression `defaultConfig` uses (`server/config-shared`), and the same test Next.js makes
 * of it when it decides whether a count is a user override (`getNumberOfWorkers` in `build/index`).
 * Read out of a copy of Next.js it would be an import into internals; written here it is one line
 * that is wrong only if Next.js changes its default, and then the worst of it is a build that leaves
 * the count alone.
 */
function defaultCpus(): number {
  return Math.max(1, (Number(process.env['CIRCLE_NODE_TOTAL']) || os.cpus().length) - 1);
}

/**
 * Local storage has one owner. Node workers have distinct process IDs, so the
 * owner check can enforce this even when a project overrides the worker count.
 */
export function renderInOneProcessForStorage(config: BuildConfig): void {
  if (process.env[UPWIND_LOCAL_RESOURCES_ENV] !== '1') return;
  // Bun threads share a PID, so the local storage owner's PID lock cannot
  // distinguish two renderers. Keep all access in a single worker.
  if (process.versions['bun'] !== undefined) {
    config.experimental.cpus = 1;
    // When one CPU is also Next's default, its memory heuristic can still pick four.
    config.experimental.memoryBasedWorkersCount = false;
    return;
  }
  const chosen = config.experimental.cpus;
  if (chosen !== undefined && chosen !== defaultCpus()) return;
  config.experimental.cpus = 1;
  if (process.env[SAID_ENV] === '1') {
    return;
  }
  process.env[SAID_ENV] = '1';
  console.log(
    "@stayingupwind/adapter: this build has the project's local storage in it, so its pages are rendered in one process. Set `experimental.cpus` yourself to decide otherwise — a page that reads storage while it prerenders then fails in every process but one.",
  );
}

/** What a `cacheLife` profile says in seconds. */
const LIFETIMES = ['stale', 'revalidate', 'expire'] as const;

/**
 * Write the `Infinity` of a `cacheLife` profile as Next.js does itself from 16.3 on. 16.2 leaves it,
 * and a deployment reads its profiles from the build's JSON, which has `null` for it: `cacheLife()`
 * by that name took the shortest lifetime there is for the longest.
 */
export function writeCacheLife(config: BuildConfig): void {
  const profiles = orDefault<BuildConfig['cacheLife'] | undefined>(config.cacheLife, undefined);
  if (profiles === undefined) return;
  const written = { ...profiles };
  for (const [name, profile] of Object.entries(profiles)) {
    const endless = LIFETIMES.filter((lifetime) => profile[lifetime] === Infinity);
    const seconds = endless.map((lifetime) => [lifetime, NEXT_INFINITE_SECONDS] as const);
    written[name] = { ...profile, ...Object.fromEntries(seconds) };
  }
  config.cacheLife = written;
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
