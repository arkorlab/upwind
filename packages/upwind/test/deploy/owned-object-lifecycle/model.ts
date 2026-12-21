/* eslint-disable unicorn/no-keyword-prefix -- `className` and `class_name` are what Cloudflare names a Durable Object's class by. */
import { randomUUID } from 'node:crypto';

import { DURABLE_OBJECT_EXPORT } from '@stayingupwind/core/bundle';

import {
  CloudflareApiError,
  createCloudflareClient,
  listPages,
  unlessMissing,
} from '../../../src/deploy/cloudflare/client.ts';
import {
  createBucket,
  deleteBucket,
  deleteObject,
  getBucket,
  getObject,
  putObject,
} from '../../../src/deploy/cloudflare/storage.ts';
import {
  type AccountScope,
  deleteScript,
  listScripts,
  putScript,
} from '../../../src/deploy/cloudflare/workers.ts';
import { type ProjectNames, projectNames } from '../../../src/deploy/names.ts';
import { planOwnedDurableObjects } from '../../../src/deploy/owned-durable-object-plan.ts';
import { withProjectLock } from '../../../src/deploy/project-lock.ts';
import { OWNER_KEY } from '../../../src/deploy/workers/protocol.ts';
import type { Connection } from './provider.ts';

/**
 * A reference model of the lifecycle proposed for a Durable Object owner in the review of #774: no
 * part of the CLI, and nothing a deploy runs. It is here so that the proposal's state table can be
 * run — through the real client, the real project lock and the real owner names — against an
 * account that loses answers, ends processes and reorders two of them (`provider.ts`).
 *
 * What the model holds to:
 *
 * - An owner is the project's by three things together: a record of it in the project's owner
 *   mark, the namespace id that record names, and — before any id is recorded — a claim the mark
 *   and the Worker both carry. A name alone is never enough, and neither is a tag alone.
 * - The record is written before the Worker is made, and completed with the namespace id once the
 *   namespace is read back. A run that stopped anywhere between is finished by the next.
 * - Nothing here deletes an owner but `removeOwner`, which a person asks for by name.
 */

export const ACCOUNT_ID = 'account-1';
/** The one migration an owner ever applies in the first implementation. */
export const OWNER_MIGRATION_TAG = 'upwind-do-v1';
const CLAIM_TAG = 'upwind:claim=';

/** How the owner's class is provisioned: a tagged migration, or a declared export. */
export type LifecycleFormat = 'migrations' | 'exports';
/** What a Function's binding names the owner's namespace by. */
export type BindBy = 'class' | 'namespace-id';

export interface OwnerRecord {
  /** The owner Worker's name, as it was derived when the record was written. */
  readonly worker: string;
  /** Random, written before the Worker is made, and carried by the Worker as a tag. */
  readonly claim: string;
  /** The namespace Cloudflare provisioned; absent until it has been read back. */
  readonly namespaceId?: string;
  /** Set before an owner is deleted on request, so a deletion stopped half way is finished. */
  readonly removing?: true;
}

export interface Mark {
  readonly v: 1 | 2;
  readonly project: string;
  readonly made: Readonly<Record<string, string>>;
  readonly pending: readonly string[];
  readonly durableObjects: Readonly<Record<string, OwnerRecord>>;
}

export type RefusalReason =
  /** The bucket of the project's name holds no owner mark, or one for another project. */
  | 'bucket'
  /** A Worker or namespace under the owner's name that nothing says is the project's. */
  | 'foreign'
  /** The record names a namespace, and the account holds no such Worker or namespace. */
  | 'lost'
  /** The namespace under the owner's name is not the one the record names. */
  | 'replaced'
  /** A Worker carrying the claim whose migrations are not the one a deploy applies. */
  | 'altered'
  /** The mark records a binding the build no longer declares. */
  | 'undeclared'
  /** The record names no namespace yet, and the command makes none. */
  | 'unfinished'
  /** A deletion of the owner was begun and has not finished. */
  | 'removing';

export class OwnerRefusedError extends Error {
  readonly reason: RefusalReason;

  constructor(message: string, options: ErrorOptions & { readonly reason: RefusalReason }) {
    super(message, options);
    this.name = 'OwnerRefusedError';
    this.reason = options.reason;
  }
}

