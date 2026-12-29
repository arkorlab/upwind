import { hash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

import {
  type FunctionModule,
  type FunctionModuleType,
  isNodeContainerFunction,
} from '@stayingupwind/core/bundle';

import type { AppFunctions } from './app-functions.ts';
import { buildCache, type BuildCache, COMPILED_FILES } from './build-cache.ts';
import type { BuildContext } from './collect.ts';
import type { FunctionSize } from './dependencies.ts';
import type { BuiltFunction } from './function.ts';

const compressed = promisify(gzip);

/** How much of a Function is compressed at a time, at least, unless there is no more of it. */
export const SLICE_BYTES = 1_048_576;
/** And at most: past the least, a slice ends where its content says so (`endOf`), or here. */
const MOST_BYTES = 2 * SLICE_BYTES;
/**
 * What a sum over the last bytes is multiplied by for each of them. It is even, so that a byte is out
 * of the 32 bits that are kept once there are 32 more after it, and otherwise 2^32 by the golden
 * ratio, which spreads the few values of a byte over all of them.
 */
const SPREAD = 2_654_435_770;
/** Under this a slice may end. One sum in 65,536 is, so that is how far a slice goes past its least. */
const ENDS_UNDER = 65_536;

/**
 * How many slices are compressed at once: zlib works on the thread pool, which has four threads. It
 * is also all of a Function that is held for it, beside the module it is read from.
 */
const AT_ONCE = 4;

/** What the Function weighs uncompressed, which each module already says on its blob. */
export function uncompressedBytes(modules: readonly FunctionModule[]): number {
  return modules.reduce((total, module) => total + module.blob.byteLength, 0);
}

/** What each of the modules of these types weighs uncompressed, by its name. */
export function moduleSizes(
  modules: readonly FunctionModule[],
  types: readonly FunctionModuleType[],
): ReadonlyMap<string, number> {
  return new Map(
    modules
      .filter((module) => types.includes(module.type))
      .map((module) => [module.name, module.blob.byteLength]),
  );
}

/** What a Function weighs without the files of its packages: the least it can be made as (`withRoom`). */
export function leastBytes({
  spec,
  packageModules,
}: Pick<BuiltFunction, 'packageModules' | 'spec'>): number {
  return uncompressedBytes(spec.modules.filter(({ name }) => !packageModules.has(name)));
}

/**
 * Where a slice ends, at `from` or after it: a place that the 32 bytes before it decide, and nothing
 * else does. An edit moves such a place along with the bytes around it, so that every slice after
 * the edit is what it was. Cut to a length, all of them would begin elsewhere.
 */
function endOf(contents: Buffer, from: number, most: number): number {
  const end = Math.min(contents.byteLength, most);
  let sum = 0;
  for (let at = from; at < end; at += 1) {
    sum = Math.imul(sum + (contents[at] ?? 0), SPREAD);
    if (sum >= 0 && sum < ENDS_UNDER) return at + 1;
  }
  return end;
}

/** What is in the modules, each read when it is asked for. */
function* contentsOf(outDir: string, modules: readonly FunctionModule[]): Generator<Buffer> {
  for (const { blob } of modules) yield readFileSync(path.join(outDir, 'blobs', blob.sha256));
}

/** The modules' bytes, end to end, a slice at a time. */
export function* slicesOf(contents: Iterable<Buffer>): Generator<Buffer> {
  let held: Buffer[] = [];
  let bytes = 0;
  for (const module of contents) {
    let from = 0;
    while (bytes + module.byteLength - from >= SLICE_BYTES) {
      const start = from - bytes;
      const end = endOf(module, start + SLICE_BYTES, start + MOST_BYTES);
      yield Buffer.concat([...held, module.subarray(from, end)]);
      held = [];
      bytes = 0;
      from = end;
    }
    held.push(module.subarray(from));
    bytes += module.byteLength - from;
  }
  if (bytes > 0) yield Buffer.concat(held);
}

/**
 * What the Function weighs, before gzip and after: the modules it will be uploaded with, end to end,
 * because that is how an upload is compressed, and a `.wasm` next to a bundle of the same library
 * compresses with it.
 *
 * Compressed in slices, and the figure is their sum. In one stream it was one thread's work whatever
 * the machine has, after everything else and again in every build, for a figure nothing is held to.
 * Slices are compressed several at a time, and one that the last build had as well (`cache`) not at
 * all: a Function in which one route changed has one or two new ones.
 *
 * Each slice has its own gzip header and dictionary. The sum is an estimate for multiple slices,
 * and exact for a Function that fits in one slice.
 */
export async function functionSize(
  outDir: string,
  modules: readonly FunctionModule[],
  cache?: BuildCache,
): Promise<FunctionSize> {
  // Shared by those who compress, so that no more is read than what they hold and the module it is of.
  const slices = slicesOf(contentsOf(outDir, modules));
  let gzipBytes = 0;
  const compressSlices = async (): Promise<void> => {
    for (const slice of slices) {
      const known = cache?.recall<number>('gzip-bytes', [hash('sha256', slice)]);
      const size = known?.answer ?? (await compressed(slice)).byteLength;
      if (known?.answer === undefined) known?.keep?.(size);
      gzipBytes += size;
    }
  };
  try {
    await Promise.all(Array.from({ length: AT_ONCE }, () => compressSlices()));
  } catch (error) {
    throw new Error(`@stayingupwind/adapter: could not measure the Function`, { cause: error });
  }
  return { bytes: uncompressedBytes(modules), gzipBytes };
}

/**
 * The app Functions of the layout uploaded, each with what it compresses to. One that was only
 * weighed (`deferSizeAudit`) is compressed here, once the layout is chosen, so that none of a layout
 * thrown away ever is: no layout is chosen by that figure. One after another, as they were built:
 * each is read a whole module at a time, and an application split into sixteen would be held sixteen
 * times.
 */
export async function withCompressedSizes(
  { outDir, ctx }: { readonly outDir: string; readonly ctx: Pick<BuildContext, 'distDir'> },
  built: AppFunctions<unknown>['built'],
): Promise<AppFunctions<unknown>['built']> {
  // Beside the compiled files: a slice changes when one of them does, and is of use for as long.
  const cache = buildCache(ctx.distDir, COMPILED_FILES);
  const sized: AppFunctions<unknown>['built'][number][] = [];
  for (const each of built) {
    const { spec, dependencies } = each.built;
    if (isNodeContainerFunction(spec) || dependencies.size.gzipBytes !== undefined) {
      sized.push(each);
      continue;
    }
    const size = await functionSize(outDir, spec.modules, cache);
    sized.push({
      name: each.name,
      built: { ...each.built, dependencies: { ...dependencies, size } },
    });
  }
  return sized;
}
