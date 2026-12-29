import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  appFunctions,
  type DeploymentBundle,
  type WorkerFunctionSpec as FunctionSpec,
} from '@stayingupwind/core/bundle';
import { RESOURCES_MANIFEST_BINDING } from '@stayingupwind/core/paas';
import { GO_PROXY_BINDING, goProxyGuest } from '@stayingupwind/core/paas/go-proxy';
import { functionBindings } from '@stayingupwind/deploy/bindings';
import { prefetchBlobsOf } from '@stayingupwind/deploy/prefetch';

import { CloudflareApiError } from './cloudflare/client.ts';
import { type ModulePart, type WorkerBinding, workerForm } from './cloudflare/form.ts';
import { type AccountScope, putScript } from './cloudflare/workers.ts';
import { type ExistingBinding, resourcesManifestOf, uploadBindingOf } from './existing-bindings.ts';
import { functionScripts, type ProjectNames } from './names.ts';
import { functionSpecs } from './preflight.ts';
import type { MadeStorage, ProjectStores } from './stores.ts';
import { ensureWorker, holdReach, UNREACHED } from './uploads.ts';
import { SITE_HOST_VARIABLE, worldBindings } from './workflow-world.ts';

/**
 * A deployment's Functions, each a Worker of its own: made unreachable first (`ensureWorker`), so
 * it is never on `workers.dev` or a preview URL, then uploaded with the modules the build left and
 * the bindings every Function of the deployment is given — its id, the way to its scope of the
 * runtime cache and the token that opens it, the prefetch Worker scoped to its own blobs, the
 * application's storage and its secrets. The edge reaches each by a service binding, and nothing
 * else reaches it at all.
 *
 * Each module is read from the build and checked against the digest the bundle names, as staging
 * checks a blob: what is uploaded is what was built.
 */

/** How many Functions are uploaded at once. */
const CONCURRENCY = 4;

/**
 * A flag no Function is uploaded without, whatever its bundle says: its `fetch()` to a hostname of
 * the zone it serves then goes out the front door. Without it that request goes straight to the
 * zone's origin, past the Workers, the firewall and the Access policies the account put in front of
 * it. The adapter writes it into every Function it builds, but a bundle that leaves it out parses.
 */
const PUBLIC_FETCH_FLAG = 'global_fetch_strictly_public';

export interface FunctionsInput {
  readonly scope: AccountScope;
  readonly names: ProjectNames;
  readonly bundleDir: string;
  readonly bundle: DeploymentBundle;
  readonly stores: ProjectStores;
  /** The token the deployment's scope of the runtime cache opens to; none without a cache. */
  readonly token: string | undefined;
  readonly secrets: ReadonlyMap<string, string>;
  /** Whether each Function's logs are kept (Workers Logs). */
  readonly logs: boolean;
  readonly existing: ReadonlySet<string>;
  /** `deploy.bindings`: resources already on the account, bound to every Function as they are. */
  readonly bindings?: readonly ExistingBinding[] | undefined;
  /** The host the site is served on. */
  readonly originHost: string;
}

/** A module's bytes, read from the build and checked against the digest its bundle names. */
async function partOf(
  bundleDir: string,
  module: FunctionSpec['modules'][number],
): Promise<ModulePart> {
  const bytes = new Uint8Array(await readFile(path.join(bundleDir, 'blobs', module.blob.sha256)));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (sha256 !== module.blob.sha256 || bytes.byteLength !== module.blob.byteLength) {
    throw new Error(`${module.name} is not the blob its bundle names (${module.blob.sha256})`);
  }
  return { name: module.name, type: module.type, bytes };
}

/** A store the deploy made, bound as one the account already had is. */
function storageBinding({ binding: name, kind, id }: MadeStorage): WorkerBinding {
  return uploadBindingOf(
    kind === 'r2' ? { name, type: kind, bucket: id } : { name, type: kind, id },
  );
}

function secretBinding([name, text]: readonly [string, string]): WorkerBinding {
  return { type: 'secret_text', name, text };
}

/** What the workflow Function is bound to: what every one is, and the site's host unless it is told. */
function workflowBindings(
  bindings: readonly WorkerBinding[],
  originHost: string,
): readonly WorkerBinding[] {
  return bindings.some((binding) => binding.name === SITE_HOST_VARIABLE)
    ? bindings
    : [...bindings, { type: 'plain_text', name: SITE_HOST_VARIABLE, text: originHost }];
}

/** What every Function of the deployment is bound to. */
export function bindingsOf(input: FunctionsInput): WorkerBinding[] {
  const { names, bundle, stores, token } = input;
  const bound = functionBindings({
    deploymentId: bundle.deploymentId,
    prefetch: names.prefetch,
    prefetchBlobs: prefetchBlobsOf(bundle),
    cache:
      token === undefined
        ? undefined
        : {
            gateway: { kind: 'service', service: names.cache },
            readGateway: { kind: 'service', service: names.cacheRead },
            token,
          },
  });
  const manifest = resourcesManifestOf(
    stores.storage.map(({ binding: name, kind }) => ({ name, kind })),
    input.bindings ?? [],
  );
  return [
    ...[...input.secrets].map((secret) => secretBinding(secret)),
    ...stores.storage.map((store) => storageBinding(store)),
    ...(input.bindings ?? []).map((binding) => uploadBindingOf(binding)),
    ...(manifest === undefined
      ? []
      : [{ type: 'plain_text', name: RESOURCES_MANIFEST_BINDING, text: manifest } as const]),
    ...bound.text.map((binding): WorkerBinding => {
      return {
        type: binding.secret ? 'secret_text' : 'plain_text',
        name: binding.name,
        text: binding.value,
      };
    }),
    ...bound.services.map((binding): WorkerBinding => {
      return {
        type: 'service',
        name: binding.name,
        service: binding.service,
        ...(binding.entrypoint !== undefined && { entrypoint: binding.entrypoint }),
        ...(binding.props !== undefined && { props: binding.props }),
      };
    }),
    // Every one of them: an app Function starts runs, reads them and answers their hooks.
    ...(bundle.functions.workflow === undefined ? [] : worldBindings(names)),
  ];
}

