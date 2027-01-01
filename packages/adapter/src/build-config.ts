import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { UPWIND_LOCAL_RESOURCES_ENV } from '@stayingupwind/core/paas';
import type { NextAdapter } from 'next';

import { noteStart } from './build-notes.ts';
import { refusePublicDistDir } from './build-paths.ts';
import { orDefault } from './collect.ts';
import type { AdapterOptions } from './index.ts';
import { keepMapsThrough } from './kept-maps.ts';
import { applyConfigPlugins, checkedPlugins, type UpwindPluginContext } from './plugins.ts';
import { type ProjectConfig, readProjectConfig } from './project-config.ts';
import { carriesMaps, type SourceMapsOption } from './source-maps.ts';
import { beginTypeCheck } from './type-check.ts';

/** The config `modifyConfig` is handed, as Next.js declares it. */
export type BuildConfig = Parameters<NonNullable<NextAdapter['modifyConfig']>>[0];

const BUILD = Symbol('upwind.build');
type TaggedConfig = BuildConfig & { [BUILD]?: symbol };

interface BuildPlugins {
  modifyConfig(config: TaggedConfig, context: UpwindPluginContext): Promise<void>;
  takeProject(projectDir: string, config: TaggedConfig): Promise<ProjectConfig>;
}

/**
 * Next.js can copy its config between hooks. Its cloneObject preserves symbol keys, which never
 * reach JSON. Pass only an identity through the copy so overlapping builds of the same project
 * keep their own settings and an abandoned build can be collected without onBuildComplete.
 */
export function buildPlugins(options: AdapterOptions): BuildPlugins {
  const adapterPlugins = checkedPlugins(options.plugins);
  const projects = new WeakMap<symbol, { projectDir: string; project: ProjectConfig }>();
  return {
    async modifyConfig(config, context) {
      const { phase, projectDir } = context;
      const project =
        phase === 'phase-production-build'
          ? await readProjectConfig(projectDir, options.hostConfigFiles)
          : undefined;
      const plugins =
        project?.plugins === undefined ? adapterPlugins : [...adapterPlugins, ...project.plugins];
      if (plugins.length > 0) await applyConfigPlugins(plugins, config, context);
      if (project !== undefined) {
        const id = Symbol('project config');
        config[BUILD] = id;
        projects.set(id, { projectDir, project });
      }
    },
    async takeProject(projectDir, config) {
      const id = config[BUILD];
      if (id !== undefined) {
        const saved = projects.get(id);
        if (saved?.projectDir === projectDir) {
          projects.delete(id);
          return saved.project;
        }
      }
      // A caller can also hand a completed build straight to the adapter.
      return readProjectConfig(projectDir, options.hostConfigFiles);
    },
  };
}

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

/** The first release whose default count is of the CPUs a build may use, and not of the machine's. */
const COUNTS_USABLE_CPUS = { major: 16, minor: 5 } as const;

/**
 * What Next.js may have filled `experimental.cpus` in with, which is always set by the time a config
 * is handed over — so "the project chose this" means "none of these".
 *
 * The same expression `defaultConfig` uses (`server/config-shared`), and the same test Next.js makes
 * of it when it decides whether a count is a user override (`getNumberOfWorkers` in `build/index`).
 * It counted the machine's CPUs until 16.5.0, and since then those the build may use, which are fewer
 * in a container with a limit: the one taken for the other is a default taken for the project's
 * choice, and a build with a process for each CPU. A canary of 16.5.0 may count either.
 *
 * Read out of a copy of Next.js it would be an import into internals; written here it is a few lines
 * that are wrong only if Next.js changes its default again, and then the worst of it is a build that
 * leaves the count alone.
 */
function defaultCpus(nextVersion: string): number[] {
  const declared = Number(process.env['CIRCLE_NODE_TOTAL']);
  if (declared) return [Math.max(1, declared - 1)];
  const [major = 0, minor = 0] = nextVersion.split('.').map(Number);
  const { major: since, minor: from } = COUNTS_USABLE_CPUS;
  const usable = major > since || (major === since && minor >= from);
  const machine = !usable || nextVersion.startsWith(`${since}.${from}.0-`);
  const counts = [
    ...(machine ? [os.cpus().length] : []),
    ...(usable ? [os.availableParallelism()] : []),
  ];
  return counts.map((count) => Math.max(1, count - 1));
}

/**
 * Local storage has one owner. Node workers have distinct process IDs, so the
 * owner check can enforce this even when a project overrides the worker count.
 */
export function renderInOneProcessForStorage(config: BuildConfig, nextVersion: string): void {
  if (process.env[UPWIND_LOCAL_RESOURCES_ENV] !== '1') return;
  const chosen = config.experimental.cpus;
  // Bun threads share a PID, so the local storage owner's PID lock cannot
  // distinguish two renderers. Keep all access in a single worker.
  const threads = process.versions['bun'] !== undefined;
  if (!threads && chosen !== undefined && !defaultCpus(nextVersion).includes(chosen)) return;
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
 * Where Next.js writes this build. The `distDir` of a static export is where the finished site goes,
 * and its build is in `.next`, whatever that says.
 */
function buildDirOf(config: BuildConfig, projectDir: string): string {
  const distDir = config.output === 'export' ? undefined : config.distDir;
  return path.resolve(projectDir, orDefault(distDir, '.next'));
}

/**
 * Where the build that has begun is written, for the processes it starts: each of them reads the
 * configuration as well, and what is done once for a build has been done by the first.
 */
const BEGUN_ENV = 'UPWIND_BUILD_BEGUN';

/**
 * What comes before everything else of a production build. A build in the served `public/` is refused
 * before it empties the directory and writes to it.
 */
export function beginBuild(config: BuildConfig, projectDir: string): void {
  const distDir = buildDirOf(config, projectDir);
  refusePublicDistDir(projectDir, distDir);
  if (process.env[BEGUN_ENV] === distDir) return;
  process.env[BEGUN_ENV] = distDir;
  noteStart(config, distDir);
  beginTypeCheck(config, projectDir, distDir);
}
