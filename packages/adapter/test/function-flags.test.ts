import { convertV4MiniflareOptions, Log, LogLevel, Miniflare, Response } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';

/** Asks for the URL it is told with `redirect: 'error'`, and says what came of it. */
const WORKER = `
export default {
  async fetch(request) {
    const url = new URL(request.url).searchParams.get('url');
    const outcome = async (asked) => {
      try {
        return (await asked()).status;
      } catch (error) {
        return error.name;
      }
    };
    return Response.json([
      await outcome(() => fetch(url, { redirect: 'error' })),
      await outcome(() => fetch(new Request(url, { redirect: 'error' }))),
    ]);
  },
};
`;

/**
 * What an application may do in a Function by the flags it is uploaded with, asked of the installed
 * workerd at the Function's compatibility date.
 */
describe("a Function's compatibility flags", () => {
  let runtime: Miniflare | undefined;

  beforeAll(async () => {
    runtime = new Miniflare(
      convertV4MiniflareOptions({
        name: 'function-flags',
        compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
        compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
        modulesRoot: '/',
        modules: [{ type: 'ESModule', path: '/index.mjs', contents: WORKER }],
        cf: false,
        telemetry: { enabled: false },
        log: new Log(LogLevel.NONE),
        outboundService: (request) => {
          return new URL(request.url).pathname === '/moved'
            ? new Response(null, { status: 302, headers: { location: 'https://origin.test/' } })
            : new Response('here');
        },
      }),
    );
    await runtime.ready;
  });

  afterAll(async () => {
    await runtime?.dispose();
  });

  it.each([
    { at: 'https://origin.test/', answered: 'by no redirect', outcome: 200 },
    { at: 'https://origin.test/moved', answered: 'by a redirect', outcome: 'TypeError' },
  ])("make a request with `redirect: 'error'` that is answered $answered", async (asked) => {
    const answer = await runtime?.dispatchFetch(
      `https://function.test/?url=${encodeURIComponent(asked.at)}`,
    );

    await expect(answer?.json()).resolves.toStrictEqual([asked.outcome, asked.outcome]);
  });
});