async function uploadOne(
  input: FunctionsInput,
  scriptName: string,
  spec: FunctionSpec,
  bindings: readonly WorkerBinding[],
): Promise<void> {
  const main = spec.modules.filter((module) => module.name === spec.mainModule);
  if (main.length !== 1) {
    throw new Error(
      `${scriptName}'s main module ${spec.mainModule} is not one of its modules once`,
    );
  }
  const ordered = [...main, ...spec.modules.filter((module) => module.name !== spec.mainModule)];
  const parts = await Promise.all(ordered.map((module) => partOf(input.bundleDir, module)));
  await ensureWorker(input.scope, scriptName, UNREACHED, input.existing);
  await putScript(
    input.scope,
    scriptName,
    workerForm(
      {
        main_module: spec.mainModule,
        compatibility_date: spec.compatibilityDate,
        compatibility_flags: [...new Set([...spec.compatibilityFlags, PUBLIC_FETCH_FLAG])],
        bindings,
        annotations: { 'workers/tag': input.bundle.deploymentId },
        ...(input.logs && { observability: { enabled: true } }),
      },
      parts,
    ),
    // The Worker is this deployment's alone, and holds this one upload: twice leaves it as once does.
    { staged: true },
  );
  await holdReach(input.scope, scriptName, UNREACHED);
}

/** What Cloudflare says of a Worker it refuses because its start took more CPU time than it may. */
const START_PAST_LIMIT = /startup exceeded cpu/iu;

/**
 * A refused upload, with what there is to do where it is the application's size that was refused: an
 * app Function within the size limit, with more code in it than Cloudflare compiles in the time it
 * gives a Worker to start. No build can say so first, since that is up to the machine it starts on.
 */
function withRemedy(error: unknown, isApp: boolean): unknown {
  if (!isApp || !(error instanceof CloudflareApiError) || !START_PAST_LIMIT.test(error.message)) {
    return error;
  }
  return new CloudflareApiError(
    `${error.message}. A Worker has 1 second to start in, and most of a start is spent compiling its code. For Workers with less code each, set functions.split in the project's configuration to true, or to a smaller maxCodeMiB: https://upwind.surf/docs/develop/large-apps#choosing-the-sizes-yourself`,
    { cause: error, status: error.status, codes: error.codes },
  );
}

/**
 * Upload every Function of the deployment, a few at once. One that fails stops the rest from taking
 * another — the run is over, and a Function uploaded after it would be one more for nothing — and
 * the failure is thrown once those being uploaded beside it have settled, so that nothing of this
 * call is still writing when it returns.
 */
export async function uploadFunctions(input: FunctionsInput): Promise<readonly string[]> {
  const specs = functionSpecs(input.bundle);
  const app = new Set(appFunctions(input.bundle).map(([name]) => name));
  const bindings = bindingsOf(input);
  const queue = [...functionScripts(input.names.project, input.bundle)];
  const uploaded: string[] = [];
  const guestRole = goProxyGuest(input.bundle);
  const guest = queue.find((script) => script.name === guestRole);
  if (guestRole !== undefined && guest === undefined)
    throw new Error('Go Proxy has no guest Worker');
  let callerBindings = bindings;
  if (guest !== undefined) {
    if (bindings.some((binding) => binding.name === GO_PROXY_BINDING)) {
      throw new Error(`Go Proxy requires the reserved binding ${GO_PROXY_BINDING}`);
    }
    const spec = specs.get(guest.name);
    if (spec === undefined) throw new Error(`the build has no Function called ${guest.name}`);
    // Cloudflare must know the private service when it accepts the caller's binding.
    await uploadOne(input, guest.scriptName, spec, bindings);
    uploaded.push(guest.scriptName);
    queue.splice(queue.indexOf(guest), 1);
    callerBindings = [
      ...bindings,
      { type: 'service', name: GO_PROXY_BINDING, service: guest.scriptName },
    ];
  }
  const next = async (): Promise<void> => {
    for (let script = queue.shift(); script !== undefined; script = queue.shift()) {
      const spec = specs.get(script.name);
      try {
        if (spec === undefined) {
          throw new Error(`the build has no Function called ${script.name}`);
        }
        const own =
          script.name === 'workflow'
            ? workflowBindings(callerBindings, input.originHost)
            : callerBindings;
        await uploadOne(input, script.scriptName, spec, own);
      } catch (error) {
        queue.length = 0;
        throw withRemedy(error, app.has(script.name));
      }
      uploaded.push(script.scriptName);
    }
  };
  const settled = await Promise.allSettled(Array.from({ length: CONCURRENCY }, next));
  const failed = settled.find((result) => result.status === 'rejected');
  if (failed !== undefined) {
    throw failed.reason;
  }
  return uploaded;
}
