import { setTimeout as sleep } from 'node:timers/promises';

import { describe, expect, it, vi } from 'vitest';

import type { NodeHandler } from '../../src/app-module.ts';
import { type EntryTables, nodeHandlerOf } from '../../src/entries.ts';
import { invokeNodeHandler } from '../../src/node-bridge.ts';

/**
 * The body a route handler made for a `HEAD`, on workerd, where what comes back over `node:http` is
 * headers as it is on Node.js. A Function's request takes its timers with it once it is over, but
 * what it left to `waitUntil` keeps it, and this test's own request is never over: a producer left
 * running would be seen to go on.
 */

const ROUTE = '/stream';
const CHUNK = new Uint8Array(1024);
const MOST_CHUNKS = 200;
/** Long enough for a producer left running to be seen to have gone on. */
const WATCH_MS = 50;

interface Produced {
  chunks: number;
  cancelled: number;
}

/** A body that produces on its own, whatever is read of it. */
function producing(produced: Produced): ReadableStream<Uint8Array> {
  let timer: ReturnType<typeof setInterval> | undefined;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      timer = setInterval(() => {
        if (produced.chunks >= MOST_CHUNKS) {
          clearInterval(timer);
          controller.close();
          return;
        }
        produced.chunks += 1;
        controller.enqueue(CHUNK);
      }, 1);
    },
    cancel() {
      produced.cancelled += 1;
      clearInterval(timer);
    },
  });
}

/** A route handler's entrypoint, sending what its route module answers as Next.js before 16.5.2 did. */
function entrypoint(answer: () => Response): EntryTables {
  const routeModule = { handle: () => Promise.resolve(answer()) };
  const handler: NodeHandler = async (req, res) => {
    const { body, status } = await routeModule.handle();
    res.statusCode = status;
    if (body !== null && req.method !== 'HEAD') {
      for await (const chunk of body) res.write(chunk);
    }
    res.end();
  };
  return {
    app: { entries: { [ROUTE]: () => ({ handler, routeModule }) } },
    edge: { entries: {} },
  };
}

async function ask(tables: EntryTables, method: string): Promise<Response> {
  const handler = await nodeHandlerOf(tables, ROUTE);
  return invokeNodeHandler({
    handler: handler!,
    request: new Request(`https://app.test${ROUTE}`, { method }),
    requestMeta: {},
    waitUntil: () => {
      // The test's request outlives whatever is left to it.
    },
  });
}

describe('a HEAD of a route handler that streams', () => {
  it('cancels the body made for it, and nothing more is produced', async () => {
    const produced: Produced = { chunks: 0, cancelled: 0 };

    const response = await ask(
      entrypoint(() => new Response(producing(produced), { status: 203 })),
      'HEAD',
    );

    expect(response.status).toBe(203);
    expect(response.body).toBeNull();

    await vi.waitFor(() => {
      expect(produced.cancelled).toBe(1);
    });
    const { chunks } = produced;
    await sleep(WATCH_MS);

    expect(produced).toStrictEqual({ chunks, cancelled: 1 });
  });

  it('leaves a GET its body', async () => {
    const produced: Produced = { chunks: 0, cancelled: 0 };

    const response = await ask(
      entrypoint(() => new Response(producing(produced))),
      'GET',
    );

    await expect(response.arrayBuffer()).resolves.toHaveProperty(
      'byteLength',
      MOST_CHUNKS * CHUNK.byteLength,
    );
    expect(produced.cancelled).toBe(0);
  });
});
