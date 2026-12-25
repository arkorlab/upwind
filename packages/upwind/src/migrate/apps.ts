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

const MANIFEST = 'package.json';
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

/**
 * What an app's config may be called, in the order Next.js looks (`CONFIG_FILES`): of two, it loads
 * the first and says nothing of the other, so a line added to that one would change no build. A
 * `.cjs` it never loads; alone, one stops its build.
 */
export const NEXT_CONFIGS = [
  'next.config.js',
  'next.config.mjs',
  'next.config.ts',
  'next.config.mts',
  'next.config.cjs',
];

async function hasConfig(dir: string): Promise<boolean> {
  const found = await Promise.all(NEXT_CONFIGS.map((name) => exists(path.join(dir, name))));
  return found.includes(true);
}

/** A route's file in `app`, and not the test beside one, `sitemap.test.ts`. */
const APP_ROUTE = /^(?:page|route|robots|sitemap)\.(?!(?:.*\.)?(?:test|spec|stories)\.)/u;

/**
 * Where Next.js looks for an app's routes, and what one is called there: it builds nothing that has
 * none of them. In `app` a route is a file named for it, `page.tsx`, `route.page.ts` or `sitemap.ts`;
 * in `pages` any source file is one. An `icon` or a `manifest` there is no proof: other folders that
 * are called `app` have them too.
 */
const ROUTES: readonly (readonly [string, RegExp])[] = [
  ['app', APP_ROUTE],
  ['src/app', APP_ROUTE],
  ['pages', /\.(?:[cm]?[jt]sx?|mdx?)$/u],
  ['src/pages', /\.(?:[cm]?[jt]sx?|mdx?)$/u],
];

/**
 * Whether a route is in a folder or below it. A package there has routes of its own, not its
 * parent's: one with a name or dependencies, as a `package.json` may only say how modules are read.
 */
async function holdsRoute(at: string, route: RegExp): Promise<boolean> {
  const own = recordIn(await readText(path.join(at, MANIFEST)));
  if (own?.['name'] !== undefined || own?.['dependencies'] !== undefined) {
    return false;
  }
  let entries: Dirent[];
  try {
    entries = await readdir(at, { withFileTypes: true });
  } catch {
    return false;
  }
  if (entries.some((entry) => entry.isFile() && route.test(entry.name))) {
    return true;
  }
  for (const entry of entries) {
    const looksIn =
      entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules';
    if (looksIn && (await holdsRoute(path.join(at, entry.name), route))) {
      return true;
    }
  }
  return false;
}

async function hasRoutes(dir: string): Promise<boolean> {
  const found = await Promise.all(
    ROUTES.map(async ([name, route]) => holdsRoute(path.join(dir, name), route)),
  );
  return found.includes(true);
}

/** Whether a directory is a workspace's root: pnpm's file is there, or its manifest names packages. */
export async function isWorkspaceRoot(
  dir: string,
  manifest: Readonly<Record<string, unknown>> | undefined,
): Promise<boolean> {
  return (
    manifest?.['workspaces'] !== undefined || (await exists(path.join(dir, 'pnpm-workspace.yaml')))
  );
}

/**
 * The range a workspace's root up from `dir` declares a package by, and where that root is: every
 * package of the workspace finds it there once it is installed.
 */
export async function declaredAbove(
  dir: string,
  name: string,
): Promise<{ readonly root: string; readonly range: string } | undefined> {
  for (let at = path.dirname(dir); at !== path.dirname(at); at = path.dirname(at)) {
    const manifest = recordIn(await readText(path.join(at, MANIFEST)));
    if (await isWorkspaceRoot(at, manifest)) {
      const range =
        stringsOf(manifest?.['dependencies'])[name] ??
        stringsOf(manifest?.['devDependencies'])[name];
      return range === undefined ? undefined : { root: at, range };
    }
  }
  return undefined;
}

/**
 * Whether a directory holds an app. One that declares Next.js does, but for a workspace's root with
 * neither a config nor routes, which declares it for the apps below. One that only finds Next.js
 * above it, installed or declared by the workspace's root, does where it has a config, or routes and a script that names Next.js or upwind: any
 * other package of the workspace finds it there too.
 */
export async function holdsApp(dir: string): Promise<boolean> {
  const manifest = recordIn(await readText(path.join(dir, MANIFEST)));
  if (manifest === undefined) {
    return false;
  }
  const root = await isWorkspaceRoot(dir, manifest);
  const config = await hasConfig(dir);
  const routes = await hasRoutes(dir);
  const lists = [manifest['dependencies'], manifest['devDependencies']];
  if (lists.some((list) => stringsOf(list)['next'] !== undefined)) {
    return !root || config || routes;
  }
  const scripts = Object.values(stringsOf(manifest['scripts']));
  const runs = scripts.some((script) => /\b(?:next|upwind)\b/u.test(script));
  if (root || !(config || (routes && runs))) {
    return false;
  }
  return (
    (await installedVersion(dir, 'next')) !== undefined ||
    (await declaredAbove(dir, 'next')) !== undefined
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
