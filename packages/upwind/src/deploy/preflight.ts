import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  appFunctions,
  type DeploymentBundle,
  deploymentBundleSchema,
  type FunctionSpec,
  isNodeContainerFunction,
  type WorkerFunctionSpec,
} from '@stayingupwind/core/bundle';
import { GO_PROXY_BINDING } from '@stayingupwind/core/paas/go-proxy';
import { WORKFLOW_RUN_BINDING } from '@stayingupwind/workflow/protocol';

import { authLayout } from '../auth/layout.ts';
import type { DeploySettings } from './config.ts';
import { cronProblems, cronSecretProblem } from './crons.ts';
import { isHostBound, MAX_VARIABLE_BYTES, reservedNames, workflowNames } from './env.ts';
import { resourcesManifestOf } from './existing-bindings.ts';
import { type FunctionScript, functionScripts } from './names.ts';
import type { planOwnedDurableObjects } from './owned-durable-object-plan.ts';
import { CRON_SECRET } from './workers/protocol.ts';
import { SITE_HOST_VARIABLE } from './workflow-world.ts';

/**
 * What a deploy checks of a build before it reaches for an account: everything that would refuse
 * the deployment later, found while refusing it costs nothing.
 *
 * Each check is about a deployment that would *run* and be wrong — not one Cloudflare would turn
 * away, which it says itself, but one it would take and serve: a Function missing its runtime
 * cache answers every read a miss, a cron job on a trigger that fires at other times runs when it
 * should not, an auth secret nobody set fails the first sign-in. None of those shows until a
 * visitor finds it.
 *
 * The limits held to are Workers Paid's, which a deployment of a Next.js application needs: on
 * Workers Free, whose limits are lower (100 Workers, 64 variables a Worker), Cloudflare refuses what
 * goes past them when it is uploaded.
 */

/** Where `upwind build` writes the deployment bundle, in the project. */
export const BUNDLE_PATH = '.arkor/bundle.json';

/** This CLI owns Worker uploads only; hosted image provisioning is a separate capability. */
export function workerCliFunction(spec: FunctionSpec): WorkerFunctionSpec {
  if (isNodeContainerFunction(spec)) {
    throw new Error(
      'Native-dependent Functions require a Container-capable host. Automatic Container image construction and deployment are not supported by this CLI yet.',
    );
  }
  return spec;
}

export function assertWorkerCliBundle(bundle: DeploymentBundle): void {
  if (bundle.functions.python !== undefined) {
    throw new Error(
      'Python Functions require a Container-capable host. Automatic Container image construction and deployment are not supported by this CLI yet.',
    );
  }
  for (const [, spec] of appFunctions(bundle)) workerCliFunction(spec);
}

/** What Cloudflare holds a Worker to, unpacked — 64 MiB; `dependencies.ts` in the adapter splits by it. */
const MAX_WORKER_BYTES = 67_108_864;
/** How many variables and secrets one Worker may have on Workers Paid. */
const MAX_WORKER_VARIABLES = 128;
/** How many Workers an account may hold on Workers Paid. */
export const MAX_ACCOUNT_WORKERS = 500;
/** The project's own Workers beside its Functions: edge, cache, cache-read, prefetch, agent. */
const PROJECT_WORKERS = 5;
/** The two more its workflows run on, for a project that has any (`workflow-world.ts`). */
const WORLD_WORKERS = 2;

/**
 * The text bindings a deploy gives every Function beside its secrets: the deployment's id, the
 * runtime, the cache's token and the response cache's lifetime (`functionBindings`), and the
 * storage manifest where the project has storage.
 */
const HOST_VARIABLES = 4;

/** The name a Worker upload's metadata part has, which no module can share (`form.ts`). */
const METADATA_PART = 'metadata';

/**
 * What the runtime cache's Function host carries (`@stayingupwind/cache`'s `function/host.ts`): a
 * Function built without it answers every cache read a miss and revalidates nothing.
 */
const CACHE_HOST_MARK = 'upwind-cache-host-artifacts-v1';

/**
 * The variables a project's auth reads its secret from where its configuration names none, any one
 * of which will do (`@stayingupwind/auth`'s `secret.ts`).
 */
export const AUTH_SECRETS = ['AUTH_SECRET', 'BETTER_AUTH_SECRET', 'BETTER_AUTH_SECRETS'];

/** One of the deployment's Functions, and what it weighs as its Worker is held to a limit: unpacked. */
export interface WeighedScript extends FunctionScript {
  readonly bytes: number;
}