export interface Build {
  readonly id: string;
  /** Each binding the build declares, and the digest of the class code built for it. */
  readonly objects: readonly { readonly binding: string; readonly code: string }[];
}

/**
 * A weaker lifecycle than the one proposed, to show what each part of it is there to stop.
 *
 * - `name-only`: a Worker under the owner's name is the project's, as its other Workers are.
 * - `no-namespace-id`: the mark records the owner, and not which namespace it held.
 * - `no-intent`: the record is written once the owner is made, and not before.
 * - `destroy-forgets`: a destroy deletes the mark and its bucket, as it does today.
 */
export type Weakening = 'name-only' | 'no-namespace-id' | 'no-intent' | 'destroy-forgets';

export interface RunOptions {
  readonly weaken?: Weakening;
  readonly format?: LifecycleFormat;
  readonly bindBy?: BindBy;
  /** Off only to see what two runs do to each other when nothing keeps them apart. */
  readonly lock?: boolean;
  readonly claim?: () => string;
}

export interface OwnedNamespace {
  readonly binding: string;
  readonly worker: string;
  readonly namespaceId: string;
}

interface ListedNamespace {
  readonly id: string;
  readonly script: string;
  readonly class: string;
  readonly use_sqlite: boolean;
}

interface Inventory {
  readonly worker: { readonly id: string; readonly tags: readonly string[] } | undefined;
  readonly migrationTag: string | undefined;
  readonly uploaded: string | undefined;
  readonly namespace: ListedNamespace | undefined;
  /** Namespaces of the Worker's for any class but the owner's. */
  readonly others: number;
}

/** The owner Worker of a binding, by the derivation the dry run already shows. */
export function ownerWorker(project: string, binding: string): string {
  const plan = planOwnedDurableObjects({
    project,
    declarations: [{ name: binding, module: 'src/object.ts', className: 'Source' }],
    exportsByBinding: new Map([[binding, new Set([DURABLE_OBJECT_EXPORT])]]),
    reservedBindings: new Set(),
  });
  const [object] = plan.status === 'preview' ? plan.objects : [];
  if (object === undefined) {
    throw new Error(`no owner is planned for ${binding}`);
  }
  return object.ownerWorker;
}

export function functionWorker(project: string, buildId: string): string {
  return `${project}-fn-${buildId}`;
}

function account(scope: AccountScope): string {
  return `/accounts/${encodeURIComponent(scope.accountId)}`;
}

function formOf(metadata: Record<string, unknown>): FormData {
  const form = new FormData();
  const whole = { main_module: 'index.mjs', compatibility_date: '2026-09-15', ...metadata };
  form.set('metadata', new Blob([JSON.stringify(whole)], { type: 'application/json' }));
  form.set(
    'index.mjs',
    new Blob(['export default {};'], { type: 'application/javascript+module' }),
    'index.mjs',
  );
  return form;
}

/** The mark, read once and written whole each time it changes. */
interface MarkStore {
  readonly value: Mark;
  record(binding: string, record: OwnerRecord | undefined): Promise<void>;
}

function parseMark(bytes: Uint8Array | undefined, names: ProjectNames): Mark {
  const refused = new OwnerRefusedError(
    `${names.artifactsBucket} holds no owner mark this version reads for ${names.project}`,
    { reason: 'bucket' },
  );
  if (bytes === undefined) {
    throw refused;
  }
  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<Mark>;
  if ((parsed.v !== 1 && parsed.v !== 2) || parsed.project !== names.project) {
    throw refused;
  }
  return {
    v: parsed.v,
    project: parsed.project,
    made: parsed.made ?? {},
    pending: parsed.pending ?? [],
    durableObjects: parsed.durableObjects ?? {},
  };
}

async function writeMark(scope: AccountScope, names: ProjectNames, mark: Mark): Promise<void> {
  const owned = Object.keys(mark.durableObjects).length > 0;
  // A mark with no owner in it stays the mark every released version reads.
  const written = owned
    ? { ...mark, v: 2 }
    : { v: 1, project: mark.project, made: mark.made, pending: mark.pending };
  await putObject(scope, names.artifactsBucket, {
    key: OWNER_KEY,
    body: new TextEncoder().encode(`${JSON.stringify(written, undefined, 2)}\n`),
    contentType: 'application/json',
  });
}

