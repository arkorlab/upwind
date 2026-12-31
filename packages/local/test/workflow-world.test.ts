import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { BlobRef, DeploymentBundle, WorkerFunctionSpec } from '@stayingupwind/core/bundle';
import { createId } from '@stayingupwind/core/util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { bundleWorker } from '../src/bundle.ts';
import { type ServedStack, startStack } from '../src/stack.ts';

/**
 * A build that uses the Workflow SDK on a stack: the World's Workers beside its Functions, and a run
 * that goes from a visitor's request through them to its end (`fixtures/workflow-functions.ts`).
 */

const START_MS = 60_000;
const FLOW_ROUTE = '/.well-known/workflow/v1/flow';

/** A build of an app Function and a workflow Function, which share the module they are made of. */
async function writeBundle(dir: string): Promise<string> {
  const blobs = path.join(dir, '.arkor/blobs');
  const bundleDir = path.dirname(blobs);
  await mkdir(blobs, { recursive: true });
  const blob = async (contents: string): Promise<BlobRef> => {
    const bytes = Buffer.from(contents);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await writeFile(path.join(blobs, sha256), bytes);
    return { sha256, byteLength: bytes.byteLength, contentType: 'text/javascript' };
  };
  const { script } = await bundleWorker(
    fileURLToPath(new URL('fixtures/workflow-functions.ts', import.meta.url)),
  );
  const shared = await blob(script);
  const functionOf = async (exported: string): Promise<WorkerFunctionSpec> => {
    const entry = await blob(`export { ${exported} as default } from './functions.mjs';`);
    return {
      mainModule: 'index.mjs',
      modules: [
        { name: 'index.mjs', type: 'esm', blob: entry },
        { name: 'functions.mjs', type: 'esm', blob: shared },
      ],
      compatibilityDate: '2026-09-15',
      compatibilityFlags: ['nodejs_compat'],
    };
  };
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
    entrypoints: [],
    prerenders: [],
    staticFiles: [],
    workflow: { route: FLOW_ROUTE, sdk: '5.13.2' },
    functions: { app: await functionOf('app'), workflow: await functionOf('workflow') },
  };
  await writeFile(path.join(bundleDir, 'bundle.json'), JSON.stringify(bundle));
  return bundleDir;
}

describe('a build that uses the Workflow SDK, on a stack', () => {
  const state: { dir?: string; stack?: ServedStack } = {};

  async function asked(pathname: string, init?: RequestInit): Promise<Response> {
    return fetch(new URL(pathname, state.stack?.url), init);
  }

  beforeAll(async () => {
    state.dir = await mkdtemp(path.join(tmpdir(), 'upwind-local-workflow-'));
    state.stack = await startStack({ bundleDir: await writeBundle(state.dir) });
  }, START_MS);

  afterAll(async () => {
    await state.stack?.dispose();
    if (state.dir !== undefined) {
      await rm(state.dir, { recursive: true, force: true });
    }
  });

  it('runs what a request starts on the workflow Function, to its end', async () => {
    const started = await asked('/start');
    const { runId } = (await started.json()) as { runId: string };

    await vi.waitFor(async () => {
      const run = await asked(`/runs/${runId}`);

      await expect(run.json()).resolves.toStrictEqual({
        status: 'completed',
        // Under the site's own origin, as the SDK's flow route is asked on any other host.
        output: `delivered to http://localhost:${String(state.stack?.url.port)}/`,
      });
    });
  });

  it('is the deployment new runs are for', async () => {
    const live = await asked('/live');

    await expect(live.json()).resolves.toStrictEqual({ live: state.stack?.deploymentId });
  });

  it('leaves a visitor who posts to the flow route with the app, which has none', async () => {
    const answer = await asked(FLOW_ROUTE, {
      method: 'POST',
      headers: {
        'x-workflow-queue-name': '__wkf_workflow_greet',
        'x-workflow-message-id': 'msg_1',
        'x-workflow-message-attempt': '1',
        'x-workflow-deadline': String(Date.now() + START_MS),
      },
      body: JSON.stringify({ runId: 'wrun_forged' }),
    });

    expect(answer.status).toBe(404);
    await expect(answer.text()).resolves.toBe('no such page');
  });
});
