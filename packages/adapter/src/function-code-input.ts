import type { BuildFunctionInput } from './function.ts';

/**
 * What a Function is given beside its code: data that goes into modules of its own, where the runtime
 * reads a page's body (`requireBundleBlobReader`), and what is done about its size once it is built.
 */
const BESIDE_THE_CODE = [
  'blobs',
  'deferSizeAudit',
  'edgePagesHeaders',
  'manifests',
  'requireBundleBlobReader',
  'runtimeManifest',
] as const satisfies readonly (keyof BuildFunctionInput)[];

/** What a Function's code is bundled from, which is all the rest. */
export type FunctionCodeInput = Omit<BuildFunctionInput, (typeof BESIDE_THE_CODE)[number]>;

export function nameOf(input: Pick<BuildFunctionInput, 'kind' | 'name'>): string {
  return input.name ?? input.kind;
}

/**
 * What says nothing of the code that the rest does not: the same for every Function of a build, or
 * read out of the build for the routes a Function has.
 */
const SAID_BY_THE_REST = [
  'blobStore',
  'bundled',
  'entryTraces',
  'keptMaps',
  'prerendered',
  'wasm',
] as const satisfies readonly (keyof FunctionCodeInput)[];
const NOT_IN_THE_KEY: ReadonlySet<string> = new Set([BESIDE_THE_CODE, SAID_BY_THE_REST].flat());

/**
 * What tells the code of one Function of a build from another's: its routes, by the ids of their
 * traces, and every field of its input that is not named above, so that one added later is in it.
 * What JSON leaves out says no more: a `Map` and a `Set` of the patches' context are read out of the
 * chunks, which it does not, and the strays (`FilesRead`) out of the traces of those routes.
 */
export function codeKey(input: BuildFunctionInput): string {
  const fields = Object.entries(input).filter(([field]) => !NOT_IN_THE_KEY.has(field));
  return JSON.stringify([input.entryTraces?.map(({ id }) => id), fields]);
}