export interface Preflight {
  readonly bundleDir: string;
  readonly bundle: DeploymentBundle;
  readonly functions: readonly WeighedScript[];
  /**
   * Workers the project holds at most, at a deploy's peak: its own, and the Functions of each kept
   * deployment, the live one, and the one being deployed. Not the workflow Functions older
   * deployments keep for the runs they have to finish, which the build cannot say.
   */
  readonly projectedWorkers: number;
  /** Every reason the deployment would be refused, in the order found. */
  readonly problems: readonly string[];
  readonly ownedDurableObjects?: Extract<
    ReturnType<typeof planOwnedDurableObjects>,
    { status: 'preview' }
  >;
  /** What may be wrong, where the build cannot say whether it is. */
  readonly warnings: readonly string[];
}

/** The bundle a build left, read and held to its schema. */
export async function readBundle(projectDir: string): Promise<{
  readonly bundleDir: string;
  readonly bundle: DeploymentBundle;
}> {
  if (existsSync(path.join(projectDir, '.arkor/node/manifest.json'))) {
    throw new Error(
      'this is a native Node artifact; use `upwind start`, or rebuild for Cloudflare before deploying',
    );
  }
  const bundleFile = path.join(projectDir, BUNDLE_PATH);
  const bundleDir = path.dirname(bundleFile);
  let raw: string;
  try {
    raw = await readFile(bundleFile, 'utf8');
  } catch {
    throw new Error(
      `${BUNDLE_PATH} is not in ${projectDir}; build first (\`upwind deploy --build-only\`), or deploy without --prebuilt`,
    );
  }
  const parsed = deploymentBundleSchema.safeParse(JSON.parse(raw) as unknown);
  if (!parsed.success) {
    throw new Error(
      `${BUNDLE_PATH} is not a deployment bundle this version reads: ${parsed.error.message}`,
    );
  }
  assertWorkerCliBundle(parsed.data);
  return { bundleDir, bundle: parsed.data };
}

function functionBytes(input: FunctionSpec): number {
  const spec = workerCliFunction(input);
  let total = 0;
  for (const module of spec.modules) {
    total += module.blob.byteLength;
  }
  return total;
}

/** Every Function of the build that becomes a Worker, by the name it has in the bundle. */
export function functionSpecs(bundle: DeploymentBundle): ReadonlyMap<string, WorkerFunctionSpec> {
  const { middleware, goProxy, workflow } = bundle.functions;
  const specs = new Map<string, WorkerFunctionSpec>(
    appFunctions(bundle).map(([name, spec]) => [name, workerCliFunction(spec)]),
  );
  if (middleware !== undefined) specs.set('middleware', middleware);
  if (goProxy !== undefined) specs.set('goProxy', goProxy);
  if (workflow !== undefined) specs.set('workflow', workflow);
  return specs;
}

/** Whether any module of the Function has this text in it. */
async function carries(bundleDir: string, input: FunctionSpec, mark: string): Promise<boolean> {
  const spec = workerCliFunction(input);
  for (const module of spec.modules) {
    if (module.type !== 'esm' && module.type !== 'commonjs') {
      continue;
    }
    const text = await readFile(path.join(bundleDir, 'blobs', module.blob.sha256), 'utf8');
    if (text.includes(mark)) {
      return true;
    }
  }
  return false;
}

/** Whether any module of the Function carries the cache host's mark. */
export async function carriesCacheHost(bundleDir: string, input: FunctionSpec): Promise<boolean> {
  return carries(bundleDir, input, CACHE_HOST_MARK);
}

/**
 * Whether a build's workflow Function runs the Workflow SDK on the World this command deploys, and
 * true of a build without one. The World's client reaches it through a binding it names, which nothing
 * else in a Function does.
 */
export async function carriesWorkflowWorld(
  bundleDir: string,
  bundle: DeploymentBundle,
): Promise<boolean> {
  const { workflow } = bundle.functions;
  return workflow === undefined || carries(bundleDir, workflow, WORKFLOW_RUN_BINDING);
}

interface CheckInput {
  readonly projectDir: string;
  readonly settings: DeploySettings;
  readonly secrets: ReadonlyMap<string, string>;
  readonly ownedObjectPreview?: true;
  /** The moment a job's trigger is checked from; now, where none is given. */
  readonly now?: (() => number) | undefined;
}

/** Yield only binding names; never read or copy secret values. */
function* previewReservedBindings(input: CheckInput, bundle: DeploymentBundle) {
  yield* reservedNames(input.settings.storage, bundle);
  for (const { name } of input.settings.bindings) {
    yield name;
  }
  yield* input.secrets.keys();
  if (bundle.middleware?.runtime === 'go') {
    yield GO_PROXY_BINDING;
  }
}

