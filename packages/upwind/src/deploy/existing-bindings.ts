/* eslint-disable unicorn/no-keyword-prefix -- `className` is the field Cloudflare and Wrangler name a Durable Object's class by (`class_name`). */
/* eslint-disable sonarjs/no-duplicate-string -- each kind is Cloudflare's word for it, written once as a type and once in each place it is told apart. */
import {
  formatResourcesManifest,
  type PublishedResourceType,
  RESOURCES_MANIFEST_BINDING,
  type ResourceManifestEntry,
} from '@stayingupwind/core/paas';
import { GO_PROXY_BINDING } from '@stayingupwind/core/paas/go-proxy';
import { compareCodeUnits } from '@stayingupwind/core/util';

import { CloudflareApiError, listPages } from './cloudflare/client.ts';
import type { WorkerBinding } from './cloudflare/form.ts';
import { getBucket, getD1Database, getKvNamespace } from './cloudflare/storage.ts';
import { type AccountScope, listScripts } from './cloudflare/workers.ts';
import type { StorageBinding, StorageKind } from './config.ts';
import { isHostBound } from './env.ts';
import { deploymentOfScript, type ProjectNames } from './names.ts';
import { isStorageKind, STORE_TYPES } from './store-kinds.ts';

/**
 * `deploy.bindings`: resources that are already on the account, bound to every Function of a
 * deployment under the names the application reads them by — and never made, changed or deleted by
 * `upwind deploy`, `upwind rollback` or `upwind destroy`, which leave them as they found them. They
 * are the account's, not the project's: nothing records them as upwind's (`account.ts`), so no
 * cleanup, retention or destroy ever reaches one.
 *
 * Each kind is bound as Cloudflare's own API for a Worker's upload takes it, field for field, and
 * nothing else is passed through. Before anything on the account changes, each is checked against
 * the names the deployment binds itself and the project's own Workers and stores, and — where a
 * token can read them — against the account: a namespace, a bucket or a database by its id or name,
 * a Worker a service or a namespace names, a Hyperdrive configuration, a secret of a store. Those
 * reads are reads alone: a secret's value is never asked for, only whether its store holds one of
 * that name, and nothing is read out of a store.
 *
 * Nothing that runs on this machine reaches the account. In place of each KV namespace, R2 bucket and
 * D1 database a store of this machine is bound under the same name, as for `deploy.storage`:
 * `upwind preview`'s own, empty as it starts (`storesIn`), or the one `upwind dev` and `upwind build`
 * keep (`resources/named-stores.ts`). In place of the rest nothing is: a binding that only a
 * deployment can have is not given a stand-in that would answer otherwise.
 */

/** The kinds `deploy.bindings` takes — and the kinds `upwind migrate` says it can bind. */
export const EXISTING_BINDING_KINDS = [
  'kv',
  'r2',
  'd1',
  'hyperdrive',
  'service',
  'durable-object',
  'secrets-store-secret',
  'images',
] as const;

export type ExistingBindingKind = (typeof EXISTING_BINDING_KINDS)[number];

/** One binding to a resource on the account, under the name the application reads it by. */
export type ExistingBinding =
  | { readonly name: string; readonly type: 'kv'; readonly id: string }
  | {
      readonly name: string;
      readonly type: 'r2';
      readonly bucket: string;
      readonly jurisdiction?: string | undefined;
    }
  | { readonly name: string; readonly type: 'd1'; readonly id: string }
  | { readonly name: string; readonly type: 'hyperdrive'; readonly id: string }
  | {
      readonly name: string;
      readonly type: 'service';
      readonly service: string;
      readonly entrypoint?: string | undefined;
    }
  | {
      readonly name: string;
      readonly type: 'durable-object';
      readonly className: string;
      readonly scriptName: string;
    }
  | {
      readonly name: string;
      readonly type: 'secrets-store-secret';
      readonly storeId: string;
      readonly secretName: string;
    }
  | { readonly name: string; readonly type: 'images' };

/** `deploy.bindings` as the configuration writes it: by binding name. */
export type ExistingBindingsConfig = Readonly<
  Record<string, Readonly<Record<string, unknown>> & { readonly type: string }>
