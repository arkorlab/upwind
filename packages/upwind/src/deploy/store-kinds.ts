import type { ResourceType } from '@stayingupwind/core/paas';

import type { StorageKind } from './config.ts';

/**
 * The kinds of store a configuration names — in `deploy.storage`, which makes one, and in
 * `deploy.bindings`, which takes one the account has — each beside the type the SDK finds it under.
 *
 * Apart from the modules that read a configuration, and loading none of them: the local runtime
 * needs the types in every run, and the rest only for a project that has a configuration.
 */
export const STORE_TYPES = {
  d1: 'd1',
  kv: 'kv_namespace',
  r2: 'r2_bucket',
} as const satisfies Readonly<Record<StorageKind, ResourceType>>;

/** Whether a kind of binding is a kind of store. */
export function isStorageKind(kind: string): kind is StorageKind {
  return Object.hasOwn(STORE_TYPES, kind);
}
