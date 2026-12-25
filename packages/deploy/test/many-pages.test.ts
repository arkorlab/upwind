import { sha256Hex } from '@stayingupwind/core/artifact';
import type { DeploymentBundle, Prerender, StaticFile } from '@stayingupwind/core/bundle';
import { encodeUtf8 } from '@stayingupwind/core/util';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { describe, expect, it } from 'vitest';

import { fixtureBundle, staticPrerender } from '../../core/test/fixtures/bundle.ts';
import { deployBundle, type DeployTarget } from '../src/deploy.ts';

/**
 * A site of many pages, deployed to stores that take a while to answer each call: how long that
 * takes is how many of the calls wait for one another (`eachBlob`). A preview's first page and a
 * deploy's last write come after every one of them.
 */

/** 2026-12-24T00:00:00.000Z, as the clock a deployment reads gives it. */
const AT = 1_798_070_400_000;
const PAGES = 12;

/** A call made of the target: what of, and when it began and ended among all that did either. */
interface Call {
  readonly of: string;
  readonly key: string;
  readonly began: number;
  ended: number;
}

/** What a key is of: `blobs`, `artifacts` and `manifests` in the bucket, `art` and `manifest` in KV. */
function kindOf(key: string): string {
  return key.split(/[/:]/u, 1)[0] ?? key;
}

/** Stores that keep what they are given, answer each call a turn later, and tell of every one. */
function targetOf(built: ReadonlyMap<string, Uint8Array>, refuse?: (call: Call) => boolean) {
  const calls: Call[] = [];
  const stored = new Map<string, { value: Uint8Array; type: string | undefined }>();
  let moments = 0;
  const moment = (): number => {
    moments += 1;
    return moments;
  };
  const called = async <T>(of: string, key: string, answer: () => T): Promise<T> => {
    const call: Call = { of, key, began: moment(), ended: Infinity };
    calls.push(call);
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    call.ended = moment();
    if (refuse?.(call) === true) {
      throw new Error(`${of} ${key} failed`);
    }
    return answer();
  };
  const store = {
    get: (key: string) => called(`get ${kindOf(key)}`, key, () => stored.get(key)?.value),
    put: (key: string, value: Uint8Array | string, options?: { readonly contentType?: string }) => {
      return called(`put ${kindOf(key)}`, key, () => {
        const bytes = typeof value === 'string' ? encodeUtf8(value) : value;
        stored.set(key, { value: bytes, type: options?.contentType });
      });
    },
  };
  const target: DeployTarget = {
    blobs: { uploaded: false, read: (sha256) => called('read', sha256, () => built.get(sha256)) },
    bucket: store,
    edgeState: store,
    cache: {
      seedScope: () => Promise.resolve({ kind: 'seeded', revision: 0, token: 'token' }),
      seedEntries: () => Promise.resolve({ inserted: 0, skipped: 0, refused: [], revision: 0 }),
    },
  };
  return { target, calls, stored };
}

/** The most of `calls` under way at one moment. */
function together(calls: readonly Call[]): number {
  return Math.max(
    ...calls.map(
      ({ began }) => calls.filter((other) => other.began <= began && other.ended > began).length,
    ),
  );
}

/** A build of `PAGES` finished pages and as many files, with the blobs it wrote. */
async function build() {
  const blobs = new Map<string, Uint8Array>();
  const blob = async (text: string, contentType: string) => {
    const bytes = encodeUtf8(text);
    const sha256 = await sha256Hex(bytes);
    blobs.set(sha256, bytes);
    return { sha256, byteLength: bytes.byteLength, contentType };
  };
  const prerenders: Prerender[] = [];
  const staticFiles: StaticFile[] = [];
  for (let page = 0; page < PAGES; page += 1) {
    const pathname = `/page-${page}`;
    prerenders.push({
      ...staticPrerender(),
      id: pathname,
      pathname,
      route: pathname,
      parentOutputId: pathname,
      groupId: page,
      body: await blob(`<!doctype html><title>${page}</title>`, 'text/html; charset=utf-8'),
    });
    staticFiles.push({
      pathname: `/file-${page}.txt`,
      blob: await blob(`file ${page}`, 'text/plain'),
      immutable: false,
    });
  }
  const bundle: DeploymentBundle = {
    ...fixtureBundle(),
    entrypoints: prerenders.map(({ id, pathname }) => ({ id, pathname, kind: 'app-page' })),
    prerenders,
    staticFiles,
  };
  return { bundle, blobs };
}

function deployed(target: DeployTarget, bundle: DeploymentBundle) {
  return deployBundle(target, {
    bundle,
    json: JSON.stringify(bundle),
    projectId: 'many',
    runId: 'run_many',
    originHost: 'many.example',
    environment: 'production',
    owner: 'owner',
    app: { deploymentId: bundle.deploymentId, scriptName: 'many-app' },
    recoverySource: "'sha256-recovery'",
    policy: DEFAULT_DELIVERY_POLICY,
    now: () => AT,
  });
}

