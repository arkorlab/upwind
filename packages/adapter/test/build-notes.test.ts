import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { NodeContainerFunctionSpec, PythonFunctionsSpec } from '@stayingupwind/core/bundle';
import { UPWIND_BUILD_NOTES_ENV } from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { beginBuild, type BuildConfig } from '../src/build-config.ts';
import { countServerFile, noteServerFiles, noteWorkersBundle } from '../src/build-notes.ts';

const worker = {
  mainModule: 'index.mjs',
  modules: [],
  compatibilityDate: '2026-10-01',
  compatibilityFlags: [],
};
const artifact = { sha256: 'a'.repeat(64), byteLength: 2048, contentType: 'application/gzip' };
const native: NodeContainerFunctionSpec = {
  runtime: 'node-container',
  artifact,
  entrypoint: 'upwind/server.mjs',
  abi: { nodeVersion: '24.22.1', nodeAbi: '137', platform: 'linux', arch: 'x64', libc: 'glibc' },
};
const python: PythonFunctionsSpec = {
  artifact,
  version: '3.12',
  server: 'server.py',
  entries: { '/api/hello': 'api/hello.py' },
};

describe('what the adapter tells the command that runs a build', () => {
  const work = { dir: '' };
  const file = (): string => path.join(work.dir, 'notes.jsonl');

  async function notes(): Promise<unknown[]> {
    const lines = (await readFile(file(), 'utf8')).trimEnd().split('\n');
    return lines.map((line) => JSON.parse(line) as unknown);
  }

  beforeEach(async () => {
    work.dir = await mkdtemp(path.join(tmpdir(), 'upwind-notes-'));
    vi.stubEnv(UPWIND_BUILD_NOTES_ENV, file());
    vi.stubEnv('UPWIND_BUILD_BEGUN', '');
    vi.stubEnv('TURBOPACK', 'auto');
    vi.stubEnv('NEXT_RSPACK', undefined);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(work.dir, { recursive: true, force: true });
  });

  it('suggests preview for a build with only Workers, including split routes', async () => {
    noteWorkersBundle({ app: worker, split: { 'app-2': worker } });

    await expect(notes()).resolves.toStrictEqual([{ workersBundle: true }]);
  });

  it.each([
    { kind: 'Python', functions: { app: worker, python } },
    { kind: 'native Node.js', functions: { app: native } },
    { kind: 'split native Node.js', functions: { app: worker, split: { 'app-2': native } } },
  ])('skips the preview hint for a bundle with a $kind function', async ({ functions }) => {
    noteWorkersBundle(functions);

    await expect(readFile(file(), 'utf8')).rejects.toThrow('ENOENT');
  });

  it('is where the build is written, and the caches it has there to read', async () => {
    const cache = path.join('cache', 'turbopack', 'v16.5.3-975316f4');
    const distDir = path.join(work.dir, '.next');
    const experimental = { turbopackFileSystemCacheForBuild: true };
    beginBuild({ distDir: 'out/next', experimental } as BuildConfig, work.dir);
    await mkdir(path.join(distDir, cache), { recursive: true });
    beginBuild({ experimental } as BuildConfig, work.dir);
    // As before Next.js 16.3, or where the application turned it off.
    beginBuild({ distDir: 'dist', experimental: {} } as BuildConfig, work.dir);

    await expect(notes()).resolves.toStrictEqual([
      { distDir: path.join(work.dir, 'out', 'next'), caches: [] },
      { distDir, caches: [cache] },
      { distDir: path.join(work.dir, 'dist') },
    ]);
  });

  it('reports no Turbopack cache for webpack even when a previous build left one', async () => {
    vi.stubEnv('TURBOPACK', undefined);
    const distDir = path.join(work.dir, '.next');
    await mkdir(path.join(distDir, 'cache/turbopack/version'), { recursive: true });
    const experimental = { turbopackFileSystemCacheForBuild: true };
    beginBuild({ experimental } as BuildConfig, work.dir);

    await expect(notes()).resolves.toStrictEqual([{ distDir }]);
  });

  it('is what was there as the build began, for the processes that read the configuration later', async () => {
    const experimental = { turbopackFileSystemCacheForBuild: true };
    const distDir = path.join(work.dir, '.next');
    beginBuild({ experimental } as BuildConfig, work.dir);
    // Of this build itself.
    await mkdir(path.join(distDir, 'cache/turbopack/v16.5.3-975316f4'), { recursive: true });
    beginBuild({ experimental } as BuildConfig, work.dir);

    await expect(notes()).resolves.toStrictEqual([{ distDir, caches: [] }]);
  });

  it('is not where a static export puts the finished site', async () => {
    beginBuild({ output: 'export', distDir: 'site', experimental: {} } as BuildConfig, work.dir);

    await expect(notes()).resolves.toStrictEqual([{ distDir: path.join(work.dir, '.next') }]);
  });

  it('is how many of the server files it compiled, each counted once', async () => {
    // A file two Functions hold: compiled for the first, and there for the second.
    countServerFile('server/chunks/a.js', 'compiled');
    countServerFile('server/chunks/a.js', 'reused');
    countServerFile('server/chunks/b.js', 'reused');
    countServerFile('server/chunks/c.js', 'reused');
    noteServerFiles();
    noteServerFiles();

    await expect(notes()).resolves.toStrictEqual([
      { serverFiles: { compiled: 1, reused: 2 } },
      { serverFiles: { compiled: 0, reused: 0 } },
    ]);
  });

  it('is nothing where nobody asked, or where it cannot be written', async () => {
    vi.stubEnv(UPWIND_BUILD_NOTES_ENV, path.join(work.dir, 'no', 'such', 'directory'));
    noteServerFiles();
    vi.stubEnv(UPWIND_BUILD_NOTES_ENV, '');
    noteServerFiles();

    await expect(readFile(file(), 'utf8')).rejects.toThrow('ENOENT');
  });
});
