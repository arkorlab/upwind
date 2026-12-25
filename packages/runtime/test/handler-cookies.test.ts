import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';
import { getStore, type Store } from '../src/store.ts';

/**
 * The cookies of an answer whose middleware the runtime ran itself, as on the Node.js target: the
 * middleware's first and the handler's after them, as `next start` sends the two
 * (`patchSetHeaderWithCookieSupport`), through the router as it runs.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

vi.mock(import('../src/node-bridge.ts'), () => ({ invokeNodeHandler: vi.fn() }));

const PAGE = '/page';
const MIDDLEWARE = '/_middleware';

function deployment(): Store {
  return {
    manifest: {
      buildId: 'build',
      config: { basePath: '' },
      routing: {
        beforeMiddleware: [],
        middlewareMatchers: [{ sourceRegex: '^/.*$' }],
        beforeFiles: [],
        afterFiles: [],
        dynamicRoutes: [],
        onMatch: [],
        fallback: [],
        shouldNormalizeNextData: false,
      },
      entrypoints: [{ id: PAGE, kind: 'app-page', pathname: PAGE }],
    },
    pathnames: [PAGE],
    slashSpellings: new Map(),
    dynamicRoutes: [],
    staticFiles: new Map(),
    shellsByRoute: new Map(),
    prerendersById: new Map(),
    prerendersByPathname: new Map(),
    readBlob: () => new Uint8Array(),
  } as unknown as Store;
}

/** A middleware that lets the request through and sets `cookies`, as `NextResponse.cookies` does. */
function setting(cookies: readonly string[]): WebHandler {
  return () => {
    const headers = new Headers({
      'x-middleware-next': '1',
      'x-middleware-set-cookie': cookies.join(','),
    });
    for (const cookie of cookies) headers.append('set-cookie', cookie);
    return Promise.resolve(new Response(null, { headers }));
  };
}

/** The cookies the client is sent, where the handler answers with `own`. */
async function sent(middleware: readonly string[], own: readonly string[]): Promise<string[]> {
  const answer = new Response('page');
  for (const cookie of own) answer.headers.append('set-cookie', cookie);
  vi.mocked(invokeNodeHandler).mockResolvedValueOnce(answer);
  const response = await handleRequest({
    app: {
      entries: {
        [MIDDLEWARE]: () => ({ handler: setting(middleware) }),
        [PAGE]: () => ({ handler: () => Promise.resolve() }),
      },
    },
    edge: { entries: {} },
    request: new Request(`https://app.test${PAGE}`),
    waitUntil: () => {
      // Nothing is scheduled for these renders.
    },
  });
  return response.headers.getSetCookie();
}

describe('the cookies of a handler’s answer, where the runtime ran the middleware', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('go last, so that one it deletes is deleted though the middleware set it', async () => {
    const renewed = 'choice=renewed; Path=/';
    const deleted = 'choice=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT';

    await expect(sent([renewed], [deleted])).resolves.toStrictEqual([renewed, deleted]);
  });

  it('keep its last word on one it changes and then sets as the middleware did', async () => {
    const renewed = 'choice=renewed; Path=/';
    const own = ['choice=own; Path=/', renewed];

    await expect(sent([renewed], own)).resolves.toStrictEqual([renewed, ...own]);
  });

  it('leave out the copy Next.js wrote of one the middleware deleted', async () => {
    const gone = 'gone=; Path=/; Max-Age=0';

    await expect(sent([gone], ['gone=; Path=/', 'own=1; Path=/'])).resolves.toStrictEqual([
      gone,
      'own=1; Path=/',
    ]);
  });
});
