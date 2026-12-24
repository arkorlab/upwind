import type { Dirent } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

import { compareCodeUnits } from '@stayingupwind/core/util';

import { exists, installedVersion, readText, recordIn, stringsOf } from './files.ts';

/**
 * The Next.js apps below a directory that is not one itself: a workspace's root, or a folder someone
 * opened above their app. Each directory whose `package.json` says it is one is, whatever the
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

export const NEXT_CONFIGS = [
  'next.config.ts',
  'next.config.mts',
  'next.config.mjs',
  'next.config.js',
  'next.config.cjs',
];

/** Options that run a command in another directory or package than the script's own. */
const ELSEWHERE = /^(?:-C|-F|-w|--cwd|--dir|--filter|--prefix|--workspace)(?:=|$)/u;
/** Options of Next.js that take the next word as their value. */
const VALUED = /^(?:-p|--port|-H|--hostname)$/u;

/** Whether one command builds or serves the app of the directory it runs in. */
function isNextHere(command: string): boolean {
  const words = command.trim().split(/\s+/u);
  const at = words.findIndex((word) => word === 'next' || word === 'upwind');
  if (at === -1 || words.slice(0, at).some((word) => ELSEWHERE.test(word))) {
    return false;
  }
  const [first = '', ...others] = words.slice(at + 1);
  const named = first === 'build' || first === 'dev';
  if (!named && (words[at] === 'upwind' || (first !== '' && !first.startsWith('-')))) {
    return false;
  }
  const rest = named ? others : [first, ...others];
  return rest.every(
    (word, index) =>
      ['', '.', './'].includes(word) || word.startsWith('-') || VALUED.test(rest[index - 1] ?? ''),
  );
}

/**
 * Whether a script of a manifest builds or serves the app beside it: `next build`, `next dev` or
 * `next`, or upwind's. One that names or goes to another directory says nothing of this one.
 */
export function runsNextHere(scripts: Readonly<Record<string, string>>): boolean {
  return Object.values(scripts).some((script) => {
    const commands = script.split(/&&|\|\||[;|&]/u);
    return (
      !/(?:^|[\s&;|])(?:cd|pushd)\s/u.test(script) && commands.some((each) => isNextHere(each))
    );
  });
}

/**
 * Whether a directory holds an app: it declares Next.js, or has it from above and a config for it or
 * a script that runs it, as `blockersOf` takes one.
 */
async function holdsApp(dir: string): Promise<boolean> {
  const manifest = recordIn(await readText(path.join(dir, 'package.json')));
  if (manifest === undefined) {
    return false;
  }
  const lists = [manifest['dependencies'], manifest['devDependencies']];
  if (lists.some((list) => stringsOf(list)['next'] !== undefined)) {
    return true;
  }
  const configs = await Promise.all(NEXT_CONFIGS.map((file) => exists(path.join(dir, file))));
  return (
    (configs.includes(true) || runsNextHere(stringsOf(manifest['scripts']))) &&
    (await installedVersion(dir, 'next')) !== undefined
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
      const isApp = await holdsApp(path.join(root, folder));
      (isApp ? apps : level).push(folder);
    }
  }
  return apps;
}