function storeOf(scope: AccountScope, names: ProjectNames, initial: Mark): MarkStore {
  let current = initial;
  return {
    get value() {
      return current;
    },
    record: async (binding, record) => {
      const durableObjects = { ...current.durableObjects };
      if (record === undefined) {
        Reflect.deleteProperty(durableObjects, binding);
      } else {
        durableObjects[binding] = record;
      }
      const next = { ...current, durableObjects };
      await writeMark(scope, names, next);
      current = next;
    },
  };
}

/** The project's mark; nothing where the project has no bucket, which only a deploy makes. */
async function readMark(scope: AccountScope, names: ProjectNames): Promise<MarkStore | undefined> {
  if ((await getBucket(scope, names.artifactsBucket)) === undefined) {
    return undefined;
  }
  const bytes = await getObject(scope, names.artifactsBucket, OWNER_KEY);
  return storeOf(scope, names, parseMark(bytes, names));
}

async function openMark(scope: AccountScope, names: ProjectNames): Promise<MarkStore> {
  const found = await readMark(scope, names);
  if (found !== undefined) {
    return found;
  }
  await createBucket(scope, names.artifactsBucket);
  const mark: Mark = { v: 1, project: names.project, made: {}, pending: [], durableObjects: {} };
  await writeMark(scope, names, mark);
  return storeOf(scope, names, mark);
}

/** What the account holds under an owner's name: three reads, and nothing written. */
async function inventoryOf(scope: AccountScope, worker: string): Promise<Inventory> {
  const listed = await unlessMissing(
    scope.client.request<{ readonly id: string; readonly tags?: readonly string[] }>(
      'GET',
      `${account(scope)}/workers/workers/${encodeURIComponent(worker)}`,
    ),
  );
  const service = await unlessMissing(
    scope.client.request<{
      readonly default_environment?: {
        readonly script?: { readonly migration_tag?: string; readonly tag?: string };
      };
    }>('GET', `${account(scope)}/workers/services/${encodeURIComponent(worker)}`),
  );
  const namespaces = await listPages<ListedNamespace>(
    scope.client,
    `${account(scope)}/workers/durable_objects/namespaces`,
    { perPage: 100 },
  );
  const own = namespaces.filter((namespace) => namespace.script === worker);
  const script = service?.result.default_environment?.script;
  return {
    worker:
      listed === undefined ? undefined : { id: listed.result.id, tags: listed.result.tags ?? [] },
    migrationTag: script?.migration_tag === '' ? undefined : script?.migration_tag,
    uploaded: script?.tag === '' ? undefined : script?.tag,
    namespace: own.find((namespace) => namespace.class === DURABLE_OBJECT_EXPORT),
    others: own.filter((namespace) => namespace.class !== DURABLE_OBJECT_EXPORT).length,
  };
}

interface Owning {
  readonly scope: AccountScope;
  readonly names: ProjectNames;
  readonly mark: MarkStore;
  readonly options: RunOptions;
}

function tagsOf(project: string, binding: string, claim: string): readonly string[] {
  return [`upwind:project=${project}`, `upwind:durable-object=${binding}`, `${CLAIM_TAG}${claim}`];
}

function carries(inventory: Inventory, claim: string): boolean {
  return inventory.worker?.tags.includes(`${CLAIM_TAG}${claim}`) === true;
}

/** The upload of an owner's class code, with the step that provisions its class where asked. */
function ownerForm(
  owning: Owning,
  input: { readonly binding: string; readonly record: OwnerRecord; readonly code: string },
  provision: boolean,
): FormData {
  const declared = (owning.options.format ?? 'migrations') === 'exports';
  return formOf({
    bindings: [],
    tags: tagsOf(owning.names.project, input.binding, input.record.claim),
    annotations: { 'workers/tag': input.code },
    // Declared, the class is named by every upload; migrated to, by the first alone.
    ...(declared && {
      exports: { [DURABLE_OBJECT_EXPORT]: { type: 'durable-object', storage: 'sqlite' } },
    }),
    ...(!declared &&
      provision && {
        migrations: {
          new_tag: OWNER_MIGRATION_TAG,
          steps: [{ new_sqlite_classes: [DURABLE_OBJECT_EXPORT] }],
        },
      }),
  });
}

