import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import type { EnvEntry } from '../client.ts';
import {
  type Adapter,
  type BuildOptions,
  type Deployed,
  type Deployment,
  markerPath,
} from './adapter.ts';
import {
  depend,
  dependencyOf,
  type Manifest,
  pinned,
  readManifest,
  writeManifest,
} from './manifest.ts';
import { cloudflareVariables } from './opennext.ts';
import { projectOf } from './project.ts';
import { applicationEnv, install, NO_NEXT_ADAPTER, run } from './run.ts';

/**
 * vinext, as `vinext init --platform=cloudflare` sets a project up: the application built by Vite,
 * one Worker with static assets, and one of its caches (`cacheFlags`).
 *
 * What an application needs before that — one release of React for every part of it, a Sass that
 * Vite can use, a loader for a TypeScript configuration — is what vinext's own script for this suite
 * gives it (https://github.com/cloudflare/vinext/blob/main/scripts/e2e-deploy.sh, MIT), and so is
 * what it says of its cache headers. Without them many suites would fail on how they were installed.
 * What that script writes into the build's output for a suite to find is left out.
 */

const REACT = ['react', 'react-dom', 'react-server-dom-webpack'] as const;
/** Added to an application of the App Router, or where it names them itself. */
const APP_ROUTER_ONLY: ReadonlySet<string> = new Set(REACT);
/** The oldest Sass Vite 8 can use. */
const SASS = '^1.70.0';
const SASS_MINOR = 70;
const JITI = '2.7.0';
const TYPESCRIPT_CONFIG = /^(?:(?:next|postcss|tailwind|vite)\.config|\.postcssrc)\.[cm]?ts$/u;

/** What Workers Response Store is served by, which no other cache of vinext's asks for. */
const RESPONSE_STORE = '@cloudflare/workers-response-store';

/**
 * The cache an application is set up with. `kv` holds responses and data in Workers KV alone;
 * `response-store` is Workers Response Store as `vinext init` sets it up by default, in a Worker beside
 * the application's, which vinext's documentation recommends
 * (https://github.com/cloudflare/vinext/blob/vinext%401.4.9/docs/caching.mdx). `static-assets` is for
 * build output that does not change: pages rendered in the build and served by a cache that is only
 * read, with KV for data. It answers with the status of a page as the build found it, and revalidates
 * no page.
 */
export type VinextCache = keyof typeof CACHE_FLAGS;
const CACHE_FLAGS = {
  kv: ['--cdn-cache=data-cache', '--data-cache=kv'],
  'response-store': [
    '--cdn-cache=response-store',
    '--response-store-mode=service-binding',
    '--data-cache=none',
    '--no-warm-cache',
  ],
  'static-assets': ['--cdn-cache=static-assets', '--data-cache=kv'],
} as const;

/** The cache a run is of (`ADAPTER_TEST_VINEXT_CACHE`). */
export function cacheOf(value = process.env['ADAPTER_TEST_VINEXT_CACHE']): VinextCache {
  const asked = value === undefined || value === '' ? 'kv' : value;
  if (!Object.hasOwn(CACHE_FLAGS, asked)) {
    const caches = Object.keys(CACHE_FLAGS).join(', ');
    throw new Error(`ADAPTER_TEST_VINEXT_CACHE must be one of ${caches}, not '${asked}'`);
  }
  return asked as VinextCache;
}

/** What `vinext init` is told of a cache. */
export function cacheFlags(cache: VinextCache): readonly string[] {
  return CACHE_FLAGS[cache];
}

const OUTPUT = path.join('.cloudflare', 'output', 'v1', 'workers', 'default');

/** Whether an application asks for a Sass older than Vite takes. */
function oldSass(spec = ''): boolean {
  const [, major, minor] = /^[\s<=>^~]*(\d+)\.(\d+)/u.exec(spec) ?? [];
  return (
    major !== undefined &&
    (Number(major) < 1 || (Number(major) === 1 && Number(minor) < SASS_MINOR))
  );
}

