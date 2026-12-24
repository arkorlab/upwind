import type { Dirent } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

import { compareCodeUnits } from '@stayingupwind/core/util';

import { PASSED_OVER } from './apps.ts';
import { exists, readText } from './files.ts';

/** What a project brings from OpenNext: its package, its configuration, and the code that calls it. */

export interface OpenNextFacts {
  readonly dependency: boolean;
  readonly config: string | undefined;
  /** Files that call `getCloudflareContext`, relative to the project. */
  readonly contextCalls: readonly string[];
  /** Whether `next.config` calls `initOpenNextCloudflareForDev`. */
  readonly devInit: boolean;
}

const CONFIGS = ['open-next.config.ts', 'open-next.config.mjs', 'open-next.config.js'];
/** How much of an app's source is looked through for `getCloudflareContext`. */
const SOURCE_FILE = /\.[cm]?[jt]sx?$/u;
const MAX_SOURCE_FILES = 5000;

/** The app's own files that call OpenNext's `getCloudflareContext`. */
async function contextCallsIn(projectDir: string): Promise<string[]> {
  const found: string[] = [];
  let read = 0;
  const visit = async (dir: string): Promise<void> => {
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (read >= MAX_SOURCE_FILES || PASSED_OVER.has(entry.name) || entry.name.startsWith('.')) {
        continue;
      }
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(at);
      } else if (SOURCE_FILE.test(entry.name)) {
        read += 1;
        if ((await readText(at))?.includes('getCloudflareContext') === true) {
          found.push(path.relative(projectDir, at).replaceAll('\\', '/'));
        }
      }
    }
  };
  await visit(projectDir);
  return found.toSorted(compareCodeUnits);
}

/** Everything the project brings from OpenNext, read and never run. */
export async function openNextOf(
  projectDir: string,
  given: { readonly dependency: boolean; readonly nextConfig: string | undefined },
): Promise<OpenNextFacts> {
  let config: string | undefined;
  for (const file of CONFIGS) {
    config ??= (await exists(path.join(projectDir, file))) ? file : undefined;
  }
  const used = given.dependency || config !== undefined;
  return {
    dependency: given.dependency,
    config,
    contextCalls: used ? await contextCallsIn(projectDir) : [],
    devInit: given.nextConfig?.includes('initOpenNextCloudflareForDev') === true,
  };
}
