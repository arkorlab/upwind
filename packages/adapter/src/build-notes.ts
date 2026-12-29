import { appendFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import {
  appFunctions,
  type DeploymentBundle,
  isNodeContainerFunction,
} from '@stayingupwind/core/bundle';
import { UPWIND_BUILD_NOTES_ENV } from '@stayingupwind/core/paas';

import type { BuildConfig } from './build-config.ts';

/**
 * What the adapter knows of a build that the command which runs it does not, for what `upwind build`
 * says at the end: where the build is written, what was there of an earlier one, and how much of the
 * adapter's own work that saved. The command names a file for it in the environment; under a plain
 * `next build` there is none, and nobody to tell. One JSON object to a line, written as it comes to
 * be known, so that a build that is killed has said what it could.
 */

/** Only this build can say it wrote the bundle. An earlier one may still be on disk. */
export function noteWorkersBundle(functions: DeploymentBundle['functions']): void {
  // Match the CLI's assertWorkerCliBundle. Preview can't run a container, even for one split route.
  if (
    functions.python !== undefined ||
    appFunctions({ functions }).some(([, spec]) => isNodeContainerFunction(spec))
  ) {
    return;
  }
  note({ workersBundle: true });
}

/** Where Turbopack keeps its caches in the build's directory, one to a version of Next.js. */
const CACHES = path.join('cache', 'turbopack');

function note(facts: Readonly<Record<string, unknown>>): void {
  const file = process.env[UPWIND_BUILD_NOTES_ENV] ?? '';
  if (file === '') return;
  try {
    appendFileSync(file, `${JSON.stringify(facts)}\n`);
  } catch {
    // The build is worth more than what is said of it.
  }
}

function cachesIn(distDir: string): string[] {
  try {
    return readdirSync(path.join(distDir, CACHES)).map((name) => path.join(CACHES, name));
  } catch {
    // None: the first build here.
    return [];
  }
}

/**
 * Notes what a build has to start from, as it begins: the caches that are there of Turbopack's, where
 * it reads one. Turned off, or by its default before Next.js 16.3, it does not, whatever is there.
 */
export function noteStart(config: BuildConfig, distDir: string): void {
  const { turbopackFileSystemCacheForBuild: cached } = config.experimental;
  // Next.js sets the cache option by default even under --webpack. Only Turbopack
  // reads the directory, which can still be there from a build with another bundler.
  const turbopack =
    (process.env['TURBOPACK'] ?? '') !== '' && (process.env['NEXT_RSPACK'] ?? '') === '';
  note({ distDir, ...(turbopack && cached === true && { caches: cachesIn(distDir) }) });
}

/** The server files of this build, by whether it compiled them or took them of an earlier one. */
const serverFiles = { compiled: new Set<string>(), reused: new Set<string>() };

/** Counts a server file, once however many Functions hold it, by its name in the build. */
export function countServerFile(name: string, as: 'compiled' | 'reused'): void {
  serverFiles[as].add(name);
}

/** Notes how many server files the build had to compile, once all of its Functions are made. */
export function noteServerFiles(): void {
  const { compiled, reused } = serverFiles;
  // Compiled for one Function, a file is there for the next to take: of this build, all the same.
  for (const name of compiled) reused.delete(name);
  note({ serverFiles: { compiled: compiled.size, reused: reused.size } });
  compiled.clear();
  reused.clear();
}
