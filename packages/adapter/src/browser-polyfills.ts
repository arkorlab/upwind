import { hash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import type { NextConfig } from 'next';

import { aliasMatch } from './source-alias-watch.ts';

// App Router and Pages Router both import this path relative to their client bootstrap.
const BOOTSTRAP_IMPORT = '../build/polyfills/polyfill-module';
const MODULE_FILE = 'browser-polyfills.mjs';
// Next.js 16.2–16.4 ships these bytes for a browser floor that needs only URL.canParse.
const KNOWN_SHA256 = '94c8008b70e41ac5b0360fd6f35ea7a59c20c6927aca7731ef8c6a3c26b9cddf';
const BROWSER_FLOOR = ['chrome 111', 'edge 111', 'firefox 111', 'safari 16.4'];
const SOURCE = `if (typeof URL.canParse !== 'function') {
  URL.canParse = (input, base) => {
    try {
      return Boolean(new URL(input, base));
    } catch {
      return false;
    }
  };
}
`;

interface Browserslist {
  loadConfig(options: { path: string; env: string }): string | readonly string[] | null | undefined;
}

async function hasKnownPolyfills(projectDir: string): Promise<boolean> {
  const projectRequire = createRequire(path.join(projectDir, 'package.json'));
  const nextRequire = createRequire(projectRequire.resolve('next/package.json'));
  const browserslist = nextRequire('./dist/compiled/browserslist') as Browserslist;
  const configured = browserslist.loadConfig({ path: projectDir, env: 'production' });
  if ((configured?.length ?? 0) > 0) return false;
  if (
    !isDeepStrictEqual(nextRequire('./dist/shared/lib/modern-browserslist-target'), BROWSER_FLOOR)
  )
    return false;

  const nextDir = path.dirname(nextRequire.resolve('./package.json'));
  const file = 'build/polyfills/polyfill-module.js';
  const bytes = await readFile(path.join(nextDir, 'dist', file));
  if (hash('sha256', bytes) !== KNOWN_SHA256) return false;
  // Current releases share one implementation. A release with a separate ESM copy must match too.
  try {
    const esm = await readFile(path.join(nextDir, 'dist/esm', file));
    return hash('sha256', esm) === KNOWN_SHA256;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT';
  }
}

/** Supply the modern client bootstrap for a production build using Next.js's default targets. */
export async function aliasBrowserPolyfills(
  config: Pick<NextConfig, 'turbopack'>,
  projectDir: string,
  outDirName: string,
): Promise<void> {
  if ((process.env['TURBOPACK'] ?? '') === '' || (process.env['NEXT_RSPACK'] ?? '') !== '') return;
  const aliases = config.turbopack?.resolveAlias;
  const browserModule = `./${outDirName}/${MODULE_FILE}`;
  // Turbopack resolves an alias's destination through the same map, matching each relative
  // request only against keys with the same ./ or ../ prefix.
  if (
    Object.keys(aliases ?? {}).some((key) => {
      return (
        (key.startsWith('../') && aliasMatch(key, BOOTSTRAP_IMPORT) !== undefined) ||
        (key.startsWith('./') && aliasMatch(key, browserModule) !== undefined)
      );
    })
  )
    return;

  try {
    if (!(await hasKnownPolyfills(projectDir))) return;
    const directory = path.join(projectDir, outDirName);
    await mkdir(directory, { recursive: true });
    if (!(await lstat(directory)).isDirectory()) return;
    // Several build workers can load the config. Publish complete source before installing the alias.
    const temporary = path.join(directory, `.${MODULE_FILE}.${randomUUID()}`);
    try {
      await writeFile(temporary, SOURCE, { flag: 'wx' });
      await rename(temporary, path.join(directory, MODULE_FILE));
    } finally {
      await rm(temporary, { force: true });
    }
  } catch {
    // Unknown package layout, unreadable browser config or unwritable output: use Next's bootstrap.
    return;
  }
  config.turbopack = {
    ...config.turbopack,
    resolveAlias: { ...aliases, [BOOTSTRAP_IMPORT]: { browser: browserModule } },
  };
}