/** When the first of the calls of a kind began, and when the last of them ended. */
function spanOf(calls: readonly Call[], of: string): { readonly began: number; ended: number } {
  const alike = calls.filter((call) => call.of === of);
  return {
    began: Math.min(...alike.map(({ began }) => began)),
    ended: Math.max(...alike.map(({ ended }) => ended)),
  };
}

describe('a deployment of many pages', () => {
  it('reads, stores, checks and places eight blobs at once', async () => {
    const { bundle, blobs } = await build();
    const { target, calls } = targetOf(blobs);
    await deployed(target, bundle);
    const files = new Set(bundle.staticFiles.map((file) => file.blob.sha256));
    const reads = calls.filter(({ of }) => of === 'read');
    // A page is read for its hints, before anything is written, and again to be imported.
    const pages = reads.filter(({ key }) => !files.has(key));

    expect(pages).toHaveLength(2 * PAGES);
    expect({
      hintsRead: together(pages.slice(0, PAGES)),
      filesCopied: together(reads.filter(({ key }) => files.has(key))),
      pagesImported: together(pages.slice(PAGES)),
      blobsChecked: together(calls.filter(({ of }) => of === 'get blobs')),
      pagesPlaced: together(calls.filter(({ of }) => of === 'get artifacts')),
      ofAnyKind: together(calls),
    }).toStrictEqual({
      hintsRead: 8,
      filesCopied: 8,
      pagesImported: 8,
      blobsChecked: 8,
      pagesPlaced: 8,
      ofAnyKind: 8,
    });
  });

  it('ends each step before the one that relies on it begins', async () => {
    const { bundle, blobs } = await build();
    const { target, calls } = targetOf(blobs);
    await deployed(target, bundle);

    // Every blob checked where it is read from, before the manifest that names it is stored.
    expect(spanOf(calls, 'get blobs').ended).toBeLessThan(spanOf(calls, 'put manifests').began);
    // Every page placed and read back, before the edge can read the manifest that promises it.
    expect(spanOf(calls, 'get art').ended).toBeLessThan(spanOf(calls, 'put manifest').began);
  });

  it('stores each blob under its digest, as the first to name it says it is', async () => {
    const { bundle, blobs } = await build();
    const text = encodeUtf8('file 0');
    const twin: StaticFile = {
      pathname: '/file-0.md',
      blob: {
        sha256: await sha256Hex(text),
        byteLength: text.byteLength,
        contentType: 'text/markdown',
      },
      immutable: false,
    };
    const { target, stored } = targetOf(blobs);
    await deployed(target, { ...bundle, staticFiles: [...bundle.staticFiles, twin] });
    const expected = new Map<string, Uint8Array | undefined>();
    for (const [sha256, bytes] of blobs) {
      expected.set(`blobs/${sha256}`, bytes);
    }
    for (const { body } of bundle.prerenders) {
      const sha256 = body?.sha256 ?? '';
      expected.set(`artifacts/${sha256}`, blobs.get(sha256));
      expected.set(`art:${sha256}`, blobs.get(sha256));
    }
    const kept = [...stored].filter(([key]) => !kindOf(key).startsWith('manifest'));

    expect(new Map(kept.map(([key, { value }]) => [key, value]))).toStrictEqual(expected);
    expect(stored.get(`blobs/${twin.blob.sha256}`)?.type).toBe('text/plain');
  });

  it('is over, with nothing still being written, when a write fails', async () => {
    const { bundle, blobs } = await build();
    const third = bundle.prerenders[2]?.body?.sha256 ?? '';
    const { target, calls } = targetOf(blobs, ({ key }) => key === `artifacts/${third}`);

    await expect(deployed(target, bundle)).rejects.toThrow(
      `put artifacts artifacts/${third} failed`,
    );

    const made = calls.length;

    expect(calls.filter(({ ended }) => ended === Infinity)).toStrictEqual([]);

    for (let turn = 0; turn < 5; turn += 1) {
      await new Promise((resolve) => {
        setImmediate(resolve);
      });
    }

    expect(calls).toHaveLength(made);
    expect(calls.some(({ of }) => of === 'put art' || of === 'put manifest')).toBe(false);
  });

  it('is refused before anything is written where the build lost a page', async () => {
    const { bundle, blobs } = await build();
    const lost = bundle.prerenders[5]?.body?.sha256 ?? '';
    blobs.delete(lost);
    const { target, stored } = targetOf(blobs);

    await expect(deployed(target, bundle)).rejects.toThrow(`blob ${lost} was not uploaded`);
    expect(stored.size).toBe(0);
  });
});
