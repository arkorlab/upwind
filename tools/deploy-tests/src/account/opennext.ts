import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { EnvEntry } from '../client.ts';
import {
  type Adapter,
  type BuildOptions,
  type Deployed,
  type Deployment,
  markerPath,
} from './adapter.ts';
import { NO_TOKEN, PLACEHOLDER_ACCOUNT } from './client.ts';
import { adapterFile, depend, pinned, readManifest, writeManifest } from './manifest.ts';
import { applicationEnv, install, run, type Variables } from './run.ts';

/**
 * OpenNext's Cloudflare adapter, as its documentation sets a project up: its own build around the
 * application's, one Worker with static assets, R2 for cached pages, and Durable Objects for the
 * revalidation queue and the tag cache.
 */

const ASSETS = { directory: path.join('.open-next', 'assets'), binding: 'ASSETS' };
/** A date the Workers runtime has had for a while, so that a run a month from now is the same. */
const COMPATIBILITY_DATE = '2026-12-01';

/** The Worker's configuration, for an application of that name. */
export function wranglerConfig(name: string, env: readonly EnvEntry[]): Record<string, unknown> {
  return {
    name,
    main: '.open-next/worker.js',
    compatibility_date: COMPATIBILITY_DATE,
    compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
    workers_dev: false,
    preview_urls: false,
    assets: { ...ASSETS },
    services: [{ binding: 'WORKER_SELF_REFERENCE', service: name }],
    r2_buckets: [{ binding: 'NEXT_INC_CACHE_R2_BUCKET', bucket_name: `${name}-cache` }],
    durable_objects: {
      bindings: [
        { name: 'NEXT_CACHE_DO_QUEUE', class_name: 'DOQueueHandler' },
        { name: 'NEXT_TAG_CACHE_DO_SHARDED', class_name: 'DOShardedTagCache' },
      ],
    },
    migrations: [{ tag: 'v1', new_sqlite_classes: ['DOQueueHandler', 'DOShardedTagCache'] }],
    vars: Object.fromEntries(env.map((entry) => [entry.name, entry.value])),
  };
}

/** Use the same asset routing in the local build and preview. */
export function writeConfig(
  appDir: string,
  name: string,
  env: readonly EnvEntry[],
  localPreview = false,
): void {
  const config = {
    ...wranglerConfig(name, env),
    // The default intercepts public files before middleware and next.config headers can run.
    // https://opennext.js.org/cloudflare/howtos/assets. Leave billable account routing alone.
    ...(localPreview && {
      images: { binding: 'IMAGES' },
      assets: {
        ...ASSETS,
        run_worker_first: true,
        html_handling: 'none',
        not_found_handling: 'none',
      },
    }),
  };
  writeFileSync(path.join(appDir, 'wrangler.jsonc'), `${JSON.stringify(config, undefined, 2)}\n`);
}

/**
 * The headers its guide has a project give what a build names by its content, where the application
 * has none of its own.
 */
const ASSET_HEADERS = `/_next/static/*
  Cache-Control: public,max-age=31536000,immutable
`;

function writeAssetHeaders(appDir: string): void {
  const file = path.join(appDir, 'public', '_headers');
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, ASSET_HEADERS);
  }
}

/** What both of its clients of Cloudflare's API are told: wrangler's name for the address, and its own. */
export function cloudflareVariables(api: string): Variables {
  return {
    CLOUDFLARE_API_BASE_URL: api,
    CLOUDFLARE_BASE_URL: api,
    CLOUDFLARE_API_TOKEN: NO_TOKEN,
    CLOUDFLARE_ACCOUNT_ID: PLACEHOLDER_ACCOUNT,
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_HIDE_BANNER: 'true',
  };
}

/** Keep adapter tooling out of the application's TypeScript program. */
export function prepareOpenNextBuild(appDir: string, localPreview: boolean): string[] {
  // An injected *.ts imports Worker globals into a fixture with skipLibCheck: false. OpenNext
  // accepts this same configuration as JavaScript. Keep the fixture's own type checks intact.
  const config = localPreview ? 'open-next.config.mjs' : 'open-next.config.ts';
  copyFileSync(adapterFile('opennext', 'open-next.config.ts'), path.join(appDir, config));
  writeConfig(appDir, 'dt', [], localPreview);
  writeAssetHeaders(appDir);
  return [
    'exec',
    'opennextjs-cloudflare',
    'build',
    ...(localPreview ? ['--openNextConfigPath', config] : []),
  ];
}

async function build(
  appDir: string,
  { deadline, images }: BuildOptions,
): Promise<{ buildId: string }> {
  const manifest = readManifest(appDir);
  const packages = Object.entries(pinned('opennext'));
  for (const [name, version] of packages) {
    depend(manifest, name, version);
  }
  writeManifest(appDir, manifest);
  const command = prepareOpenNextBuild(appDir, images);
  const options = { cwd: appDir, env: applicationEnv(), deadline };
  await install(options);
  // It runs `pnpm build`: the script the harness wrote, and the application's own `prebuild` before
  // it, which `applicationEnv` sees to.
  await run('pnpm', command, options);
  // Where Next.js wrote it, which is where OpenNext reads it as well. Its own copy, among the assets,
  // is below the application's base path.
  return { buildId: readFileSync(path.join(appDir, '.next', 'BUILD_ID'), 'utf8').trim() };
}

async function deploy(deployment: Deployment): Promise<Deployed> {
  const { appDir, name, relay, deadline } = deployment;
  writeConfig(appDir, name, deployment.env);
  const marker = markerPath(name);
  mkdirSync(path.join(appDir, ASSETS.directory, path.dirname(marker)), { recursive: true });
  writeFileSync(path.join(appDir, ASSETS.directory, marker), name);
  // Made ahead of it: it makes the bucket itself only where the build left something to put in it.
  await relay.createBucket(`${name}-cache`);
  await run('pnpm', ['exec', 'opennextjs-cloudflare', 'deploy'], {
    cwd: appDir,
    env: applicationEnv(cloudflareVariables(relay.api)),
    deadline,
  });
  return { script: name, ready: { path: marker, holds: name } };
}

export const opennext: Adapter = { cost: 30, build, deploy };