>;

/**
 * R2's word for no jurisdiction: what its API answers of a bucket made in none, and takes for one. A
 * Worker's binding has no word for it, and leaves the jurisdiction out.
 */
const NO_JURISDICTION = 'default';

/**
 * The bindings, by name, in the order the configuration lists them. A bucket said to be in R2's
 * `default` is one in no jurisdiction, and is that to all that follows: what tells it from the
 * project's own, what looks for it on the account and what binds it.
 */
export function existingBindingsOf(config: ExistingBindingsConfig | undefined): ExistingBinding[] {
  return Object.entries(config ?? {}).map(([name, { jurisdiction, ...binding }]) => {
    return {
      name,
      ...binding,
      ...(jurisdiction !== undefined && jurisdiction !== NO_JURISDICTION && { jurisdiction }),
    } as ExistingBinding;
  });
}

/** A binding as a Worker's upload metadata gives it (`form.ts`), field for field. */
export function uploadBindingOf(binding: ExistingBinding): WorkerBinding {
  switch (binding.type) {
    case 'kv': {
      return { type: 'kv_namespace', name: binding.name, namespace_id: binding.id };
    }
    case 'r2': {
      return {
        type: 'r2_bucket',
        name: binding.name,
        bucket_name: binding.bucket,
        ...(binding.jurisdiction !== undefined && { jurisdiction: binding.jurisdiction }),
      };
    }
    case 'd1': {
      return { type: 'd1', name: binding.name, database_id: binding.id };
    }
    case 'hyperdrive': {
      return { type: 'hyperdrive', name: binding.name, id: binding.id };
    }
    case 'service': {
      return {
        type: 'service',
        name: binding.name,
        service: binding.service,
        ...(binding.entrypoint !== undefined && { entrypoint: binding.entrypoint }),
      };
    }
    case 'durable-object': {
      return {
        type: 'durable_object_namespace',
        name: binding.name,
        class_name: binding.className,
        script_name: binding.scriptName,
      };
    }
    case 'secrets-store-secret': {
      return {
        type: 'secrets_store_secret',
        name: binding.name,
        store_id: binding.storeId,
        secret_name: binding.secretName,
      };
    }
    case 'images': {
      return { type: 'images', name: binding.name };
    }
  }
}

/**
 * The type the SDK looks for each kind under, where it has an accessor for the kind: `kv()`,
 * `blob()`, `d1()`, `service()` and `durableObject()`. The rest have none, and are listed nowhere.
 */
const PUBLISHED_TYPES: Readonly<Partial<Record<ExistingBindingKind, PublishedResourceType>>> = {
  ...STORE_TYPES,
  service: 'service',
  'durable-object': 'durable_object_namespace',
};

/**
 * The manifest every Function is given: what the SDK finds by name of `deploy.storage` and of
 * `deploy.bindings`, as text. Nothing where it would find none.
 */
export function resourcesManifestOf(
  storage: readonly StorageBinding[],
  bindings: readonly ExistingBinding[],
): string | undefined {
  const listed: ResourceManifestEntry[] = [
    ...storage.map(({ name, kind }) => ({ name, type: STORE_TYPES[kind] })),
    ...bindings.flatMap(({ name, type }) => {
      const published = PUBLISHED_TYPES[type];
      return published === undefined ? [] : [{ name, type: published }];
    }),
  ];
  return listed.length === 0
    ? undefined
    : formatResourcesManifest(listed.toSorted((a, b) => compareCodeUnits(a.name, b.name)));
}

/** Whether the binding is to a store: what `deploy.storage` makes, already on the account. */
function isStore(
  binding: ExistingBinding,
): binding is Extract<ExistingBinding, { readonly type: StorageKind }> {
  return isStorageKind(binding.type);
}

/** The stores among them, as `deploy.storage` names its own: by the name code reads each by. */
export function storesIn(bindings: readonly ExistingBinding[]): StorageBinding[] {
  return bindings
    .filter((binding) => isStore(binding))
    .map(({ name, type }) => ({ name, kind: type }));
}

