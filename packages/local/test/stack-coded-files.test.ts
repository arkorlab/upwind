import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';

import type { BlobRef, DeploymentBundle } from '@stayingupwind/core/bundle';
import { createId } from '@stayingupwind/core/util';
import { afterAll, assert, beforeAll, describe, expect, it } from 'vitest';

import { checkStack } from '../src/check.ts';
import { read, type Reading } from '../src/reading.ts';
import { bundleStackScripts } from '../src/stack-scripts.ts';
import { type LocalStack, startStack } from '../src/stack.ts';

/**
 * Files of `public/` compressed before the build, each told to a browser by the `Content-Encoding`
 * a rule of `next.config` gives it. Read off the wire, where the Workers runtime would compress by
 * that name what is compressed already: nothing inside a Worker shows it.
 */

const START_MS = 60_000;
const APP = 'export default { fetch() { return new Response("answered by the Function"); } };';
const TEXT = JSON.stringify({ rows: Array.from({ length: 200 }, (_, row) => ({ row })) });
const FILES = {
  '/data.json.br': { bytes: brotliCompressSync(TEXT), type: 'application/json' },
  '/data.json.gz': { bytes: gzipSync(TEXT), type: 'application/json' },
  '/plain.json': { bytes: Buffer.from(TEXT), type: 'application/json' },
} as const;

async function blobOf(blobs: string, bytes: Buffer, contentType: string): Promise<BlobRef> {
  const sha256 = digestOf(bytes);
  await writeFile(path.join(blobs, sha256), bytes);
  return { sha256, byteLength: bytes.byteLength, contentType };
}

/** A rule of `next.config` that names the coding of the files a pattern matches. */
function codedAs(
  sourceRegex: string,
  coding: string,
): DeploymentBundle['routing']['beforeMiddleware'][number] {
  return { sourceRegex, headers: { 'Content-Encoding': coding } };
}

/** A build of one Function and the files, whose rules name the coding of the compressed ones. */
async function writeBundle(dir: string): Promise<string> {
  const blobs = path.join(dir, '.arkor/blobs');
  const bundleDir = path.dirname(blobs);
  await mkdir(blobs, { recursive: true });
  const app = await blobOf(blobs, Buffer.from(APP), 'text/javascript');
  const staticFiles = await Promise.all(
    Object.entries(FILES).map(async ([pathname, { bytes, type }]) => {
      return {
        pathname,
        blob: await blobOf(blobs, bytes, type),
        immutable: false,
      };
    }),
  );
  const bundle: DeploymentBundle = {
    v: 1,
    deploymentId: createId('dpl'),
    nextVersion: '16.4.2',
    buildId: 'test',
    projectDir: '.',
    generatedAt: new Date().toISOString(),
    config: {
      basePath: '',
      trailingSlash: false,
      skipTrailingSlashRedirect: false,
      poweredByHeader: false,
    },
    routing: {
      beforeMiddleware: [
        codedAs(String.raw`^/data\.json\.br$`, 'br'),
        codedAs(String.raw`^/data\.json\.gz$`, 'gzip'),
      ],
      middlewareMatchers: [],
      beforeFiles: [],
      afterFiles: [],
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: false,
      rsc: {
        header: 'rsc',
        varyHeader: 'rsc',
        prefetchHeader: 'next-router-prefetch',
        didPostponeHeader: 'x-nextjs-postponed',
        contentTypeHeader: 'text/x-component',
        suffix: '.rsc',
        prefetchSegmentHeader: 'next-router-segment-prefetch',
        prefetchSegmentSuffix: '.segment.rsc',
        prefetchSegmentDirSuffix: '.segments',
      },
    },
    entrypoints: [{ id: '/', kind: 'app-page', pathname: '/' }],
    prerenders: [],
    staticFiles,
    functions: {
      app: {
        mainModule: 'index.mjs',
        modules: [{ name: 'index.mjs', type: 'esm', blob: app }],
        compatibilityDate: '2026-09-15',
        compatibilityFlags: [],
      },
    },
  };
  await writeFile(path.join(bundleDir, 'bundle.json'), JSON.stringify(bundle));
  return bundleDir;
}

/** The answer as it came, its bytes in whatever coding they are. */
function asked(
  stack: LocalStack,
  pathname: string,
  headers: Readonly<Record<string, string>>,
): Promise<Reading> {
  return read(new URL(pathname, stack.url), { headers, headBytes: 0, deadlineMs: START_MS });
}

function digestOf(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

describe('a file compressed before the build', () => {
  const state: { dir?: string; stack?: LocalStack } = {};

  function started(): LocalStack {
    assert(state.stack !== undefined, 'the stack started');
    return state.stack;
  }

  beforeAll(async () => {
    const scripts = await bundleStackScripts();
    state.dir = await mkdtemp(path.join(tmpdir(), 'upwind-local-coded-'));
    state.stack = await startStack({
      bundleDir: await writeBundle(state.dir),
      scripts,
      backstage: true,
    });
  }, START_MS);

  afterAll(async () => {
    await state.stack?.dispose();
    if (state.dir !== undefined) {
      await rm(state.dir, { recursive: true, force: true });
    }
  });

  it.each([
    ['/data.json.br', 'br'],
    ['/data.json.gz', 'gzip'],
  ] as const)('is sent as it is stored, in the coding its rule names: %s', async (name, coding) => {
    const { status, headers, sha256 } = await asked(started(), name, {
      'accept-encoding': 'gzip, deflate, br, zstd',
    });

    expect(status).toBe(200);
    expect(headers).toMatchObject({
      'content-encoding': coding,
      'content-type': 'application/json',
      'content-length': String(FILES[name].bytes.byteLength),
    });
    expect(sha256).toBe(digestOf(FILES[name].bytes));
  });

  it('is sent a range of as it is stored', async () => {
    const { bytes: stored } = FILES['/data.json.br'];
    const { status, headers, sha256 } = await asked(started(), '/data.json.br', {
      'accept-encoding': 'br',
      range: 'bytes=2-9',
    });

    expect(status).toBe(206);
    expect(headers).toMatchObject({
      'content-encoding': 'br',
      'content-range': `bytes 2-9/${String(stored.byteLength)}`,
    });
    expect(sha256).toBe(digestOf(stored.subarray(2, 10)));
  });

  it('is refused in no coding, with no byte of it to read by one', async () => {
    const { bytes: stored } = FILES['/data.json.br'];
    const { status, headers, length } = await asked(started(), '/data.json.br', {
      'accept-encoding': 'br',
      range: `bytes=${String(stored.byteLength)}-`,
    });

    expect(status).toBe(416);
    expect(headers['content-encoding']).toBeUndefined();
    expect(length).toBe(0);
  });

  it('passes the check, which asks for it accepting its coding', async () => {
    await expect(checkStack(started())).resolves.toMatchObject({ failures: [], skipped: [] });
  });
});
