import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { FunctionModule } from '@stayingupwind/core/bundle';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import { collectPrerenders, type PrerenderCollection } from '../src/collect.ts';
import { functionSize } from '../src/function-size.ts';
import { collectManifests } from '../src/manifests.ts';
import { sameChunks } from '../src/same-chunks.ts';
import { WasmCollector } from '../src/wasm.ts';
import { offerEngineWasm } from '../src/workflow.ts';

/**
 * A build stores and reads thousands of small files one after another. Through the thread pool, each
 * waited several times on a trip there and back, which came to several times what the file itself
 * takes: most of the adapter's time on an application of 2,000 prerendered pages.
 */

/** How often a file was looked for, read, written or hashed through the thread pool. */
const trips = vi.hoisted(() => ({ count: 0 }));

vi.mock(import('node:fs/promises'), async (importOriginal) => {
  const original = await importOriginal();
  const counted = <T extends (...given: never[]) => unknown>(work: T): T => {
    return new Proxy(work, {
      apply: (target, self, given: never[]): unknown => {
        trips.count += 1;
        return Reflect.apply(target, self, given);
      },
    });
  };
  return {
    ...original,
    readFile: counted(original.readFile),
    stat: counted(original.stat),
    writeFile: counted(original.writeFile),
  };
});

/** `count` files in `directory`, no two of them alike. */
function filesIn(directory: string, count: number): string[] {
  mkdirSync(directory, { recursive: true });
  return Array.from({ length: count }, (_, index) => {
    const file = path.join(directory, `file-${String(index)}.js`);
    writeFileSync(file, `exports.value = ${String(index)};\n`);
    return file;
  });
}

async function storesPages(root: string, count: number): Promise<unknown> {
  const prerenders = filesIn(root, count).map((filePath, index) => {
    const id = `/page-${String(index)}`;
    return { id, pathname: id, route: '/page', config: {}, fallback: { filePath } };
  });
  const none = { appPages: [], appRoutes: [], pages: [], pagesApi: [], staticFiles: [] };
  const blobs = new BlobStore(root);
  await blobs.init();
  return collectPrerenders({
    outputs: { ...none, prerenders } as unknown as PrerenderCollection['outputs'],
    blobs,
    basePath: '',
    rsc: {
      prefetchSegmentDirSuffix: '.segments',
      prefetchSegmentSuffix: '.segment.rsc',
    } as PrerenderCollection['rsc'],
  });
}

async function weighsModules(root: string, count: number): Promise<unknown> {
  const blobs = new BlobStore(root);
  await blobs.init();
  const modules: FunctionModule[] = [];
  for (const file of filesIn(root, count)) {
    modules.push({ name: file, type: 'data', blob: await blobs.putFile(file, 'text/plain') });
  }
  return functionSize(root, modules);
}

function comparesChunks(root: string, count: number): Promise<unknown> {
  return sameChunks(filesIn(root, count), { carried: false });
}

function looksForWasm(root: string, count: number): Promise<unknown> {
  return offerEngineWasm(filesIn(root, count), root, new WasmCollector());
}

function readsManifests(root: string, count: number): Promise<unknown> {
  const distDir = path.join(root, '.next');
  for (let index = 0; index < count; index += 1) {
    const directory = path.join(distDir, 'server/app', `page-${String(index)}`, 'page');
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, 'react-loadable-manifest.json'), '{}');
  }
  return collectManifests(root, distDir, 'dpl_test', 'compileFunction');
}

describe('the small files of a build', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'upwind-small-files-'));
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, 'digest').mockImplementation((algorithm, data) => {
      trips.count += 1;
      return digest(algorithm, data);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true });
  });

  it.each([
    ['stores the pages it prerendered', storesPages],
    ['stores and weighs the modules of a Function', weighsModules],
    ['compares its chunks', comparesChunks],
    ['looks for WebAssembly in its chunks', looksForWasm],
    ['reads the manifests of its routes', readsManifests],
  ] as const)('%s in as many trips for forty as for one', async (_what, work) => {
    const tripsFor = async (count: number): Promise<number> => {
      trips.count = 0;
      await work(path.join(directory, String(count)), count);
      return trips.count;
    };

    const one = await tripsFor(1);

    await expect(tripsFor(40)).resolves.toBe(one);
  });
});