/** What an application's `package.json` is for vinext, given what else is beside it. */
export function vinextManifest(
  manifest: Manifest,
  files: readonly string[],
  cache: VinextCache = 'kv',
): Manifest {
  const changed: Manifest = structuredClone(manifest);
  // pnpm refuses to run in an application that names another package manager.
  if (changed.packageManager?.startsWith('pnpm@') === false) {
    delete changed.packageManager;
  }
  const appRouter = files.includes('app') || files.includes('src/app');
  const packages = Object.entries(pinned('vinext'));
  for (const [name, version] of packages) {
    if (
      name === RESPONSE_STORE ? cache === 'response-store' : appRouter || !APP_ROUTER_ONLY.has(name)
    ) {
      depend(changed, name, version);
    }
  }
  for (const name of ['sass', 'sass-embedded']) {
    if (oldSass(dependencyOf(changed, name))) {
      depend(changed, name, SASS);
    }
  }
  if (
    files.some((file) => TYPESCRIPT_CONFIG.test(file)) &&
    dependencyOf(changed, 'jiti') === undefined
  ) {
    depend(changed, 'jiti', JITI);
  }
  return changed;
}

/** What an application's `build` script does before `next build`, which Vite's own build stands for. */
export function aheadOfNext(script = ''): string | undefined {
  const steps = script.split('&&').map((step) => step.trim());
  const next = steps.findIndex((step) => /(?:^|\s)next build(?:\s|$)/u.test(step));
  return next > 0 ? steps.slice(0, next).join(' && ') : undefined;
}

/** The names beside an application's `package.json`, and whether `app` is below `src`. */
function filesOf(appDir: string): string[] {
  const files = readdirSync(appDir);
  return existsSync(path.join(appDir, 'src', 'app')) ? [...files, 'src/app'] : files;
}

/**
 * The application's own directory, which is where vinext is set up: Vite's root is the application.
 * One in a workspace that is no package yet is made one, with what the workspace's root depends on.
 */
export function applicationOf(root: string): string {
  return path.join(root, projectOf(root).app);
}

function asPackage(root: string, appDir: string): void {
  if (!existsSync(path.join(appDir, 'package.json'))) {
    const { dependencies, devDependencies } = readManifest(root);
    writeManifest(appDir, {
      name: path.basename(appDir),
      private: true,
      scripts: { build: 'next build' },
      ...(dependencies !== undefined && { dependencies }),
      ...(devDependencies !== undefined && { devDependencies }),
    });
  }
}

async function build(
  root: string,
  { deadline, images }: BuildOptions,
): Promise<{ buildId: string }> {
  const appDir = applicationOf(root);
  asPackage(root, appDir);
  // The harness reads this as it cleans up, and only `next build` writes one.
  mkdirSync(path.join(appDir, '.next'), { recursive: true });
  writeFileSync(path.join(appDir, '.next', 'trace'), '');
  const own = readManifest(appDir);
  const { type } = own;
  const cache = cacheOf();
  writeManifest(appDir, vinextManifest(own, filesOf(appDir), cache));
  const options = {
    cwd: appDir,
    env: applicationEnv({
      ...NO_NEXT_ADAPTER,
      __NEXT_TEST_MODE: 'e2e',
      VINEXT_NEXT_DEPLOY_CACHE_CONTROL: '1',
    }),
    deadline,
  };
  // A workspace is installed from its root, whose own dependencies its packages may use.
  await install({ ...options, cwd: root });
  if (appDir !== root && !existsSync(path.join(root, 'pnpm-workspace.yaml'))) {
    await install(options);
  }
  // Ahead of `vinext init`, which reads a `next.config` that may name what this writes.
  await run('pnpm', ['run', '--if-present', 'prebuild'], options);
  await run(
    'pnpm',
    [
      'exec',
      'vinext',
      'init',
      '--platform=cloudflare',
      ...cacheFlags(cache),
      // As both commands of its guide for Cloudflare have it: a deployment there does not serve what
      // `--prerender` makes, except with the cache that is made of it.
      cache === 'static-assets' ? '--prerender' : '--no-prerender',
      // The Images binding reaches every image an account keeps, so no application is given it there.
      `--image-optimization=${images ? 'cloudflare-images' : 'none'}`,
      '--no-install',
      '--skip-check',
      '--skip-css-modules',
      '--force',
    ],
    options,
  );
  // It asks for the newest `cf`; what is installed, and what a run is of, is the pinned one.
  const manifest = readManifest(appDir);
  const { cf } = pinned('vinext');
  if (cf !== undefined) {
    depend(manifest, 'cf', cf);
  }
  writeManifest(appDir, manifest);
  // Vite is started itself, and not by the application's `build`: so what the application does ahead
  // of `next build` is done here. After it the harness prints markers, which the hook has of its own.
  const ahead = aheadOfNext(manifest.scripts?.['build']);
  if (ahead !== undefined) {
    await run('pnpm', ['exec', 'sh', '-c', ahead], options);
  }
  await run('pnpm', ['exec', 'vite', 'build'], options);
  // Next.js's own harness reads `next.config.js` again for a test's `@gate`, by the application's
  // `package.json`. `vinext init` made that one of ES modules, and one written as CommonJS then fails
  // to load there, which says nothing of what vinext built. Vite's own configuration stays a module,
  // by its name.
  if (type === undefined) {
    const built = readManifest(appDir);
    delete built['type'];
    writeManifest(appDir, built);
    renameSync(path.join(appDir, 'vite.config.ts'), path.join(appDir, 'vite.config.mts'));
  }
  return { buildId: readFileSync(path.join(appDir, 'dist', 'server', 'BUILD_ID'), 'utf8').trim() };
}

