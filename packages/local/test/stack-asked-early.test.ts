import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import type { BlobRef, DeploymentBundle } from '@stayingupwind/core/bundle';
import { createId } from '@stayingupwind/core/util';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { bundleStackScripts, type StackScripts } from '../src/stack-scripts.ts';
import { startStack } from '../src/stack.ts';

/**
 * A stack asked before its build is deployed to it. Its socket is open from when its Workers start,
 * which is before anything is staged in their stores: a request in between was answered `404`, as
 * by a site with no deployment, and so was every request for ten seconds after — the edge holds an
 * absent pointer that long. The deploy is held here for as long as a test needs the stack to be up
 * with nothing deployed to it.
 */

const deploying = vi.hoisted(() => {
  return {
    /** What the deploy waits on before it stages anything: nothing, where a test holds it by none. */
    held: undefined as Promise<unknown> | undefined,
    /** Told once the Workers are up and the deploy is about to be held. */
    begun: undefined as (() => void) | undefined,
    /** The port the site's socket was given, known before the stack is. */
    port: 0,
  };
});

vi.mock(import('@stayingupwind/deploy/deploy'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    deployBundle: async (...args: Parameters<typeof actual.deployBundle>) => {
      deploying.begun?.();
      await deploying.held;
      return actual.deployBundle(...args);
    },
  };
});

vi.mock(import('../src/ports.ts'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loopbackFor: async (asked: number | undefined) => {
      const socket = await actual.loopbackFor(asked);
      deploying.port = socket.port;
      return socket;
    },
  };
});

const START_MS = 60_000;
/** Long past what the edge takes to answer `404` where it does not wait: that came in milliseconds. */
const HELD_MS = 500;
const HELD = 'held';
const LET_GO = 'let go';
const ANSWER = 'answered by the Function';
const APP = `export default { fetch() { return new Response(${JSON.stringify(ANSWER)}); } };`;

async function writeBundle(dir: string): Promise<string> {
  const blobs = path.join(dir, '.arkor/blobs');
  const bundleDir = path.dirname(blobs);
  await mkdir(blobs, { recursive: true });
  const bytes = Buffer.from(APP);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  await writeFile(path.join(blobs, sha256), bytes);
  const blob: BlobRef = { sha256, byteLength: bytes.byteLength, contentType: 'text/javascript' };
  const bundle: DeploymentBundle = {
    v: 1,
    deploymentId: createId('dpl'),
    nextVersion: '16.4.2',
    buildId: 'test',
    projectDir: '.',
    generatedAt: new Date().toISOString(),
    config: {
      basePath: '',
      trailingSlash: false,
      skipTrailingSlashRedirect: false,
      poweredByHeader: false,
    },
    routing: {
      beforeMiddleware: [],
      middlewareMatchers: [],
      beforeFiles: [],
      afterFiles: [],
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: false,
      rsc: {
        header: 'rsc',
        varyHeader: 'rsc',
        prefetchHeader: 'next-router-prefetch',
        didPostponeHeader: 'x-nextjs-postponed',
        contentTypeHeader: 'text/x-component',
        suffix: '.rsc',
        prefetchSegmentHeader: 'next-router-segment-prefetch',
        prefetchSegmentSuffix: '.segment.rsc',
        prefetchSegmentDirSuffix: '.segments',
      },
    },
    entrypoints: [{ id: '/', kind: 'app-page', pathname: '/' }],
    prerenders: [],
    staticFiles: [],
    functions: {
      app: {
        mainModule: 'index.mjs',
        modules: [{ name: 'index.mjs', type: 'esm', blob }],
        compatibilityDate: '2026-09-15',
        compatibilityFlags: [],
      },
    },
  };
  await writeFile(path.join(bundleDir, 'bundle.json'), JSON.stringify(bundle));
  return bundleDir;
}

/** What a request came to: the status it was answered with, or that it was let go of unanswered. */
async function statusOf(request: Promise<Response>): Promise<number | typeof LET_GO> {
  try {
    const response = await request;
    return response.status;
  } catch {
    return LET_GO;
  }
}

describe('a stack asked before its build is deployed to it', () => {
  const state: { dir?: string; bundleDir?: string; scripts?: StackScripts } = {};

  beforeAll(async () => {
    state.scripts = await bundleStackScripts();
    state.dir = await mkdtemp(path.join(tmpdir(), 'upwind-local-asked-early-'));
    state.bundleDir = await writeBundle(state.dir);
  }, START_MS);

  afterEach(() => {
    deploying.held = undefined;
    deploying.begun = undefined;
  });

  afterAll(async () => {
    if (state.dir !== undefined) {
      await rm(state.dir, { recursive: true, force: true });
    }
  });

  /** A stack started and stopped short of its deploy, and what lets the deploy go on or fail. */
  async function startedUndeployed(): Promise<{
    readonly starting: ReturnType<typeof startStack>;
    readonly deploy: PromiseWithResolvers<undefined>;
  }> {
    const deploy = Promise.withResolvers<undefined>();
    const begun = Promise.withResolvers<undefined>();
    deploying.held = deploy.promise;
    deploying.begun = () => {
      begun.resolve(undefined);
    };
    const starting = startStack({
      bundleDir: state.bundleDir ?? '',
      scripts: state.scripts,
      port: 0,
    });
    // A start that fails before its deploy would otherwise leave the test waiting on `begun`.
    await Promise.race([begun.promise, starting]);
    return { starting, deploy };
  }

  it(
    'holds the request, and answers it from the deployment once that is in place',
    async () => {
      const { starting, deploy } = await startedUndeployed();
      const early = fetch(`http://127.0.0.1:${String(deploying.port)}/`);
      const meanwhile = await Promise.race([statusOf(early), delay(HELD_MS, HELD)]);
      deploy.resolve(undefined);
      const stack = await starting;
      try {
        const response = await early;
        const next = await fetch(stack.url);

        expect(meanwhile).toBe(HELD);
        expect(response.status).toBe(200);
        await expect(response.text()).resolves.toBe(ANSWER);
        expect(next.status).toBe(200);
        await expect(next.text()).resolves.toBe(ANSWER);
      } finally {
        await stack.dispose();
      }
    },
    START_MS,
  );

  it(
    'lets go of the request it holds where the deploy fails and the stack is disposed',
    async () => {
      const { starting, deploy } = await startedUndeployed();
      // Read as it is made: it fails while the stack's own failure is still being waited for.
      const answered = statusOf(fetch(`http://127.0.0.1:${String(deploying.port)}/`));
      await delay(HELD_MS);
      deploy.reject(new Error('the build could not be staged'));

      await expect(starting).rejects.toThrow('the build could not be staged');
      await expect(answered).resolves.toBe(LET_GO);
    },
    START_MS,
  );
});
