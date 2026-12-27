import { createHash } from 'node:crypto';

import type { AppRuntime } from '@stayingupwind/core/manifest';
import { functionBinding } from '@stayingupwind/host/bindings';

import type { WorkerBinding } from './cloudflare/form.ts';
import {
  type AccountScope,
  getScriptSubdomain,
  listDeployments,
  putScript,
  type ScriptSubdomain,
  setScriptSubdomain,
  uploadVersion,
} from './cloudflare/workers.ts';
import { cronTableParts } from './crons.ts';
import type { ProjectNames } from './names.ts';
import type { WorkerScript } from './shipped.ts';
import type { ProjectStores } from './stores.ts';
import {
  COMPATIBILITY_DATE,
  deploymentAfterUpload,
  ensureWorker,
  holdReach,
  type ListedWait,
  shippedForm,
} from './uploads.ts';
import { CRON_SECRET, type CronTable, cronsBindingName } from './workers/protocol.ts';

/**
 * The edge's version for a deployment: the shipped edge, its pointer fixed (`POINTER`), each of the
 * deployment's Functions bound by the name the pointer gives it, and its version's own id bound
 * (`CF_VERSION_METADATA`), for the readiness answer to say which version is answering. Where the
 * deployment has cron jobs, the version holds them by trigger (`CRONS`, in parts); and the secret
 * they are sent with wherever the project set one (`CRON_SECRET`), jobs or none, so that a version
 * a rollback keeps it from has it. The triggers themselves are the Worker's, set once the version
 * has the traffic (`crons.ts`).
 *
 * The first deployment of a project creates the edge with its version live at once — there is no
 * other to keep serving. Every other one uploads a version that takes no traffic until it has been
 * checked (`activate.ts`). A version is tagged with its deployment and its pointer's digest. A run
 * stopped after its upload leaves a version nothing serves; the next run stages the build anew —
 * another manifest, another pointer — and uploads one of its own.
 *
 * The edge's reach — whether it is on `workers.dev` — is the Worker's, not a version's: it changes
 * for the live version as soon as it is set. So a later deployment only widens it here, where its
 * settings say to, for the new version to be asked there; the reach is narrowed to what the
 * settings say once the new version has the traffic, and not before (`deploy-run.ts`). A version
 * that fails its checks leaves the live one reached where it was.
 */

const TAG_DIGITS = 12;

export interface EdgeVersionInput extends ListedWait {
  readonly scope: AccountScope;
  readonly names: ProjectNames;
  readonly stores: Pick<ProjectStores, 'bucket' | 'cacheState' | 'edgeState'>;
  readonly script: WorkerScript;
  /** Forward a client disconnect to the running Go handler through its service binding. */
  readonly goRoutes: boolean;
  readonly pointer: string;
  readonly app: AppRuntime;
  /** Every hostname the edge is reached on, comma-separated. */
  readonly hostnames: string;
  readonly images: boolean;
  readonly reach: ScriptSubdomain;
  readonly message: string;
  readonly existing: ReadonlySet<string>;
  /** The deployment's cron jobs, by the trigger each fires on. */
  readonly crons: CronTable;
  /** The secret the jobs are sent with, as the command read it; nothing where none is set. */
  readonly cronSecret: string | undefined;
  /**
   * Whether the version keeps the secret the edge's newest version holds: for a rollback whose
   * environment sets none, as Cloudflare keeps only the newest version's.
   */
  readonly keepSecrets: boolean;
}

export interface EdgeVersion {
  readonly versionId: string;
  /** Whether the upload made the version live, as the first one of a project is. */
  readonly live: boolean;
}

/** What the edge's version for a deployment is tagged with: the deployment, and its pointer. */
export function edgeTag(deploymentId: string, pointer: string): string {
  const digest = createHash('sha256').update(pointer).digest('hex').slice(0, TAG_DIGITS);
  return `${deploymentId}:${digest}`;
}

/** The deployment an edge version's tag names; nothing for a version of no deployment's. */
export function deploymentOfTag(tag: string | undefined): string | undefined {
  const deploymentId = tag?.split(':', 1)[0];
  return deploymentId?.startsWith('dpl_') === true ? deploymentId : undefined;
}

function serviceBinding(service: string): WorkerBinding {
  return { type: 'service', name: functionBinding(service), service };
}

