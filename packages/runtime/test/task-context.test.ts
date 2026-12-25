import { fileURLToPath } from 'node:url';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FUNCTION_COMPATIBILITY_DATE,
  FUNCTION_COMPATIBILITY_FLAGS,
} from '../../adapter/src/function.ts';
import { bundleInlineWorker } from './inline-worker.ts';

// The time each test had where this suite ran before: it starts workerd and Miniflare, which a
// loaded machine can take longer than the default to have ready (Sentry).
vi.setConfig({ testTimeout: 60_000 });

const REQUEST_TIMEOUT_MS = 5000;
const SCHEDULER = fileURLToPath(new URL('../src/tasks.ts', import.meta.url));

/** A real request owns its timers and request body, even when its response starts early. */
const WORKER = `
import {
  CLIENT_LEFT, installTaskScheduler, runWithTaskScheduler,
} from ${JSON.stringify(SCHEDULER)};
const scheduler = installTaskScheduler();
// The renders told that their client left, and every request whose client did.
const told = [];
const gone = [];
let immediateRan = false;
let retained;
// Set once a request other than the streaming one has entered: a plain flag, not a promise one
// request resolves for another, which workerd does not carry across requests.
let secondEntered = false;

function readInTask(request, delay) {
  return new Promise((resolve, reject) => {
    scheduler.taskTimer(() => {
      request.text().then(resolve, reject);
    }, delay);
  });
}

/** The streaming request's tail, read only once another request is in the Worker beside it. */
function readOnceOverlapped(request) {
  return new Promise((resolve, reject) => {
    const poll = () => {
      if (!secondEntered) {
        scheduler.taskTimer(poll, 10);
        return;
      }
      request.text().then(resolve, reject);
    };
    scheduler.taskTimer(poll, 0);
  });
}

/**
 * An answer whose body never ends, from a render that asks to be told once its client has left:
 * written on and on, since it is a write that finds the client gone.
 */
function streamed(pathname) {
  globalThis[CLIENT_LEFT](() => { told.push(pathname); });
  return new Response(new ReadableStream({
    start(controller) {
      const write = () => {
        controller.enqueue(new TextEncoder().encode('SHELL'));
        setTimeout(write, 20);
      };
      write();
    },
  }));
}

export default {
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === '/gone') return Response.json({ gone, told });
    if (pathname.startsWith('/visited')) {
      request.signal.addEventListener('abort', () => { gone.push(pathname); });
      return runWithTaskScheduler(async () => streamed(pathname), request.signal);
    }
    if (pathname === '/background') {
      request.signal.addEventListener('abort', () => { gone.push(pathname); });
      return runWithTaskScheduler(async () => streamed(pathname));
    }
    return runWithTaskScheduler(async () => {
      if (pathname === '/orphan') {
        retained = setImmediate(() => { immediateRan = true; });
        return Response.json({ pending: scheduler.pendingImmediates() });
      }
      if (pathname === '/clear') {
        clearImmediate(retained);
        return new Response('cleared');
      }
      if (pathname === '/deadline') {
        // The deadline of a Route Handler's body, as its prerender arms it: a task from inside the
        // first task, cancelled by the last one as the immediate Next.js takes it for.
        const ran = [];
        let deadline;
        await new Promise((resolve) => {
          scheduler.taskTimer(() => {
            ran.push('first');
            deadline = scheduler.taskTimer(() => { ran.push('deadline'); });
            setImmediate(() => { ran.push('immediate'); });
          }, 0);
          scheduler.taskTimer(() => {
            ran.push('last');
            if (request.method === 'POST') clearImmediate(deadline);
            scheduler.taskTimer(resolve, 0);
          }, 0);
        });
        return Response.json(ran);
      }
      if (pathname === '/stream') {
        const tail = readOnceOverlapped(request);
        return new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('SHELL'));
            tail.then((body) => {
              controller.enqueue(new TextEncoder().encode(body));
              controller.close();
            }, (error) => controller.error(error));
          },
        }));
      }
      secondEntered = true;
      const pending = scheduler.pendingImmediates();
      const body = await readInTask(request, 0);
      return Response.json({ body, pending, immediateRan });
    });
  },
};
`;

describe('task scheduling across Worker requests', () => {
  let runtime: Miniflare | undefined;
  let origin: URL;

  beforeEach(async () => {
    const bundled = await bundleInlineWorker({
      stdin: {
        contents: WORKER,
        sourcefile: 'task-context.mjs',
        resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
      },
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2024',
      external: ['node:*'],
    });
    runtime = new Miniflare({
      ...convertV4MiniflareOptions({
        workers: [
          {
            name: 'task-context',
            modulesRoot: '/task-context',
            modules: [
              {
                type: 'ESModule',
                path: '/task-context/index.mjs',
                contents: bundled.outputFiles[0]!.text,
              },
            ],
            compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
            compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
            unsafeDirectSockets: [{ proxy: false }],
          },
        ],
      }),
      log: new Log(LogLevel.NONE),
    });
    await runtime.ready;
    origin = await runtime.unsafeGetDirectURL('task-context');
  });

  afterEach(async () => {
    await runtime?.dispose();
    runtime = undefined;
  });

  function request(path: string, body?: string): Promise<Response> {
    return fetch(new URL(path, origin), {
      ...(body !== undefined && { method: 'POST', body }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  }

  it('does not let an immediate abandoned by a completed request block the next render', async () => {
    const orphan = await request('/orphan');

    await expect(orphan.json()).resolves.toStrictEqual({ pending: 1 });

    const next = await request('/task', 'next request');

    await expect(next.json()).resolves.toStrictEqual({
      body: 'next request',
      pending: 0,
      immediateRan: false,
    });

    // Next.js can retain a shared import signal's handle after its request has finished.
    const cleared = await request('/clear');

    await expect(cleared.text()).resolves.toBe('cleared');
  });

  /** Ask for an answer that goes on, and leave once some of it has come. */
  async function leave(path: string): Promise<void> {
    const leaving = new AbortController();
    const answer = await fetch(new URL(path, origin), { signal: leaving.signal });
    await answer.body!.getReader().read();
    leaving.abort();
  }

  it('tells a render that its client left, and none that goes on without one', async () => {
    await leave('/background');
    await leave('/visited');

    await vi.waitFor(
      async () => {
        const seen = (await (await request('/gone')).json()) as Record<'gone' | 'told', string[]>;

        expect(new Set(seen.gone)).toStrictEqual(new Set(['/background', '/visited']));
        expect(seen.told).toStrictEqual(['/visited']);
      },
      { timeout: 20_000, interval: 100 },
    );
  });

  it('runs a deadline after the tasks scheduled before it, unless one cancels it', async () => {
    const passed = await request('/deadline');

    await expect(passed.json()).resolves.toStrictEqual(['first', 'immediate', 'last', 'deadline']);

    const cancelled = await request('/deadline', 'cancel');

    await expect(cancelled.json()).resolves.toStrictEqual(['first', 'immediate', 'last']);
  });

  it('keeps overlapping renders in the I/O context that owns their request body', async () => {
    const first = await request('/stream', 'first request');
    const reader = first.body!.getReader();

    expect(new TextDecoder().decode((await reader.read()).value)).toBe('SHELL');

    const second = await request('/task', 'second request');

    await expect(second.json()).resolves.toMatchObject({ body: 'second request', pending: 0 });
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('first request');
    await expect(reader.read()).resolves.toMatchObject({ done: true });
  });
});