/** What the build has that this command cannot run yet: Cloudflare Workflows, Durable Objects, gates. */
function unsupported(bundle: DeploymentBundle, previewOwned: boolean): string[] {
  const problems: string[] = [];
  if (
    (bundle.cloudflareWorkflows?.length ?? 0) > 0 ||
    Object.keys(bundle.functions.cloudflareWorkflows ?? {}).length > 0
  ) {
    problems.push(
      'the build has Cloudflare Workflows, which require a host that provisions a scoped Workflow execution service',
    );
  }
  const objects = new Set((bundle.durableObjects ?? []).map((object) => object.name));
  const built = bundle.functions.durableObjects;
  if (built !== undefined) {
    for (const name of Object.keys(built)) {
      objects.add(name);
    }
  }
  if (!previewOwned && objects.size > 0) {
    problems.push(
      `the build has Durable Objects of its own (${[...objects].join(', ')}), which a self-hosted deployment does not bind yet`,
    );
  }
  if (bundle.gates !== undefined) {
    problems.push(
      'the build declares route gates, which `upwind deploy` does not bind yet; deploy it with a host that binds those gates',
    );
  }
  return problems;
}

/** Storage named as one of the host's own bindings, which a Function cannot be given twice. */
function clashing(settings: DeploySettings): string[] {
  const taken = settings.storage.map((binding) => binding.name).filter((name) => isHostBound(name));
  return taken.length === 0
    ? []
    : [
        `deploy.storage names ${taken.join(', ')}, which the host binds in every Function itself; give the storage another name`,
      ];
}

/** The build determines whether every Function needs the Workflow SDK's namespaces. */
function workflowClashes(bundle: DeploymentBundle, { settings, secrets }: CheckInput): string[] {
  const bindings = [...settings.storage, ...settings.bindings];
  return workflowNames(bundle)
    .filter((name) => secrets.has(name) || bindings.some((binding) => binding.name === name))
    .map(
      (name) =>
        `the Workflow SDK requires the reserved binding ${name}; rename the secret or binding`,
    );
}

/** More variables than one of the Functions may hold, or a list of its stores longer than one may be. */
function variablesBeyond({ functions }: DeploymentBundle, input: CheckInput): string[] {
  const problems: string[] = [];
  // One variable more where there is anything for the SDK to find by name (`functions.ts`).
  const manifest = resourcesManifestOf(input.settings.storage, input.settings.bindings);
  const every = HOST_VARIABLES + input.secrets.size + (manifest === undefined ? 0 : 1);
  // The workflow Function has one more, unless a secret of the project's is it (`functions.ts`).
  const variables =
    functions.workflow === undefined || input.secrets.has(SITE_HOST_VARIABLE) ? every : every + 1;
  if (variables > MAX_WORKER_VARIABLES) {
    problems.push(
      `${every > MAX_WORKER_VARIABLES ? 'each' : 'the workflow'} Function would hold ${variables} variables and secrets, over the ${MAX_WORKER_VARIABLES} a Worker may on Workers Paid`,
    );
  }
  const listed = Buffer.byteLength(manifest ?? '', 'utf8');
  if (listed > MAX_VARIABLE_BYTES) {
    problems.push(
      `the names of deploy.storage and deploy.bindings come to ${listed} bytes in the list every Function is given of them, over the ${MAX_VARIABLE_BYTES} a Worker's variable may hold; bind fewer, or give them shorter names`,
    );
  }
  return problems;
}

/** What Cloudflare would refuse of a Function, or take and break: its size, its variables, a module's name. */
function beyondLimits(bundle: DeploymentBundle, input: CheckInput): string[] {
  const problems: string[] = [];
  if (
    bundle.middleware?.runtime === 'go' &&
    (input.secrets.has(GO_PROXY_BINDING) ||
      input.settings.storage.some((store) => store.name === GO_PROXY_BINDING))
  ) {
    problems.push(`Go Proxy requires the reserved binding ${GO_PROXY_BINDING}`);
  }
  problems.push(...variablesBeyond(bundle, input));
  for (const [name, spec] of functionSpecs(bundle)) {
    if (spec.modules.some((module) => module.name === METADATA_PART)) {
      problems.push(
        `the ${name} Function has a module called \`${METADATA_PART}\`, which a Worker's upload keeps for its own configuration`,
      );
    }
    const bytes = functionBytes(spec);
    if (bytes > MAX_WORKER_BYTES) {
      problems.push(
        `the ${name} Function is ${bytes} bytes, over the ${MAX_WORKER_BYTES} a Worker may be`,
      );
    }
  }
  return problems;
}

