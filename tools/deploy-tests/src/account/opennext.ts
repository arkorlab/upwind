import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { EnvEntry } from '../client.ts';
import {
  type Adapter,
  type BuildOptions,
  type Deployed,
  type Deployment,
  markerPath,
  OTHER_ADAPTER_REQUESTS,
} from './adapter.ts';
import { NO_TOKEN, PLACEHOLDER_ACCOUNT } from './client.ts';
import { adapterFile, depend, pinned, readManifest, writeManifest } from './manifest.ts';
import { applicationEnv, install, run, type Variables } from './run.ts';

/**
 * OpenNext's Cloudflare adapter, as its documentation sets a project up: its own build around the
 * application's, one Worker with static assets, R2 for cached pages, and Durable Objects for the
 * revalidation queue and the tag cache.
 */

const ASSETS = path.join('.open-next', 'assets');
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
    assets: { directory: ASSETS, binding: 'ASSETS' },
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

/** Written beside the application; with `images`, bound to Cloudflare Images as well. */
export function writeConfig(
  appDir: string,
  name: string,
  env: readonly EnvEntry[],
  images = false,
): void {
  const config = {
    ...wranglerConfig(name, env),
    ...(images && { images: { binding: 'IMAGES' } }),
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
  copyFileSync(
    adapterFile('opennext', 'open-next.config.ts'),
    path.join(appDir, 'open-next.config.ts'),
  );
  // Read by the build as well, for the date and the flags; the name is the deployment's to give.
  writeConfig(appDir, 'dt', [], images);
  writeAssetHeaders(appDir);
  const options = { cwd: appDir, env: applicationEnv(), deadline };
  await install(options);
  // It runs `pnpm build`: the script the harness wrote, and the application's own `prebuild` before
  // it, which `applicationEnv` sees to.
  await run('pnpm', ['exec', 'opennextjs-cloudflare', 'build'], options);
  // Where Next.js wrote it, which is where OpenNext reads it as well. Its own copy, among the assets,
  // is below the application's base path.
  return { buildId: readFileSync(path.join(appDir, '.next', 'BUILD_ID'), 'utf8').trim() };
}

async function deploy(deployment: Deployment): Promise<Deployed> {
  const { appDir, name, relay, deadline } = deployment;
  await relay.admitted(name, OTHER_ADAPTER_REQUESTS, deadline);
  writeConfig(appDir, name, deployment.env);
  const marker = markerPath(name);
  mkdirSync(path.join(appDir, ASSETS, path.dirname(marker)), { recursive: true });
  writeFileSync(path.join(appDir, ASSETS, marker), name);
  // Made ahead of it: it makes the bucket itself only where the build left something to put in it.
  await relay.createBucket(`${name}-cache`);
  await run('pnpm', ['exec', 'opennextjs-cloudflare', 'deploy'], {
    cwd: appDir,
    env: applicationEnv(cloudflareVariables(relay.api)),
    deadline,
  });
  return { script: name, ready: { path: marker, holds: name } };
}

export const opennext: Adapter = { build, deploy };
