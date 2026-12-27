import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
import { packageOf, projectOf } from './project.ts';
import { applicationEnv, install, NO_NEXT_ADAPTER, run, type Variables } from './run.ts';

/**
 * OpenNext's Cloudflare adapter, as its documentation sets a project up: its own build around the
 * application's, one Worker with static assets, R2 for cached pages, and Durable Objects for the
 * revalidation queue and the tag cache.
 */

const ASSETS = path.join('.open-next', 'assets');
const CONFIG = 'open-next.config.ts';
/**
 * Where its configuration is kept, and its build told of it (`--openNextConfigPath`): beside the
 * application, but where no `**` of a `tsconfig.json` reaches. A fixture that checks the declarations of
 * its libraries (`skipLibCheck: false`, `use-params`) would check OpenNext's too, for a file its author
 * did not write, and they need types of the Workers runtime the fixture has not.
 */
const CONFIG_DIRECTORY = '.opennext-setup';
/** A date the Workers runtime has had for a while, so that a run a month from now is the same. */
const COMPATIBILITY_DATE = '2026-12-01';

/**
 * The Worker's configuration, for an application of that name whose build is in `output`.
 *
 * The Worker runs ahead of its static files, with what its guide says goes with that: public files
 * are then behind the application's middleware, rewrites and headers, as Next.js has them. The other
 * way, which its template leaves at Cloudflare's default, costs less and serves them past all three
 * (https://opennext.js.org/cloudflare/howtos/assets).
 */
export function wranglerConfig(
  name: string,
  env: readonly EnvEntry[],
  output = '.',
): Record<string, unknown> {
  return {
    name,
    main: path.join(output, '.open-next/worker.js'),
    compatibility_date: COMPATIBILITY_DATE,
    compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
    workers_dev: false,
    preview_urls: false,
    assets: {
      directory: path.join(output, ASSETS),
      binding: 'ASSETS',
      run_worker_first: true,
      html_handling: 'none',
      not_found_handling: 'none',
    },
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
  const base = packageOf(appDir);
  const config = {
    ...wranglerConfig(name, env, base === appDir ? projectOf(appDir).output : '.'),
    ...(images && { images: { binding: 'IMAGES' } }),
  };
  writeFileSync(path.join(base, 'wrangler.jsonc'), `${JSON.stringify(config, undefined, 2)}\n`);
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

/**
 * The configuration of a workspace whose application is no package of its own: the same, told where the
 * application is, where its build leaves its output and where the `package.json` is, and that it is
 * built already, as its guide for Nx has them (https://opennext.js.org/aws/config/nx). OpenNext keeps
 * files of its own beside that output while it has the application built, and `nx-handling`'s build
 * begins by deleting the directory.
 */
export function workspaceConfig(config: string, app: string, output: string): string {
  const [head, tail, ...rest] = config.split('export default defineCloudflareConfig(');
  if (head === undefined || tail === undefined || rest.length > 0) {
    throw new Error(`${CONFIG} of the harness has another shape than this reads`);
  }
  const where = {
    appPath: app,
    buildOutputPath: output,
    packageJsonPath: '.',
    buildCommand: 'exit 0',
  };
  return `${head}const cloudflare = defineCloudflareConfig(${tail}
export default { ...cloudflare, ...${JSON.stringify(where)} };
`;
}

/** Write OpenNext's configuration; the arguments its build is told of it by. */
function configure(appDir: string): string[] {
  const { app, output, isPackage } = projectOf(appDir);
  const own = readFileSync(adapterFile('opennext', CONFIG), 'utf8');
  if (!isPackage) {
    // Where its preview looks for it as well, which has no such argument and compiles it again to
    // find the output.
    writeFileSync(path.join(appDir, CONFIG), workspaceConfig(own, app, output));
    return [];
  }
  const file = path.join(CONFIG_DIRECTORY, CONFIG);
  const base = packageOf(appDir);
  mkdirSync(path.join(base, CONFIG_DIRECTORY), { recursive: true });
  writeFileSync(path.join(base, file), own);
  return ['--openNextConfigPath', file];
}

async function build(
  appDir: string,
  { deadline, images }: BuildOptions,
): Promise<{ buildId: string }> {
  const base = packageOf(appDir);
  const { app, output, isPackage } = projectOf(appDir);
  const manifest = readManifest(base);
  const packages = Object.entries(pinned('opennext'));
  for (const [name, version] of packages) {
    depend(manifest, name, version);
  }
  writeManifest(base, manifest);
  const config = configure(appDir);
  // Read by the build as well, for the date and the flags; the name is the deployment's to give.
  writeConfig(appDir, 'dt', [], images);
  writeAssetHeaders(path.join(appDir, app));
  const options = { cwd: base, env: applicationEnv(NO_NEXT_ADAPTER), deadline };
  await install({ ...options, cwd: appDir });
  if (!isPackage) {
    // With what OpenNext sets for the build it starts itself.
    const env = {
      ...options.env,
      NEXT_PRIVATE_STANDALONE: 'true',
      NEXT_PRIVATE_OUTPUT_TRACE_ROOT: appDir,
    };
    await run('pnpm', ['run', 'build'], { ...options, env });
  }
  // It runs `pnpm build`: the script the harness wrote, and the application's own `prebuild` before
  // it, which `applicationEnv` sees to.
  await run('pnpm', ['exec', 'opennextjs-cloudflare', 'build', ...config], options);
  // Where Next.js wrote it, which is where OpenNext reads it as well. Its own copy, among the assets,
  // is below the application's base path.
  return { buildId: readFileSync(path.join(appDir, output, '.next', 'BUILD_ID'), 'utf8').trim() };
}

async function deploy(deployment: Deployment): Promise<Deployed> {
  const { appDir, name, relay, deadline } = deployment;
  writeConfig(appDir, name, deployment.env);
  const marker = markerPath(name);
  const assets = path.join(appDir, projectOf(appDir).output, ASSETS);
  mkdirSync(path.join(assets, path.dirname(marker)), { recursive: true });
  writeFileSync(path.join(assets, marker), name);
  // Made ahead of it: it makes the bucket itself only where the build left something to put in it.
  await relay.createBucket(`${name}-cache`);
  await run('pnpm', ['exec', 'opennextjs-cloudflare', 'deploy'], {
    cwd: packageOf(appDir),
    env: applicationEnv(cloudflareVariables(relay.api)),
    deadline,
  });
  return { script: name, ready: { path: marker, holds: name } };
}

export const opennext: Adapter = { cost: 30, build, deploy };
