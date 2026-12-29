import { request } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare, Response } from 'miniflare';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FUNCTION_COMPATIBILITY_DATE,
  FUNCTION_COMPATIBILITY_FLAGS,
} from '../../adapter/src/function.ts';
import { bundleInlineWorker } from './inline-worker.ts';

vi.setConfig({ testTimeout: 60_000 });

/** How long the handler works for its answer, once it has said that it began. */
const WORK_MS = 500;
const NOTED_WITHIN_MS = 20_000;
/** The binding the Function's notes go to, kept by the suite. */
const NOTES = 'NOTES';
const BRIDGE = fileURLToPath(new URL('../src/node-bridge.ts', import.meta.url));
const NEXT_REQUEST = createRequire(import.meta.url).resolve(
  'next/dist/server/web/spec-extension/adapters/next-request.js',
);

/**
 * A route that takes a while to answer, and notes how its request went: the signal is the one
 * Next.js gives a route, made of its response, and the work left at the response's `close` is what
 * `after()` leaves.
 */
const WORKER = `
import { signalFromNodeResponse } from ${JSON.stringify(NEXT_REQUEST)};
import { invokeNodeHandler } from ${JSON.stringify(BRIDGE)};

export default {
  fetch(request, env, ctx) {
    const note = (text) => env.${NOTES}.fetch('http://notes.test/' + text);
    const waitUntil = (work) => ctx.waitUntil(work);
    const handler = async (_req, res) => {
      const signal = signalFromNodeResponse(res);
      res.once('close', () => {
        waitUntil(note(signal.aborted ? 'closed-early' : 'closed'));
      });
      await note('began');
      await new Promise((resolve) => setTimeout(resolve, ${String(WORK_MS)}));
      await note('worked');
      res.end('answer');
    };
    const answer = invokeNodeHandler({ handler, request, requestMeta: {}, waitUntil });
    // Held whatever the method, to see how the invocation ends.
    waitUntil(answer.then((response) => note(String(response.status)), () => note('failed')));
    return answer;
  },
};
`;

/**
 * What a Node.js handler sees of a client that leaves before its answer, whose connection closes the
 * response on Node.js's own server.
 */
describe('a client that leaves before its answer', () => {
  let runtime: Miniflare | undefined;
  let origin: URL;
  const notes: string[] = [];

  beforeAll(async () => {
    const bundled = await bundleInlineWorker({
      stdin: {
        contents: WORKER,
        sourcefile: 'client-gone.mjs',
        resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
      },
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2024',
      external: ['node:*', 'cloudflare:*', '@opentelemetry/api'],
    });
    runtime = new Miniflare({
      ...convertV4MiniflareOptions({
        workers: [
          {
            name: 'client-gone',
            modulesRoot: '/client-gone',
            modules: [
              {
                type: 'ESModule',
                path: '/client-gone/index.mjs',
                contents: bundled.outputFiles[0]!.text,
              },
            ],
            compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
            compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
            serviceBindings: {
              [NOTES]: (asked) => {
                notes.push(new URL(asked.url).pathname.slice(1));
                return new Response();
              },
            },
            unsafeDirectSockets: [{ proxy: false }],
          },
        ],
      }),
      log: new Log(LogLevel.NONE),
    });
    await runtime.ready;
    origin = await runtime.unsafeGetDirectURL('client-gone');
  });

  beforeEach(() => {
    notes.length = 0;
  });

  afterAll(async () => {
    await runtime?.dispose();
    runtime = undefined;
  });

  it.each(['GET', 'POST'])(
    'aborts the signal of a %s, runs what it left to its end and fails nothing',
    async (method) => {
      const client = request(origin, { method, agent: false });
      client.on('error', () => {
        // The reset below, which is this client's own.
      });
      client.end();
      await vi.waitUntil(() => notes.includes('began'), { timeout: NOTED_WITHIN_MS });
      client.socket?.resetAndDestroy();

      await vi.waitFor(
        () => {
          expect(notes).toStrictEqual(['began', 'closed-early', 'worked', '499']);
        },
        { timeout: NOTED_WITHIN_MS },
      );
    },
  );

  it.each(['GET', 'POST'])('leaves the signal of a %s whose client stays alone', async (method) => {
    const response = await fetch(origin, { method });

    await expect(response.text()).resolves.toBe('answer');

    // The last two are noted at once, and arrive in any order.
    await vi.waitFor(() => {
      expect(new Set(notes)).toStrictEqual(new Set(['200', 'began', 'closed', 'worked']));
    });
  });
});
