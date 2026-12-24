import type { Dirent } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

import { compareCodeUnits } from '@stayingupwind/core/util';

import { isRecord, readText, recordIn } from './files.ts';

/**
 * The Next.js apps below a directory that is not one itself: a workspace's root, or a folder someone
 * opened above their app. Each directory whose `package.json` declares `next` is one, whatever the
 * folders are called and whatever the workspace's own patterns say — read, and never run.
 */

/** How far below an app is looked for: `products/shop/apps/web`. */
const MAX_DEPTH = 4;
/** How many directories are looked in, so that a home directory given by mistake ends. */
const MAX_DIRECTORIES = 5000;
/** Folders no app of the project is kept in: what an install or a build wrote. */
export const PASSED_OVER: ReadonlySet<string> = new Set([
  'build',
  'coverage',
  'dist',
  'node_modules',
  'out',
  'vendor',
]);

/** The folders of a directory an app may be in: none that is a link, hidden, or written by a tool. */
async function foldersIn(dir: string): Promise<string[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter(
      (entry) => entry.isDirectory() && !entry.name.startsWith('.') && !PASSED_OVER.has(entry.name),
    )
    .map((entry) => entry.name)
    .toSorted(compareCodeUnits);
}

/** Whether the directory's manifest declares Next.js, in either list. */
async function declaresNext(dir: string): Promise<boolean> {
  const manifest = recordIn(await readText(path.join(dir, 'package.json')));
  return [manifest?.['dependencies'], manifest?.['devDependencies']].some(
    (list) => isRecord(list) && typeof list['next'] === 'string',
  );
}

/**
 * The apps below `root`, nearest first, each by its path from it. An app's own folders are not
 * looked in.
 */
export async function appsBelow(root: string): Promise<string[]> {
  const apps: string[] = [];
  let level = [''];
  let left = MAX_DIRECTORIES;
  for (let depth = 0; depth < MAX_DEPTH && level.length > 0; depth += 1) {
    const inLevel = await Promise.all(
      level.map(async (at) => {
        const folders = await foldersIn(path.join(root, at));
        return folders.map((folder) => (at === '' ? folder : `${at}/${folder}`));
      }),
    );
    const folders = inLevel.flat().slice(0, left);
    left -= folders.length;
    level = [];
    for (const folder of folders) {
      const isApp = await declaresNext(path.join(root, folder));
      (isApp ? apps : level).push(folder);
    }
  }
  return apps;
}