/** What the binding refers to, in a few words: `Hyperdrive <id>`, `Worker <name>`. */
function targetOf(binding: ExistingBinding): string {
  switch (binding.type) {
    case 'kv': {
      return `KV namespace ${binding.id}`;
    }
    case 'r2': {
      const where =
        binding.jurisdiction === undefined ? '' : `, jurisdiction ${binding.jurisdiction}`;
      return `R2 bucket ${binding.bucket}${where}`;
    }
    case 'd1': {
      return `D1 database ${binding.id}`;
    }
    case 'hyperdrive': {
      return `Hyperdrive ${binding.id}`;
    }
    case 'service': {
      const entrypoint =
        binding.entrypoint === undefined ? '' : `, entrypoint ${binding.entrypoint}`;
      return `Worker ${binding.service}${entrypoint}`;
    }
    case 'durable-object': {
      return `Durable Object ${binding.className} of ${binding.scriptName}`;
    }
    case 'secrets-store-secret': {
      return `secret ${binding.secretName} of store ${binding.storeId}`;
    }
    case 'images': {
      return 'Images';
    }
  }
}

/** The binding and what it refers to: for a plan and a message. */
export function describeBinding(binding: ExistingBinding): string {
  return `${binding.name} (${targetOf(binding)})`;
}

/** The Worker a binding names, where it names one. */
function workerOf(binding: ExistingBinding): string | undefined {
  if (binding.type === 'service') {
    return binding.service;
  }
  return binding.type === 'durable-object' ? binding.scriptName : undefined;
}

/** Why a binding to a Worker of the project's own is refused. */
function ownWorkerProblem(binding: string, worker: string, names: ProjectNames): string {
  return `deploy.bindings.${binding} names ${worker}, a Worker upwind deploy makes and replaces for ${names.project}; bind a Worker of your own`;
}

/**
 * Why the bindings cannot be bound as they are, from the settings alone; nothing where they can. A
 * name another binding of the deployment has — the host's, the storage's, a secret's, Go Proxy's —
 * and a Worker that is upwind's own, which a deploy replaces or deletes as deployments come and go.
 */
export function bindingProblems(input: {
  readonly bindings: readonly ExistingBinding[];
  readonly names: ProjectNames;
  readonly storage: readonly { readonly name: string }[];
  /** Every secret's name the Functions are given: `deploy.secrets`, and each `--env-file`'s. */
  readonly secrets: Iterable<string>;
}): string[] {
  const { names } = input;
  const problems: string[] = [];
  const storage = new Set(input.storage.map(({ name }) => name));
  const secrets = new Set(input.secrets);
  const internal = new Set([names.agent, names.cache, names.cacheRead, names.prefetch]);
  for (const binding of input.bindings) {
    const { name } = binding;
    if (name === GO_PROXY_BINDING || name === RESOURCES_MANIFEST_BINDING || isHostBound(name)) {
      problems.push(
        `deploy.bindings names ${name}, which the deployment binds in every Function itself; give the binding another name`,
      );
    } else if (storage.has(name)) {
      problems.push(
        `deploy.bindings and deploy.storage both name ${name}; a Function's binding has one name`,
      );
    } else if (secrets.has(name)) {
      problems.push(
        `deploy.bindings names ${name}, which is also a secret's name; a Function's binding has one name`,
      );
    }
    const worker = workerOf(binding);
    if (worker === undefined) {
      continue;
    }
    if (internal.has(worker) || deploymentOfScript(names.project, worker) !== undefined) {
      problems.push(ownWorkerProblem(name, worker, names));
    } else if (binding.type === 'durable-object' && worker === names.edge) {
      problems.push(
        `deploy.bindings.${name} names a Durable Object of ${worker}, which defines none of the application's`,
      );
    }
  }
  return problems;
}

/**
 * A binding to one of the two Workers the project's workflows run on, by the Workers of the account
 * that are the project's: a project has them from its first build that uses workflows on, and until
 * then a Worker of either name is the account's to bind.
 */
