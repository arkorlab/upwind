import { readFileSync } from 'node:fs';
import { IncomingMessage, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { Socket } from 'node:net';

import type { getResolveRoutes as nextResolveRoutes } from 'next/dist/server/lib/router-utils/resolve-routes.js';
import { NextURL } from 'next/dist/server/web/next-url.js';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  bridgeNextRewriteSource,
  installNextRewriteLoader,
} from '../src/dev/next-rewrite-loader.ts';

const require = createRequire(import.meta.url);
const ROUTER_MODULE = 'next/dist/server/lib/router-utils/resolve-routes.js';

function matchesMiddleware(): boolean {
  return true;
}

describe('development middleware rewrites in Next.js', () => {
  const port = 3000;
  const hostname = '127.0.0.1';
  const home = `http://${hostname}:${port}/en?source=home`;

  beforeAll(() => {
    installNextRewriteLoader();
  });

  async function resolveRewrite(destination: string) {
    const { getResolveRoutes } = require(ROUTER_MODULE) as {
      getResolveRoutes: typeof nextResolveRoutes;
    };
    type ResolverOptions = Parameters<typeof getResolveRoutes>;
    const page = { type: 'appFile', itemPath: '/en' } as const;
    const files = {
      buildId: 'development',
      headers: [],
      redirects: [],
      rewrites: { beforeFiles: [], afterFiles: [], fallback: [] },
      onMatchHeaders: [],
      getMiddlewareMatchers: () => matchesMiddleware,
      getItem: (pathname: string) => Promise.resolve(pathname === '/en' ? page : null),
      getDynamicRoutes: () => [],
      handleLocale: (pathname: string) => ({ pathname, locale: undefined }),
    };
    const response = new Response(null, { headers: { 'x-middleware-rewrite': destination } });
    const middlewareResult = Object.assign(new Error('middleware response'), {
      result: { response },
    });
    const renderServer = {
      initialize: () => Promise.resolve({ requestHandler: () => Promise.reject(middlewareResult) }),
    };
    const resolve = getResolveRoutes(
      files as unknown as ResolverOptions[0],
      { basePath: '', experimental: {}, useFileSystemPublicRoutes: true } as ResolverOptions[1],
      () => '',
      { dir: '.', dev: true, hostname, port } as ResolverOptions[3],
      renderServer as unknown as ResolverOptions[4],
      {} as ResolverOptions[5],
    );
    const socket = new Socket();
    try {
      const req = new IncomingMessage(socket);
      req.method = 'GET';
      req.url = '/?source=home';
      req.headers.host = `${hostname}:${port}`;
      return await resolve({
        req,
        res: new ServerResponse(req),
        isUpgradeReq: false,
        signal: new AbortController().signal,
      });
    } finally {
      socket.destroy();
    }
  }

  it('rejects an unknown or ambiguous Next implementation', () => {
    const source = readFileSync(require.resolve(ROUTER_MODULE), 'utf8');

    expect(() => bridgeNextRewriteSource('unknown next source')).toThrow(
      'unsupported middleware rewrite contract',
    );
    expect(() => bridgeNextRewriteSource(source + source)).toThrow(
      'unsupported middleware rewrite contract',
    );
  });

  it('routes a NextURL middleware rewrite internally on the IPv4 loopback listener', async () => {
    const result = await resolveRewrite(new NextURL(home).toString());

    expect(result.resHeaders?.['x-middleware-rewrite']).toBe('/en?source=home');
    expect(result.matchedOutput).toMatchObject({ itemPath: '/en' });
  });

  it.each(['http://127.0.0.1:3000/en?source=home', '/en?source=home'])(
    'keeps an already-local rewrite internal: %s',
    async (destination) => {
      const result = await resolveRewrite(destination);

      expect(result.matchedOutput).toMatchObject({ itemPath: '/en' });
    },
  );

  it.each(['http://localhost:3001/en', 'https://localhost:3000/en', 'http://example.com:3000/en'])(
    'keeps a different origin external: %s',
    async (destination) => {
      const result = await resolveRewrite(destination);

      expect(result.resHeaders?.['x-middleware-rewrite']).toBe(destination);
      expect(result.matchedOutput).toBeUndefined();
    },
  );
});
