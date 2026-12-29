import dns from 'node:dns';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { ImagesConfig } from '@stayingupwind/core/images';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type * as ImageFallback from '../../runtime/src/image-fallback.ts';
import type { BuildFunctionInput } from '../src/function.ts';
import { bundleNativeModule, nativeModules } from '../src/native/emit.ts';
import { bundleNode } from '../src/node-function-parts.ts';

/**
 * A remote image's host, judged by the address it resolves to: `images.remotePatterns` says which
 * hosts an application allows, and nothing of where they point. A Worker leaves that to its platform;
 * a process of Node.js has the network of the machine it runs on, so its image transport judges each
 * answer of the resolver (`runtime/src/native/image-source-fetch.ts`). Each build for Node.js puts it
 * in the Workers one's place by a table of its own, and each is held to it here: what fetches an
 * image's source is bundled as that build bundles the runtime, and asked for a host that resolves to
 * this machine.
 */

const RUNTIME = path.dirname(fileURLToPath(import.meta.resolve('@stayingupwind/runtime/function')));
const FETCHES_SOURCES = path.join(RUNTIME, 'image-fallback.ts');
const HOST = 'images.example';

const BUILDS: readonly (readonly [string, (outFile: string) => Promise<void>])[] = [
  [
    'the Node.js server',
    async (outFile) => {
      const plugin = nativeModules(RUNTIME, path.join(RUNTIME, 'native/cache-host.ts'));
      await bundleNativeModule(FETCHES_SOURCES, outFile, [plugin]);
    },
  ],
  [
    'the Function of a Container',
    async (outFile) => {
      const input = { kind: 'app', cacheHostModule: undefined } as BuildFunctionInput;
      await bundleNode(input, { entry: FETCHES_SOURCES, outFile });
    },
  ],
];

describe('a remote image whose host resolves to a local address', () => {
  const cleanups: (() => void | Promise<void>)[] = [];

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup();
  });

  async function moduleOf(
    build: (outFile: string) => Promise<void>,
  ): Promise<typeof ImageFallback> {
    const directory = await mkdtemp(path.join(tmpdir(), 'upwind-image-address-'));
    cleanups.push(() => rm(directory, { recursive: true, force: true }));
    const outFile = path.join(directory, 'image-fallback.mjs');
    await build(outFile);
    return (await import(/* @vite-ignore */ pathToFileURL(outFile).href)) as typeof ImageFallback;
  }

  /** A server of this machine, by the port it listens on and the requests it has had. */
  async function localServer(): Promise<{ readonly port: number; readonly asked: string[] }> {
    const asked: string[] = [];
    const server = createServer((request, response) => {
      asked.push(request.url ?? '');
      response.end('private');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanups.push(() => {
      server.closeAllConnections();
      server.close();
    });
    return { port: (server.address() as AddressInfo).port, asked };
  }

  /** The machine's resolver, as every module here reaches it, with an answer of its own for `HOST`. */
  function resolvesLocally(): void {
    const lookup = vi.spyOn(dns, 'lookup').mockImplementation(((
      _hostname: string,
      options: { readonly all?: boolean },
      callback: (error: null, address: unknown, family?: number) => void,
    ) => {
      if (options.all === true) callback(null, [{ address: '127.0.0.1', family: 4 }]);
      else callback(null, '127.0.0.1', 4);
    }) as unknown as typeof dns.lookup);
    syncBuiltinESMExports();
    cleanups.push(() => {
      lookup.mockRestore();
      syncBuiltinESMExports();
    });
  }

  it.each(BUILDS)('is refused by %s before it is asked for', async (_name, build) => {
    const { fetchRemoteSource } = await moduleOf(build);
    const { port, asked } = await localServer();
    resolvesLocally();
    const source = (dangerouslyAllowLocalIP: boolean) => {
      return fetchRemoteSource({
        href: `http://${HOST}:${String(port)}/photo.png`,
        images: { maximumRedirects: 3, dangerouslyAllowLocalIP } as ImagesConfig,
        ownHosts: new Set(['shop.example']),
      });
    };

    const refused = await source(false);

    expect([refused.kind, refused.response.status]).toStrictEqual(['refused', 400]);
    expect(asked).toStrictEqual([]);

    // The same host, once the application says local addresses are meant: what refused it is its address.
    const allowed = await source(true);

    expect(allowed.kind).toBe('ok');
    await expect(allowed.response.text()).resolves.toBe('private');
    expect(asked).toStrictEqual(['/photo.png']);
  });
});