/**
 * The Worker made, and made only: a request that creates and never replaces, carrying the claim.
 * Refused where a Worker of the name is there already — unless it carries this claim, which is this
 * record's own earlier request arriving late.
 */
async function claimWorker(owning: Owning, binding: string, record: OwnerRecord): Promise<void> {
  const { scope, names } = owning;
  try {
    await scope.client.request('POST', `${account(scope)}/workers/workers`, {
      body: {
        name: record.worker,
        subdomain: { enabled: false, previews_enabled: false },
        tags: tagsOf(names.project, binding, record.claim),
      },
    });
  } catch (error) {
    const taken = error instanceof CloudflareApiError && error.status === 409;
    if (!taken || !carries(await inventoryOf(scope, record.worker), record.claim)) {
      throw taken
        ? new OwnerRefusedError(
            `${record.worker} was made by something else as this run went to make it`,
            { reason: 'foreign' },
          )
        : error;
    }
  }
}

/** A record that names a namespace, held to what the account holds: read, and nothing written. */
function assertSame(binding: string, record: OwnerRecord, seen: Inventory): string {
  const { namespaceId } = record;
  if (namespaceId === undefined) {
    throw new OwnerRefusedError(`${binding}'s owner ${record.worker} was never finished`, {
      reason: 'unfinished',
    });
  }
  if (seen.worker === undefined || seen.namespace === undefined) {
    throw new OwnerRefusedError(
      `${record.worker} or its namespace ${namespaceId} is no longer on the account, and what ${binding} stored went with it`,
      { reason: 'lost' },
    );
  }
  if (seen.namespace.id !== namespaceId) {
    throw new OwnerRefusedError(
      `${record.worker} holds the namespace ${seen.namespace.id}, not ${namespaceId} which ${binding} stored its objects in`,
      { reason: 'replaced' },
    );
  }
  return namespaceId;
}

/** A record with no namespace yet, taken as far as a namespace read back and recorded. */
async function finishOwner(
  owning: Owning,
  input: { readonly binding: string; readonly record: OwnerRecord; readonly code: string },
  seen: Inventory,
): Promise<string> {
  const { scope, mark } = owning;
  const { binding, record } = input;
  if (seen.worker === undefined) {
    await claimWorker(owning, binding, record);
  } else if (!carries(seen, record.claim)) {
    throw new OwnerRefusedError(
      `${record.worker} is on the account and does not carry the claim recorded for ${binding}`,
      { reason: 'foreign' },
    );
  }
  const declared = (owning.options.format ?? 'migrations') === 'exports';
  let namespace = seen.namespace;
  const expected = namespace === undefined || declared ? undefined : OWNER_MIGRATION_TAG;
  if (seen.others > 0 || (!declared && seen.migrationTag !== expected)) {
    throw new OwnerRefusedError(
      `${record.worker} carries the claim, and its migrations are not the one a deploy applies`,
      { reason: 'altered' },
    );
  }
  if (namespace === undefined) {
    await putScript(scope, record.worker, ownerForm(owning, input, true));
    namespace = (await inventoryOf(scope, record.worker)).namespace;
    if (namespace === undefined) {
      throw new Error(`${record.worker} was uploaded, and Cloudflare lists no namespace of it yet`);
    }
  }
  await mark.record(binding, { ...record, namespaceId: namespace.id });
  return namespace.id;
}

/** The weakest lifecycle: whatever is under the owner's name is used, and made where it is not. */
async function ensureByName(
  owning: Owning,
  input: { readonly binding: string; readonly record: OwnerRecord; readonly code: string },
  seen: Inventory,
): Promise<string> {
  const { scope, mark } = owning;
  const { binding, record } = input;
  let namespace = seen.namespace;
  if (namespace === undefined || seen.uploaded !== input.code) {
    const provision = namespace === undefined && seen.migrationTag === undefined;
    await putScript(scope, record.worker, ownerForm(owning, input, provision));
    namespace = (await inventoryOf(scope, record.worker)).namespace;
  }
  if (namespace === undefined) {
    throw new Error(`${record.worker} has no namespace`);
  }
  await mark.record(binding, { ...record, namespaceId: namespace.id });
  return namespace.id;
}

