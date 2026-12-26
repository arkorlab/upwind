import { DURABLE_OBJECT_EXPORT } from '@stayingupwind/core/bundle';

import type { WorkerBinding } from './cloudflare/form.ts';
import { type ExistingBinding, uploadBindingOf } from './existing-bindings.ts';
import type { MadeStorage, ObjectOwner, ProjectStores } from './stores.ts';

/**
 * What the application's own code is given, wherever it runs: its secrets, its storage, the
 * resources of the account it names, and the namespace of each of its Durable Object classes.
 *
 * A Function and a class are given the same, under the same names, as `upwind dev` gives them the
 * same: an object and a route read the same rows. What the host adds for a Function alone — the way
 * to the runtime cache, the deployment's id — is not here (`functions.ts`).
 */
export interface ApplicationBindings {
  readonly stores: Pick<ProjectStores, 'objects' | 'storage'>;
  readonly secrets: ReadonlyMap<string, string>;
  /** `deploy.bindings`: resources already on the account, bound as they are. */
  readonly bindings?: readonly ExistingBinding[] | undefined;
}

function secretBinding([name, text]: readonly [string, string]): WorkerBinding {
  return { type: 'secret_text', name, text };
}

function storageBinding(store: MadeStorage): WorkerBinding {
  switch (store.kind) {
    case 'kv': {
      return { type: 'kv_namespace', name: store.binding, namespace_id: store.id };
    }
    case 'r2': {
      return { type: 'r2_bucket', name: store.binding, bucket_name: store.id };
    }
    case 'd1': {
      return { type: 'd1', name: store.binding, id: store.id };
    }
  }
}

/** A class's namespace, bound from another Worker by its owner's name, and in its owner without one. */
function namespaceBinding(object: ObjectOwner, boundIn: string | undefined): WorkerBinding {
  return {
    type: 'durable_object_namespace',
    name: object.binding,
    class_name: DURABLE_OBJECT_EXPORT,
    ...(object.worker !== boundIn && { script_name: object.worker }),
  };
}

/** The application's bindings, for the Worker they are bound in where that is a class's owner. */
export function applicationBindings(input: ApplicationBindings, boundIn?: string): WorkerBinding[] {
  return [
    ...[...input.secrets].map((secret) => secretBinding(secret)),
    ...input.stores.storage.map((store) => storageBinding(store)),
    ...(input.bindings ?? []).map((binding) => uploadBindingOf(binding)),
    ...input.stores.objects.map((object) => namespaceBinding(object, boundIn)),
  ];
}