/** The built Worker's configuration, as this deploys it: named, on its route alone, with its variables. */
export function namedOutput(
  config: Readonly<Record<string, unknown>>,
  name: string,
  env: readonly EnvEntry[],
): Record<string, unknown> {
  const bindings = config['env'];
  if (typeof bindings !== 'object' || bindings === null) {
    throw new TypeError('the build wrote a Worker with no bindings: its output has another shape');
  }
  return {
    ...config,
    name,
    workersDev: false,
    previewUrls: false,
    env: {
      ...Object.fromEntries(env.map((entry) => [entry.name, { type: 'text', value: entry.value }])),
      VINEXT_NEXT_DEPLOY_CACHE_CONTROL: { type: 'text', value: '1' },
      ...bindings,
    },
  };
}

/** The built Worker's configuration. */
export function outputConfig(appDir: string): string {
  return path.join(appDir, OUTPUT, 'worker.config.json');
}

/** Rewrite the built Worker's configuration in place (`namedOutput`). */
export function nameOutput(appDir: string, name: string, env: readonly EnvEntry[]): void {
  const file = outputConfig(appDir);
  const config = JSON.parse(readFileSync(file, 'utf8')) as Readonly<Record<string, unknown>>;
  writeFileSync(file, JSON.stringify(namedOutput(config, name, env)));
}

/** The plugin as `vinext init` writes it: with options for the App Router, and with none for Pages. */
const PLUGIN = /\bcloudflare\((?:\{|(?=\)))/u;

/** The project's Vite configuration, by either name `build` leaves it. */
export function viteConfig(appDir: string): string {
  const file = path.join(appDir, 'vite.config.mts');
  return existsSync(file) ? file : path.join(appDir, 'vite.config.ts');
}

/**
 * The project's Vite configuration, for a preview with no inspector: its port is one for the whole
 * machine, and of two previews that start together the second ended as the first took it.
 */
export function withoutInspector(config: string): string {
  if (!PLUGIN.test(config)) {
    throw new Error("vinext init wrote no Cloudflare plugin into the project's Vite configuration");
  }
  return config.replace(PLUGIN, (call) =>
    call.endsWith('{') ? `${call}\n      inspectorPort: false,` : `${call}{ inspectorPort: false }`,
  );
}

async function deploy(deployment: Deployment): Promise<Deployed> {
  const { name, relay, deadline } = deployment;
  const appDir = applicationOf(deployment.appDir);
  nameOutput(appDir, name, deployment.env);
  // Served without the Worker, as everything below `/_next/static/` is.
  const marker = markerPath(name);
  mkdirSync(path.join(appDir, OUTPUT, 'assets', path.dirname(marker)), { recursive: true });
  writeFileSync(path.join(appDir, OUTPUT, 'assets', marker), name);
  await run('pnpm', ['exec', 'vinext-cloudflare', 'deploy', '--skip-build'], {
    cwd: appDir,
    env: applicationEnv(cloudflareVariables(relay.api)),
    deadline,
  });
  return { script: name, ready: { path: marker, holds: name } };
}

export const vinext: Adapter = { cost: 30, build, deploy };
