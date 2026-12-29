import { createHash } from 'node:crypto';

import { type WorkerMetadata, workerForm } from './cloudflare/form.ts';
import {
  type AccountScope,
  createWorker,
  getScriptSubdomain,
  listDeployments,
  listVersions,
  type ScriptSubdomain,
  setScriptSubdomain,
  type WorkerDeployment,
  type WorkerVersion,
} from './cloudflare/workers.ts';

/**
 * How a deploy uploads a Worker of the project's own — the edge, the cache and its read gateway,
 * the prefetch Worker, the agent — as opposed to a Function, which the build made.
 *
 * Each is one ES module, the one `dist/shipped/` holds, run at the date its packages are tested at.
 * Each is made first with the reach it should have (`ensureWorker`), so that one meant for service
 * bindings alone is never on `workers.dev`, not even between its upload and a change of setting;
 * and held to that reach again after each upload, which a first upload may have changed.
 */

/** The date every Worker of the project's own runs at: the one its packages are tested at. */
export const COMPATIBILITY_DATE = '2026-09-15';
/** The one module of a shipped Worker. */
export const MAIN_MODULE = 'index.mjs';

/** Reached by service bindings alone: on neither `workers.dev` nor a version's preview URL. */
export const UNREACHED: ScriptSubdomain = { enabled: false, previews_enabled: false };

/**
 * What the tag of every upload of the project's own Workers begins with but the edge's, whose tag
 * begins with a deployment's id. A Worker is known to be the project's by it (`foreignWorkers`).
 */
export const OWN_TAG = 'upwind:';

/** What the tag of every Durable Object migration a deploy makes begins with, whichever upwind's. */
const MIGRATION_TAG_PREFIX = 'upwind-v';
/** The first migration of a Worker of the project's own, which makes its classes. */
export const FIRST_MIGRATION_TAG = `${MIGRATION_TAG_PREFIX}1`;

const encoder = new TextEncoder();
const TAG_DIGITS = 16;
/** How long an upload is given to be in the list of its Worker's deployments, and how often it is read. */
const LISTED_WAIT_MS = 30_000;
const LISTED_POLL_MS = 1000;

function waitFor(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Why a Worker whose last Durable Object migration has this tag is not one for this upwind to upload
 * again; nothing where it is.
 */
export function migrationRefusal(name: string, applied: string | undefined): string | undefined {
  if (applied === undefined || applied === FIRST_MIGRATION_TAG) {
    return undefined;
  }
  // Cloudflare refuses a version that lacks a class the Worker has, with no word of what to do.
  return applied.startsWith(MIGRATION_TAG_PREFIX)
    ? `${name} was deployed by a newer upwind than this one, which gave it Durable Object classes this one does not know (${applied}); deploy with that version or a later one`
    : `${name} has applied Durable Object migrations up to ${applied}, which no version of upwind deploy made; it is not this project's`;
}

/** The form that uploads a shipped Worker. */
export function shippedForm(
  script: string,
  metadata: Omit<WorkerMetadata, 'main_module'>,
): FormData {
  return workerForm({ ...metadata, main_module: MAIN_MODULE }, [
    { name: MAIN_MODULE, type: 'esm', bytes: encoder.encode(script) },
  ]);
}

/**
 * What a Worker of the project's own is tagged with: its code and everything its upload says
 * besides a secret's value, digested. The same tag is the same upload, which is not made again.
 */
export function infraTag(script: string, metadata: unknown): string {
  const digest = createHash('sha256')
    .update(script)
    .update('\n')
    .update(JSON.stringify(metadata))
    .digest('hex');
  return `${OWN_TAG}infra:${digest.slice(0, TAG_DIGITS)}`;
}

/**
 * The tag of a Worker's newest version — the one numbered highest, whatever order a listing is in;
 * nothing for a Worker with none, or none tagged.
 */
export async function newestTag(scope: AccountScope, name: string): Promise<string | undefined> {
  const versions = await listVersions(scope, name);
  let newest: WorkerVersion | undefined;
  for (const version of versions) {
    if (newest === undefined || (version.number ?? 0) > (newest.number ?? 0)) {
      newest = version;
    }
  }
  return newest?.annotations?.['workers/tag'];
}

/** Make a Worker that is not on the account yet, reachable only as said. */
export async function ensureWorker(
  scope: AccountScope,
  name: string,
  reach: ScriptSubdomain,
  existing: ReadonlySet<string>,
): Promise<void> {
  if (!existing.has(name)) {
    await createWorker(scope, name, reach);
  }
}

/** Hold a Worker to the reach it should have, where an upload left it otherwise. */
export async function holdReach(
  scope: AccountScope,
  name: string,
  reach: ScriptSubdomain,
): Promise<void> {
  const now = await getScriptSubdomain(scope, name);
  if (now?.enabled !== reach.enabled || now.previews_enabled !== reach.previews_enabled) {
    await setScriptSubdomain(scope, name, reach);
  }
}

/** What the wait for a deployment to be listed goes by; the process's own clock where not given. */
export interface ListedWait {
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly now?: (() => number) | undefined;
}

/**
 * A Worker's live deployment, read after an upload that made one.
 *
 * Cloudflare can take an upload and still list no deployment of the Worker right after it: a first
 * `upwind deploy` then stopped with its site uploaded and nothing wrong. So a list with none is read
 * again for a while. Nothing where it still has none.
 */
export async function deploymentAfterUpload(
  scope: AccountScope,
  name: string,
  wait: ListedWait,
): Promise<WorkerDeployment | undefined> {
  const sleep = wait.sleep ?? waitFor;
  const now = wait.now ?? Date.now;
  const until = now() + LISTED_WAIT_MS;
  for (;;) {
    const [live] = (await listDeployments(scope, name)) ?? [];
    if (live !== undefined || now() >= until) {
      return live;
    }
    await sleep(LISTED_POLL_MS);
  }
}
