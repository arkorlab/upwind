import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { serveStatic } from 'next/dist/server/serve-static.js';
import { AdapterOutputType } from 'next/dist/shared/lib/constants.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import type { BuildContext } from '../src/collect.ts';
import { collectStaticFiles } from '../src/static-files.ts';

/**
 * Which files of `public/` a deployment serves: those Next.js's own server sends. It is asked here,
 * so that a release of Next.js which sends others is noticed.
 */

/** Files of `public/`, by their path in it. */
const SERVED = [
  'robots.txt',
  'a b/ü.txt',
  'name.with.dots.txt',
  'trailing.',
  '.well-known/security.txt',
  'a/.hidden/x.txt',
];
const NOT_SERVED = [
  '.env',
  '.DS_Store',
  '..double',
  'sub/.htpasswd',
  'sub/.well-known/.draft.json',
];

/** Those of `files` that `next start` sends from `publicDir`, by the function it sends them with. */
async function sentByNext(publicDir: string, files: readonly string[]): Promise<string[]> {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const sent: string[] = [];
  for (const file of files) {
    const asked = once(server, 'request') as Promise<[IncomingMessage, ServerResponse]>;
    const answer = fetch(`${origin}/${encodeURI(file)}`);
    const [request, response] = await asked;
    try {
      await serveStatic(request, response, `/${file}`, { root: publicDir });
      sent.push(file);
    } catch {
      response.writeHead(404).end();
    }
    await (await answer).arrayBuffer();
  }
  server.close();
  server.closeAllConnections();
  return sent;
}

describe('the files of public/', () => {
  let dir: string;
  let blobs: BlobStore;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'adapter-public-'));
    blobs = new BlobStore(path.join(dir, 'blobs'));
    await blobs.init();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  /** Writes each file under `root`, holding its own path. */
  async function put(root: string, files: readonly string[]): Promise<void> {
    for (const file of files) {
      await mkdir(path.dirname(path.join(dir, root, file)), { recursive: true });
      await writeFile(path.join(dir, root, file), file);
    }
  }

  /** What `next build` hands the adapter of an application, or of an export of `files`. */
  function context(basePath: string, files?: readonly string[]): BuildContext {
    return {
      projectDir: dir,
      config: { basePath, ...(files !== undefined && { output: 'export' }) },
      routing: { onMatch: [] },
      outputs: {
        staticFiles: (files ?? []).map((file) => {
          return {
            id: `/${file}`,
            filePath: path.join(dir, 'out', file),
            pathname: `${basePath}/${file}`,
            type: AdapterOutputType.STATIC_FILE,
            immutableHash: undefined,
          };
        }),
      },
    } as unknown as BuildContext;
  }

  it('are the ones that Next.js itself sends', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(vi.fn());
    const names = [...SERVED, ...NOT_SERVED];
    await put('public', names);

    const { files } = await collectStaticFiles(context(''), blobs);
    const served = files.map((file) => decodeURIComponent(file.pathname.slice(1)));

    expect(names.filter((name) => served.includes(name))).toStrictEqual(SERVED);
    expect(served).toHaveLength(SERVED.length);
    await expect(sentByNext(path.join(dir, 'public'), names)).resolves.toStrictEqual(SERVED);
    expect(log.mock.calls).toStrictEqual([
      [
        "@stayingupwind/adapter: files of public/ whose names start with a dot are not served, as Next.js's own server does not serve them: public/..double, public/.DS_Store, public/.env, public/sub/.htpasswd, public/sub/.well-known/.draft.json",
      ],
    ]);
  });

  /** `out/` holds a copy of `public/`, and what the application's own routes answered. */
  it.each(['', '/docs'])('are the same in a static export under "%s"', async (basePath) => {
    const log = vi.spyOn(console, 'log').mockImplementation(vi.fn());
    const copied = ['.env', '.well-known/security.txt', 'sub/.htpasswd', 'robots.txt'];
    const exported = [...copied, 'index.html', 'feeds/.latest', '_next/static/.chunk.js'];
    await put('public', copied);
    await put('out', exported);

    const { files } = await collectStaticFiles(context(basePath, exported), blobs);

    expect(files.map((file) => file.pathname)).toStrictEqual(
      [
        '.well-known/security.txt',
        'robots.txt',
        'index.html',
        'feeds/.latest',
        '_next/static/.chunk.js',
      ].map((file) => `${basePath}/${file}`),
    );
    expect(log.mock.calls).toStrictEqual([
      [expect.stringMatching(/ not serve them: public\/\.env, public\/sub\/\.htpasswd$/u)],
    ]);
  });

  it('are named ten at the most when they are not served, and none when all are', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(vi.fn());
    await put('public', ['robots.txt', '.well-known/security.txt']);
    await collectStaticFiles(context(''), blobs);

    expect(log).not.toHaveBeenCalled();

    await put(
      'public',
      Array.from({ length: 12 }, (_, at) => `._${String(at).padStart(2, '0')}.png`),
    );
    await collectStaticFiles(context(''), blobs);

    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/: public\/\._00\.png, .*public\/\._09\.png, and 2 more$/u),
    );
  });
});
