import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';

import type { StaticSiteVersion } from '../../../src/deploy/cloudflare/static-assets.ts';

/**
 * A static site as `upwind deploy --static-assets` uploads one, run on Cloudflare's own asset
 * serving: the version that publishes it, module for module and setting for setting, over the files
 * it sent before, each under the path its manifest gave.
 */

/** The module that is no code: the rules Cloudflare applies to the files it answers with itself. */
const HEADERS = '_headers';

export interface RunningSite {
  readonly url: URL;
  /** Ask the site for a raw request target, following no redirect. */
  readonly get: (target: string, init?: RequestInit) => Promise<Response>;
  readonly dispose: () => Promise<void>;
}

/** What a module of the version says. */
export function moduleText({ modules }: StaticSiteVersion, name: string): string {
  const module = modules.find((candidate) => candidate.name === name);
  if (module === undefined) {
    throw new TypeError(`the version has no module ${name}`);
  }
  return Buffer.from(module.content_base64, 'base64').toString();
}

class QuietLog extends Log {
  constructor() {
    super(LogLevel.NONE);
  }
}

export async function runStaticSite(
  version: StaticSiteVersion,
  files: ReadonlyMap<string, Uint8Array>,
): Promise<RunningSite> {
  const { config } = version.assets;
  const directory = await mkdtemp(path.join(tmpdir(), 'upwind-static-site-'));
  for (const [pathname, bytes] of files) {
    const file = path.join(directory, pathname);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
  }
  await writeFile(path.join(directory, HEADERS), moduleText(version, HEADERS));
  const names = version.modules.map((module) => module.name).filter((name) => name !== HEADERS);
  // The main module first, which is the one Miniflare runs.
  names.sort((a, b) => Number(b === version.main_module) - Number(a === version.main_module));
  const modules = names.map((name) => {
    return {
      type: 'ESModule' as const,
      path: `/site/${name}`,
      contents: moduleText(version, name),
    };
  });
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      log: new QuietLog(),
      modulesRoot: '/site',
      modules,
      compatibilityDate: version.compatibility_date,
      assets: {
        directory,
        binding: 'ASSETS',
        routerConfig: { has_user_worker: true },
        run_worker_first: [...config.run_worker_first],
        assetConfig: {
          html_handling: config.html_handling,
          not_found_handling: config.not_found_handling,
        },
      },
    }),
  );
  const url = await mf.ready;
  return {
    url,
    get: (target, init = {}) => fetch(new URL(target, url), { redirect: 'manual', ...init }),
    dispose: async () => {
      await mf.dispose();
      await rm(directory, { recursive: true, force: true });
    },
  };
}
