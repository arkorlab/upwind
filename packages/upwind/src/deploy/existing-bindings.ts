/* eslint-disable unicorn/no-keyword-prefix -- `className` is the field Cloudflare and Wrangler name a Durable Object's class by (`class_name`). */
/* eslint-disable sonarjs/no-duplicate-string -- each kind is Cloudflare's word for it, written once as a type and once in each place it is told apart. */
import { RESOURCES_MANIFEST_BINDING } from '@stayingupwind/core/paas';
import { GO_PROXY_BINDING } from '@stayingupwind/core/paas/go-proxy';

import { CloudflareApiError, listPages } from './cloudflare/client.ts';
import type { WorkerBinding } from './cloudflare/form.ts';
import { type AccountScope, listScripts } from './cloudflare/workers.ts';
import { isHostBound } from './env.ts';
import { deploymentOfScript, isObjectOwner, type ProjectNames } from './names.ts';

/**
 * `deploy.bindings`: resources that are already on the account, bound to every Function of a
 * deployment under the names the application reads them by — and never made, changed or deleted by
 * `upwind deploy`, `upwind rollback` or `upwind destroy`, which leave them as they found them. They
 * are the account's, not the project's: nothing records them as upwind's (`account.ts`), so no
 * cleanup, retention or destroy ever reaches one.
 *
 * Each kind is bound as Cloudflare's own API for a Worker's upload takes it, field for field, and
 * nothing else is passed through. Before anything on the account changes, each is checked against
 * the names the deployment binds itself and the project's own Workers, and — where a token can read
 * them — against the account: a Worker a service or a namespace names, a Hyperdrive configuration, a
 * secret of a store. Those reads are reads alone: a secret's value is never asked for, only whether
 * its store holds one of that name.
 *
 * Nothing here is bound in `upwind dev` or `upwind preview`, which reach no account: a binding that
 * only a deployment can have is not given a stand-in that would answer otherwise.
 */

/** The kinds `deploy.bindings` takes — and the kinds `upwind migrate` says it can bind. */
export const EXISTING_BINDING_KINDS = [
  'hyperdrive',
  'service',
  'durable-object',
  'secrets-store-secret',
  'images',
] as const;

export type ExistingBindingKind = (typeof EXISTING_BINDING_KINDS)[number];

/** One binding to a resource on the account, under the name the application reads it by. */
export type ExistingBinding =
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

/** The bindings, by name, in the order the configuration lists them. */
export function existingBindingsOf(config: ExistingBindingsConfig | undefined): ExistingBinding[] {
  return Object.entries(config ?? {}).map(
    ([name, binding]) => ({ name, ...binding }) as ExistingBinding,
  );
}

/** A binding as a Worker's upload metadata gives it (`form.ts`), field for field. */
export function uploadBindingOf(binding: ExistingBinding): WorkerBinding {
  switch (binding.type) {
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

/** What the binding refers to, in a few words: `Hyperdrive <id>`, `Worker <name>`. */
function targetOf(binding: ExistingBinding): string {
  switch (binding.type) {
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
    if (
      internal.has(worker) ||
      deploymentOfScript(names.project, worker) !== undefined ||
      isObjectOwner(names.project, worker)
    ) {
      problems.push(
        `deploy.bindings.${name} names ${worker}, a Worker upwind deploy makes and replaces for ${names.project}; bind a Worker of your own`,
      );
    } else if (binding.type === 'durable-object' && worker === names.edge) {
      problems.push(
        `deploy.bindings.${name} names a Durable Object of ${worker}, which defines none of the application's`,
      );
    }
  }
  return problems;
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

/** Whether the account holds the Hyperdrive configuration; `undefined` where it could not be read. */
async function hyperdriveHeld(scope: AccountScope, id: string): Promise<boolean | undefined> {
  try {
    await scope.client.request('GET', `/accounts/${scope.accountId}/hyperdrive/configs/${id}`);
    return true;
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

/** Why a deploy stops on a reference the account does not hold. */
function missingProblem(binding: ExistingBinding, names: ProjectNames): string {
  if (workerOf(binding) === names.edge) {
    // A project's first deploy uploads its Functions before its edge, and Cloudflare refuses a
    // binding to a Worker that is not there yet.
    return `deploy.bindings.${binding.name} refers to ${names.edge}, which a project's first deploy makes after its Functions; deploy once without this binding, then add it`;
  }
  return `deploy.bindings.${binding.name} refers to ${targetOf(binding)}, which the account does not hold; upwind deploy binds what is there and makes none of it`;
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
  for (const binding of bindings) {
    const described = describeBinding(binding);
    let held: boolean | 'unscoped' | 'inherited' | undefined;
    if (binding.type === 'hyperdrive') {
      held = await hyperdriveHeld(scope, binding.id);
    } else if (binding.type === 'secrets-store-secret') {
      held = await secretHeld(scope, binding.storeId, binding.secretName);
    } else {
      const worker = workerOf(binding);
      held = worker === undefined || workers.has(worker);
    }
    switch (held) {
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