/** The Functions the pointer names, each as the binding the edge reaches it by. */
function functionBindings(app: AppRuntime): WorkerBinding[] {
  const scripts = new Set([
    app.scriptName,
    ...(app.middlewareScriptName === undefined ? [] : [app.middlewareScriptName]),
    ...Object.values(app.functions ?? {}),
  ]);
  return [...scripts].map((service) => serviceBinding(service));
}

function bindingsOf(input: EdgeVersionInput): WorkerBinding[] {
  const { names, stores } = input;
  return [
    { type: 'kv_namespace', name: 'EDGE_STATE', namespace_id: stores.edgeState },
    { type: 'kv_namespace', name: 'CACHE_STATE', namespace_id: stores.cacheState },
    { type: 'r2_bucket', name: 'ARTIFACTS', bucket_name: stores.bucket },
    { type: 'plain_text', name: 'POINTER', text: input.pointer },
    { type: 'plain_text', name: 'HOSTNAMES', text: input.hostnames },
    { type: 'service', name: 'CACHE_SIGNALS', service: names.cache, entrypoint: 'CacheSignals' },
    { type: 'version_metadata', name: 'CF_VERSION_METADATA' },
    ...(input.images ? [{ type: 'images', name: 'IMAGES' } as const] : []),
    ...functionBindings(input.app),
    ...cronBindings(input),
  ];
}

/** One part of the deployment's cron jobs, under the binding of its place. */
function cronPartBinding(text: string, part: number): WorkerBinding {
  return { type: 'plain_text', name: cronsBindingName(part), text };
}

/** The deployment's cron jobs, in parts, and the secret they are sent with, jobs or none. */
function cronBindings({ crons, cronSecret }: EdgeVersionInput): WorkerBinding[] {
  return [
    ...cronTableParts(crons).map((text, part) => cronPartBinding(text, part)),
    ...(cronSecret === undefined
      ? []
      : [{ type: 'secret_text', name: CRON_SECRET, text: cronSecret } as const]),
  ];
}

/**
 * The edge's reach widened to take in what the settings give it, and narrowed in nothing: what the
 * live version is reached on stays until the new one has the traffic.
 */
async function widenReach(
  scope: AccountScope,
  name: string,
  reach: ScriptSubdomain,
): Promise<void> {
  const now = await getScriptSubdomain(scope, name);
  const wide: ScriptSubdomain = {
    enabled: now?.enabled === true || reach.enabled,
    previews_enabled: now?.previews_enabled === true || reach.previews_enabled,
  };
  if (now?.enabled !== wide.enabled || now.previews_enabled !== wide.previews_enabled) {
    await setScriptSubdomain(scope, name, wide);
  }
}

/** Upload the edge's version for the deployment. */
export async function uploadEdgeVersion(input: EdgeVersionInput): Promise<EdgeVersion> {
  const { scope, names } = input;
  const tag = edgeTag(input.app.deploymentId, input.pointer);
  const deployments = input.existing.has(names.edge)
    ? await listDeployments(scope, names.edge)
    : undefined;
  const first = deployments === undefined || deployments.length === 0;
  const form = shippedForm(input.script.script, {
    compatibility_date: COMPATIBILITY_DATE,
    // The edge compresses live responses with `node:zlib` and cancels external rewrites on disconnect.
    compatibility_flags: input.goRoutes
      ? ['nodejs_compat', 'enable_request_signal', 'request_signal_passthrough']
      : ['nodejs_compat', 'enable_request_signal'],
    bindings: bindingsOf(input),
    annotations: { 'workers/tag': tag, 'workers/message': input.message },
    ...(input.keepSecrets && { keep_bindings: ['secret_text'] }),
  });
  if (!first) {
    const version = await uploadVersion(scope, names.edge, form);
    // `deploy.workersDev` may have changed since the edge was made: on now where it is to be, for
    // the version to be asked there; off only once the version has the traffic.
    await widenReach(scope, names.edge, input.reach);
    return { versionId: version.id, live: false };
  }
  await ensureWorker(scope, names.edge, input.reach, input.existing);
  await putScript(scope, names.edge, form);
  await holdReach(scope, names.edge, input.reach);
  const live = await deploymentAfterUpload(scope, names.edge, input);
  const versionId = live?.versions[0]?.version_id;
  if (versionId === undefined) {
    throw new Error(`${names.edge} was uploaded, and Cloudflare names no version of it live`);
  }
  return { versionId, live: true };
}