export function ownWorldProblems(
  bindings: readonly ExistingBinding[],
  names: ProjectNames,
  projectWorkers: readonly string[],
): string[] {
  const world = new Set([names.workflow, names.workflowDispatch]);
  return bindings.flatMap((binding) => {
    const worker = workerOf(binding);
    return worker !== undefined && world.has(worker) && projectWorkers.includes(worker)
      ? [ownWorkerProblem(binding.name, worker, names)]
      : [];
  });
}

/**
 * A binding to a store of the project's own, by what a deploy recorded of the stores it made: the
 * edge's and the cache's namespaces and the bucket of artifacts, which hold what the deployment is
 * served from, and what `deploy.storage` had it make, which `upwind destroy --include-storage`
 * deletes. None of these is the account's to keep, which is all `deploy.bindings` promises. A bucket
 * in a jurisdiction is never one, whatever its name: R2 keeps the buckets of each jurisdiction apart,
 * and the project's are made in none.
 */
export function ownStoreProblems(
  bindings: readonly ExistingBinding[],
  names: ProjectNames,
  made: Readonly<Record<string, string>>,
): string[] {
  const own = new Map(Object.entries(made).map(([recorded, id]) => [id, recorded]));
  own.set(names.artifactsBucket, names.artifactsBucket);
  return bindings
    .filter((binding) => isStore(binding))
    .filter((binding) => binding.type !== 'r2' || binding.jurisdiction === undefined)
    .flatMap((binding) => {
      const recorded = own.get(binding.type === 'r2' ? binding.bucket : binding.id);
      if (recorded === undefined) {
        return [];
      }
      const [kind, ...rest] = recorded.split(':');
      // `kv:HITS` as the record has a store of the application's (`stores.ts`); the rest are upwind's.
      const asked = rest.length === 1 && (kind === 'kv' || kind === 'r2' || kind === 'd1');
      return [
        asked
          ? `deploy.bindings.${binding.name} refers to ${targetOf(binding)}, which upwind deploy made for deploy.storage's ${rest.join(':')} and deletes with the project's storage; name it in deploy.storage`
          : `deploy.bindings.${binding.name} refers to ${targetOf(binding)}, which holds what upwind deploy serves ${names.project} from; bind a store of your own`,
      ];
    });
}

/** What a check of the bindings against the account found. */
export interface BindingCheck {
  /** References the account does not hold: the deploy stops on each. */
  readonly problems: readonly string[];
  /** References the token could not read, which Cloudflare checks itself when it takes the upload. */
  readonly unchecked: readonly string[];
  /** References found. */
  readonly found: readonly string[];
  /**
   * Secrets found with no scopes of their own: their store's apply, which this does not read, so
   * whether they include Workers is Cloudflare's to say at upload.
   */
  readonly inherited: readonly string[];
}

const FORBIDDEN = 403;
const UNAUTHORIZED = 401;
const PER_PAGE = 100;

function cannotRead(error: unknown): boolean {
  return (
    error instanceof CloudflareApiError &&
    (error.status === FORBIDDEN || error.status === UNAUTHORIZED)
  );
}

/** Whether the account holds what `read` reads; `undefined` where the token may not read it. */
async function heldBy(read: Promise<unknown>): Promise<boolean | undefined> {
  try {
    return (await read) !== undefined;
  } catch (error) {
    if (error instanceof CloudflareApiError && error.notFound) {
      return false;
    }
    if (cannotRead(error)) {
      return undefined;
    }
    throw error;
  }
}

/**
 * Whether the store holds a secret of that name that a Worker may be bound to — `unscoped` where its
 * scopes leave Workers out, which Cloudflare refuses to bind; `undefined` where it could not be
 * read. Its list is asked for, which names each secret and never says its value.
 */
