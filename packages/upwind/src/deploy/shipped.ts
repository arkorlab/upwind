import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { StackScripts } from '@stayingupwind/local';

/**
 * The code a deploy carries with it: the Workers it puts on an account beside the build's
 * Functions — five for every project, and two more for one that uses the Workflow SDK — and the two
 * modules a build bundles into every Function: the runtime cache's host, and the client of the World
 * the SDK runs on. A static site ships its own Worker instead.
 *
 * Shipped built. The packages they are made of — the edge, the cache, the World, the deploy
 * assembly — are TypeScript sources that a registry does not carry, so the published command carries
 * them bundled, in `dist/shipped/`, each with its digest in a manifest beside it: what a version of
 * this command deploys and builds with is exactly that, whatever is installed where it runs. A run
 * from this repository's own sources, which has no `dist/`, bundles the Workers from the sources
 * instead, as the build of the published command does, and names the sources' host and client.
 *
 * The Workers are minified, and the two modules are not. A Worker is uploaded as it is shipped, to
 * every account a project is deployed on, so it is shipped with its whitespace and comments taken
 * out and its syntax compressed — and with every name as it was written, since a Worker that fails
 * on an account is read there from a stack trace and the module that was uploaded, with nothing to
 * read either back through (`bundleWorker`, in `@stayingupwind/local`, says what that keeps and what
 * it costs). The host and the client are never uploaded as they are shipped: a project's build
 * bundles them into each Function and minifies them there, so minifying them here would take nothing
 * off an account. Shipped as it was written, what that build says of the host names a line a person
 * can read, and the imports it leaves out are rewritten in a text that quotes each as its source does
 * (`cache-host.ts`), where a minifier prints a string however is shortest.
 *
 * A Worker's digest is what tells a deploy whether the one on the account is already this code:
 * uploaded with it as a tag, a Worker whose tag is the same is not uploaded again. It is the digest
 * of the module as shipped, so of the minified one.
 */

/** The Workers of a project's own, by their role: the last two for one that uses the Workflow SDK. */
export const WORKER_ROLES = [
  'edge',
  'agent',
  'cache',
  'cache-read',
  'prefetch',
  'workflow',
  'workflow-dispatch',
] as const;
export type WorkerRole = (typeof WORKER_ROLES)[number];

export interface WorkerScript {
  readonly role: WorkerRole;
  /** One ES module, `index.mjs` when uploaded. */
  readonly script: string;
  readonly sha256: string;
}

/**
 * The cache's Function host, the module a build names by its path: the sources' own in this
 * repository, or the shipped bundle, whose imports a build points at the project's own runtime
 * first (`cache-host.ts`).
 */
export type CacheHostSource =
  | { readonly kind: 'source'; readonly path: string }
  | { readonly kind: 'bundle'; readonly path: string; readonly sha256: string };

/** A file `dist/shipped/` holds, and the digest of what it holds. */
export interface ShippedFile {
  readonly file: string;
  readonly sha256: string;
}

/**
 * The Workers of the stack `upwind preview` serves a build on, of its own: its edge, its agent and
 * the router of what its Functions fetch, each as it was written — none is uploaded anywhere. The
 * cache's three it runs, and the World's two, are the deploy's (`workers`), which the stack bundles
 * the same way from the same sources, minified as they are (`scripts/shipped.ts` holds the two to the
 * same bytes).
 */
export const PREVIEW_ROLES = ['edge', 'agent', 'outbound'] as const;
export type PreviewRole = (typeof PREVIEW_ROLES)[number];

/** What `dist/shipped/manifest.json` says. */
export interface ShippedManifest {
  readonly workers: Readonly<Record<WorkerRole, ShippedFile>>;
  readonly cacheHost: ShippedFile;
  /** The client of the World the Workflow SDK runs on: one whole module, which leaves nothing out. */
  readonly workflowWorld: ShippedFile;
  /** Read as possibly absent: a manifest without it is of an install that is not whole. */
  readonly preview?: Readonly<Record<PreviewRole, ShippedFile>> | undefined;
  /** The Worker of a site `--static-assets` makes; read as `preview` is. */
  readonly staticSite?: ShippedFile | undefined;
}

export const SHIPPED_MANIFEST_FILE = 'manifest.json';