/** What the deployment would run and get wrong: a cache it cannot reach, workflows that never start. */
async function wrongAtRuntime(bundleDir: string, bundle: DeploymentBundle): Promise<string[]> {
  const problems: string[] = [];
  const { workflow } = bundle.functions;
  const specs: (readonly [string, FunctionSpec])[] = [...appFunctions(bundle)];
  if (workflow !== undefined) specs.push(['workflow', workflow]);
  for (const [name, spec] of specs) {
    if (!(await carriesCacheHost(bundleDir, spec))) {
      problems.push(
        `the ${name} Function was built without the runtime cache's host, so it would answer every cache read a miss; build it with \`upwind deploy\` or \`upwind deploy --build-only\``,
      );
    }
  }
  if (!(await carriesWorkflowWorld(bundleDir, bundle))) {
    problems.push(
      'the build uses the Workflow SDK, and was built without the World a deployment runs it on, so no workflow would start; build it with `upwind deploy` or `upwind deploy --build-only`',
    );
  }
  return problems;
}

/**
 * What may be wrong at runtime, where only the project's code knows whether it is: a sign-in with
 * no secret in the environment, which is right where the project's auth configuration names its
 * own; and cron jobs sent with no secret, or with one a header does not carry as it is written,
 * which is right where their routes check none. An empty value is no secret, as the auth package
 * and Vercel read it.
 */
function mayBeWrong(input: CheckInput, bundle: DeploymentBundle): string[] {
  const warnings: string[] = [];
  const signsIn = authLayout(input.projectDir) !== undefined;
  const given = AUTH_SECRETS.some((name) => (input.secrets.get(name) ?? '') !== '');
  if (signsIn && !given) {
    warnings.push(
      `the project signs users in, and none of ${AUTH_SECRETS.join(', ')} is among the secrets with a value; unless its auth configuration names its secret itself, sign-in will refuse to answer — name one in deploy.secrets or an --env-file`,
    );
  }
  if ((bundle.crons?.length ?? 0) > 0) {
    const secret = input.secrets.get(CRON_SECRET) ?? '';
    const problem =
      secret === ''
        ? `the project declares cron jobs, and ${CRON_SECRET} is not among the secrets with a value, so they are sent with no Authorization header; a route that checks it answers them 401 — name ${CRON_SECRET} in deploy.secrets`
        : cronSecretProblem(secret);
    if (problem !== undefined) {
      warnings.push(problem);
    }
  }
  return warnings;
}

/** Every reason this build, deployed with these settings, would be wrong. */
export async function preflight(input: CheckInput): Promise<Preflight> {
  const { settings } = input;
  const { bundleDir, bundle } = await readBundle(input.projectDir);
  const problems: string[] = [];
  if (!settings.workersDev && settings.hostnames.length === 0) {
    problems.push(
      'deploy.workersDev is false and deploy.hostnames names nothing, so nothing would reach the edge',
    );
  }
  const ownedPlan =
    input.ownedObjectPreview === true && (bundle.durableObjects?.length ?? 0) > 0
      ? await (
          await import('./owned-durable-object-inspection.ts')
        ).inspectOwnedDurableObjects({
          bundleDir,
          bundle,
          project: settings.project,
          reservedBindings: new Set(previewReservedBindings(input, bundle)),
        })
      : undefined;
  problems.push(
    ...unsupported(bundle, ownedPlan !== undefined),
    ...(ownedPlan?.status === 'invalid' ? ownedPlan.problems : []),
    ...cronProblems(bundle.crons, input.now?.() ?? Date.now()),
    ...clashing(settings),
    ...workflowClashes(bundle, input),
    ...beyondLimits(bundle, input),
    ...(await wrongAtRuntime(bundleDir, bundle)),
  );
  const specs = functionSpecs(bundle);
  const functions = functionScripts(settings.project, bundle).map((script) => {
    const spec = specs.get(script.name);
    return { ...script, bytes: spec === undefined ? 0 : functionBytes(spec) };
  });
  // At a deploy's peak: the deployments kept and the live one are all still there while the new
  // one's Functions are uploaded, and the oldest of them go only once the new one is live.
  const world = bundle.functions.workflow === undefined ? 0 : WORLD_WORKERS;
  const projectedWorkers = functions.length * (settings.keep + 2) + PROJECT_WORKERS + world;
  if (projectedWorkers > MAX_ACCOUNT_WORKERS) {
    problems.push(
      `keeping ${settings.keep} deployments of ${functions.length} Functions each would take ${projectedWorkers} Workers, over the ${MAX_ACCOUNT_WORKERS} an account on Workers Paid may hold; lower deploy.keep`,
    );
  }
  return {
    bundleDir,
    bundle,
    functions,
    projectedWorkers,
    problems,
    warnings: mayBeWrong(input, bundle),
    ...(ownedPlan?.status === 'preview' && { ownedDurableObjects: ownedPlan }),
  };
}