/** The record of a binding's owner, written — before anything is made — where there was none. */
async function recordOf(owning: Owning, binding: string, seen: Inventory): Promise<OwnerRecord> {
  const { names, mark, options } = owning;
  const worker = ownerWorker(names.project, binding);
  const found = mark.value.durableObjects[binding];
  if (found !== undefined) {
    return found;
  }
  if (seen.worker !== undefined || seen.namespace !== undefined) {
    throw new OwnerRefusedError(
      `${worker} is on the account, and the owner mark records nothing of ${binding}`,
      { reason: 'foreign' },
    );
  }
  const record = { worker, claim: (options.claim ?? randomUUID)() };
  if (options.weaken !== 'no-intent') {
    // Before anything is made: what a stopped run made is known as the project's by this.
    await mark.record(binding, record);
  }
  return record;
}

/** Find or make the owner of one binding, and say which namespace is the project's. */
async function ensureOwner(
  owning: Owning,
  object: Build['objects'][number],
): Promise<OwnedNamespace> {
  const { scope, names, mark, options } = owning;
  const { binding, code } = object;
  const worker = ownerWorker(names.project, binding);
  const seen = await inventoryOf(scope, worker);
  if (options.weaken === 'name-only') {
    const record = mark.value.durableObjects[binding] ?? { worker, claim: 'none' };
    return {
      binding,
      worker,
      namespaceId: await ensureByName(owning, { binding, record, code }, seen),
    };
  }
  const record = await recordOf(owning, binding, seen);
  if (record.removing === true || record.worker !== worker) {
    throw new OwnerRefusedError(`${binding}'s owner is being deleted, or was renamed`, {
      reason: 'removing',
    });
  }
  const unchecked = options.weaken === 'no-namespace-id' && seen.namespace === undefined;
  if (unchecked || record.namespaceId === undefined) {
    const pending = { worker, claim: record.claim };
    const namespaceId = await finishOwner(owning, { binding, record: pending, code }, seen);
    return { binding, worker, namespaceId };
  }
  const namespaceId =
    options.weaken === 'no-namespace-id'
      ? (seen.namespace?.id ?? record.namespaceId)
      : assertSame(binding, record, seen);
  if (seen.uploaded !== code) {
    await putScript(scope, worker, ownerForm(owning, { binding, record, code }, false));
  }
  return { binding, worker, namespaceId };
}

function bindingTo(owner: OwnedNamespace, bindBy: BindBy): Record<string, string> {
  const named =
    bindBy === 'namespace-id'
      ? { namespace_id: owner.namespaceId }
      : { class_name: DURABLE_OBJECT_EXPORT, script_name: owner.worker };
  return { type: 'durable_object_namespace', name: owner.binding, ...named };
}

function scopeOf(connection: Connection): AccountScope {
  const client = createCloudflareClient({
    apiToken: 'token',
    fetch: connection.fetch,
    sleep: () => Promise.resolve(),
    random: () => 0,
  });
  return { client, accountId: ACCOUNT_ID };
}

/** Run under the project's lock, as every command that changes an account does. */
function locked<T>(
  connection: Connection,
  project: string,
  options: RunOptions,
  run: (scope: AccountScope, names: ProjectNames) => Promise<T>,
): Promise<T> {
  const names = projectNames(project);
  const scope = scopeOf(connection);
  if (options.lock === false) {
    return run(scope, names);
  }
  return withProjectLock(scope, names, (held) => run(held.scope, names), {
    fetch: connection.fetch,
  });
}