export function sha256Of(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** Where the shipped code is, beside the module this is bundled into; nothing for a run from sources. */
function shippedDir(): string | undefined {
  // eslint-disable-next-line unicorn/no-missing-local-resource -- beside the bundled command in `dist/`, not beside its sources
  const dir = fileURLToPath(new URL('shipped/', import.meta.url));
  return existsSync(path.join(dir, SHIPPED_MANIFEST_FILE)) ? dir : undefined;
}

async function shippedManifest(dir: string): Promise<ShippedManifest> {
  return JSON.parse(
    await readFile(path.join(dir, SHIPPED_MANIFEST_FILE), 'utf8'),
  ) as ShippedManifest;
}

/** What a shipped file holds, refused where it is not what the manifest names. */
async function textShipped(dir: string, shipped: ShippedFile, what: string): Promise<string> {
  const text = await readFile(path.join(dir, shipped.file), 'utf8');
  if (sha256Of(text) !== shipped.sha256) {
    throw new Error(`the shipped ${what} is not the one its manifest names; reinstall upwind`);
  }
  return text;
}

async function workersShipped(dir: string): Promise<Record<WorkerRole, WorkerScript>> {
  const manifest = await shippedManifest(dir);
  const entries = await Promise.all(
    WORKER_ROLES.map(async (role): Promise<readonly [WorkerRole, WorkerScript]> => {
      const shipped = manifest.workers[role];
      const script = await textShipped(dir, shipped, `${role} Worker`);
      return [role, { role, script, sha256: shipped.sha256 }];
    }),
  );
  return Object.fromEntries(entries) as Record<WorkerRole, WorkerScript>;
}

/** Where each Worker's code starts, in this repository's sources and the packages beside them. */
export function workerEntries(): Readonly<Record<WorkerRole, string>> {
  return {
    edge: fileURLToPath(new URL('workers/edge.ts', import.meta.url)),
    agent: fileURLToPath(new URL('workers/agent.ts', import.meta.url)),
    cache: fileURLToPath(import.meta.resolve('@stayingupwind/cache/standalone/worker')),
    'cache-read': fileURLToPath(import.meta.resolve('@stayingupwind/cache/standalone/read-worker')),
    prefetch: fileURLToPath(import.meta.resolve('@stayingupwind/cache/prefetch-worker')),
    workflow: fileURLToPath(import.meta.resolve('@stayingupwind/workflow/worker')),
    'workflow-dispatch': fileURLToPath(import.meta.resolve('@stayingupwind/workflow/dispatcher')),
  };
}

/** The cache's Function host, in the sources. */
export function cacheHostEntry(): string {
  return fileURLToPath(import.meta.resolve('@stayingupwind/cache/function/host'));
}

/** The client of the Workflow SDK's World, in the sources. */
export function workflowWorldEntry(): string {
  return fileURLToPath(import.meta.resolve('@stayingupwind/workflow/client'));
}

/** The scope every package of upwind's own is published under, and this command's own name. */
const OWN_SCOPE = '@stayingupwind/';
const OWN_NAME = 'upwind';

/** The name in the nearest `package.json` above `file` that has one. */
function packageOf(file: string): string | undefined {
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'package.json');
    if (existsSync(candidate)) {
      const manifest: unknown = JSON.parse(readFileSync(candidate, 'utf8'));
      const name: unknown =
        typeof manifest === 'object' && manifest !== null
          ? Reflect.get(manifest, 'name')
          : undefined;
      if (typeof name === 'string') {
        return name;
      }
    }
    if (path.dirname(dir) === dir) {
      return undefined;
    }
  }
}

/**
 * Refuses a bundle of anything but upwind's own packages, this command included, and what they
 * install: what a deploy ships is what upwind ships, and nothing else of the repository it was
 * built in.
 */
export function assertUpwindOnly(entry: string, inputs: readonly string[], root: string): void {
  const foreign = inputs
    .map((input) => path.resolve(root, input))
    .filter((file) => !file.split(path.sep).includes('node_modules'))
    .filter((file) => {
      const name = packageOf(file);
      return name !== OWN_NAME && name?.startsWith(OWN_SCOPE) !== true;
    });
  if (foreign.length > 0) {
    throw new Error(
      `${entry} bundles modules of no package of upwind's own: ${foreign.join(', ')}`,
    );
  }
}

/**
 * Bundle the Workers from the sources, as the published command's build does: each minified with its
 * names kept, as every one of them is put on an account.
 */
