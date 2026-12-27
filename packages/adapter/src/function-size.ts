import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createGzip } from 'node:zlib';

import {
  type FunctionModule,
  type FunctionModuleType,
  isNodeContainerFunction,
} from '@stayingupwind/core/bundle';

import type { AppFunctions } from './app-functions.ts';
import type { FunctionSize } from './dependencies.ts';
import type { BuiltFunction } from './function.ts';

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
 * What the Function weighs, as Cloudflare weighs it: the modules it will be uploaded with, through
 * one gzip stream. One stream rather than one per module, because that is how the upload is
 * compressed, and a `.wasm` next to a bundle of the same library compresses with it.
 */
export async function functionSize(
  outDir: string,
  modules: readonly FunctionModule[],
): Promise<FunctionSize> {
  const bytes = uncompressedBytes(modules);
  const blobs = path.join(outDir, 'blobs');
  const gzip = createGzip();
  let gzipBytes = 0;
  let failure: unknown;
  gzip.on('data', (chunk: Buffer) => {
    gzipBytes += chunk.byteLength;
  });
  // A stream with no `error` listener takes the process down with it, and `once` only listens while
  // it is awaited.
  gzip.on('error', (error: unknown) => {
    failure ??= error;
  });
  try {
    for (const module of modules) {
      // An error raised while nothing was awaited was only saved, and a stream that has failed neither
      // drains nor ends: waiting for either would never return.
      if (failure !== undefined) {
        break;
      }
      if (!gzip.write(readFileSync(path.join(blobs, module.blob.sha256)))) {
        await once(gzip, 'drain');
      }
    }
    if (failure === undefined) {
      gzip.end();
      await once(gzip, 'end');
    }
  } finally {
    gzip.destroy();
  }
  if (failure !== undefined) {
    throw new Error(`@stayingupwind/adapter: could not measure the Function`, { cause: failure });
  }
  return { bytes, gzipBytes };
}

/**
 * The app Functions of the layout uploaded, each with what it compresses to. One that was only
 * weighed (`deferSizeAudit`) is compressed here, once the layout is chosen, so that none of a layout
 * thrown away ever is: no layout is chosen by that figure, and working it out is the longest step of
 * building a Function past the limit. One after another, as they were built: each is read a whole
 * module at a time, and an application split into sixteen would be held sixteen times.
 */
export async function withCompressedSizes(
  outDir: string,
  built: AppFunctions<unknown>['built'],
): Promise<AppFunctions<unknown>['built']> {
  const sized: AppFunctions<unknown>['built'][number][] = [];
  for (const each of built) {
    const { spec, dependencies } = each.built;
    if (isNodeContainerFunction(spec) || dependencies.size.gzipBytes !== undefined) {
      sized.push(each);
      continue;
    }
    const size = await functionSize(outDir, spec.modules);
    sized.push({
      name: each.name,
      built: { ...each.built, dependencies: { ...dependencies, size } },
    });
  }
  return sized;
}
