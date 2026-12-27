import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { Route } from '@stayingupwind/core/bundle';
import { GO_PROXY_BINDING } from '@stayingupwind/core/paas/go-proxy';
import { AdapterOutputType } from 'next/dist/shared/lib/constants.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { MiddlewareParts } from '../src/app-functions.ts';
import type { MiddlewareOutput } from '../src/collect.ts';
import { middlewarePlacement } from '../src/go-proxy/placement.ts';

const BYPASS = 'preview-id';
const BYPASS_CONDITION = { type: 'header', key: 'x-prerender-revalidate', value: BYPASS } as const;
const PATH: Route = { source: '/docs', sourceRegex: '^/docs$', missing: [BYPASS_CONDITION] };
const GO: MiddlewareOutput = {
  type: AdapterOutputType.MIDDLEWARE,
  id: '/_middleware',
  pathname: '/_middleware',
  runtime: 'go',
  config: {},
  filePath: '/native/proxy',
  sourcePage: '/proxy',
  assets: { 'proxy.native.json': '/native/trace' },
  assetsHashes: {},
};
/** What the edge reads the matchers' paths by. */
const READ_BY = { routesAsWritten: true } as const;
const COMPILED = {
  filePath: '/generated/proxy.mjs',
  wasmPath: '/generated/proxy.wasm',
  conditionHeaders: [],
  conditionCookies: [],
};

function entry(parts: MiddlewareParts): Promise<string> {
  const [module] = parts.node;
  if (!module) throw new Error('Expected a Node.js middleware entry');
  return readFile(module.filePath, 'utf8');
}

describe('go Proxy Function placement', () => {
  let outDir: string;

  beforeEach(async () => {
    outDir = await mkdtemp(path.join(tmpdir(), 'upwind-go-proxy-layout-'));
  });

  afterEach(async () => {
    await rm(outDir, { recursive: true, force: true });
  });

  it('keeps the path-only guest in the ordinary middleware Function and a private delegate in every app', async () => {
    const distDir = path.join(outDir, '.next');
    await mkdir(distDir);
    await writeFile(
      path.join(distDir, 'prerender-manifest.json'),
      JSON.stringify({ preview: { previewModeId: BYPASS } }),
    );
    const { app, candidates, guest, middleware } = await middlewarePlacement(GO, COMPILED, [PATH], {
      outDir,
      distDir,
      bypassToken: undefined,
      readBy: READ_BY,
    });

    expect(guest).toBeUndefined();
    expect(candidates).toStrictEqual([PATH]);
    expect(app.wasm).toStrictEqual([]);
    expect(middleware.wasm).toStrictEqual([COMPILED.wasmPath]);
    expect([app.output?.assets, middleware.output?.assets]).toStrictEqual([{}, {}]);
    await expect(entry(app)).resolves.toContain(GO_PROXY_BINDING);
    await expect(entry(app)).resolves.not.toContain(COMPILED.filePath);
    await expect(entry(middleware)).resolves.toContain(COMPILED.filePath);
  });

  it('checks conditions in the JS-only app and middleware entries before calling the separate guest', async () => {
    const conditional = { ...PATH, has: [{ type: 'header' as const, key: 'x-user' }] };
    const { app, candidates, guest, middleware } = await middlewarePlacement(
      GO,
      COMPILED,
      [conditional, PATH],
      { outDir, distDir: outDir, bypassToken: BYPASS, readBy: READ_BY },
    );

    expect(candidates).toStrictEqual([{ source: PATH.source, sourceRegex: PATH.sourceRegex }]);
    expect(app).toBe(middleware);
    expect(app.wasm).toStrictEqual([]);
    await expect(entry(app)).resolves.toContain('x-user');
    await expect(entry(app)).resolves.not.toContain(COMPILED.filePath);
    expect(guest?.node).toStrictEqual([{ id: '/_middleware', filePath: COMPILED.filePath }]);
    expect(guest?.wasm).toStrictEqual([COMPILED.wasmPath]);
    expect(guest?.output?.assets).toStrictEqual({});
  });

  it('writes what the paths are read by into the entry that judges them', async () => {
    const localeRouting = { basePath: '', locales: ['en', 'fr'], defaultLocale: 'en' };
    const { middleware } = await middlewarePlacement(GO, COMPILED, [PATH], {
      outDir,
      distDir: outDir,
      bypassToken: BYPASS,
      readBy: { ...READ_BY, localeRouting, pagesDataPrefix: undefined },
    });

    await expect(entry(middleware)).resolves.toContain(
      String.raw`\"readBy\":{\"routesAsWritten\":true,\"localeRouting\":{\"basePath\":\"\",\"locales\":[\"en\",\"fr\"],\"defaultLocale\":\"en\"}}`,
    );
  });

  it('treats an authored missing header with a different value as a user condition', async () => {
    const authored = { ...PATH, missing: [{ ...BYPASS_CONDITION, value: 'author-value' }] };
    const placed = await middlewarePlacement(GO, COMPILED, [authored], {
      outDir,
      distDir: outDir,
      bypassToken: BYPASS,
      readBy: READ_BY,
    });

    expect(placed.guest?.wasm).toStrictEqual([COMPILED.wasmPath]);
  });

  it.each(['has', 'missing'] as const)(
    'applies the routing pattern checks before projecting %s',
    async (field) => {
      const rule = {
        ...PATH,
        [field]: [{ type: 'header' as const, key: 'x-marker', value: '(a+)+' }],
      };

      await expect(
        middlewarePlacement(GO, COMPILED, [rule], {
          outDir,
          distDir: outDir,
          bypassToken: BYPASS,
          readBy: READ_BY,
        }),
      ).rejects.toThrow('unusable condition pattern');
      await expect(readdir(outDir)).resolves.toStrictEqual([]);
    },
  );

  it('preserves the original JS middleware and creates no Go files for builds without Go Proxy', async () => {
    const output = { ...GO, runtime: 'nodejs' } as const;
    const options = { outDir, distDir: outDir, bypassToken: undefined, readBy: READ_BY };
    for (const ordinary of [output, undefined]) {
      const placed = await middlewarePlacement(ordinary, undefined, [], options);

      expect(placed.app).toBe(placed.middleware);
      expect(placed.app.output).toBe(ordinary);
      expect(placed.guest).toBeUndefined();
      expect(placed.candidates).toBeUndefined();
    }

    await expect(readdir(outDir)).resolves.toStrictEqual([]);
  });
});
