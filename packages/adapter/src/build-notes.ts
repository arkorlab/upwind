import { appendFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { UPWIND_BUILD_NOTES_ENV } from '@stayingupwind/core/paas';

import type { BuildConfig } from './build-config.ts';
import { orDefault } from './collect.ts';

/**
 * What the adapter knows of a build that the command which runs it does not, for what `upwind build`
 * says at the end: where the build is written, what was there of an earlier one, and how much of the
 * adapter's own work that saved. The command names a file for it in the environment; under a plain
 * `next build` there is none, and nobody to tell. One JSON object to a line, written as it comes to
 * be known, so that a build that is killed has said what it could.
 */

const CACHES = ['turbopack', 'webpack'];

function note(facts: Readonly<Record<string, unknown>>): void {
  const file = process.env[UPWIND_BUILD_NOTES_ENV] ?? '';
  if (file === '') return;
  try {
    appendFileSync(file, `${JSON.stringify(facts)}\n`);
  } catch {
    // The build is worth more than what is said of it.
  }
}

/** The caches of a bundler's that an earlier build left in `distDir`. */
function cachesOf(distDir: string, bundler: string): string[] {
  const directory = path.join('cache', bundler);
  try {
    return readdirSync(path.join(distDir, directory)).map((name) => path.join(directory, name));
  } catch {
    // None: the first build, or one with the other bundler.
    return [];
  }
}

/** Notes what a build has to start from, as it begins. */
export function noteStart(config: BuildConfig, projectDir: string): void {
  const distDir = path.resolve(projectDir, orDefault(config.distDir, '.next'));
  note({ distDir, caches: CACHES.flatMap((bundler) => cachesOf(distDir, bundler)) });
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