/** A deploy: each owner found or made, the build's Function bound to them, the edge sent to it. */
export function deploy(
  connection: Connection,
  project: string,
  build: Build,
  options: RunOptions = {},
): Promise<readonly OwnedNamespace[]> {
  return locked(connection, project, options, async (scope, names) => {
    const mark = await openMark(scope, names);
    const declared = new Set(build.objects.map((object) => object.binding));
    const dropped = Object.keys(mark.value.durableObjects).find(
      (binding) => !declared.has(binding),
    );
    if (dropped !== undefined) {
      throw new OwnerRefusedError(
        `${dropped} is recorded for ${project} and is not in this build; deleting or renaming a binding is not supported`,
        { reason: 'undeclared' },
      );
    }
    const owners: OwnedNamespace[] = [];
    for (const object of build.objects) {
      owners.push(await ensureOwner({ scope, names, mark, options }, object));
    }
    const app = functionWorker(project, build.id);
    await putScript(
      scope,
      app,
      formOf({
        bindings: owners.map((owner) => bindingTo(owner, options.bindBy ?? 'class')),
        annotations: { 'workers/tag': build.id },
      }),
    );
    await sendEdgeTo(scope, names, app);
    return owners;
  });
}

async function sendEdgeTo(scope: AccountScope, names: ProjectNames, app: string): Promise<void> {
  await putScript(
    scope,
    names.edge,
    formOf({ bindings: [{ type: 'service', name: 'APP', service: app }] }),
  );
}

/**
 * A rollback: the edge sent back to a build's Function, which is bound as it was uploaded. Each
 * owner that build binds is held to its record first, and nothing of any owner is written.
 */
export function rollback(
  connection: Connection,
  project: string,
  build: Build,
  options: RunOptions = {},
): Promise<void> {
  return locked(connection, project, options, async (scope, names) => {
    const mark = await readMark(scope, names);
    for (const { binding } of build.objects) {
      const record = mark?.value.durableObjects[binding];
      if (record === undefined || record.removing === true) {
        throw new OwnerRefusedError(`the owner mark records no owner for ${binding}`, {
          reason: 'unfinished',
        });
      }
      assertSame(binding, record, await inventoryOf(scope, record.worker));
    }
    await sendEdgeTo(scope, names, functionWorker(project, build.id));
  });
}

/**
 * A destroy: the edge and every Function deleted, and every owner left, with the mark that records
 * them. Only a project with no owner recorded loses its mark and its bucket.
 */
export function destroy(
  connection: Connection,
  project: string,
  options: RunOptions = {},
): Promise<readonly string[]> {
  return locked(connection, project, options, async (scope, names) => {
    const mark = await readMark(scope, names);
    const scripts = await listScripts(scope);
    const functions = scripts
      .map((script) => script.id)
      .filter((name) => name.startsWith(`${project}-fn-`));
    for (const name of [names.edge, ...functions]) {
      await deleteScript(scope, name, { force: true });
    }
    if (mark === undefined) {
      return [];
    }
    const left = Object.values(mark.value.durableObjects).map((record) => record.worker);
    if (left.length === 0 || options.weaken === 'destroy-forgets') {
      await deleteObject(scope, names.artifactsBucket, OWNER_KEY);
      await deleteBucket(scope, names.artifactsBucket);
    }
    return left;
  });
}

/**
 * An owner deleted because a person named it: marked as going, deleted without `force` — which
 * Cloudflare refuses while a Function still binds its class — and then forgotten. Not part of the
 * first implementation, and here only so that an owner made again under the same name can be run.
 */
export function removeOwner(
  connection: Connection,
  project: string,
  binding: string,
  options: RunOptions = {},
): Promise<void> {
  return locked(connection, project, options, async (scope, names) => {
    const mark = await readMark(scope, names);
    const record = mark?.value.durableObjects[binding];
    if (mark === undefined || record === undefined) {
      return;
    }
    const seen = await inventoryOf(scope, record.worker);
    const ours =
      seen.worker === undefined ||
      (record.namespaceId === undefined
        ? carries(seen, record.claim)
        : seen.namespace?.id === record.namespaceId);
    if (!ours) {
      throw new OwnerRefusedError(`${record.worker} is not the owner recorded for ${binding}`, {
        reason: 'replaced',
      });
    }
    await mark.record(binding, { ...record, removing: true });
    try {
      await deleteScript(scope, record.worker, { force: false });
    } catch (error) {
      if (error instanceof CloudflareApiError && error.status === 409) {
        // Refused, and so not begun: the owner stays the project's, as it was recorded.
        await mark.record(binding, record);
      }
      throw error;
    }
    await mark.record(binding, undefined);
  });
}
