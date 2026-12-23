import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { posixOutputNames } from '../src/output-names.ts';

interface StaticFile {
  readonly id: string;
  readonly pathname: string;
  readonly filePath: string;
  readonly immutableHash?: string;
}

interface Prerender {
  readonly id: string;
  readonly pathname: string;
  readonly parentOutputId: string;
}

/** What `handleBuildComplete` hands over on Windows: names built with `path.win32.join`. */
function windowsOutputs(): {
  staticFiles: StaticFile[];
  prerenders: Prerender[];
  appPages: { id: string; pathname: string }[];
} {
  return {
    staticFiles: [
      {
        id: String.raw`static\immutable\chunks\0cz1d0mv5g_q7.js`,
        pathname: String.raw`/_next/static/\immutable\chunks\0cz1d0mv5g_q7.js`,
        filePath: String.raw`C:\app\.next\static\immutable\chunks\0cz1d0mv5g_q7.js`,
      },
      {
        id: String.raw`static\LXHGubyW7ycePBkzJg4S3\_buildManifest.js`,
        pathname: String.raw`/_next/static/\LXHGubyW7ycePBkzJg4S3\_buildManifest.js`,
        filePath: String.raw`C:\app\.next\static\LXHGubyW7ycePBkzJg4S3\_buildManifest.js`,
      },
    ],
    prerenders: [
      { id: '/index', pathname: '/', parentOutputId: '/page' },
      {
        id: String.raw`\index.segments\_tree.segment.rsc`,
        pathname: String.raw`\index.segments\_tree.segment.rsc`,
        parentOutputId: '/page',
      },
    ],
    appPages: [{ id: '/page', pathname: '/' }],
  };
}

describe('posixOutputNames', () => {
  let distDir: string;

  beforeEach(async () => {
    distDir = await mkdtemp(path.join(tmpdir(), 'output-names-'));
  });

  afterEach(async () => {
    await rm(distDir, { recursive: true, force: true });
  });

  async function hashes(entries: Record<string, string>): Promise<void> {
    await writeFile(path.join(distDir, 'immutable-static-hashes.json'), JSON.stringify(entries));
  }

  it('names a Windows build’s static files and prefetch segments as a POSIX build does', async () => {
    const outputs = await posixOutputNames(
      windowsOutputs(),
      { distDir, basePath: '', supportsImmutableAssets: true },
      '\\',
    );

    expect(outputs.staticFiles.map(({ id, pathname }) => ({ id, pathname }))).toStrictEqual([
      {
        id: 'static/immutable/chunks/0cz1d0mv5g_q7.js',
        pathname: '/_next/static/immutable/chunks/0cz1d0mv5g_q7.js',
      },
      {
        id: 'static/LXHGubyW7ycePBkzJg4S3/_buildManifest.js',
        pathname: '/_next/static/LXHGubyW7ycePBkzJg4S3/_buildManifest.js',
      },
    ]);
    expect(outputs.prerenders).toStrictEqual([
      { id: '/index', pathname: '/', parentOutputId: '/page' },
      {
        id: '/index.segments/_tree.segment.rsc',
        pathname: '/index.segments/_tree.segment.rsc',
        parentOutputId: '/page',
      },
    ]);
    // The file on disk is still read by its own path, and other outputs are left as they came.
    expect(outputs.staticFiles[0]?.filePath).toBe(
      String.raw`C:\app\.next\static\immutable\chunks\0cz1d0mv5g_q7.js`,
    );
    expect(outputs.appPages).toStrictEqual([{ id: '/page', pathname: '/' }]);
  });

  it('gives a hashed file the hash Next.js asked for under its `\\` name', async () => {
    await hashes({ 'static/immutable/chunks/0cz1d0mv5g_q7.js': 'q7hash' });

    const outputs = await posixOutputNames(
      windowsOutputs(),
      { distDir, basePath: '', supportsImmutableAssets: true },
      '\\',
    );

    expect(outputs.staticFiles.map((file) => file.immutableHash)).toStrictEqual([
      'q7hash',
      undefined,
    ]);
  });

  it('keeps a hash the build already gave', async () => {
    await hashes({ 'static/immutable/chunks/0cz1d0mv5g_q7.js': 'other' });
    const given = windowsOutputs();
    given.staticFiles[0] = { ...given.staticFiles[0]!, immutableHash: 'given' };

    const outputs = await posixOutputNames(
      given,
      { distDir, basePath: '', supportsImmutableAssets: true },
      '\\',
    );

    expect(outputs.staticFiles[0]?.immutableHash).toBe('given');
  });

  it('gives no hash when the build offers no immutable assets', async () => {
    await hashes({ 'static/immutable/chunks/0cz1d0mv5g_q7.js': 'q7hash' });

    const outputs = await posixOutputNames(
      windowsOutputs(),
      { distDir, basePath: '', supportsImmutableAssets: false },
      '\\',
    );

    expect(outputs.staticFiles.map((file) => file.immutableHash)).toStrictEqual([
      undefined,
      undefined,
    ]);
    expect(outputs.staticFiles[0]?.pathname).toBe(
      '/_next/static/immutable/chunks/0cz1d0mv5g_q7.js',
    );
  });

  it('renames without hashes when the build wrote none', async () => {
    const outputs = await posixOutputNames(
      windowsOutputs(),
      { distDir, basePath: '', supportsImmutableAssets: true },
      '\\',
    );

    expect(outputs.staticFiles.map((file) => file.immutableHash)).toStrictEqual([
      undefined,
      undefined,
    ]);
  });

  it('puts the base path in front of a segment Next.js left without it', async () => {
    // `normalizePathnames` prefixed the document and the static file, which start with `/`, and
    // not the segment, which started with `\`.
    const outputs = await posixOutputNames(
      {
        staticFiles: [
          {
            id: String.raw`static\immutable\chunks\a.js`,
            pathname: String.raw`/docs/_next/static/\immutable\chunks\a.js`,
          },
        ],
        prerenders: [
          { id: '/guide', pathname: '/docs/guide' },
          {
            id: String.raw`\guide.segments\_tree.segment.rsc`,
            pathname: String.raw`\guide.segments\_tree.segment.rsc`,
          },
        ],
      },
      { distDir, basePath: '/docs', supportsImmutableAssets: true },
      '\\',
    );

    expect(outputs.staticFiles).toStrictEqual([
      {
        id: 'static/immutable/chunks/a.js',
        pathname: '/docs/_next/static/immutable/chunks/a.js',
      },
    ]);
    expect(outputs.prerenders).toStrictEqual([
      { id: '/guide', pathname: '/docs/guide' },
      {
        id: '/guide.segments/_tree.segment.rsc',
        pathname: '/docs/guide.segments/_tree.segment.rsc',
      },
    ]);
  });

  it('leaves the outputs of a POSIX build as they are', async () => {
    await hashes({ 'static/immutable/chunks/0cz1d0mv5g_q7.js': 'q7hash' });
    const outputs = windowsOutputs();

    await expect(
      posixOutputNames(outputs, { distDir, basePath: '', supportsImmutableAssets: true }, '/'),
    ).resolves.toBe(outputs);
  });
});