async function secretHeld(
  scope: AccountScope,
  storeId: string,
  secretName: string,
): Promise<boolean | 'unscoped' | 'inherited' | undefined> {
  try {
    const secrets = await listPages<{
      readonly name: string;
      readonly scopes?: readonly string[] | null;
    }>(scope.client, `/accounts/${scope.accountId}/secrets_store/stores/${storeId}/secrets`, {
      perPage: PER_PAGE,
      query: { search: secretName },
    });
    const listed = secrets.find((candidate) => candidate.name === secretName);
    if (listed === undefined) {
      return false;
    }
    if (!Array.isArray(listed.scopes)) {
      // No scopes of its own are its store's, which this does not read: found, and not checked.
      return 'inherited';
    }
    return listed.scopes.includes('workers') ? true : 'unscoped';
  } catch (error) {
    if (error instanceof CloudflareApiError && error.notFound) {
      return false;
    }
    if (cannotRead(error)) {
      return undefined;
    }
    throw error;
  }
}

/** Whether the account holds what the binding refers to; `workers` are the names of its Workers. */
function bindingHeld(
  scope: AccountScope,
  binding: ExistingBinding,
  workers: ReadonlySet<string>,
): Promise<boolean | 'unscoped' | 'inherited' | undefined> {
  switch (binding.type) {
    case 'kv': {
      return heldBy(getKvNamespace(scope, binding.id));
    }
    case 'r2': {
      return heldBy(getBucket(scope, binding.bucket, binding.jurisdiction));
    }
    case 'd1': {
      return heldBy(getD1Database(scope, binding.id));
    }
    case 'hyperdrive': {
      return heldBy(
        scope.client.request(
          'GET',
          `/accounts/${scope.accountId}/hyperdrive/configs/${binding.id}`,
        ),
      );
    }
    case 'secrets-store-secret': {
      return secretHeld(scope, binding.storeId, binding.secretName);
    }
    case 'service':
    case 'durable-object':
    case 'images': {
      const worker = workerOf(binding);
      return Promise.resolve(worker === undefined || workers.has(worker));
    }
  }
}

/** Why a deploy stops on a reference the account does not hold. */
function missingProblem(binding: ExistingBinding, names: ProjectNames): string {
  if (workerOf(binding) === names.edge) {
    // A project's first deploy uploads its Functions before its edge, and Cloudflare refuses a
    // binding to a Worker that is not there yet.
    return `deploy.bindings.${binding.name} refers to ${names.edge}, which a project's first deploy makes after its Functions; deploy once without this binding, then add it`;
  }
  // R2 keeps the buckets of each jurisdiction apart, and answers for one only when asked in it.
  const apart =
    binding.type === 'r2' && binding.jurisdiction === undefined
      ? ' — if it was made in a jurisdiction, name that too (`jurisdiction`)'
      : '';
  return `deploy.bindings.${binding.name} refers to ${targetOf(binding)}, which the account does not hold; upwind deploy binds what is there and makes none of it${apart}`;
}

/**
 * Check every binding against the account, reading and never writing: before a deploy takes its
 * lock, so that a reference the account does not hold stops it while nothing has changed.
 */
export async function checkBindings(
  scope: AccountScope,
  bindings: readonly ExistingBinding[],
  names: ProjectNames,
): Promise<BindingCheck> {
  const problems: string[] = [];
  const unchecked: string[] = [];
  const found: string[] = [];
  const inherited: string[] = [];
  if (bindings.length === 0) {
    return { problems, unchecked, found, inherited };
  }
  const workers = bindings.some((binding) => workerOf(binding) !== undefined)
    ? new Set((await listScripts(scope)).map((script) => script.id))
    : new Set<string>();
  // Asked about together, one read for each, and said in the order the configuration lists them.
  const held = await Promise.all(bindings.map((binding) => bindingHeld(scope, binding, workers)));
  for (const [index, binding] of bindings.entries()) {
    const described = describeBinding(binding);
    switch (held[index]) {
      case undefined: {
        unchecked.push(described);
        break;
      }
      case 'unscoped': {
        problems.push(
          `deploy.bindings.${binding.name} refers to ${targetOf(binding)}, whose scopes leave out Workers, so Cloudflare would not bind it; add the workers scope to the secret`,
        );
        break;
      }
      case 'inherited': {
        found.push(described);
        inherited.push(described);
        break;
      }
      case true: {
        found.push(described);
        break;
      }
      case false: {
        problems.push(missingProblem(binding, names));
        break;
      }
    }
  }
  return { problems, unchecked, found, inherited };
}
