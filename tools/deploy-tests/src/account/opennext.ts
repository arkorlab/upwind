import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { EnvEntry } from '../client.ts';
import { type Adapter, type Deployed, type Deployment, markerPath } from './adapter.ts';
import { NO_TOKEN, PLACEHOLDER_ACCOUNT } from './client.ts';
import { adapterFile, depend, pinned, readManifest, writeManifest } from './manifest.ts';
import { applicationEnv, run, type Variables } from './run.ts';

/**
 * OpenNext's Cloudflare adapter, as its documentation sets a project up: its own build around the
 * application's, one Worker with static assets, R2 for cached pages, and Durable Objects for the
 * revalidation queue and the tag cache.
 */

const ASSETS = path.join('.open-next', 'assets');
/** What the build prerendered, which its deployment puts in the bucket first. */
const CACHE = path.join('.open-next', 'cache');
/**
 * Set by a check that has no account: the Worker OpenNext fills the bucket through is a remote
 * preview, which only Cloudflare can run.
 */
export const EMPTY_CACHE_ENV = 'ADAPTER_TEST_EMPTY_CACHE';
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

function writeConfig(appDir: string, name: string, env: readonly EnvEntry[]): void {
  writeFileSync(
    path.join(appDir, 'wrangler.jsonc'),
    `${JSON.stringify(wranglerConfig(name, env), undefined, 2)}\n`,
  );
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

async function build(appDir: string, deadline: number | undefined): Promise<{ buildId: string }> {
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
  writeConfig(appDir, 'dt', []);
  const options = { cwd: appDir, env: applicationEnv(), deadline };
  await run('pnpm', ['install', '--no-frozen-lockfile', '--prod=false'], options);
  // It runs the application's own `build` script, which is the one the harness wrote.
  await run('pnpm', ['exec', 'opennextjs-cloudflare', 'build'], options);
  return { buildId: readFileSync(path.join(appDir, ASSETS, 'BUILD_ID'), 'utf8').trim() };
}

async function deploy(deployment: Deployment): Promise<Deployed> {
  const { appDir, name, relay, deadline } = deployment;
  writeConfig(appDir, name, deployment.env);
  const marker = markerPath(name);
  mkdirSync(path.join(appDir, ASSETS, path.dirname(marker)), { recursive: true });
  writeFileSync(path.join(appDir, ASSETS, marker), name);
  if (process.env[EMPTY_CACHE_ENV] === '1') {
    rmSync(path.join(appDir, CACHE), { recursive: true, force: true });
  }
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
