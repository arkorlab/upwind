/**
 * Holds the declarations the main entry publishes (`types/index.d.ts`) to the sources they describe.
 *
 * Nothing runs: `tsc --noEmit` (this package's `typecheck`) is the test. Each alias below is `true`
 * only while the published type and the source's are the same type, down to the optional and
 * `readonly` modifiers of every field, so a field added to `AdapterOptions`, or an export added to
 * the entry, fails the type check until the declarations say so as well. A type-level check cannot
 * enumerate an export that is only a type, so `published-types-names.test.ts` compares the names of
 * every export of the two files, types included.
 */

import type * as source from '../src/index.ts';
import type * as published from '../types/index.d.ts';

// The identity check: unlike mutual assignability, it sees a field one side has and the other lacks.
/* eslint-disable @typescript-eslint/no-unnecessary-type-parameters -- It is how the check is spelled. */
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
/* eslint-enable @typescript-eslint/no-unnecessary-type-parameters */
type Assert<T extends true> = T;

/** Every value the entry exports is declared, and no value is declared that it does not export. */
export type Names = Assert<Same<keyof typeof published, keyof typeof source>>;

export type Values = [
  Assert<Same<typeof published.OUT_DIR_NAME, typeof source.OUT_DIR_NAME>>,
  Assert<Same<typeof published.BUNDLE_FILE, typeof source.BUNDLE_FILE>>,
  Assert<Same<typeof published.default, typeof source.default>>,
  Assert<Same<typeof published.createAdapter, typeof source.createAdapter>>,
  Assert<Same<typeof published.readProjectConfig, typeof source.readProjectConfig>>,
  Assert<Same<typeof published.bundleDurableObjects, typeof source.bundleDurableObjects>>,
  Assert<Same<typeof published.bundleCloudflareWorkflows, typeof source.bundleCloudflareWorkflows>>,
];

/**
 * The input of the one helper that takes a store of blobs is compared field by field: the store
 * itself is a class here and a plain interface there, which only the published side's methods can
 * be held to.
 */
type BuildWorkflows<T extends { buildCloudflareWorkflowFunctions: (input: never) => unknown }> =
  Parameters<T['buildCloudflareWorkflowFunctions']>[0];
type BlobsOf<T> = T extends { readonly blobs?: infer B } ? B : never;

export type Types = [
  Assert<Same<published.RuntimeTarget, source.RuntimeTarget>>,
  Assert<Same<published.UpwindPlugin, source.UpwindPlugin>>,
  Assert<Same<published.UpwindPluginContext, source.UpwindPluginContext>>,
  Assert<Same<published.AdapterOptions, source.AdapterOptions>>,
  Assert<Same<published.UpwindConfig, source.UpwindConfig>>,
  Assert<Same<published.DeployConfig, source.DeployConfig>>,
  Assert<Same<published.BundledDurableObject, source.BundledDurableObject>>,
  Assert<Same<published.BundledCloudflareWorkflow, source.BundledCloudflareWorkflow>>,
  Assert<
    Same<
      Awaited<ReturnType<typeof published.buildCloudflareWorkflowFunctions>>,
      Awaited<ReturnType<typeof source.buildCloudflareWorkflowFunctions>>
    >
  >,
  Assert<
    Same<
      Omit<BuildWorkflows<typeof published>, 'blobs'>,
      Omit<BuildWorkflows<typeof source>, 'blobs'>
    >
  >,
  // The sources' own store is accepted wherever the published one is asked for.
  Assert<
    [NonNullable<BlobsOf<BuildWorkflows<typeof source>>>] extends [
      NonNullable<BlobsOf<BuildWorkflows<typeof published>>>,
    ]
      ? true
      : false
  >,
];
