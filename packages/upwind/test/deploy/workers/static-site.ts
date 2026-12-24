import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';

/**
 * A static site as `upwind deploy --static-assets` uploads one, run on Cloudflare's own asset
 * serving: the form that publishes it, module for module and setting for setting, over the files it
 * sent before, each under the path its manifest gave.
 */

/** What the upload's metadata says of the site's assets. */
export interface UploadedAssets {
  readonly jwt: string;
  readonly config: {
    readonly html_handling: 'none';
    readonly not_found_handling: 'none';
    readonly run_worker_first: string[];
    readonly _headers: string;
  };
}

export interface UploadedMetadata {
  readonly main_module: string;
  readonly compatibility_date: string;
  readonly tags: readonly string[];
  readonly bindings: readonly unknown[];
  readonly assets: UploadedAssets;
}

export interface RunningSite {
  readonly url: URL;
  /** Ask the site for a raw request target, following no redirect. */
  readonly get: (target: string, init?: RequestInit) => Promise<Response>;
  readonly dispose: () => Promise<void>;
}

export async function textPart(form: FormData, name: string): Promise<string> {
  const part = form.get(name);
  if (!(part instanceof Blob)) {
    throw new TypeError(`the upload has no part ${name}`);
  }
  return part.text();
}

export async function metadataOf(form: FormData): Promise<UploadedMetadata> {
  return JSON.parse(await textPart(form, 'metadata')) as UploadedMetadata;
}

class QuietLog extends Log {
  constructor() {
    super(LogLevel.NONE);
  }
}

export async function runStaticSite(
  form: FormData,
  files: ReadonlyMap<string, Uint8Array>,
): Promise<RunningSite> {
  const metadata = await metadataOf(form);
  const { config } = metadata.assets;
  const directory = await mkdtemp(path.join(tmpdir(), 'upwind-static-site-'));
  for (const [pathname, bytes] of files) {
    const file = path.join(directory, pathname);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
  }
  await writeFile(path.join(directory, '_headers'), config._headers);
  const names = [...form.keys()].filter((name) => name !== 'metadata');
  // The main module first, which is the one Miniflare runs.
  names.sort((a, b) => Number(b === metadata.main_module) - Number(a === metadata.main_module));
  const modules = await Promise.all(
    names.map(async (name) => {
      return {
        type: 'ESModule' as const,
        path: `/site/${name}`,
        contents: await textPart(form, name),
      };
    }),
  );
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      log: new QuietLog(),
      modulesRoot: '/site',
      modules,
      compatibilityDate: metadata.compatibility_date,
      assets: {
        directory,
        binding: 'ASSETS',
        routerConfig: { has_user_worker: true },
        run_worker_first: config.run_worker_first,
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