export async function bundleWorkers(): Promise<Record<WorkerRole, WorkerScript>> {
  // Only here: the bundler is this repository's, and a published command never reaches this line.
  const { bundleWorker } = await import('@stayingupwind/local');
  const entries = workerEntries();
  const bundled = await Promise.all(
    WORKER_ROLES.map(async (role): Promise<readonly [WorkerRole, WorkerScript]> => {
      const worker = await bundleWorker(entries[role], { minify: true });
      assertUpwindOnly(worker.entry, worker.inputs, worker.root);
      return [role, { role, script: worker.script, sha256: sha256Of(worker.script) }];
    }),
  );
  return Object.fromEntries(bundled) as Record<WorkerRole, WorkerScript>;
}

/**
 * Bundle the Worker of a site `--static-assets` makes from the sources, minified as the others are.
 * It is none of the roles above: a standard deploy never uploads it, and everything that goes over
 * those would. Its table (`workers/static-table.ts`) is left for the deploy to upload beside it.
 */
export async function bundleStaticSite(): Promise<string> {
  const { bundleWorker } = await import('@stayingupwind/local');
  const worker = await bundleWorker(fileURLToPath(new URL('workers/static.ts', import.meta.url)), {
    minify: true,
    external: [/^\.\/static-table\.mjs$/u],
  });
  assertUpwindOnly(worker.entry, worker.inputs, worker.root);
  return worker.script;
}

/** The Worker of a site `--static-assets` makes: the one shipped, or the sources' own. */
export async function shippedStaticSite(): Promise<string> {
  const dir = shippedDir();
  if (dir === undefined) {
    return bundleStaticSite();
  }
  const { staticSite } = await shippedManifest(dir);
  if (staticSite === undefined) {
    throw new Error('the shipped manifest names no Worker of a static site; reinstall upwind');
  }
  return textShipped(dir, staticSite, 'static site Worker');
}

/** The Workers this command deploys: the ones it ships, or the sources' own where it runs from them. */
export async function shippedWorkers(): Promise<Record<WorkerRole, WorkerScript>> {
  const dir = shippedDir();
  return dir === undefined ? bundleWorkers() : workersShipped(dir);
}

/** The cache host a build names: the one shipped, or the sources' own. */
export async function shippedCacheHost(): Promise<CacheHostSource> {
  const dir = shippedDir();
  if (dir === undefined) {
    return { kind: 'source', path: cacheHostEntry() };
  }
  const { cacheHost } = await shippedManifest(dir);
  return { kind: 'bundle', path: path.join(dir, cacheHost.file), sha256: cacheHost.sha256 };
}

/**
 * The module a build names as the World the Workflow SDK runs on: the one shipped, or the sources'
 * own. Named where it is, unlike the cache's host: it holds all it imports, and reads what the
 * Function's runtime publishes for it rather than the runtime itself.
 */
export async function shippedWorkflowWorld(): Promise<string> {
  const dir = shippedDir();
  if (dir === undefined) {
    return workflowWorldEntry();
  }
  const { workflowWorld } = await shippedManifest(dir);
  await textShipped(dir, workflowWorld, 'client of the workflow World');
  return path.join(dir, workflowWorld.file);
}

/**
 * The Workers the stack of `upwind preview` runs: the ones this command ships, or nothing where it
 * runs from its sources, which the stack then bundles itself. Never the sources where something is
 * shipped: a published command has none to bundle, and a manifest without the preview's Workers is
 * of an install that is not whole.
 */
export async function shippedStackScripts(): Promise<StackScripts | undefined> {
  const dir = shippedDir();
  if (dir === undefined) {
    return undefined;
  }
  const { workers, preview } = await shippedManifest(dir);
  if (preview === undefined) {
    throw new Error('the shipped manifest names no Worker of a preview; reinstall upwind');
  }
  const [edge, agent, outbound, cache, cacheRead, prefetch, workflow, workflowDispatch] =
    await Promise.all([
      textShipped(dir, preview.edge, 'preview edge Worker'),
      textShipped(dir, preview.agent, 'preview agent Worker'),
      textShipped(dir, preview.outbound, 'preview outbound Worker'),
      textShipped(dir, workers.cache, 'cache Worker'),
      textShipped(dir, workers['cache-read'], 'cache-read Worker'),
      textShipped(dir, workers.prefetch, 'prefetch Worker'),
      textShipped(dir, workers.workflow, 'workflow Worker'),
      textShipped(dir, workers['workflow-dispatch'], 'workflow-dispatch Worker'),
    ]);
  return { edge, agent, outbound, cache, cacheRead, prefetch, workflow, workflowDispatch };
}
